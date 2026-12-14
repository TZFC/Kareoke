import { useState, useRef, useEffect, useCallback } from 'react';
import { GlobalConfig, SongConfig, SongItem } from '../types';

export const useConfigSync = (
  defaultSongConfig: SongConfig,
  setLocale: (l: any) => void,
  selectedSong: SongItem | null,
  setSelectedSong: React.Dispatch<React.SetStateAction<SongItem | null>>,
  setSongs: React.Dispatch<React.SetStateAction<SongItem[]>>,
  onGlobalConfigSaved: (config: GlobalConfig) => void,
  onSongConfigChanged: (changes: Partial<SongConfig>, nextConfig: SongConfig) => void
) => {
  const [globalConfig, setGlobalConfig] = useState<GlobalConfig>({
    inputDevices: [],
    outputDevices: [],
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
    routeMicToAudience: true,
    routeMicToMonitor: false,
    whisperModel: 'onnx-community/whisper-small',
    lrcLanguage: 'auto',
    karaokeUpcomingLines: 3,
    language: 'en-US'
  });
  const [songConfig, setSongConfig] = useState<SongConfig>(defaultSongConfig);

  const songConfigRef = useRef<SongConfig>(songConfig);
  songConfigRef.current = songConfig;
  const selectedSongRef = useRef<SongItem | null>(selectedSong);
  selectedSongRef.current = selectedSong;

  const songSavePendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const globalSavePendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (songSavePendingRef.current) clearTimeout(songSavePendingRef.current);
      if (globalSavePendingRef.current) clearTimeout(globalSavePendingRef.current);
    };
  }, []);

  // Single save path for global config: update state, notify live engine immediately, debounce disk write
  const saveGlobal = useCallback(
    (config: GlobalConfig) => {
      setGlobalConfig(config);
      onGlobalConfigSaved(config);
      if (globalSavePendingRef.current) clearTimeout(globalSavePendingRef.current);
      globalSavePendingRef.current = setTimeout(() => {
        window.electronAPI.saveGlobalConfig(config).catch((err) => {
          window.electronAPI.log('error', `Failed to save global config: ${err?.message || err}`);
        });
      }, 150);
    },
    [onGlobalConfigSaved]
  );

  const loadGlobalConfig = useCallback(async () => {
    const config = await window.electronAPI.loadGlobalConfig();
    setGlobalConfig(config);
    setLocale(config.language || 'en-US');
  }, [setLocale]);

  const restoreConfig = useCallback(
    (song: SongItem | null) => {
      if (!song) return;
      const incoming = song.config || {};
      const safeConfig: SongConfig = {
        ...defaultSongConfig,
        ...incoming
      };
      songConfigRef.current = safeConfig;
      setSongConfig(safeConfig);
    },
    [defaultSongConfig]
  );

  // Restore song config in memory when switching songs (do not write back to disk unnecessarily)
  useEffect(() => {
    if (selectedSong) {
      restoreConfig(selectedSong);
    }
  }, [selectedSong?.name, restoreConfig]);

  const updateConfig = useCallback(
    (changes: Partial<SongConfig>) => {
      window.electronAPI.log(
        'info',
        `User input: Updated config keys: ${Object.keys(changes)
          .map((k) => `${k}=${(changes as any)[k]}`)
          .join(', ')}`
      );
      const next: SongConfig = { ...songConfigRef.current, ...changes };
      songConfigRef.current = next;
      setSongConfig(next);

      const currentSong = selectedSongRef.current;
      if (currentSong) {
        const updatedSong: SongItem = { ...currentSong, config: next };
        setSelectedSong(updatedSong);
        setSongs((prev) => prev.map((song) => (song.name === updatedSong.name ? updatedSong : song)));

        if (songSavePendingRef.current) clearTimeout(songSavePendingRef.current);
        songSavePendingRef.current = setTimeout(() => {
          window.electronAPI.saveSongConfig(currentSong.name, next).catch((err) => {
            window.electronAPI.log('error', `Failed to save song config: ${err?.message || err}`);
          });
        }, 250);
      }

      onSongConfigChanged(changes, next);
    },
    [onSongConfigChanged, setSelectedSong, setSongs]
  );

  return {
    globalConfig,
    songConfig,
    setSongConfig,
    saveGlobal,
    loadGlobalConfig,
    updateConfig
  };
};
