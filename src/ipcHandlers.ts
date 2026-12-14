import { ipcMain } from 'electron';
import * as path from 'path';
import { existsSync, promises as fs } from 'fs';
import log from 'electron-log';
import {
  SongProcessingDirs,
  DEFAULT_WHISPER_MODEL,
  DEFAULT_LRC_LANGUAGE,
  SUPPORTED_MEDIA_EXTENSIONS,
  isVideoExtension,
  processImportedSong,
  generateSongLrcFromVocalStem,
  generateSongNmnFromVocalStem
} from './songProcessing';

export type IpcHandlerOptions = SongProcessingDirs;

const DEFAULT_GLOBAL_CONFIG = {
  microphoneDevice: '',
  audienceDevice: '',
  monitorDevice: '',
  micVolume: 0.8,
  micBass: 0,
  micTreble: 0,
  micReverb: 0,
  micRoomSize: 0.8,
  micDampening: 3000,
  micAutoTune: false,
  reverbProfiles: [],
  routeMicToAudience: true,
  routeMicToMonitor: false,
  whisperModel: DEFAULT_WHISPER_MODEL,
  lrcLanguage: DEFAULT_LRC_LANGUAGE,
  karaokeUpcomingLines: 3,
  language: 'en-US'
};

export function registerIpcHandlers(options: IpcHandlerOptions) {
  const { sourceDir, vocalDir, instrumentalDir, videoDir, configDir, globalConfigPath, ensureDirectories } = options;

  ipcMain.handle('load-song-list', async () => {
    log.info('Backend: Loading song list');
    await ensureDirectories();
    const files = await fs.readdir(sourceDir);
    const songs = await Promise.all(
      files
        .filter((file) => SUPPORTED_MEDIA_EXTENSIONS.includes(path.extname(file).toLowerCase()))
        .map(async (file) => {
          const ext = path.extname(file).toLowerCase();
          const name = path.basename(file, path.extname(file));
          const configPath = path.join(configDir, `${name}.json`);
          let config: any = null;
          try {
            config = JSON.parse(await fs.readFile(configPath, 'utf-8'));
          } catch {
            config = null;
          }
          const sourcePath = path.join(sourceDir, file);
          const hasVideo = isVideoExtension(ext);
          const transcodedPath = path.join(videoDir, `${name}.mp4`);
          const videoPath = hasVideo
            ? existsSync(transcodedPath)
              ? transcodedPath
              : sourcePath
            : null;
          const vocalPath = path.join(vocalDir, `${name}.wav`);
          const instrumentalPath = path.join(instrumentalDir, `${name}.wav`);
          const ready = existsSync(vocalPath) && existsSync(instrumentalPath);
          return {
            name,
            file,
            sourcePath,
            vocalPath,
            instrumentalPath,
            hasVideo,
            videoPath,
            ready,
            config
          };
        })
    );
    return songs;
  });

  ipcMain.handle('load-global-config', async () => {
    log.info('Backend: Loading global config');
    await ensureDirectories();
    try {
      const raw = await fs.readFile(globalConfigPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_GLOBAL_CONFIG,
        ...parsed
      };
    } catch {
      return { ...DEFAULT_GLOBAL_CONFIG };
    }
  });

  ipcMain.handle('save-global-config', async (_, config) => {
    log.info('Backend: Saving global config');
    await ensureDirectories();
    await fs.writeFile(globalConfigPath, JSON.stringify(config, null, 2), 'utf-8');
    return true;
  });

  ipcMain.handle('save-song-config', async (_, name: string, config: any) => {
    log.info(`Backend: Saving song config for "${name}"`);
    await ensureDirectories();
    const configPath = path.join(configDir, `${name}.json`);
    await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
    return true;
  });

  ipcMain.handle('delete-song', async (_, name: string) => {
    log.info(`Deleting song: ${name}`);
    await ensureDirectories();
    const configPath = path.join(configDir, `${name}.json`);
    const vocalFilePath = path.join(vocalDir, `${name}.wav`);
    const instFilePath = path.join(instrumentalDir, `${name}.wav`);
    const sourceFiles = await fs.readdir(sourceDir);
    const matchingSources = sourceFiles.filter((f) => path.basename(f, path.extname(f)) === name);

    for (const sourceFile of matchingSources) {
      await fs.unlink(path.join(sourceDir, sourceFile)).catch(() => {});
    }
    await fs.unlink(configPath).catch(() => {});
    await fs.unlink(vocalFilePath).catch(() => {});
    await fs.unlink(instFilePath).catch(() => {});
    await fs.unlink(path.join(videoDir, `${name}.mp4`)).catch(() => {});
    log.info(`Deleted song completely: ${name}`);
    return true;
  });

  ipcMain.handle('process-file', async (_, originalPath: string) => {
    return processImportedSong(originalPath, options);
  });

  ipcMain.handle(
    'generate-song-lrc',
    async (_, name: string, opts?: { model?: string; language?: string }) => {
      return generateSongLrcFromVocalStem(name, options, opts);
    }
  );

  ipcMain.handle('generate-song-nmn', async (_, name: string) => {
    return generateSongNmnFromVocalStem(name, options);
  });
}
