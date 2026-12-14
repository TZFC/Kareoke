export type { LrcEntry } from './lrcPostProcess';
export { formatTimeLRC, sanitizeLyricLine, formatEntriesToLrc } from './lrcPostProcess';

export interface VocalSegment {
  startSec: number;
  endSec: number;
  samples: Float32Array;
  articulationScore: number;
}

export interface ArticulationMetrics {
  hfEnergyRatio: number;
  p95Zcr: number;
  rmsModulationDb: number;
  isLikelyHumming: boolean;
}

const FRAME_MS = 20;
const MIN_SPEECH_MS = 320;
const MIN_SILENCE_MS = 550;
const PAD_BEFORE_MS = 150;
const PAD_AFTER_MS = 200;
const MAX_SEGMENT_SEC = 22;
const MIN_SPLIT_SEC = 8;

function rmsToDb(rms: number): number {
  return 20 * Math.log10(Math.max(rms, 1e-7));
}

/**
 * Distinguishes articulated singing/speech (consonants, fricatives, syllable transients)
 * from closed-mouth humming or sustained vowel drones ("mmm", "ooh", "aah").
 */
export function analyzeVocalArticulation(samples: Float32Array, sampleRate = 16000): ArticulationMetrics {
  if (samples.length < 320) {
    return { hfEnergyRatio: 0, p95Zcr: 0, rmsModulationDb: 0, isLikelyHumming: true };
  }

  // 1. High-frequency energy ratio via 1st-order difference (pre-emphasis proxy for mean squared frequency)
  let totalEnergy = 0;
  let diffEnergy = 0;
  for (let i = 1; i < samples.length; i++) {
    const s = samples[i];
    const d = s - samples[i - 1];
    totalEnergy += s * s;
    diffEnergy += d * d;
  }
  const hfEnergyRatio = totalEnergy > 1e-10 ? diffEnergy / totalEnergy : 0;

  // 2. Frame-level ZCR (detects unvoiced consonant/fricative bursts) & RMS modulation (syllable rhythm)
  const frameSize = Math.floor((sampleRate * FRAME_MS) / 1000);
  const frameCount = Math.floor(samples.length / frameSize);
  const zcrs: number[] = [];
  const activeDbs: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    const base = f * frameSize;
    let sumSq = 0;
    let crossings = 0;
    let prev = samples[base];
    for (let i = 1; i < frameSize; i++) {
      const cur = samples[base + i];
      sumSq += cur * cur;
      if ((cur >= 0 && prev < 0) || (cur < 0 && prev >= 0)) {
        crossings += 1;
      }
      prev = cur;
    }
    const db = rmsToDb(Math.sqrt(sumSq / frameSize));
    if (db > -44) {
      zcrs.push(crossings / frameSize);
      activeDbs.push(db);
    }
  }

  if (zcrs.length === 0) {
    return { hfEnergyRatio, p95Zcr: 0, rmsModulationDb: 0, isLikelyHumming: true };
  }

  zcrs.sort((a, b) => a - b);
  const p95Zcr = zcrs[Math.min(zcrs.length - 1, Math.floor(zcrs.length * 0.95))];

  const meanDb = activeDbs.reduce((acc, v) => acc + v, 0) / activeDbs.length;
  const varianceDb = activeDbs.reduce((acc, v) => acc + (v - meanDb) * (v - meanDb), 0) / activeDbs.length;
  const rmsModulationDb = Math.sqrt(varianceDb);

  // Closed-mouth humming / pure vowel drones have very low HF energy (no sibilants/plosives)
  // AND very low upper-percentile ZCR (smooth quasi-sinusoidal wave)
  const isLikelyHumming =
    (hfEnergyRatio < 0.08 && p95Zcr < 0.095) ||
    (hfEnergyRatio < 0.045 && rmsModulationDb < 5.0);

  return { hfEnergyRatio, p95Zcr, rmsModulationDb, isLikelyHumming };
}

/**
 * Segments a 16kHz mono vocal stem into active lyric phrases using adaptive energy VAD,
 * filtering out silent instrumental breaks and pure humming/droning passages.
 */
