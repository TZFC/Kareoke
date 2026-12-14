import { app, BrowserWindow, dialog } from 'electron';
import * as path from 'path';
import { existsSync, promises as fs } from 'fs';
import ffmpeg from 'fluent-ffmpeg';
import log from 'electron-log';

export interface SongProcessingDirs {
  sourceDir: string;
  vocalDir: string;
  instrumentalDir: string;
  videoDir: string;
  configDir: string;
  globalConfigPath: string;
  ensureDirectories: () => Promise<void>;
}

export const AUDIO_EXTENSIONS = ['.mp3', '.wav'];
export const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v', '.flv', '.wmv'];
export const BROWSER_NATIVE_VIDEO_EXTENSIONS = ['.mp4', '.webm', '.m4v'];
export const SUPPORTED_MEDIA_EXTENSIONS = [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS];

export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.includes(ext.toLowerCase());
}

export const DEFAULT_WHISPER_MODEL = 'Xenova/whisper-base';
export const DEFAULT_LRC_LANGUAGE = 'auto';

export const DEFAULT_SONG_CONFIG = {
  instrumentalVolume: 0.85,
  instrumentalPitch: 0,
  vocalVolume: 0.95,
  vocalPitch: 0,
  offsetMs: 0,
  autoScroll: true,
  routeBackingToAudience: true,
  routeBackingToMonitor: true,
  routeVocalToAudience: false,
  routeVocalToMonitor: true,
  preferVideo: true
};

function transcodeBrowserVideo(inputPath: string, outputPath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    ffmpeg(inputPath)
      .noAudio()
      .videoCodec('libx264')
      .outputOptions(['-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'])
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`Video transcode error: ${err.message}`)))
      .save(outputPath);
  });
}

function convertToRawFloat32(
  inputPath: string,
  outputPath: string,
  sampleRate: number,
  audioFilters?: string[]
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg(inputPath)
      .toFormat('f32le')
      .audioFrequency(sampleRate)
      .audioChannels(1);
    if (audioFilters && audioFilters.length > 0) {
      cmd.audioFilters(audioFilters);
    }
    cmd
      .on('end', () => resolve())
      .on('error', (err) => reject(new Error(`FFmpeg error: ${err.message}`)))
      .save(outputPath);
  });
}

function broadcastProgress(percent: number, message: string) {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send('processing-progress', { percent });
      win.webContents.send('processing-status', { type: 'status', message });
    }
  });
}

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

