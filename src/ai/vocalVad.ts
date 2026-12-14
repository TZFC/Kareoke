export interface VocalSegment {
  startSec: number;
  endSec: number;
  samples: Float32Array;
}

export interface LrcEntry {
  time: number;
  endTime?: number;
  text: string;
}

const FRAME_MS = 20;
const MIN_SPEECH_MS = 300;
const MIN_SILENCE_MS = 550;
const PAD_BEFORE_MS = 150;
const PAD_AFTER_MS = 200;
const MAX_SEGMENT_SEC = 22;
const MIN_SPLIT_SEC = 8;

const HALLUCINATION_PATTERNS: RegExp[] = [
  /^\[.*\]$/,
  /^\(.*\)$/,
  /^[♪♫♬🎵🎶\s.,!?~-]+$/,
  /thank\s+you\s+(very\s+much\s+)?for\s+watching/i,
  /thanks\s+for\s+watching/i,
  /subscribe\s+to\s+(my|our|the)\s+channel/i,
  /subtitles?\s+by/i,
  /amara\.org/i,
  /请不吝点赞|订阅|转发|打赏|明镜与点点/,
  /字幕(由|提供|制作)/,
  /谢谢(观看|大家|收看)/,
  /感謝(觀看|收看)/,
  /ご視聴ありがとう/
];

function rmsToDb(rms: number): number {
  return 20 * Math.log10(Math.max(rms, 1e-7));
}

/**
 * Segments a 16kHz mono vocal stem into active singing phrases using adaptive energy VAD,
 * skipping silent instrumental intros/solos/outros and capping segment length under Whisper's 30s window.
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

  // Adaptive noise floor from the 15th percentile of frame energies
  const sorted = Float32Array.from(frameDb).sort();
  const noiseFloorDb = Math.max(-55, Math.min(-28, sorted[Math.floor(frameCount * 0.15)]));
  const peakDb = sorted[Math.floor(frameCount * 0.98)];

  // If the entire vocal stem is virtually silent, bail out early
  if (peakDb < -48) return [];

  const onsetDb = Math.max(-40, Math.min(peakDb - 8, noiseFloorDb + 12));
  const sustainDb = Math.max(-46, onsetDb - 6);

  // Hysteresis speech detection per frame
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

  // Bridge short silence gaps inside sung phrases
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

  // Extract contiguous intervals and drop short noise blips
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

  // Split long continuous vocal intervals at their quietest energy valley so every slice stays <= MAX_SEGMENT_SEC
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
        // 5-frame local average to pick a real breath valley instead of a single dip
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

  // Apply non-overlapping padding and slice Float32Array views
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

    segments.push({
      startSec: startSample / sampleRate,
      endSec: endSample / sampleRate,
      samples: samples.subarray(startSample, endSample)
    });
  }

  return segments;
}

export function formatTimeLRC(seconds: number): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return '[00:00.00]';
  const clamped = Math.max(0, seconds);
  const totalCentiseconds = Math.round(clamped * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const remCs = totalCentiseconds % 6000;
  const secs = Math.floor(remCs / 100);
  const cs = remCs % 100;
  return `[${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${cs
    .toString()
    .padStart(2, '0')}]`;
}

function isRepetitiveHallucination(text: string): boolean {
  const normalized = text.trim();
  if (normalized.length < 8) return false;
  // Detect short substring repeated 4+ times consecutively (classic Whisper loop)
  return /(.{2,16}?)(?:\s*\1){3,}/i.test(normalized);
}

export function sanitizeLyricLine(rawText: string): string {
  let cleaned = rawText
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[♪♫♬🎵🎶]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  for (const pattern of HALLUCINATION_PATTERNS) {
    if (pattern.test(cleaned)) return '';
  }
  if (isRepetitiveHallucination(cleaned)) return '';
  return cleaned;
}

export function formatEntriesToLrc(entries: LrcEntry[]): string {
  const cleaned: LrcEntry[] = [];
  for (const entry of entries) {
    const text = sanitizeLyricLine(entry.text);
    if (!text) continue;
    cleaned.push({
      time: Math.max(0, entry.time),
      endTime: entry.endTime !== undefined ? Math.max(entry.time + 0.5, entry.endTime) : undefined,
      text
    });
  }

  cleaned.sort((a, b) => a.time - b.time);

  // Deduplicate adjacent identical lines within 1.5s
  const deduped: LrcEntry[] = [];
  for (const item of cleaned) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === item.text && Math.abs(item.time - prev.time) < 1.5) {
      continue;
    }
    deduped.push(item);
  }

  const lines: string[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const item = deduped[i];
    lines.push(`${formatTimeLRC(item.time)}${item.text}`);
    // Emit an explicit blank end-marker when there is a >= 3s instrumental gap before the next phrase
    // so karaoke players can display the countdown bar cleanly
    const next = deduped[i + 1];
    if (item.endTime !== undefined && (!next || next.time - item.endTime >= 3.0)) {
      lines.push(`${formatTimeLRC(item.endTime)}`);
    }
  }

  return lines.join('\n') + (lines.length ? '\n' : '');
}
