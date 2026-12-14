import { BasicPitch, outputToNotesPoly, addPitchBendsToNoteEvents, noteFramesToTime } from '@spotify/basic-pitch';
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveNodeModuleFile } from './esmLoader';
import { formatJianpuScore } from './jianpuFormatter';

let wasmConfigured = false;
let cachedBasicPitchModelPromise: Promise<tf.GraphModel> | null = null;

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

function getBasicPitchModel(): Promise<tf.GraphModel> {
  if (!cachedBasicPitchModelPromise) {
    const modelPath = resolveNodeModuleFile(path.join('@spotify', 'basic-pitch', 'model', 'model.json'));
    cachedBasicPitchModelPromise = loadLocalGraphModel(modelPath).catch((err) => {
      cachedBasicPitchModelPromise = null;
      throw err;
    });
  }
  return cachedBasicPitchModelPromise;
}

export async function generateNMN(
  f32leRawPath: string,
  progressCallback: (percent: number, message: string) => void
): Promise<string> {
  try {
    progressCallback(10, 'Initializing Basic Pitch ML...');

    await initTfBackend();
    const modelPromise = getBasicPitchModel();
    const basicPitch = new BasicPitch(modelPromise);

    progressCallback(25, 'Loading vocal audio...');

    const buffer = await fs.readFile(f32leRawPath);
    const float32Samples = bufferToFloat32Array(buffer);

    progressCallback(30, 'Transcribing vocal melody...');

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
        progressCallback(30 + Math.floor(p * 60), `Transcribing vocal melody... ${Math.floor(p * 100)}%`);
      }
    );

    progressCallback(95, 'Formatting Jianpu score...');

    const notes = outputToNotesPoly(frames, onsets, 0.5, 0.3, 11);
    const notesWithBends = addPitchBendsToNoteEvents(contours, notes);
    const timedNotes = noteFramesToTime(notesWithBends);

    return formatJianpuScore(timedNotes);
  } catch (error: any) {
    console.error('NMN Generation Error:', error);
    throw new Error(`Numbered Musical Notation generation failed: ${error.message}`);
  }
}
