import { app, dialog } from 'electron';
import * as path from 'path';
import { existsSync, promises as fs } from 'fs';
import log from 'electron-log';
import { processingQueue } from './processingQueue';

export interface SongProcessingDirs {
  sourceDir: string;
  vocalDir: string;
  instrumentalDir: string;
  videoDir: string;
  configDir: string;
  globalConfigPath: string;
  ffmpegPath: string;
  ensureDirectories: () => Promise<void>;
}

const AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.aiff',
  '.aif',
  '.alac',
  '.ape',
  '.wv',
  '.ac3',
  '.mka',
  '.amr',
  '.mp2'
];
const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.flv', '.wmv'];
const BROWSER_NATIVE_VIDEO_EXTENSIONS = ['.mp4', '.webm', '.m4v'];
export const SUPPORTED_MEDIA_EXTENSIONS = [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS];

export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.includes(ext.toLowerCase());
}

export const DEFAULT_WHISPER_MODEL = 'onnx-community/whisper-small';
export const DEFAULT_LRC_LANGUAGE = 'auto';

async function readLrcPreferences(
  globalConfigPath: string,
  overrides?: { model?: string; language?: string }
): Promise<{ model: string; language: string }> {
  let model = overrides?.model || DEFAULT_WHISPER_MODEL;
  let language = overrides?.language || DEFAULT_LRC_LANGUAGE;
  if (!overrides?.model || !overrides?.language) {
    try {
      const saved = JSON.parse(await fs.readFile(globalConfigPath, 'utf-8'));
      if (!overrides?.model && saved.whisperModel) model = saved.whisperModel;
      if (!overrides?.language && saved.lrcLanguage) language = saved.lrcLanguage;
    } catch {
      // use defaults
    }
  }
  return { model, language };
}

/**
 * Fast main-process intake: validates format, handles duplicate filename prompt,
 * copies the file, and enqueues heavy separation/LRC/NMN work onto the background worker.
 * Returns immediately so the UI and existing song playback never stall.
 */
export async function processImportedSong(originalPath: string, dirs: SongProcessingDirs) {
  const { sourceDir, vocalDir, instrumentalDir, videoDir, configDir, globalConfigPath, ffmpegPath, ensureDirectories } =
    dirs;
  log.info(`New media dragged in: ${originalPath}`);
  await ensureDirectories();

  const extension = path.extname(originalPath).toLowerCase();
  if (!SUPPORTED_MEDIA_EXTENSIONS.includes(extension)) {
    throw new Error(
      '不支持的文件格式。支持音频 (MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, WMA, AIFF, APE 等) 和视频 (MP4, WebM, MOV, MKV, AVI, M4V, FLV, WMV) / Unsupported format.'
    );
  }
  const hasVideo = isVideoExtension(extension);

  let targetName = path.basename(originalPath, path.extname(originalPath));
  const existingSourceFiles = await fs.readdir(sourceDir);
  const hasBaseNameCollision = (nameToCheck: string) =>
    existingSourceFiles.some(
      (f) => path.basename(f, path.extname(f)).toLowerCase() === nameToCheck.toLowerCase()
    );

  let isOverwriting = false;
  if (hasBaseNameCollision(targetName)) {
    const response = await dialog.showMessageBox({
      type: 'question',
      title: 'Duplicate file name',
      message: `Song name "${targetName}" exists. Overwrite or rename current file?`,
      buttons: ['Overwrite', 'Rename', 'Cancel'],
      cancelId: 2,
      defaultId: 1
    });

    if (response.response === 2) {
      throw new Error('Cancelled');
    }
    if (response.response === 0) {
      isOverwriting = true;
    } else if (response.response === 1) {
      let suffix = 1;
      while (hasBaseNameCollision(`${targetName}-${suffix}`)) {
        suffix += 1;
      }
      targetName = `${targetName}-${suffix}`;
    }
  }

  const targetFileName = `${targetName}${extension}`;
  const targetPath = path.join(sourceDir, targetFileName);
  await fs.copyFile(originalPath, targetPath);

  const lrcPrefs = await readLrcPreferences(globalConfigPath);
  const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  processingQueue.enqueue({
    type: 'import',
    jobId,
    originalPath,
    targetPath,
    targetName,
    extension,
    hasVideo,
    isNativeVideo: BROWSER_NATIVE_VIDEO_EXTENSIONS.includes(extension),
    isOverwriting,
    vocalDir,
    instrumentalDir,
    videoDir,
    configDir,
    whisperModel: lrcPrefs.model,
    lrcLanguage: lrcPrefs.language,
    cacheDir: path.join(app.getPath('userData'), 'models'),
    ffmpegPath
  });

  return { queued: true, jobId, songName: targetName };
}

/**
 * Enqueues on-demand Whisper LRC generation from a song's existing vocal stem onto the background worker.
 */
export async function generateSongLrcFromVocalStem(
  name: string,
  dirs: SongProcessingDirs,
  opts?: { model?: string; language?: string }
): Promise<{ queued: true; jobId: string; songName: string }> {
  const { vocalDir, configDir, globalConfigPath, ffmpegPath, ensureDirectories } = dirs;
  log.info(`Enqueuing AI LRC generation from vocal stem for "${name}"`);
  await ensureDirectories();

  const vocalPath = path.join(vocalDir, `${name}.wav`);
  if (!existsSync(vocalPath)) {
    throw new Error(`Vocal stem not found for "${name}".`);
  }

  const { model, language } = await readLrcPreferences(globalConfigPath, opts);
  const jobId = `lrc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  processingQueue.enqueue({
    type: 'lrc',
    jobId,
    songName: name,
    vocalDir,
    configDir,
    whisperModel: model,
    lrcLanguage: language,
    cacheDir: path.join(app.getPath('userData'), 'models'),
    ffmpegPath
  });

  return { queued: true, jobId, songName: name };
}

/**
 * Enqueues on-demand Jianpu musical score generation from a song's existing vocal stem.
 */
export async function generateSongNmnFromVocalStem(
  name: string,
  dirs: SongProcessingDirs
): Promise<{ queued: true; jobId: string; songName: string }> {
  const { vocalDir, configDir, ffmpegPath, ensureDirectories } = dirs;
  log.info(`Enqueuing AI Jianpu score generation from vocal stem for "${name}"`);
  await ensureDirectories();

  const vocalPath = path.join(vocalDir, `${name}.wav`);
  if (!existsSync(vocalPath)) {
    throw new Error(`Vocal stem not found for "${name}".`);
  }

  const jobId = `nmn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  processingQueue.enqueue({
    type: 'nmn',
    jobId,
    songName: name,
    vocalDir,
    configDir,
    ffmpegPath
  });

  return { queued: true, jobId, songName: name };
}
