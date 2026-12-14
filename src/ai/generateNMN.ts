import { BasicPitch, outputToNotesPoly, addPitchBendsToNoteEvents, noteFramesToTime } from '@spotify/basic-pitch';
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveNodeModuleFile } from './esmLoader';

let wasmConfigured = false;

function patchWasmFillKernel() {
  // @tensorflow/tfjs-backend-wasm 3.21.0's Fill kernel does not default undefined dtype to 'float32'
  // (unlike tfjs-backend-cpu), which triggers during tf.signal.frame() inside @spotify/basic-pitch.
  const existing = tf.getKernel('Fill', 'wasm');
  if (!existing) return;
  const origFn = existing.kernelFunc;
  tf.unregisterKernel('Fill', 'wasm');
  tf.registerKernel({
    ...existing,
    kernelFunc: (args: any) => {
      const attrs = args.attrs || {};
      if (!attrs.dtype) {
        return origFn({ ...args, attrs: { ...attrs, dtype: 'float32' } });
      }
      return origFn(args);
    }
  });
}

async function initTfBackend() {
  if (!wasmConfigured) {
    try {
      const wasmSample = resolveNodeModuleFile(
        path.join('@tensorflow', 'tfjs-backend-wasm', 'dist', 'tfjs-backend-wasm-simd.wasm')
      );
      setWasmPaths(path.dirname(wasmSample) + path.sep);
      patchWasmFillKernel();
      wasmConfigured = true;
    } catch {
      // Fall back to default paths if resolution fails
    }
  }

  try {
    if (tf.getBackend() !== 'wasm') {
      await tf.setBackend('wasm');
    }
  } catch {
    // Fall back to default CPU backend if WASM cannot initialize
  }
  await tf.ready();
}

function formatMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

interface CleanMelodyNote {
  start: number;
  duration: number;
  pitchMidi: number;
  amplitude: number;
}

/**
 * Converts Basic Pitch polyphonic raw notes (which arrive unsorted/reversed) into a clean,
 * chronological monophonic Jianpu melody grouped into readable musical phrases.
 */
function formatMonophonicJianpu(
  timedNotes: Array<{ startTimeSeconds: number; durationSeconds: number; pitchMidi: number; amplitude?: number }>
): string {
  // 1. Sort chronologically and filter out ultra-short/weak noise blips
  const sorted: CleanMelodyNote[] = timedNotes
    .filter((n) => n.durationSeconds >= 0.14 && n.pitchMidi >= 36 && n.pitchMidi <= 96)
    .map((n) => ({
      start: n.startTimeSeconds,
      duration: n.durationSeconds,
      pitchMidi: Math.round(n.pitchMidi),
      amplitude: n.amplitude ?? 0.5
    }))
    .sort((a, b) => a.start - b.start || b.amplitude - a.amplitude);

  if (sorted.length === 0) return '';

  // 2. Enforce monophonic lead melody (drop overlapping overtones within 80ms; keep strongest note)
  const mono: CleanMelodyNote[] = [];
  for (const note of sorted) {
    const prev = mono[mono.length - 1];
    if (!prev) {
      mono.push(note);
      continue;
    }
    if (note.start - prev.start < 0.08) {
      if (note.amplitude > prev.amplitude) {
        mono[mono.length - 1] = note;
      }
      continue;
    }
    // Merge adjacent identical pitches separated by a tiny glitch (< 80ms)
    const prevEnd = prev.start + prev.duration;
    if (note.pitchMidi === prev.pitchMidi && note.start - prevEnd < 0.08) {
      prev.duration = Math.max(prevEnd, note.start + note.duration) - prev.start;
      continue;
    }
    mono.push(note);
  }

  // 3. Group into readable phrases split on >= 0.7s rests or every 8 notes
  const lines: string[] = [
    "# Vocal Melody (Jianpu · C=1, ' high octave, , low octave, - hold)"
  ];

  let phraseStart = mono[0].start;
  let phraseTokens: string[] = [];

  const flushPhrase = () => {
    if (phraseTokens.length === 0) return;
    // Insert a subtle bar divider every 4 notes for readability
    const formatted: string[] = [];
    phraseTokens.forEach((tok, idx) => {
      if (idx > 0 && idx % 4 === 0) formatted.push('|');
      formatted.push(tok);
    });
    lines.push(`[${formatMmSs(phraseStart)}]  ${formatted.join('  ')}`);
    phraseTokens = [];
  };

  for (let i = 0; i < mono.length; i++) {
    const note = mono[i];
    const prev = i > 0 ? mono[i - 1] : null;
    if (prev) {
      const gap = note.start - (prev.start + prev.duration);
      if (gap >= 0.7 || phraseTokens.length >= 8) {
        flushPhrase();
        phraseStart = note.start;
      }
    }
    const base = midiToJianpu(note.pitchMidi);
    const hold = note.duration >= 1.2 ? ' - -' : note.duration >= 0.65 ? ' -' : '';
    phraseTokens.push(`${base}${hold}`);
  }
  flushPhrase();

  return lines.join('\n') + '\n';
}
// Helper to convert MIDI note (0-127) to Jianpu representation (C Major, C4 = MIDI 60)
function midiToJianpu(midiPitch: number): string {
  const roundedPitch = Math.round(midiPitch);
  const octave = Math.floor(roundedPitch / 12) - 1;
  const semitone = ((roundedPitch % 12) + 12) % 12;

  const notes = ['1', '1#', '2', '2#', '3', '4', '4#', '5', '5#', '6', '6#', '7'];
  const noteName = notes[semitone];

  let modifier = '';
  if (octave > 4) {
    modifier = "'".repeat(octave - 4);
  } else if (octave < 4) {
    modifier = ','.repeat(4 - octave);
  }

  return `${noteName}${modifier}`;
}

