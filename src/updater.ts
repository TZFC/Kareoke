import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import * as https from 'https';
import * as path from 'path';
import log from 'electron-log';
import { autoUpdater } from 'electron-updater';

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error';

export interface UpdateStatusPayload {
  state: UpdateState;
  version?: string;
  percent?: number;
  message?: string;
  releaseUrl?: string;
}

const GITHUB_OWNER = 'TZFC';
const GITHUB_REPO = 'Kareoke';
const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

let currentStatus: UpdateStatusPayload = { state: 'idle' };
let sourceRebuildReady = false;
let packagedUpdateDownloaded = false;

function broadcastUpdateStatus(payload: UpdateStatusPayload) {
  currentStatus = payload;
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send('update-status', payload);
    }
  });
}

function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function execAsync(cmd: string, args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const useShell = process.platform === 'win32' && cmd.toLowerCase().endsWith('.cmd');
    execFile(
      cmd,
      args,
      { cwd, windowsHide: true, shell: useShell, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
        } else {
          resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
        }
      }
    );
  });
}

function fetchLatestGithubRelease(): Promise<{ tagName: string; htmlUrl: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      RELEASES_API_URL,
      {
        headers: {
          'User-Agent': 'PeachyKareoke-Updater',
          Accept: 'application/vnd.github+json'
        }
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const json = JSON.parse(body);
              resolve({
                tagName: String(json.tag_name || ''),
                htmlUrl: String(json.html_url || RELEASES_PAGE_URL)
              });
            } catch (e: any) {
              reject(new Error(`Invalid GitHub response: ${e.message}`));
            }
          } else {
            reject(new Error(`GitHub API HTTP ${res.statusCode}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error('GitHub request timed out'));
    });
  });
}

async function checkSourceUpdate() {
  const cwd = process.cwd();
  const hasGit = existsSync(path.join(cwd, '.git'));
  const currentVersion = app.getVersion();

  broadcastUpdateStatus({ state: 'checking', message: 'Checking GitHub for updates...' });

  if (hasGit) {
    try {
      await execAsync('git', ['fetch', 'origin'], cwd);
      const { stdout: behindStr } = await execAsync('git', ['rev-list', '--count', 'HEAD..origin/main'], cwd);
      const behindCount = parseInt(behindStr, 10) || 0;

      if (behindCount > 0) {
        const { stdout: dirty } = await execAsync('git', ['status', '--porcelain'], cwd);
        if (dirty) {
          broadcastUpdateStatus({
            state: 'available',
            message: `${behindCount} new commit(s) on GitHub (local uncommitted changes detected)`,
            releaseUrl: RELEASES_PAGE_URL
          });
          return;
        }

        const { stdout: changedFiles } = await execAsync('git', ['diff', '--name-only', 'HEAD..origin/main'], cwd);
        const needsInstall = changedFiles
          .split(/\r?\n/)
          .some((f) => f === 'package.json' || f === 'package-lock.json');

        broadcastUpdateStatus({ state: 'downloading', percent: 25, message: 'Pulling latest from GitHub...' });
        await execAsync('git', ['pull', '--ff-only', 'origin', 'main'], cwd);

        const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        if (needsInstall) {
          broadcastUpdateStatus({ state: 'downloading', percent: 50, message: 'Installing updated dependencies...' });
          await execAsync(npmCmd, ['install'], cwd);
        }

        broadcastUpdateStatus({ state: 'downloading', percent: 75, message: 'Building updated app...' });
        await execAsync(npmCmd, ['run', 'build'], cwd);

        sourceRebuildReady = true;
        broadcastUpdateStatus({
          state: 'downloaded',
          percent: 100,
          message: 'Updated from GitHub — Restart to apply'
        });
        return;
      }
    } catch (err: any) {
      log.warn(`Git update check failed, falling back to GitHub Releases API: ${err.message}`);
    }
  }

  // Check latest GitHub Release tag as fallback / confirmation
  try {
    const latest = await fetchLatestGithubRelease();
    if (latest.tagName && compareSemver(latest.tagName, currentVersion) > 0) {
      broadcastUpdateStatus({
        state: 'available',
        version: latest.tagName,
        releaseUrl: latest.htmlUrl,
        message: `New release ${latest.tagName} available on GitHub`
      });
    } else {
      broadcastUpdateStatus({
        state: 'up-to-date',
        version: currentVersion,
        message: `Up to date (v${currentVersion})`
      });
    }
  } catch (err: any) {
    log.error(`GitHub release check failed: ${err.message}`);
    broadcastUpdateStatus({ state: 'error', message: err.message });
  }
}

export function registerUpdater() {
  autoUpdater.logger = log;
  (autoUpdater.logger as any).transports.file.level = 'info';
  autoUpdater.autoDownload = true;

  autoUpdater.on('checking-for-update', () => {
    broadcastUpdateStatus({ state: 'checking', message: 'Checking for updates...' });
  });

  autoUpdater.on('update-available', (info) => {
    broadcastUpdateStatus({
      state: 'downloading',
      version: info.version,
      percent: 0,
      message: `Downloading v${info.version}...`
    });
  });

  autoUpdater.on('update-not-available', () => {
    broadcastUpdateStatus({
      state: 'up-to-date',
      version: app.getVersion(),
      message: `Up to date (v${app.getVersion()})`
    });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    broadcastUpdateStatus({
      state: 'downloading',
      percent: Math.round(progressObj.percent || 0),
      message: `Downloading update... ${Math.round(progressObj.percent || 0)}%`
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    packagedUpdateDownloaded = true;
    broadcastUpdateStatus({
      state: 'downloaded',
      version: info.version,
      percent: 100,
      message: `v${info.version} ready — Restart to install`
    });
  });

  autoUpdater.on('error', (err) => {
    log.error(`Auto-update error: ${err?.message || err}`);
    broadcastUpdateStatus({
      state: 'error',
      message: err?.message || 'Update check failed',
      releaseUrl: RELEASES_PAGE_URL
    });
  });

  ipcMain.handle('get-app-version', (event) => {
    if (currentStatus.state !== 'idle' && !event.sender.isDestroyed()) {
      event.sender.send('update-status', currentStatus);
    }
    return app.getVersion();
  });

  ipcMain.handle('check-for-updates', async () => {
    if (currentStatus.state === 'checking' || currentStatus.state === 'downloading') {
      return currentStatus;
    }
    log.info('User triggered update check');
    if (app.isPackaged) {
      try {
        await autoUpdater.checkForUpdates();
      } catch (err: any) {
        log.error(`Packaged checkForUpdates failed: ${err.message}`);
        broadcastUpdateStatus({
          state: 'error',
          message: err.message,
          releaseUrl: RELEASES_PAGE_URL
        });
      }
    } else {
      await checkSourceUpdate();
    }
    return currentStatus;
  });

  ipcMain.handle('install-update', async () => {
    if (app.isPackaged && packagedUpdateDownloaded) {
      autoUpdater.quitAndInstall(false, true);
      return;
    }
    if (!app.isPackaged && sourceRebuildReady) {
      app.relaunch();
      app.exit(0);
      return;
    }
    if (currentStatus.releaseUrl) {
      await shell.openExternal(currentStatus.releaseUrl);
    }
  });

  // Automatically check in the background on packaged startup
  if (app.isPackaged) {
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      log.error(`Auto-update startup check error: ${err}`);
    });
  }
}
