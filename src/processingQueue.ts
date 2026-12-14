import { app, BrowserWindow, utilityProcess, UtilityProcess } from 'electron';
import * as path from 'path';
import log from 'electron-log';
import type { WorkerRequest, WorkerStage } from './processingWorker';

export interface ProcessingJobUpdate {
  jobId: string;
  songName: string;
  kind: 'import' | 'lrc';
  stage: WorkerStage | 'queued';
  percent: number;
  message: string;
  queuedCount: number;
  lrcText?: string;
  warning?: string;
  error?: string;
}

class BackgroundProcessingQueue {
  private worker: UtilityProcess | null = null;
  private queue: WorkerRequest[] = [];
  private activeJob: WorkerRequest | null = null;
  private lastState: ProcessingJobUpdate | null = null;

  private broadcast(update: ProcessingJobUpdate) {
    this.lastState = update;
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send('processing-job-update', update);
        // Keep legacy progress/status channels fed for backward compatibility
        win.webContents.send('processing-progress', {
          percent: update.stage === 'done' || update.stage === 'error' ? 0 : update.percent
        });
        win.webContents.send('processing-status', { type: 'status', message: update.message });
      }
    });
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker;

    const workerScript = path.join(__dirname, 'processingWorker.js');
    const child = utilityProcess.fork(workerScript, [], {
      serviceName: 'PeachyKareokeWorker',
      env: {
        ...process.env,
        PEACHY_IS_PACKAGED: app.isPackaged ? '1' : '0',
        PEACHY_APP_PATH: app.getAppPath(),
        PEACHY_RESOURCES_PATH: process.resourcesPath || '',
        PEACHY_USER_DATA: app.getPath('userData')
      }
    });

    child.on('message', (msg: any) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'log') {
        if (msg.level === 'error') log.error(`[Worker] ${msg.message}`);
        else if (msg.level === 'warn') log.warn(`[Worker] ${msg.message}`);
        else log.info(`[Worker] ${msg.message}`);
        return;
      }

      if (msg.type === 'progress') {
        this.broadcast({
          jobId: msg.jobId,
          songName: msg.songName,
          kind: msg.kind,
          stage: msg.stage,
          percent: msg.percent,
          message: msg.message,
          queuedCount: this.queue.length
        });
        return;
      }

      if (msg.type === 'done') {
        this.activeJob = null;
        this.broadcast({
          jobId: msg.jobId,
          songName: msg.songName,
          kind: msg.kind,
          stage: 'done',
          percent: 100,
          message: msg.warning
            ? `Stems ready (lyrics failed: ${msg.warning})`
            : msg.kind === 'lrc'
              ? 'LRC generation complete'
              : 'Ready',
          queuedCount: this.queue.length,
          lrcText: msg.lrcText,
          warning: msg.warning
        });
        this.pumpNext();
        return;
      }

      if (msg.type === 'error') {
        this.activeJob = null;
        this.broadcast({
          jobId: msg.jobId,
          songName: msg.songName,
          kind: msg.kind,
          stage: 'error',
          percent: 0,
          message: `Error: ${msg.error}`,
          queuedCount: this.queue.length,
          error: msg.error
        });
        this.pumpNext();
      }
    });

    child.on('exit', (code) => {
      log.warn(`[Worker] Exited with code ${code}`);
      if (this.worker === child) {
        this.worker = null;
      }
      if (this.activeJob) {
        const failed = this.activeJob;
        this.activeJob = null;
        const songName = failed.type === 'import' ? failed.targetName : failed.songName;
        this.broadcast({
          jobId: failed.jobId,
          songName,
          kind: failed.type,
          stage: 'error',
          percent: 0,
          message: `Error: Background worker stopped unexpectedly (code ${code})`,
          queuedCount: this.queue.length,
          error: `Worker exited with code ${code}`
        });
        this.pumpNext();
      }
    });

    this.worker = child;
    return child;
  }

  private pumpNext() {
    if (this.activeJob || this.queue.length === 0) return;
    const next = this.queue.shift()!;
    this.activeJob = next;
    const songName = next.type === 'import' ? next.targetName : next.songName;

    this.broadcast({
      jobId: next.jobId,
      songName,
      kind: next.type,
      stage: next.type === 'import' ? 'separation' : 'lyrics',
      percent: 1,
      message: next.type === 'import' ? 'Starting vocal separation...' : 'Starting lyrics generation...',
      queuedCount: this.queue.length
    });

    const worker = this.ensureWorker();
    worker.postMessage(next);
  }

  public enqueue(job: WorkerRequest) {
    this.queue.push(job);
    if (this.activeJob && this.lastState) {
      // Update queuedCount on the currently displayed job immediately
      this.broadcast({ ...this.lastState, queuedCount: this.queue.length });
    } else {
      this.pumpNext();
    }
  }

  public shutdown() {
    this.queue = [];
    this.activeJob = null;
    if (this.worker) {
      try {
        this.worker.kill();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }
}

export const processingQueue = new BackgroundProcessingQueue();
