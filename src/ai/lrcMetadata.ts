import * as path from 'path';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import { app } from 'electron';
import ffmpeg from 'fluent-ffmpeg';

const LRC_TIMESTAMP_REGEX = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/;

export interface TraditionalLrcResult {
  lrc: string;
  source: 'sidecar' | 'embedded';
}

function normalizeLrcText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

function hasLrcTimestamps(text: string): boolean {
  return LRC_TIMESTAMP_REGEX.test(text);
}

/**
 * Checks for a sibling `<basename>.lrc` file right next to the imported audio file.
 */
export async function findSidecarLrc(audioFilePath: string): Promise<string | null> {
  const dir = path.dirname(audioFilePath);
  const baseName = path.basename(audioFilePath, path.extname(audioFilePath));
  const candidates = [
    path.join(dir, `${baseName}.lrc`),
    path.join(dir, `${baseName}.LRC`)
  ];

  for (const lrcPath of candidates) {
    if (existsSync(lrcPath)) {
      try {
        const content = normalizeLrcText(await fs.readFile(lrcPath, 'utf-8'));
        if (content && hasLrcTimestamps(content)) {
          return `${content}\n`;
        }
      } catch {
        // ignore unreadable sidecar file
      }
    }
  }
  return null;
}

/**
 * Extracts embedded lyrics tags (e.g., ID3 USLT/LYRICS) using FFmpeg's ffmetadata muxer.
 * Returns LRC text only if the embedded tag already contains valid LRC timestamps.
 */
export async function extractEmbeddedLrc(audioFilePath: string): Promise<string | null> {
  const tempMetaPath = path.join(app.getPath('temp'), `peachy_meta_${Date.now()}.txt`);
  try {
    await new Promise<void>((resolve, reject) => {
      ffmpeg(audioFilePath)
        .outputOptions(['-f', 'ffmetadata'])
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .save(tempMetaPath);
    });

    const raw = await fs.readFile(tempMetaPath, 'utf-8');
    // Unescape ffmetadata multi-line continuations (`\` followed by newline)
    const lines = raw.split(/\r?\n/);
    let currentKey = '';
    let currentValue = '';
    const tags: Record<string, string> = {};

    const flush = () => {
      if (currentKey) {
        tags[currentKey.toLowerCase()] = currentValue;
      }
      currentKey = '';
      currentValue = '';
    };

    for (const line of lines) {
      if (line.startsWith(';') || line.startsWith('#')) continue;
      if (currentKey && currentValue.endsWith('\\')) {
        currentValue = currentValue.slice(0, -1) + '\n' + line;
        continue;
      }
      const eqIdx = line.indexOf('=');
      if (eqIdx > 0) {
        flush();
        currentKey = line.slice(0, eqIdx).trim();
        currentValue = line.slice(eqIdx + 1);
      }
    }
    flush();

    const lyricKey = Object.keys(tags).find(
      (k) => k === 'lyrics' || k.startsWith('lyrics-') || k === 'unsyncedlyrics' || k === 'uslt' || k === 'sylt'
    );
    if (!lyricKey) return null;

    const unescaped = normalizeLrcText(
      tags[lyricKey].replace(/\\([=;#\\])/g, '$1')
    );
    if (unescaped && hasLrcTimestamps(unescaped)) {
      return `${unescaped}\n`;
    }
    return null;
  } catch {
    return null;
  } finally {
    await fs.unlink(tempMetaPath).catch(() => {});
  }
}

/**
 * Attempts traditional zero-latency LRC extraction (sidecar .lrc file, then embedded metadata).
 */
export async function tryTraditionalLrc(audioFilePath: string): Promise<TraditionalLrcResult | null> {
  const sidecar = await findSidecarLrc(audioFilePath);
  if (sidecar) {
    return { lrc: sidecar, source: 'sidecar' };
  }

  const embedded = await extractEmbeddedLrc(audioFilePath);
  if (embedded) {
    return { lrc: embedded, source: 'embedded' };
  }

  return null;
}
