import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';
import * as path from 'path';
import { existsSync, promises as fs, statSync, createReadStream, writeFileSync } from 'fs';
import * as http from 'http';
import log from 'electron-log';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import { registerIpcHandlers } from './ipcHandlers';
import { processingQueue } from './processingQueue';
import { registerUpdater } from './updater';

const logFilePath = app.isPackaged
  ? path.join(app.getPath('userData'), 'peachy-kareoke.log')
  : path.join(process.cwd(), 'peachy-kareoke.log');

// Clear old log on startup
try {
  writeFileSync(logFilePath, '');
} catch {
  // ignore if directory isn't ready yet
}

// Setup Logging
log.transports.file.resolvePathFn = () => logFilePath;
Object.assign(console, log.functions);
log.info('Application Starting...');

let resolvedFfmpegPath = '';
if (ffmpegStatic) {
  resolvedFfmpegPath = ffmpegStatic;
  if (app.isPackaged && resolvedFfmpegPath.includes('app.asar')) {
    const unpackedPath = resolvedFfmpegPath.replace('app.asar', 'app.asar.unpacked');
    if (existsSync(unpackedPath)) {
      resolvedFfmpegPath = unpackedPath;
    }
  }
  ffmpeg.setFfmpegPath(resolvedFfmpegPath);
} else {
  log.error('ffmpeg-static path is null!');
}

// Increase renderer memory limit for large audio file decoding
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');

const storeRoot = path.join(app.isPackaged ? app.getPath('userData') : process.cwd(), 'PeachyKareoke');
const sourceDir = path.join(storeRoot, 'source');
const vocalDir = path.join(storeRoot, 'vocal');
const instrumentalDir = path.join(storeRoot, 'instrumental');
const videoDir = path.join(storeRoot, 'video');
const configDir = path.join(storeRoot, 'config');
const globalConfigPath = path.join(storeRoot, 'global-config.json');

let mediaServer: http.Server | null = null;

async function ensureDirectories() {
  await fs.mkdir(sourceDir, { recursive: true });
  await fs.mkdir(vocalDir, { recursive: true });
  await fs.mkdir(instrumentalDir, { recursive: true });
  await fs.mkdir(videoDir, { recursive: true });
  await fs.mkdir(configDir, { recursive: true });
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.wav': return 'audio/wav';
    case '.mp3':
    case '.mp2': return 'audio/mpeg';
    case '.flac': return 'audio/flac';
    case '.m4a':
    case '.alac': return 'audio/mp4';
    case '.aac': return 'audio/aac';
    case '.ogg': return 'audio/ogg';
    case '.opus': return 'audio/opus';
    case '.wma': return 'audio/x-ms-wma';
    case '.aiff':
    case '.aif': return 'audio/aiff';
    case '.mka': return 'audio/x-matroska';
    case '.mp4':
    case '.m4v': return 'video/mp4';
    case '.webm': return 'video/webm';
    case '.mov': return 'video/quicktime';
    case '.mkv': return 'video/x-matroska';
    default: return 'application/octet-stream';
  }
}

function isPathInsideRoot(filePath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedFile = path.resolve(filePath);
  const rel = path.relative(resolvedRoot, resolvedFile);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 760,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const productionIndex = path.join(__dirname, 'renderer', 'index.html');
  if (devServerUrl && !app.isPackaged) {
    win.loadURL(devServerUrl);
  } else if (existsSync(productionIndex)) {
    win.loadFile(productionIndex);
  } else {
    win.loadURL('http://localhost:5173');
  }
  win.on('ready-to-show', () => win.show());
}

// Register log IPC early so renderer logs are never missed or blocked
ipcMain.on('log-message', (_event, level: string, message: string) => {
  if (level === 'error') log.error(`[Renderer Error] ${message}`);
  else if (level === 'warn') log.warn(`[Renderer Warn] ${message}`);
  else log.info(`[Renderer Info] ${message}`);
});

registerIpcHandlers({
  sourceDir,
  vocalDir,
  instrumentalDir,
  videoDir,
  configDir,
  globalConfigPath,
  ffmpegPath: resolvedFfmpegPath,
  ensureDirectories
});

app.whenReady().then(async () => {
  mediaServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1:42899');
      // searchParams.get() already URL-decodes the query parameter once
      const filePath = url.searchParams.get('path');
      if (!filePath) {
        res.writeHead(400);
        res.end('Missing path');
        return;
      }
      const absolutePath = path.resolve(filePath);
      if (!isPathInsideRoot(absolutePath, storeRoot)) {
        log.warn(`Blocked unauthorized media request outside storeRoot: ${absolutePath}`);
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const stat = statSync(absolutePath);
      if (!stat.isFile()) {
        res.writeHead(404);
        res.end('Not a file');
        return;
      }

      const contentType = getMimeType(absolutePath);
      const totalSize = stat.size;
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (!match) {
          res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
          res.end();
          return;
        }
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
          res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
          res.end();
          return;
        }
        const chunkSize = end - start + 1;
        res.writeHead(206, {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize
        });
        const stream = createReadStream(absolutePath, { start, end });
        stream.on('error', (err) => {
          log.error(`Stream read error for ${absolutePath}: ${err.message}`);
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Content-Length': totalSize
        });
        const stream = createReadStream(absolutePath);
        stream.on('error', (err) => {
          log.error(`Stream read error for ${absolutePath}: ${err.message}`);
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
      }
    } catch (err: any) {
      log.error(`Local HTTP media fetch failed for ${req.url}: ${err.message}`);
      res.writeHead(404);
      res.end('File not found');
    }
  });

  mediaServer.on('error', (err: NodeJS.ErrnoException) => {
    log.error(`Local media HTTP server error: ${err.message}`);
  });

  mediaServer.listen(42899, '127.0.0.1', () => {
    log.info('Local media HTTP server started on port 42899');
  });

  nativeTheme.themeSource = 'system';
  await ensureDirectories();
  createWindow();
  registerUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  processingQueue.shutdown();
  if (mediaServer) {
    mediaServer.close();
    mediaServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
