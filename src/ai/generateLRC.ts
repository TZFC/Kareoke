import * as fs from 'fs/promises';
import * as path from 'path';
import { app } from 'electron';
import { importESMFromNodeModules } from './esmLoader';
import { LrcEntry, segmentVocalStem, formatEntriesToLrc } from './vocalVad';

export type WhisperModelId =
  | 'Xenova/whisper-tiny'
  | 'Xenova/whisper-base'
  | 'Xenova/whisper-small';

export type LrcLanguage = 'auto' | 'zh' | 'en' | 'ja' | 'ko';

export interface GenerateLrcOptions {
  model?: WhisperModelId | string;
  language?: LrcLanguage | string;
  progressStart?: number;
  progressEnd?: number;
}

const DEFAULT_WHISPER_MODEL: WhisperModelId = 'Xenova/whisper-base';

// Cache loaded Whisper pipeline across imports/regenerations so ONNX weights aren't reloaded every time
let cachedModelId: string | null = null;
let cachedTranscriberPromise: Promise<any> | null = null;

function bufferToFloat32Array(buffer: Buffer): Float32Array {
  const sampleCount = Math.floor(buffer.byteLength / 4);
  if (buffer.byteOffset % 4 === 0) {
    return new Float32Array(buffer.buffer, buffer.byteOffset, sampleCount);
  }
  const copy = new Uint8Array(sampleCount * 4);
  copy.set(buffer.subarray(0, sampleCount * 4));
  return new Float32Array(copy.buffer);
}

function normalizePeakGain(samples: Float32Array): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs < 1e-5 || maxAbs >= 0.5) return samples;
  const scale = 0.85 / maxAbs;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * scale));
  }
  return out;
}

async function getWhisperTranscriber(
  modelId: string,
  onModelProgress: (percent: number, message: string) => void
): Promise<any> {
  if (cachedTranscriberPromise && cachedModelId === modelId) {
    return cachedTranscriberPromise;
  }

  const { pipeline, env } = await importESMFromNodeModules('@xenova/transformers/src/transformers.js');
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = false;
  env.useFSCache = true;
  if (app && typeof app.getPath === 'function') {
    env.cacheDir = path.join(app.getPath('userData'), 'models');
  }

  cachedModelId = modelId;
  let lastReportedPct = -1;
  cachedTranscriberPromise = pipeline('automatic-speech-recognition', modelId, {
    quantized: true,
    progress_callback: (info: any) => {
      if (info.status === 'progress' || info.status === 'downloading') {
        const pct = typeof info.progress === 'number' ? Math.round(info.progress) : 0;
        if (pct !== lastReportedPct) {
          lastReportedPct = pct;
          onModelProgress(pct, `Downloading Whisper (${modelId.split('/').pop()})... ${pct}%`);
        }
      } else if (info.status === 'ready') {
        onModelProgress(100, 'Whisper model ready.');
      }
    }
  }).catch((err: any) => {
    cachedModelId = null;
    cachedTranscriberPromise = null;
    throw err;
  });

  return cachedTranscriberPromise;
}

/**
 * Generates synchronized LRC lyrics from a 16kHz mono float32 vocal stem PCM file.
 * Uses adaptive energy VAD to isolate active singing phrases, runs quantized Whisper
 * per vocal phrase to avoid instrumental hallucinations, and maps timestamps cleanly.
 */
export async function generateLRC(
  f32le16kPath: string,
  progressCallback: (percent: number, message: string) => void,
  options: GenerateLrcOptions = {}
): Promise<string> {
  const modelId = options.model || DEFAULT_WHISPER_MODEL;
  const language = options.language || 'auto';
  const progressStart = options.progressStart ?? 92;
  const progressEnd = options.progressEnd ?? 96;
  const span = Math.max(1, progressEnd - progressStart);

  try {
    progressCallback(progressStart, `Loading Whisper AI model (${modelId.split('/').pop()})...`);

    const transcriber = await getWhisperTranscriber(modelId, (modelPct, msg) => {
      const mapped = progressStart + Math.floor((modelPct / 100) * Math.max(1, span * 0.25));
      progressCallback(mapped, msg);
    });

    progressCallback(progressStart + Math.floor(span * 0.25), 'Analyzing vocal phrases (VAD)...');

    const rawBuffer = await fs.readFile(f32le16kPath);
    const rawSamples = bufferToFloat32Array(rawBuffer);
    const audioSamples = normalizePeakGain(rawSamples);

    const segments = segmentVocalStem(audioSamples, 16000);
    if (segments.length === 0) {
      return '';
    }

    const entries: LrcEntry[] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const segPct = progressStart + Math.floor(span * (0.25 + (i / segments.length) * 0.7));
      progressCallback(segPct, `Transcribing vocal phrase ${i + 1}/${segments.length}...`);

      // Always create a fresh options object per call: @xenova/transformers mutates options.forced_decoder_ids in place!
      // Only pass `task: 'transcribe'` when an explicit language is selected; passing `task` without `language`
      // corrupts Whisper's forced_decoder_ids in @xenova/transformers v2.
      const decodeOpts: Record<string, any> = {
        return_timestamps: true,
        no_repeat_ngram_size: 4
      };
      if (language && language !== 'auto') {
        decodeOpts.language = language;
        decodeOpts.task = 'transcribe';
      }

      const segmentAudio = Float32Array.from(seg.samples);
      const output = await transcriber(segmentAudio, decodeOpts);

      if (output && Array.isArray(output.chunks) && output.chunks.length > 0) {
        for (const chunk of output.chunks) {
          const text = typeof chunk.text === 'string' ? chunk.text.trim() : '';
          if (!text) continue;
          const relStart = typeof chunk.timestamp?.[0] === 'number' ? chunk.timestamp[0] : 0;
          const relEnd = typeof chunk.timestamp?.[1] === 'number' ? chunk.timestamp[1] : null;
          const absStart = Math.min(seg.endSec, Math.max(seg.startSec, seg.startSec + relStart));
          const absEnd = relEnd !== null
            ? Math.min(seg.endSec, Math.max(absStart + 0.5, seg.startSec + relEnd))
            : seg.endSec;
          entries.push({ time: absStart, endTime: absEnd, text });
        }
      } else if (output && typeof output.text === 'string' && output.text.trim()) {
        entries.push({ time: seg.startSec, endTime: seg.endSec, text: output.text.trim() });
      }
    }

    progressCallback(progressEnd, 'Formatting LRC...');
    return formatEntriesToLrc(entries);
  } catch (error: any) {
    console.error('LRC Generation Error:', error);
    throw new Error(`LRC generation failed: ${error.message}`);
  }
}