function bufferToFloat32Array(buffer: Buffer): Float32Array {
  const sampleCount = Math.floor(buffer.byteLength / 4);
  if (buffer.byteOffset % 4 === 0) {
    return new Float32Array(buffer.buffer, buffer.byteOffset, sampleCount);
  }
  const copy = new Uint8Array(sampleCount * 4);
  copy.set(buffer.subarray(0, sampleCount * 4));
  return new Float32Array(copy.buffer);
}

/**
 * Loads a TensorFlow.js GraphModel directly from the local filesystem using Node fs
 * (tfjs in Node without tfjs-node does not support fetch('file://...')).
 */
async function loadLocalGraphModel(modelJsonPath: string): Promise<tf.GraphModel> {
  const modelDir = path.dirname(modelJsonPath);
  const modelJson = JSON.parse(await fs.readFile(modelJsonPath, 'utf-8'));

  const handler: tf.io.IOHandler = {
    load: async () => {
      const weightSpecs: tf.io.WeightsManifestEntry[] = [];
      const weightBuffers: Buffer[] = [];

      for (const group of modelJson.weightsManifest || []) {
        weightSpecs.push(...group.weights);
        for (const relPath of group.paths) {
          const bin = await fs.readFile(path.join(modelDir, relPath));
          weightBuffers.push(bin);
        }
      }

      const totalBytes = weightBuffers.reduce((sum, b) => sum + b.byteLength, 0);
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const b of weightBuffers) {
        combined.set(b, offset);
        offset += b.byteLength;
      }

      return {
        modelTopology: modelJson.modelTopology,
        format: modelJson.format,
        generatedBy: modelJson.generatedBy,
        convertedBy: modelJson.convertedBy,
        weightSpecs,
        weightData: combined.buffer
      };
    }
  };

  return tf.loadGraphModel(handler);
}

export async function generateNMN(
  f32leRawPath: string,
  progressCallback: (percent: number, message: string) => void
): Promise<string> {
  try {
    progressCallback(96, 'Initializing Basic Pitch ML...');

    await initTfBackend();

    const modelPath = resolveNodeModuleFile(path.join('@spotify', 'basic-pitch', 'model', 'model.json'));
    const modelPromise = loadLocalGraphModel(modelPath);
    const basicPitch = new BasicPitch(modelPromise);

    progressCallback(97, 'Loading audio into ML tensors...');

    const buffer = await fs.readFile(f32leRawPath);
    const float32Samples = bufferToFloat32Array(buffer);

    progressCallback(97, 'Running Audio-to-MIDI transcription...');

    const frames: number[][] = [];
    const onsets: number[][] = [];
    const contours: number[][] = [];

    await basicPitch.evaluateModel(
      float32Samples,
      (f: number[][], o: number[][], c: number[][]) => {
        frames.push(...f);
        onsets.push(...o);
        contours.push(...c);
      },
      (p: number) => {
        progressCallback(97 + Math.floor(p * 2), `Transcribing notes... ${Math.floor(p * 100)}%`);
      }
    );

    const loadedModel = await modelPromise;
    loadedModel.dispose();

    progressCallback(99, 'Translating MIDI to Jianpu...');

    const notes = outputToNotesPoly(frames, onsets, 0.5, 0.3, 11);
    const notesWithBends = addPitchBendsToNoteEvents(contours, notes);
    const timedNotes = noteFramesToTime(notesWithBends);

    return formatMonophonicJianpu(timedNotes);
  } catch (error: any) {
    console.error('NMN Generation Error:', error);
    throw new Error(`Numbered Musical Notation generation failed: ${error.message}`);
  }
}