export async function processImportedSong(originalPath: string, dirs: SongProcessingDirs) {
  const { sourceDir, vocalDir, instrumentalDir, videoDir, configDir, globalConfigPath, ensureDirectories } = dirs;
  log.info(`New media dragged in: ${originalPath}`);
  await ensureDirectories();

  let generatedLrc = '';
  let generatedNmn = '';
  const extension = path.extname(originalPath).toLowerCase();
  if (!SUPPORTED_MEDIA_EXTENSIONS.includes(extension)) {
    throw new Error(
      '不支持的文件格式。支持音频 (MP3, WAV) 和视频 (MP4, WebM, MOV, MKV, AVI, M4V, FLV, WMV) / Unsupported format.'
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
  const tempWavPath = path.join(app.getPath('temp'), `peachy_${Date.now()}.wav`);
  let resolvedVideoPath: string | null = hasVideo ? targetPath : null;
  const transcodedVideoPath = path.join(videoDir, `${targetName}.mp4`);

  try {
    // Stage 1: Instant traditional LRC check (sibling .lrc or embedded audio tag)
    broadcastProgress(3, 'Checking for existing LRC lyrics...');
    try {
      const { tryTraditionalLrc } = await import('./ai/lrcMetadata');
      const traditional = await tryTraditionalLrc(originalPath);
      if (traditional) {
        generatedLrc = traditional.lrc;
        log.info(`Loaded traditional LRC (${traditional.source}) for "${targetName}".`);
      }
    } catch (e: any) {
      log.warn(`Traditional LRC lookup skipped: ${e.message}`);
    }

    // If video container isn't natively browser-playable, prepare a muted MP4 copy for smooth playback
    if (hasVideo && !BROWSER_NATIVE_VIDEO_EXTENSIONS.includes(extension)) {
      broadcastProgress(4, 'Preparing browser-compatible video...');
      try {
        await transcodeBrowserVideo(targetPath, transcodedVideoPath);
        resolvedVideoPath = transcodedVideoPath;
      } catch (e: any) {
        log.warn(`Video transcode failed, falling back to original file: ${e.message}`);
      }
    }

    broadcastProgress(5, 'Extracting and normalizing audio...');
    await new Promise<void>((resolve, reject) => {
      ffmpeg(targetPath)
        .noVideo()
        .toFormat('wav')
        .audioFrequency(44100)
        .audioChannels(2)
        .on('end', () => resolve())
        .on('error', (err) => reject(new Error(`FFmpeg error: ${err.message}`)))
        .save(tempWavPath);
    });

    // Stage 2: Separate vocal and instrumental stems via Demucs
    const { separateStems } = await import('./ai/separateStems');
    const { finalVocalPath } = await separateStems(
      tempWavPath,
      targetName,
      vocalDir,
      instrumentalDir,
      broadcastProgress,
      log
    );

    // Stage 3: Generate LRC from isolated vocal stem via VAD + Whisper if no traditional LRC found
    if (!generatedLrc) {
      const f32leLrcPath = path.join(app.getPath('temp'), `peachy_lrc_${Date.now()}.raw`);
      try {
        broadcastProgress(92, 'Generating lyrics from vocal stem (AI)...');
        await convertToRawFloat32(finalVocalPath, f32leLrcPath, 16000, ['highpass=f=80']);
        const { generateLRC } = await import('./ai/generateLRC');
        generatedLrc = await generateLRC(f32leLrcPath, broadcastProgress, {
          model: lrcPrefs.model,
          language: lrcPrefs.language,
          progressStart: 92,
          progressEnd: 96
        });
      } catch (e: any) {
        log.error('LRC Generation failed: ' + e.message);
      } finally {
        await fs.unlink(f32leLrcPath).catch(() => {});
      }
    }

    // Stage 4: Extract musical notation (Jianpu) from vocal stem
    const f32leNmnPath = path.join(app.getPath('temp'), `peachy_nmn_${Date.now()}.raw`);
    try {
      broadcastProgress(96, 'Extracting musical notation (AI)...');
      await convertToRawFloat32(finalVocalPath, f32leNmnPath, 22050);
      const { generateNMN } = await import('./ai/generateNMN');
      generatedNmn = await generateNMN(f32leNmnPath, broadcastProgress);
    } catch (e: any) {
      log.error('NMN Generation failed: ' + e.message);
    } finally {
      await fs.unlink(f32leNmnPath).catch(() => {});
    }

    log.info(`Stored stems for ${targetName} successfully.`);
    broadcastProgress(100, 'Separation complete');
  } catch (err: any) {
    log.error(`Separation failed: ${err.message}\n${err.stack}`);
    if (!isOverwriting) {
      await fs.unlink(targetPath).catch(() => {});
      await fs.unlink(transcodedVideoPath).catch(() => {});
    }
    broadcastProgress(0, `Error: ${err.message}`);
    throw err;
  } finally {
    if (existsSync(tempWavPath)) {
      await fs.unlink(tempWavPath).catch(() => {});
    }
  }

  const configPath = path.join(configDir, `${targetName}.json`);
  let existingConfig: any = {};
  if (existsSync(configPath)) {
    try {
      existingConfig = JSON.parse(await fs.readFile(configPath, 'utf-8'));
    } catch {
      log.error(`Failed to parse existing config for ${targetName}`);
    }
  }

  const finalConfig = {
    ...DEFAULT_SONG_CONFIG,
    ...existingConfig,
    notes: existingConfig.notes || generatedNmn,
    lrcText: existingConfig.lrcText || generatedLrc
  };

  await fs.writeFile(configPath, JSON.stringify(finalConfig, null, 2), 'utf-8');

  return {
    name: targetName,
    sourcePath: targetPath,
    vocalPath: path.join(vocalDir, `${targetName}.wav`),
    instrumentalPath: path.join(instrumentalDir, `${targetName}.wav`),
    hasVideo,
    videoPath: resolvedVideoPath,
    config: finalConfig
  };
}

export async function generateSongLrcFromVocalStem(
  name: string,
  dirs: SongProcessingDirs,
  opts?: { model?: string; language?: string }
): Promise<{ lrcText: string }> {
  const { vocalDir, configDir, globalConfigPath, ensureDirectories } = dirs;
  log.info(`Generating AI LRC from vocal stem for "${name}"`);
  await ensureDirectories();

  const vocalPath = path.join(vocalDir, `${name}.wav`);
  if (!existsSync(vocalPath)) {
    throw new Error(`Vocal stem not found for "${name}".`);
  }

  const { model, language } = await readLrcPreferences(globalConfigPath, opts);
  const f32leLrcPath = path.join(app.getPath('temp'), `peachy_lrc_${Date.now()}.raw`);

  try {
    broadcastProgress(5, 'Preparing vocal stem for Whisper...');
    await convertToRawFloat32(vocalPath, f32leLrcPath, 16000, ['highpass=f=80']);
    const { generateLRC } = await import('./ai/generateLRC');
    const lrcText = await generateLRC(f32leLrcPath, broadcastProgress, {
      model,
      language,
      progressStart: 10,
      progressEnd: 98
    });

    const configPath = path.join(configDir, `${name}.json`);
    let existingConfig: any = {};
    if (existsSync(configPath)) {
      try {
        existingConfig = JSON.parse(await fs.readFile(configPath, 'utf-8'));
      } catch {
        existingConfig = {};
      }
    }
    const updatedConfig = {
      ...DEFAULT_SONG_CONFIG,
      ...existingConfig,
      lrcText
    };
    await fs.writeFile(configPath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
    broadcastProgress(100, 'LRC generation complete');
    return { lrcText };
  } catch (err: any) {
    log.error(`LRC generation failed for "${name}": ${err.message}`);
    broadcastProgress(0, `Error: ${err.message}`);
    throw err;
  } finally {
    await fs.unlink(f32leLrcPath).catch(() => {});
  }
}
