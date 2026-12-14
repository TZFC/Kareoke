import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  loadSongList: () => ipcRenderer.invoke('load-song-list'),
  loadGlobalConfig: () => ipcRenderer.invoke('load-global-config'),
  saveGlobalConfig: (config: any) => ipcRenderer.invoke('save-global-config', config),
  saveSongConfig: (name: string, config: any) => ipcRenderer.invoke('save-song-config', name, config),
  processFile: (filePath: string) => ipcRenderer.invoke('process-file', filePath),
  generateSongLrc: (name: string, options?: { model?: string; language?: string }) =>
    ipcRenderer.invoke('generate-song-lrc', name, options),
  deleteSong: (name: string) => ipcRenderer.invoke('delete-song', name),
  onProgress: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('processing-progress', callback);
    return () => ipcRenderer.removeListener('processing-progress', callback);
  },
  onStatus: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('processing-status', callback);
    return () => ipcRenderer.removeListener('processing-status', callback);
  },
  onProcessingJob: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('processing-job-update', callback);
    return () => ipcRenderer.removeListener('processing-job-update', callback);
  },
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateStatus: (callback: (event: any, data: any) => void) => {
    ipcRenderer.on('update-status', callback);
    return () => ipcRenderer.removeListener('update-status', callback);
  },
  log: (level: string, message: string) => ipcRenderer.send('log-message', level, message)
});
