import * as path from 'path';
import * as os from 'os';
import { existsSync, promises as fs } from 'fs';
import ffmpeg from 'fluent-ffmpeg';

export type WorkerStage = 'separation' | 'lyrics' | 'done' | 'error';

export interface ImportJobPayload {
  type: 'import';
  jobId: string;
  originalPath: string;
  targetPath: string;
  targetName: string;
  extension: string;
  hasVideo: boolean;
  isNativeVideo: boolean;
  isOverwriting: boolean;
  vocalDir: string;
  instrumentalDir: string;
  videoDir: string;
  configDir: string;
  whisperModel: string;
  lrcLanguage: string;
  cacheDir: string;
  ffmpegPath: string;
}

export interface LrcJobPayload {
  type: 'lrc';
  jobId: string;
  songName: string;
  vocalDir: string;
  configDir: string;
  whisperModel: string;
  lrcLanguage: string;
  cacheDir: string;
  ffmpegPath: string;
}

export interface NmnJobPayload {
  type: 'nmn';
  jobId: string;
  songName: string;
  vocalDir: string;
  configDir: string;
  ffmpegPath: string;
}

export type WorkerRequest = ImportJobPayload | LrcJobPayload | NmnJobPayload;

const DEFAULT_SONG_CONFIG = {
  instrumentalVolume: 0.85,
  instrumentalPitch: 0,
  vocalVolume: 0.95,
  vocalPitch: 0,
  linkPitchShift: true,
  offsetMs: 0,
  videoOffsetMs: 0,
  autoScroll: true,
  routeBackingToAudience: true,
  routeBackingToMonitor: true,
  routeVocalToAudience: false,
  routeVocalToMonitor: true,
  stageMode: 'video'
};

const parentPort = (process as any).parentPort;

function post(message: Record<string, any>) {
  parentPort?.postMessage(message);
}

const workerLog = {
  info: (msg: string) => post({ type: 'log', level: 'info', message: msg }),
  warn: (msg: string) => post({ type: 'log', level: 'warn', message: msg }),
  error: (msg: string) => post({ type: 'log', level: 'error', message: msg })
};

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

