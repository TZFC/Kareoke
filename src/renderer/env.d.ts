/// <reference types="vite/client" />
export {};

declare global {
  interface ElectronAPI {
    loadSongList(): Promise<any[]>;
    loadGlobalConfig(): Promise<any>;
    saveGlobalConfig(config: any): Promise<boolean>;
    saveSongConfig(name: string, config: any): Promise<boolean>;
    processFile(filePath: string): Promise<{ queued: boolean; jobId: string; songName: string }>;
    generateSongLrc(
      name: string,
      options?: { model?: string; language?: string }
    ): Promise<{ queued: boolean; jobId: string; songName: string }>;
    deleteSong(name: string): Promise<boolean>;
    onProgress(callback: (event: any, data: any) => void): () => void;
    onStatus(callback: (event: any, data: any) => void): () => void;
    onProcessingJob(callback: (event: any, data: any) => void): () => void;
    getAppVersion(): Promise<string>;
    checkForUpdates(): Promise<any>;
    installUpdate(): Promise<void>;
    onUpdateStatus(callback: (event: any, data: any) => void): () => void;
    log(level: string, message: string): void;
  }

  interface Window {
    electronAPI: ElectronAPI;
  }
}
