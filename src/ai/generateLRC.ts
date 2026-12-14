import * as fs from 'fs/promises';
import * as path from 'path';
import { resolveNodeModuleFile } from './esmLoader';
import { VocalSegment, segmentVocalStem } from './vocalVad';
import { LrcEntry, formatEntriesToLrc } from './lrcPostProcess';

export type WhisperModelId =
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-small'
  | 'onnx-community/whisper-large-v3-turbo';

export type LrcLanguage = 'auto' | 'zh' | 'en' | 'ja' | 'ko';

export interface GenerateLrcOptions {
  model?: WhisperModelId | string;
  language?: LrcLanguage | string;
  cacheDir?: string;
  progressStart?: number;
  progressEnd?: number;
}

export const DEFAULT_WHISPER_MODEL: WhisperModelId = 'onnx-community/whisper-small';
const NO_SPEECH_PROB_THRESHOLD = 0.55;

function normalizeModelId(rawModel?: string): WhisperModelId {
  if (
    rawModel === 'onnx-community/whisper-tiny' ||
    rawModel === 'onnx-community/whisper-base' ||
    rawModel === 'onnx-community/whisper-small' ||
    rawModel === 'onnx-community/whisper-large-v3-turbo'
  ) {
    return rawModel;
  }
  return DEFAULT_WHISPER_MODEL;
}

function getModelDtype(modelId: WhisperModelId): any {
  // whisper-large-v3-turbo uses q4 decoder + q8 encoder for fast CPU inference at ~500MB
  if (modelId === 'onnx-community/whisper-large-v3-turbo') {
    return { encoder_model: 'q8', decoder_model_merged: 'q4' };
  }
  return 'q8';
}

interface CachedWhisperBundle {
  modelId: WhisperModelId;
  transcriber: any;
  Tensor: any;
}

let cachedBundlePromise: Promise<CachedWhisperBundle> | null = null;
let cachedBundleModelId: string | null = null;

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

