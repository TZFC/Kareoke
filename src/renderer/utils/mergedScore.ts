import { Lrc } from 'lrc-kit';

export interface MergedScoreBlock {
  id: string;
  startTime: number;
  endTime: number;
  timestampLabel: string;
  jianpuLines: string[];
  lyricLines: string[];
}

export interface ParsedMergedScore {
  header: string;
  blocks: MergedScoreBlock[];
}

function parseMmSs(ts: string): number {
  const m = /^\[(\d{1,3}):(\d{2}(?:\.\d+)?)\]$/.exec(ts.trim());
  if (!m) return 0;
  return parseInt(m[1], 10) * 60 + parseFloat(m[2]);
}

function formatMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `[${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}]`;
}

interface TimedTextItem {
  time: number;
  text: string;
}

function parseTimedJianpu(notesText: string): { header: string; items: TimedTextItem[]; untimed: string[] } {
  let header = '';
  const items: TimedTextItem[] = [];
  const untimed: string[] = [];

  for (const raw of (notesText || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    if (!header && /^1\s*=\s*[A-G][#b]?/i.test(line)) {
      header = line;
      continue;
    }

    const tsMatch = /^(\[\d{1,3}:\d{2}(?:\.\d+)?\])\s*(.+)$/.exec(line);
    if (tsMatch) {
      items.push({ time: parseMmSs(tsMatch[1]), text: tsMatch[2].trim() });
    } else {
      untimed.push(line);
    }
  }

  items.sort((a, b) => a.time - b.time);
  return { header, items, untimed };
}

function parseTimedLyrics(lrcText: string): TimedTextItem[] {
  if (!lrcText || !lrcText.trim()) return [];
  try {
    const parsed = Lrc.parse(lrcText);
    return parsed.lyrics
      .map((l) => ({ time: Math.max(0, l.timestamp), text: (l.content || '').trim() }))
      .filter((l) => l.text.length > 0)
      .sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

/**
 * Merges timestamped LRC lyrics and timestamped Jianpu score lines chronologically into aligned phrase blocks.
 * Each block renders Jianpu notation above its synchronized lyric line(s).
 */
export function buildMergedScore(
  lrcText: string,
  notesText: string,
  songDuration = 0
): ParsedMergedScore {
  const { header, items: jianpuItems, untimed } = parseTimedJianpu(notesText);
  const lyricItems = parseTimedLyrics(lrcText);

  if (jianpuItems.length === 0 && lyricItems.length === 0) {
    if (untimed.length === 0) return { header, blocks: [] };
    return {
      header,
      blocks: [
        {
          id: 'untimed-0',
          startTime: 0,
          endTime: songDuration || 9999,
          timestampLabel: '',
          jianpuLines: untimed,
          lyricLines: []
        }
      ]
    };
  }

  // Case 1: Only lyrics exist
  if (jianpuItems.length === 0) {
    const blocks: MergedScoreBlock[] = lyricItems.map((l, idx) => {
      const next = lyricItems[idx + 1];
      const endTime = next ? next.time : Math.max(l.time + 5, songDuration);
      return {
        id: `lrc-${idx}`,
        startTime: l.time,
        endTime,
        timestampLabel: formatMmSs(l.time),
        jianpuLines: [],
        lyricLines: [l.text]
      };
    });
    return { header, blocks };
  }

  // Case 2: Only Jianpu exists
  if (lyricItems.length === 0) {
    const blocks: MergedScoreBlock[] = jianpuItems.map((j, idx) => {
      const next = jianpuItems[idx + 1];
      const endTime = next ? next.time : Math.max(j.time + 6, songDuration);
      return {
        id: `jp-${idx}`,
        startTime: j.time,
        endTime,
        timestampLabel: formatMmSs(j.time),
        jianpuLines: [j.text],
        lyricLines: []
      };
    });
    return { header, blocks };
  }

  // Case 3: Both Jianpu & Lyrics exist — pair every lyric line with its matching Jianpu time window
  const blocks: MergedScoreBlock[] = jianpuItems.map((j, idx) => {
    const next = jianpuItems[idx + 1];
    const endTime = next ? next.time : Math.max(j.time + 6, songDuration);
    return {
      id: `jp-${idx}`,
      startTime: j.time,
      endTime,
      timestampLabel: formatMmSs(j.time),
      jianpuLines: [j.text],
      lyricLines: []
    };
  });

  const orphanBlocks: MergedScoreBlock[] = [];

  for (let i = 0; i < lyricItems.length; i++) {
    const lyr = lyricItems[i];
    // Find the Jianpu block whose window covers this lyric (allowing a 1.0s lead-in tolerance)
    let targetIdx = -1;
    for (let b = 0; b < blocks.length; b++) {
      const blk = blocks[b];
      const nextBlk = blocks[b + 1];
      const windowStart = b === 0 ? Math.max(0, blk.startTime - 1.2) : blk.startTime - 0.8;
      const windowEnd = nextBlk ? nextBlk.startTime - 0.8 : Math.max(blk.endTime + 2.0, blk.startTime + 8.0);
      if (lyr.time >= windowStart && lyr.time < windowEnd) {
        targetIdx = b;
        break;
      }
    }

    if (targetIdx >= 0) {
      blocks[targetIdx].lyricLines.push(lyr.text);
    } else {
      const nextLyr = lyricItems[i + 1];
      orphanBlocks.push({
        id: `orphan-lrc-${i}`,
        startTime: lyr.time,
        endTime: nextLyr ? nextLyr.time : Math.max(lyr.time + 5, songDuration),
        timestampLabel: formatMmSs(lyr.time),
        jianpuLines: [],
        lyricLines: [lyr.text]
      });
    }
  }

  const combined = [...blocks, ...orphanBlocks].sort((a, b) => a.startTime - b.startTime);
  return { header, blocks: combined };
}