export function segmentVocalStem(samples: Float32Array, sampleRate = 16000): VocalSegment[] {
  if (samples.length === 0) return [];

  const frameSize = Math.floor((sampleRate * FRAME_MS) / 1000);
  const frameCount = Math.floor(samples.length / frameSize);
  if (frameCount === 0) return [];

  const frameDb = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const base = f * frameSize;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[base + i];
      sumSq += v * v;
    }
    frameDb[f] = rmsToDb(Math.sqrt(sumSq / frameSize));
  }

  const sorted = Float32Array.from(frameDb).sort();
  const noiseFloorDb = Math.max(-55, Math.min(-28, sorted[Math.floor(frameCount * 0.15)]));
  const peakDb = sorted[Math.floor(frameCount * 0.98)];

  if (peakDb < -48) return [];

  const onsetDb = Math.max(-40, Math.min(peakDb - 8, noiseFloorDb + 12));
  const sustainDb = Math.max(-46, onsetDb - 6);

  const active = new Uint8Array(frameCount);
  let inSpeech = false;
  for (let f = 0; f < frameCount; f++) {
    if (!inSpeech && frameDb[f] >= onsetDb) {
      inSpeech = true;
    } else if (inSpeech && frameDb[f] < sustainDb) {
      inSpeech = false;
    }
    active[f] = inSpeech ? 1 : 0;
  }

  const minSilenceFrames = Math.ceil(MIN_SILENCE_MS / FRAME_MS);
  let silenceStart = -1;
  for (let f = 0; f < frameCount; f++) {
    if (active[f] === 0) {
      if (silenceStart === -1) silenceStart = f;
    } else {
      if (silenceStart !== -1 && silenceStart > 0 && f - silenceStart < minSilenceFrames) {
        active.fill(1, silenceStart, f);
      }
      silenceStart = -1;
    }
  }

  const minSpeechFrames = Math.ceil(MIN_SPEECH_MS / FRAME_MS);
  const rawIntervals: Array<{ startFrame: number; endFrame: number }> = [];
  let segStart = -1;
  for (let f = 0; f <= frameCount; f++) {
    const isSpeech = f < frameCount && active[f] === 1;
    if (isSpeech && segStart === -1) {
      segStart = f;
    } else if (!isSpeech && segStart !== -1) {
      if (f - segStart >= minSpeechFrames) {
        rawIntervals.push({ startFrame: segStart, endFrame: f });
      }
      segStart = -1;
    }
  }

  const maxFrames = Math.floor((MAX_SEGMENT_SEC * 1000) / FRAME_MS);
  const minSplitFrames = Math.floor((MIN_SPLIT_SEC * 1000) / FRAME_MS);
  const splitIntervals: Array<{ startFrame: number; endFrame: number }> = [];

  for (const interval of rawIntervals) {
    let curStart = interval.startFrame;
    while (interval.endFrame - curStart > maxFrames) {
      const searchStart = curStart + minSplitFrames;
      const searchEnd = Math.min(interval.endFrame - 1, curStart + maxFrames);
      let minVal = Infinity;
      let bestSplit = searchEnd;
      for (let f = searchStart; f <= searchEnd; f++) {
        let localSum = 0;
        let count = 0;
        for (let k = Math.max(curStart, f - 2); k <= Math.min(interval.endFrame - 1, f + 2); k++) {
          localSum += frameDb[k];
          count += 1;
        }
        const avg = localSum / count;
        if (avg < minVal) {
          minVal = avg;
          bestSplit = f;
        }
      }
      splitIntervals.push({ startFrame: curStart, endFrame: bestSplit });
      curStart = bestSplit;
    }
    if (interval.endFrame - curStart >= minSpeechFrames) {
      splitIntervals.push({ startFrame: curStart, endFrame: interval.endFrame });
    }
  }

  const padBeforeFrames = Math.floor(PAD_BEFORE_MS / FRAME_MS);
  const padAfterFrames = Math.floor(PAD_AFTER_MS / FRAME_MS);
  const segments: VocalSegment[] = [];

  for (let i = 0; i < splitIntervals.length; i++) {
    const prevEnd = i > 0 ? splitIntervals[i - 1].endFrame : 0;
    const nextStart = i + 1 < splitIntervals.length ? splitIntervals[i + 1].startFrame : frameCount;

    const paddedStart = Math.max(prevEnd, splitIntervals[i].startFrame - padBeforeFrames);
    const paddedEnd = Math.min(nextStart, splitIntervals[i].endFrame + padAfterFrames);

    const startSample = paddedStart * frameSize;
    const endSample = Math.min(samples.length, paddedEnd * frameSize);
    if (endSample <= startSample) continue;

    const slice = samples.subarray(startSample, endSample);
    const articulation = analyzeVocalArticulation(slice, sampleRate);
    if (articulation.isLikelyHumming) {
      continue;
    }

    segments.push({
      startSec: startSample / sampleRate,
      endSec: endSample / sampleRate,
      samples: slice,
      articulationScore: articulation.hfEnergyRatio + articulation.p95Zcr
    });
  }

  return segments;
}
