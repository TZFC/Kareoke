import * as zlib from 'zlib';

export interface LrcEntry {
  time: number;
  endTime?: number;
  text: string;
}

const HALLUCINATION_PATTERNS: RegExp[] = [
  /^\[.*\]$/,
  /^\(.*\)$/,
  /^（.*）$/,
  /^[♪♫♬🎵🎶\s.,!?~'"`\-–—…]+$/,
  /^(BELL|MUSIC|APPLAUSE|LAUGHTER|CHEERING|SILENCE|SINGING|HUMMING|SIGH|BREATH)[.!]*$/,
  /thank\s+you\s+(very\s+much\s+)?for\s+watching/i,
  /thanks\s+for\s+watching/i,
  /subscribe\s+to\s+(my|our|the)\s+channel/i,
  /like\s+and\s+subscribe/i,
  /subtitles?\s+(by|provided|created)/i,
  /amara\.org/i,
  /mbc\s*뉴스/i,
  /구독과\s*좋아요|시청해\s*주셔서\s*감사/,
  /请不吝点赞|订阅|转发|打赏|明镜与点点|优优独播剧场/,
  /字幕(由|提供|制作|组|：|:)/,
  /(作词|作曲|词曲|编曲|演唱|监制)\s*[:：]/,
  /谢谢(观看|大家|收看)|感謝(觀看|收看)/,
  /ご視聴ありがとう|チャンネル登録/
];

// Non-lexical humming / vocalization-only lines (e.g. "hmm", "ooh ooh", "la la la", "嗯嗯", "啊啊")
const PURE_VOCALIZATION_REGEX =
  /^(?:(?:h+m+|m+h*|u+h+|o+h+|a+h+|e+h+|w+o+a+h+|y+e+a+h*|l+a+|n+a+|d+a+|b+a+|d+o+|o+o+h+|嗯+|哦+|啊+|哼+|呜+|啦+|呵+|哈+|嘿+|哎+|唉+|喂+)[\s,，.。!！?？~～-]*)+$/i;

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

export function computeCompressionRatio(text: string): number {
  const buf = Buffer.from(text, 'utf-8');
  if (buf.length < 16) return 1.0;
  const compressed = zlib.gzipSync(buf);
  return buf.length / Math.max(1, compressed.length);
}

function isRepetitiveHallucination(text: string): boolean {
  const normalized = text.trim();
  if (normalized.length < 8) return false;
  if (/(.{2,18}?)(?:[\s,，、]*\1){3,}/i.test(normalized)) return true;
  // OpenAI Whisper standard threshold: gzip compression ratio > 2.4 indicates looping/hallucination
  if (computeCompressionRatio(normalized) > 2.4) return true;
  return false;
}

function exceedsImplausibleRate(text: string, durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec < 0.8) return false;
  const cjkCount = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const nonCjk = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').trim();
  const wordCount = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;

  const cjkPerSec = cjkCount / durationSec;
  const wordsPerSec = wordCount / durationSec;
  if (cjkPerSec > 11 || wordsPerSec > 6.5) return true;

  // Reject a single stray character/letter hallucinated over a long >= 3s vocal hum
  const alnumLen = text.replace(/[\s.,!?，。！？~'"`\-–—…]/g, '').length;
  if (durationSec >= 3.0 && alnumLen <= 1) return true;

  return false;
}

export function sanitizeLyricLine(rawText: string, durationSec?: number): string {
  const cleaned = rawText
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[♪♫♬🎵🎶]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  for (const pattern of HALLUCINATION_PATTERNS) {
    if (pattern.test(cleaned)) return '';
  }
  if (PURE_VOCALIZATION_REGEX.test(cleaned)) return '';
  if (isRepetitiveHallucination(cleaned)) return '';
  if (durationSec !== undefined && exceedsImplausibleRate(cleaned, durationSec)) return '';
  return cleaned;
}

type ScriptFamily = 'latin' | 'cjk' | 'kana' | 'hangul' | 'cyrillic' | 'arabic' | 'other';

function detectLineScript(text: string): ScriptFamily {
  const counts: Record<ScriptFamily, number> = {
    latin: (text.match(/[A-Za-z]/g) || []).length,
    cjk: (text.match(/[\u3400-\u9fff]/g) || []).length,
    kana: (text.match(/[\u3040-\u30ff]/g) || []).length,
    hangul: (text.match(/[\uac00-\ud7af]/g) || []).length,
    cyrillic: (text.match(/[\u0400-\u04ff]/g) || []).length,
    arabic: (text.match(/[\u0600-\u06ff]/g) || []).length,
    other: 0
  };
  let best: ScriptFamily = 'other';
  let bestCount = 0;
  for (const [script, count] of Object.entries(counts) as Array<[ScriptFamily, number]>) {
    if (count > bestCount) {
      bestCount = count;
      best = script;
    }
  }
  return best;
}

function isCompatibleScript(lineScript: ScriptFamily, dominant: ScriptFamily): boolean {
  if (lineScript === dominant || lineScript === 'other') return true;
  // Allow common bilingual pop pairings (English phrases inside CJK/Japanese/Korean songs, Kanji+Kana)
  if (lineScript === 'latin' && (dominant === 'cjk' || dominant === 'kana' || dominant === 'hangul')) return true;
  if ((lineScript === 'cjk' && dominant === 'kana') || (lineScript === 'kana' && dominant === 'cjk')) return true;
  return false;
}

function filterOutlierScripts(entries: LrcEntry[]): LrcEntry[] {
  if (entries.length < 4) return entries;
  const freq = new Map<ScriptFamily, number>();
  for (const item of entries) {
    const s = detectLineScript(item.text);
    if (s !== 'other') freq.set(s, (freq.get(s) || 0) + 1);
  }
  let dominant: ScriptFamily = 'other';
  let dominantCount = 0;
  for (const [s, c] of freq.entries()) {
    if (c > dominantCount) {
      dominantCount = c;
      dominant = s;
    }
  }
  if (dominant === 'other' || dominantCount / entries.length < 0.72) {
    return entries;
  }
  return entries.filter((item) => isCompatibleScript(detectLineScript(item.text), dominant));
}

export function formatEntriesToLrc(entries: LrcEntry[]): string {
  const cleaned: LrcEntry[] = [];
  for (const entry of entries) {
    const dur = entry.endTime !== undefined ? Math.max(0.1, entry.endTime - entry.time) : undefined;
    const text = sanitizeLyricLine(entry.text, dur);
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
    if (prev && prev.text.toLowerCase() === item.text.toLowerCase() && Math.abs(item.time - prev.time) < 1.5) {
      continue;
    }
    deduped.push(item);
  }

  const consistent = filterOutlierScripts(deduped);

  const lines: string[] = [];
  for (let i = 0; i < consistent.length; i++) {
    const item = consistent[i];
    lines.push(`${formatTimeLRC(item.time)}${item.text}`);
    // Emit an explicit blank end-marker before >= 3s pauses so the karaoke countdown bar cues the next line
    const next = consistent[i + 1];
    if (item.endTime !== undefined && (!next || next.time - item.endTime >= 3.0)) {
      lines.push(`${formatTimeLRC(item.endTime)}`);
    }
  }

  return lines.join('\n') + (lines.length ? '\n' : '');
}
