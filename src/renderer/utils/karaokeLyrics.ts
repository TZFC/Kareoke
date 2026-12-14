import { Lrc } from 'lrc-kit';

export interface KaraokeToken {
  text: string;
  startFrac: number;
  endFrac: number;
}

export interface KaraokeLine {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
  tokens: KaraokeToken[];
}

export interface KaraokeCountdown {
  active: boolean;
  remainingSec: number;
  totalSec: number;
  ratio: number; // 1 -> 0 as remainingSec approaches 0
}

export interface KaraokeRenderState {
  primaryIndex: number;
  isSinging: boolean;
  lineProgress: number; // 0..1
  countdown: KaraokeCountdown | null;
}

const LONG_PAUSE_THRESHOLD_SEC = 3.0;
const AUTO_GAP_CAP_SEC = 12.0;

// Splits CJK into individual characters, Latin/numbers into words, and preserves spaces
const TOKEN_REGEX = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]|[^\s\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+|\s+/g;

export function tokenizeKaraokeLine(text: string): KaraokeToken[] {
  const rawTokens = text.match(TOKEN_REGEX) || [text];
  const weights = rawTokens.map((tok) => (/^\s+$/.test(tok) ? 0.35 : Math.max(1, tok.length)));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  let cursor = 0;
  return rawTokens.map((tok, idx) => {
    const startFrac = cursor / totalWeight;
    cursor += weights[idx];
    const endFrac = cursor / totalWeight;
    return { text: tok, startFrac, endFrac };
  });
}

function estimateSungDuration(text: string): number {
  const cjkCount = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const nonCjkText = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').trim();
  const wordCount = nonCjkText ? nonCjkText.split(/\s+/).length : 0;
  const est = cjkCount * 0.45 + wordCount * 0.65;
  return Math.max(4.5, Math.min(10.0, est || 5.0));
}

/**
 * Parses standard LRC text into KaraokeLines with startTime, endTime, and uniform-speed tokens.
 * Blank timestamp lines (e.g. `[01:10.00]`) serve as explicit end markers for the preceding line.
 */
export function parseKaraokeLines(lrcText: string, songDuration = 0): KaraokeLine[] {
  if (!lrcText || !lrcText.trim()) return [];
  try {
    const parsed = Lrc.parse(lrcText);
    const raw = [...parsed.lyrics].sort((a, b) => a.timestamp - b.timestamp);

    const items: Array<{ startTime: number; explicitEnd?: number; text: string }> = [];
    for (const entry of raw) {
      const trimmed = (entry.content || '').trim();
      if (!trimmed) {
        // Explicit end marker for the previous lyric line
        const prev = items[items.length - 1];
        if (prev && prev.explicitEnd === undefined && entry.timestamp > prev.startTime) {
          prev.explicitEnd = entry.timestamp;
        }
        continue;
      }
      items.push({ startTime: Math.max(0, entry.timestamp), text: trimmed });
    }

    return items.map((item, idx) => {
      const next = items[idx + 1];
      let endTime: number;

      if (item.explicitEnd !== undefined) {
        endTime = next ? Math.min(item.explicitEnd, next.startTime) : item.explicitEnd;
      } else if (next) {
        const gap = next.startTime - item.startTime;
        if (gap <= AUTO_GAP_CAP_SEC) {
          endTime = next.startTime;
        } else {
          // Long instrumental interlude between two lines: cap singing duration so countdown cues next entrance
          const est = estimateSungDuration(item.text);
          endTime = Math.min(next.startTime - LONG_PAUSE_THRESHOLD_SEC, item.startTime + est);
        }
      } else {
        const est = Math.max(5.0, Math.min(12.0, estimateSungDuration(item.text)));
        endTime =
          songDuration > item.startTime
            ? Math.min(songDuration, item.startTime + est)
            : item.startTime + est;
      }

      if (endTime <= item.startTime + 0.1) {
        endTime = item.startTime + 0.5;
      }

      return {
        index: idx,
        startTime: item.startTime,
        endTime,
        text: item.text,
        tokens: tokenizeKaraokeLine(item.text)
      };
    });
  } catch (err) {
    console.error('Failed to parse karaoke LRC:', err);
    return [];
  }
}

export function computeKaraokeState(
  lines: KaraokeLine[],
  currentTime: number,
  longPauseThresholdSec = LONG_PAUSE_THRESHOLD_SEC
): KaraokeRenderState {
  if (lines.length === 0) {
    return { primaryIndex: -1, isSinging: false, lineProgress: 0, countdown: null };
  }

  const first = lines[0];
  if (currentTime < first.startTime) {
    const remainingSec = first.startTime - currentTime;
    const countdown =
      first.startTime >= longPauseThresholdSec
        ? {
            active: true,
            remainingSec,
            totalSec: first.startTime,
            ratio: Math.max(0, Math.min(1, remainingSec / first.startTime))
          }
        : null;
    return { primaryIndex: 0, isSinging: false, lineProgress: 0, countdown };
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];

    if (currentTime >= line.startTime && currentTime < line.endTime) {
      const span = Math.max(0.05, line.endTime - line.startTime);
      const lineProgress = Math.max(0, Math.min(1, (currentTime - line.startTime) / span));
      return { primaryIndex: i, isSinging: true, lineProgress, countdown: null };
    }

    if (next && currentTime >= line.endTime && currentTime < next.startTime) {
      const pauseDuration = next.startTime - line.endTime;
      if (pauseDuration >= longPauseThresholdSec) {
        const remainingSec = next.startTime - currentTime;
        return {
          primaryIndex: i + 1,
          isSinging: false,
          lineProgress: 0,
          countdown: {
            active: true,
            remainingSec,
            totalSec: pauseDuration,
            ratio: Math.max(0, Math.min(1, remainingSec / pauseDuration))
          }
        };
      }
      // Short breath pause: keep finished line highlighted until next line starts
      return { primaryIndex: i, isSinging: true, lineProgress: 1, countdown: null };
    }
  }

  // Past the last line
  return {
    primaryIndex: lines.length - 1,
    isSinging: true,
    lineProgress: 1,
    countdown: null
  };
}
