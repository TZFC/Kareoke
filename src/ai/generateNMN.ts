import { BasicPitch, outputToNotesPoly, addPitchBendsToNoteEvents, noteFramesToTime } from '@spotify/basic-pitch';
import * as tf from '@tensorflow/tfjs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveNodeModuleFile } from './esmLoader';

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

    await tf.ready();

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

    let nmnOutput = '';
    for (const note of timedNotes) {
      const jianpuNote = midiToJianpu(note.pitchMidi);
      const timeStart = note.startTimeSeconds.toFixed(2);
      const duration = note.durationSeconds.toFixed(2);
      nmnOutput += `[${timeStart}s -> ${duration}s] ${jianpuNote}\n`;
    }

    return nmnOutput;
  } catch (error: any) {
    console.error('NMN Generation Error:', error);
    throw new Error(`Numbered Musical Notation generation failed: ${error.message}`);
  }
}