async function getWhisperBundle(
  modelId: WhisperModelId,
  cacheDir: string | undefined,
  onModelProgress: (percent: number, message: string) => void
): Promise<CachedWhisperBundle> {
  if (cachedBundlePromise && cachedBundleModelId === modelId) {
    return cachedBundlePromise;
  }

  // Load the CommonJS Node bundle (avoids ES2025 `with { type: 'json' }` syntax in .mjs that breaks Electron 28 / Node 18)
  const transformersPath = resolveNodeModuleFile('@huggingface/transformers/dist/transformers.node.cjs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { pipeline, env, Tensor } = require(transformersPath);
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = false;
  env.useFSCache = true;
  const resolvedCacheDir =
    cacheDir || (process.env.PEACHY_USER_DATA ? path.join(process.env.PEACHY_USER_DATA, 'models') : undefined);
  if (resolvedCacheDir) {
    env.cacheDir = resolvedCacheDir;
  }

  cachedBundleModelId = modelId;
  let lastReportedPct = -1;
  const createdPromise: Promise<CachedWhisperBundle> = pipeline('automatic-speech-recognition', modelId, {
    dtype: getModelDtype(modelId),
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
  })
    .then((transcriber: any) => ({ modelId, transcriber, Tensor }))
    .catch((err: any) => {
      cachedBundleModelId = null;
      cachedBundlePromise = null;
      throw err;
    });

  cachedBundlePromise = createdPromise;
  return createdPromise;
}

interface SegmentProbeResult {
  noSpeechProb: number;
  detectedLang: string;
  inputFeatures?: any;
  encoderOutputs?: any;
}

/**
 * Runs a single-step decoder probe on a vocal segment to extract:
 * 1. Whisper's native `<|nocaptions|>` (`no_speech_prob`) probability,
 * 2. Top predicted language token, and
 * 3. Reusable `encoderOutputs` so transcription skips running the heavy Whisper encoder a second time.
 */
async function probeSegmentSpeechAndLang(
  bundle: CachedWhisperBundle,
  audio: Float32Array
): Promise<SegmentProbeResult> {
  try {
    const { transcriber, Tensor } = bundle;
    const genCfg = transcriber.model?.generation_config;
    if (!genCfg || !transcriber.processor || !transcriber.model?.forward) {
      return { noSpeechProb: 0, detectedLang: 'en' };
    }

    const startId = genCfg.decoder_start_token_id;
    const noSpeechId =
      typeof genCfg.no_timestamps_token_id === 'number' ? genCfg.no_timestamps_token_id - 1 : -1;
    const decIn = new Tensor('int64', BigInt64Array.from([BigInt(startId)]), [1, 1]);
    const inputs = await transcriber.processor(audio);
    const out = await transcriber.model.forward({
      input_features: inputs.input_features,
      decoder_input_ids: decIn
    });

    const data: Float32Array = out.logits.data;
    const vocabSize: number = out.logits.dims[2] ?? data.length;
    let maxLogit = -Infinity;
    for (let i = 0; i < vocabSize; i++) {
      if (data[i] > maxLogit) maxLogit = data[i];
    }
    let sumExp = 0;
    for (let i = 0; i < vocabSize; i++) {
      sumExp += Math.exp(data[i] - maxLogit);
    }

    const noSpeechProb =
      noSpeechId >= 0 && noSpeechId < vocabSize
        ? Math.exp(data[noSpeechId] - maxLogit) / sumExp
        : 0;

    let detectedLang = 'en';
    let bestLangLogit = -Infinity;
    for (const [token, id] of Object.entries(genCfg.lang_to_id || {}) as Array<[string, number]>) {
      if (id < vocabSize && data[id] > bestLangLogit) {
        bestLangLogit = data[id];
        detectedLang = token.replace(/^<\||\|>$/g, '');
      }
    }

    return {
      noSpeechProb,
      detectedLang,
      inputFeatures: inputs.input_features,
      encoderOutputs: out.encoder_outputs
    };
  } catch {
    return { noSpeechProb: 0, detectedLang: 'en' };
  }
}

async function detectSongLanguage(
  bundle: CachedWhisperBundle,
  segments: VocalSegment[],
  probeCache: Map<VocalSegment, SegmentProbeResult>
): Promise<string> {
  // Sample up to 3 most articulated vocal segments and cache their probes + encoder outputs
  const ranked = [...segments]
    .sort((a, b) => {
      const durScoreA = Math.min(8, a.endSec - a.startSec) * (1 + a.articulationScore);
      const durScoreB = Math.min(8, b.endSec - b.startSec) * (1 + b.articulationScore);
      return durScoreB - durScoreA;
    })
    .slice(0, 3);

  const votes = new Map<string, number>();
  for (const seg of ranked) {
    const probe = await probeSegmentSpeechAndLang(bundle, Float32Array.from(seg.samples));
    probeCache.set(seg, probe);
    if (probe.noSpeechProb < 0.7) {
      votes.set(probe.detectedLang, (votes.get(probe.detectedLang) || 0) + 1);
    }
  }

  let bestLang = 'en';
  let bestVotes = 0;
  for (const [lang, count] of votes.entries()) {
    if (count > bestVotes) {
      bestVotes = count;
      bestLang = lang;
    }
  }
  return bestLang;
}

async function transcribeWithCachedEncoder(
  bundle: CachedWhisperBundle,
  segmentAudio: Float32Array,
  probe: SegmentProbeResult,
  language: string
): Promise<any> {
  const { transcriber } = bundle;
  const genOptions = {
    language,
    task: 'transcribe',
    return_timestamps: true,
    condition_on_previous_text: false,
    no_repeat_ngram_size: 4,
    repetition_penalty: 1.1
  };

  // Fast path: reuse encoder_outputs already computed during the <|nocaptions|> probe (skips 2nd encoder pass)
  if (
    probe.inputFeatures &&
    probe.encoderOutputs &&
    typeof transcriber.model?.generate === 'function' &&
    typeof transcriber.tokenizer?._decode_asr === 'function'
  ) {
    try {
      const feConfig = transcriber.processor.feature_extractor.config;
      const samplingRate = feConfig.sampling_rate || 16000;
      const hopLength = feConfig.hop_length || 160;
      const timePrecision = feConfig.chunk_length / transcriber.model.config.max_source_positions;

      const data = await transcriber.model.generate({
        inputs: probe.inputFeatures,
        encoder_outputs: probe.encoderOutputs,
        num_frames: Math.floor(segmentAudio.length / hopLength),
        ...genOptions
      });
      const tokens = data[0].tolist();
      const [fullText, optional] = transcriber.tokenizer._decode_asr(
        [{ tokens, stride: [segmentAudio.length / samplingRate, 0, 0], is_last: true }],
        { time_precision: timePrecision, return_timestamps: true, force_full_sequences: false }
      );
      return { text: fullText, ...optional };
    } catch {
      // Fall back to standard pipeline call if internal API differs
    }
  }

  return transcriber(segmentAudio, genOptions);
}

/**
 * Generates synchronized LRC lyrics from a 16kHz mono float32 vocal stem PCM file.
 */
export async function generateLRC(
  f32le16kPath: string,
  progressCallback: (percent: number, message: string) => void,
  options: GenerateLrcOptions = {}
): Promise<string> {
  const modelId = normalizeModelId(options.model);
  const requestedLanguage = options.language || 'auto';
  const progressStart = options.progressStart ?? 73;
  const progressEnd = options.progressEnd ?? 94;
  const span = Math.max(1, progressEnd - progressStart);

  try {
    progressCallback(progressStart, `Loading Whisper AI model (${modelId.split('/').pop()})...`);

    const bundle = await getWhisperBundle(modelId, options.cacheDir, (modelPct, msg) => {
      const mapped = progressStart + Math.floor((modelPct / 100) * Math.max(1, span * 0.25));
      progressCallback(mapped, msg);
    });

    progressCallback(progressStart + Math.floor(span * 0.25), 'Filtering vocals & humming (VAD)...');

    const rawBuffer = await fs.readFile(f32le16kPath);
    const audioSamples = normalizePeakGain(bufferToFloat32Array(rawBuffer));

    const segments = segmentVocalStem(audioSamples, 16000);
    if (segments.length === 0) {
      return '';
    }

    const probeCache = new Map<VocalSegment, SegmentProbeResult>();
    const activeLanguage =
      requestedLanguage && requestedLanguage !== 'auto'
        ? requestedLanguage
        : await detectSongLanguage(bundle, segments, probeCache);

    const entries: LrcEntry[] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const segPct = progressStart + Math.floor(span * (0.28 + (i / segments.length) * 0.68));
      progressCallback(segPct, `Transcribing vocal phrase ${i + 1}/${segments.length}...`);

      const segmentAudio = Float32Array.from(seg.samples);

      // Reuse cached probe (and its encoder_outputs) from language detection when available
      const probe = probeCache.get(seg) ?? (await probeSegmentSpeechAndLang(bundle, segmentAudio));
      probeCache.delete(seg);
      if (probe.noSpeechProb >= NO_SPEECH_PROB_THRESHOLD) {
        continue;
      }

      const output = await transcribeWithCachedEncoder(bundle, segmentAudio, probe, activeLanguage);

      if (output && Array.isArray(output.chunks) && output.chunks.length > 0) {
        for (const chunk of output.chunks) {
          const text = typeof chunk.text === 'string' ? chunk.text.trim() : '';
          if (!text) continue;
          const relStart = typeof chunk.timestamp?.[0] === 'number' ? chunk.timestamp[0] : 0;
          const relEnd = typeof chunk.timestamp?.[1] === 'number' ? chunk.timestamp[1] : null;
          const absStart = Math.min(seg.endSec, Math.max(seg.startSec, seg.startSec + relStart));
          const absEnd =
            relEnd !== null
              ? Math.min(seg.endSec, Math.max(absStart + 0.5, seg.startSec + relEnd))
              : seg.endSec;
          entries.push({ time: absStart, endTime: absEnd, text });
        }
      } else if (output && typeof output.text === 'string' && output.text.trim()) {
        entries.push({ time: seg.startSec, endTime: seg.endSec, text: output.text.trim() });
      }
    }

    progressCallback(progressEnd, 'Trimming & formatting LRC...');
    return formatEntriesToLrc(entries);
  } catch (error: any) {
    console.error('LRC Generation Error:', error);
    throw new Error(`LRC generation failed: ${error.message}`);
  }
}