async function handleImportJob(job: ImportJobPayload) {
  if (job.ffmpegPath) ffmpeg.setFfmpegPath(job.ffmpegPath);

  const emitProgress = (stage: WorkerStage, percent: number, message: string) => {
    post({ type: 'progress', jobId: job.jobId, songName: job.targetName, kind: 'import', stage, percent, message });
  };

  let generatedLrc = '';
  let generatedNmn = '';
  const tempWavPath = path.join(os.tmpdir(), `peachy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
  const transcodedVideoPath = path.join(job.videoDir, `${job.targetName}.mp4`);

  try {
    emitProgress('separation', 2, 'Preparing audio...');

    // Check traditional LRC first (instant)
    try {
      const { tryTraditionalLrc } = await import('./ai/lrcMetadata');
      const traditional = await tryTraditionalLrc(job.originalPath);
      if (traditional) {
        generatedLrc = traditional.lrc;
        workerLog.info(`Loaded traditional LRC (${traditional.source}) for "${job.targetName}".`);
      }
    } catch (e: any) {
      workerLog.warn(`Traditional LRC lookup skipped: ${e.message}`);
    }

    // Run non-native video transcoding concurrently with audio extraction + Demucs separation
    const videoTranscodePromise: Promise<void> =
      job.hasVideo && !job.isNativeVideo
        ? transcodeBrowserVideo(job.targetPath, transcodedVideoPath).catch((e: any) => {
            workerLog.warn(`Video transcode failed, falling back to original file: ${e.message}`);
          })
        : Promise.resolve();

    emitProgress('separation', 6, 'Extracting audio...');
    await new Promise<void>((resolve, reject) => {
      ffmpeg(job.targetPath)
        .noVideo()
        .toFormat('wav')
        .audioFrequency(44100)
        .audioChannels(2)
        .on('end', () => resolve())
        .on('error', (err) => reject(new Error(`FFmpeg error: ${err.message}`)))
        .save(tempWavPath);
    });

    // Checkpoint 1: Vocal Separation (Demucs) mapped to 8% -> 72%
    const { separateStems } = await import('./ai/separateStems');
    const { finalVocalPath } = await separateStems(
      tempWavPath,
      job.targetName,
      job.vocalDir,
      job.instrumentalDir,
      (rawPct, msg) => {
        const mapped = 8 + Math.floor((Math.max(0, Math.min(100, rawPct)) / 100) * 64);
        emitProgress('separation', mapped, msg);
      },
      workerLog
    );

    // Ensure background video transcode finished before marking import ready
    await videoTranscodePromise;

    // Checkpoint 2: Lyrics (Whisper on isolated vocal stem) mapped to 72% -> 94%
    let lrcWarning: string | undefined;
    if (!generatedLrc) {
      const f32leLrcPath = path.join(os.tmpdir(), `peachy_lrc_${Date.now()}.raw`);
      try {
        emitProgress('lyrics', 72, 'Generating lyrics from vocal stem...');
        await convertToRawFloat32(finalVocalPath, f32leLrcPath, 16000, ['highpass=f=80']);
        const { generateLRC } = await import('./ai/generateLRC');
        generatedLrc = await generateLRC(
          f32leLrcPath,
          (pct, msg) => emitProgress('lyrics', pct, msg),
          {
            model: job.whisperModel,
            language: job.lrcLanguage,
            cacheDir: job.cacheDir,
            progressStart: 73,
            progressEnd: 94
          }
        );
      } catch (e: any) {
        lrcWarning = e.message;
        workerLog.error(`LRC Generation failed: ${e.message}`);
      } finally {
        await fs.unlink(f32leLrcPath).catch(() => {});
      }
    } else {
      emitProgress('lyrics', 94, 'Loaded existing LRC lyrics.');
    }

    // Fast Basic Pitch WASM notation extraction (94% -> 99%)
    const f32leNmnPath = path.join(os.tmpdir(), `peachy_nmn_${Date.now()}.raw`);
    try {
      emitProgress('lyrics', 95, 'Extracting musical notation...');
      await convertToRawFloat32(finalVocalPath, f32leNmnPath, 22050);
      const { generateNMN } = await import('./ai/generateNMN');
      generatedNmn = await generateNMN(f32leNmnPath, () => {});
    } catch (e: any) {
      workerLog.error(`NMN Generation failed: ${e.message}`);
    } finally {
      await fs.unlink(f32leNmnPath).catch(() => {});
    }

    const configPath = path.join(job.configDir, `${job.targetName}.json`);
    let existingConfig: any = {};
    if (existsSync(configPath)) {
      try {
        existingConfig = JSON.parse(await fs.readFile(configPath, 'utf-8'));
      } catch {
        existingConfig = {};
      }
    }

    const finalConfig = {
      ...DEFAULT_SONG_CONFIG,
      ...existingConfig,
      notes: existingConfig.notes || generatedNmn,
      lrcText: existingConfig.lrcText || generatedLrc
    };
    await fs.writeFile(configPath, JSON.stringify(finalConfig, null, 2), 'utf-8');

    workerLog.info(`Stored stems & metadata for "${job.targetName}" successfully.`);
    post({
      type: 'done',
      jobId: job.jobId,
      songName: job.targetName,
      kind: 'import',
      lrcText: finalConfig.lrcText,
      warning: lrcWarning
    });
  } catch (err: any) {
    workerLog.error(`Background import failed for "${job.targetName}": ${err.message}\n${err.stack}`);
    if (!job.isOverwriting) {
      await fs.unlink(job.targetPath).catch(() => {});
      await fs.unlink(transcodedVideoPath).catch(() => {});
    }
    post({ type: 'error', jobId: job.jobId, songName: job.targetName, kind: 'import', error: err.message });
  } finally {
    if (existsSync(tempWavPath)) {
      await fs.unlink(tempWavPath).catch(() => {});
    }
  }
}

async function handleLrcJob(job: LrcJobPayload) {
  if (job.ffmpegPath) ffmpeg.setFfmpegPath(job.ffmpegPath);

  const emitProgress = (percent: number, message: string) => {
    post({ type: 'progress', jobId: job.jobId, songName: job.songName, kind: 'lrc', stage: 'lyrics', percent, message });
  };

  const vocalPath = path.join(job.vocalDir, `${job.songName}.wav`);
  if (!existsSync(vocalPath)) {
    post({ type: 'error', jobId: job.jobId, songName: job.songName, kind: 'lrc', error: `Vocal stem not found for "${job.songName}".` });
    return;
  }

  const f32leLrcPath = path.join(os.tmpdir(), `peachy_lrc_${Date.now()}.raw`);
  try {
    emitProgress(5, 'Preparing vocal stem...');
    await convertToRawFloat32(vocalPath, f32leLrcPath, 16000, ['highpass=f=80']);
    const { generateLRC } = await import('./ai/generateLRC');
    const lrcText = await generateLRC(f32leLrcPath, emitProgress, {
      model: job.whisperModel,
      language: job.lrcLanguage,
      cacheDir: job.cacheDir,
      progressStart: 10,
      progressEnd: 98
    });

    const configPath = path.join(job.configDir, `${job.songName}.json`);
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
    post({ type: 'done', jobId: job.jobId, songName: job.songName, kind: 'lrc', lrcText });
  } catch (err: any) {
    workerLog.error(`Background LRC failed for "${job.songName}": ${err.message}`);
    post({ type: 'error', jobId: job.jobId, songName: job.songName, kind: 'lrc', error: err.message });
  } finally {
    await fs.unlink(f32leLrcPath).catch(() => {});
  }
}

async function handleNmnJob(job: NmnJobPayload) {
  if (job.ffmpegPath) ffmpeg.setFfmpegPath(job.ffmpegPath);

  const emitProgress = (percent: number, message: string) => {
    post({ type: 'progress', jobId: job.jobId, songName: job.songName, kind: 'nmn', stage: 'lyrics', percent, message });
  };

  const vocalPath = path.join(job.vocalDir, `${job.songName}.wav`);
  if (!existsSync(vocalPath)) {
    post({ type: 'error', jobId: job.jobId, songName: job.songName, kind: 'nmn', error: `Vocal stem not found for "${job.songName}".` });
    return;
  }

  const f32leNmnPath = path.join(os.tmpdir(), `peachy_nmn_${Date.now()}.raw`);
  try {
    emitProgress(10, 'Preparing vocal stem for Jianpu score...');
    await convertToRawFloat32(vocalPath, f32leNmnPath, 22050);
    const { generateNMN } = await import('./ai/generateNMN');
    const notesText = await generateNMN(f32leNmnPath, emitProgress);

    const configPath = path.join(job.configDir, `${job.songName}.json`);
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
      notes: notesText
    };
    await fs.writeFile(configPath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
    post({ type: 'done', jobId: job.jobId, songName: job.songName, kind: 'nmn', notesText });
  } catch (err: any) {
    workerLog.error(`Background NMN failed for "${job.songName}": ${err.message}`);
    post({ type: 'error', jobId: job.jobId, songName: job.songName, kind: 'nmn', error: err.message });
  } finally {
    await fs.unlink(f32leNmnPath).catch(() => {});
  }
}

async function dispatch(msg: WorkerRequest) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'import') {
    await handleImportJob(msg);
  } else if (msg.type === 'lrc') {
    await handleLrcJob(msg);
  } else if (msg.type === 'nmn') {
    await handleNmnJob(msg);
  }
}

parentPort?.on('message', (event: { data: WorkerRequest }) => {
  dispatch(event.data).catch((err) => {
    workerLog.error(`Worker unhandled error: ${err?.message || err}`);
  });
});
