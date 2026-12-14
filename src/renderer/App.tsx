import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { t, Locale } from './i18n';
import { SongConfig, SongItem, GlobalConfig } from './types';
import { parseLrc } from './utils/helpers';
import { useAudioDevices } from './hooks/useAudioDevices';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useSongLibrary } from './hooks/useSongLibrary';
import { useConfigSync } from './hooks/useConfigSync';

// Components
import { DeviceSelector } from './components/DeviceSelector';
import { SongSelector } from './components/SongSelector';
import { PlaybackControls } from './components/PlaybackControls';
import { MixerPanel } from './components/MixerPanel';
import { MicMixerPanel } from './components/MicMixerPanel';
import { LyricsNotesPanel } from './components/LyricsNotesPanel';
import { KaraokeStage } from './components/KaraokeStage';
import { ErrorBoundary } from './components/ErrorBoundary';

// Global error/rejection catchers
window.addEventListener('error', (event) => {
  window.electronAPI?.log('error', `Global Error: ${event.message} at ${event.filename}:${event.lineno}`);
});
window.addEventListener('unhandledrejection', (event) => {
  window.electronAPI?.log('error', `Unhandled Promise Rejection: ${event.reason}`);
});
window.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const btn = target.closest('button');
  if (btn) {
    const btnText = btn.innerText?.trim() || btn.title?.trim() || 'Unknown Button';
    window.electronAPI?.log('info', `User input: Clicked button "${btnText}"`);
  }
});

const defaultSongConfig: SongConfig = {
  instrumentalVolume: 0.85,
  instrumentalPitch: 0,
  vocalVolume: 0.95,
  vocalPitch: 0,
  offsetMs: 0,
  notes: '',
  lrcText: '',
  autoScroll: true,
  routeBackingToAudience: true,
  routeBackingToMonitor: true,
  routeVocalToAudience: false,
  routeVocalToMonitor: true,
  preferVideo: true
};

function App() {
  const [locale, setLocale] = useState<Locale>('en-US');
  const [selectedSong, setSelectedSong] = useState<SongItem | null>(null);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState(t('en-US', 'statusReady'));
  const { devices, initializeDevices } = useAudioDevices();
  const [activeTab, setActiveTab] = useState<'lyrics' | 'notes'>('lyrics');
  const [editingLrc, setEditingLrc] = useState(false);

  // Refs bridging hooks cleanly without declaration-order or stale-closure bugs
  const setSongConfigRef = useRef<(config: SongConfig) => void>(() => {});
  const clearBuffersRef = useRef<() => void>(() => {});
  const updateMicParamsRef = useRef<(config?: GlobalConfig) => void>(() => {});
  const playingRef = useRef(false);
  const seekToRef = useRef<(time: number) => void>(() => {});
  const currentTimeBridgeRef = useRef<React.MutableRefObject<number>>({ current: 0 });

  const handleSetSongConfig = useCallback((config: SongConfig) => {
    setSongConfigRef.current(config);
  }, []);

  const handleSelectedSongDeleted = useCallback(() => {
    clearBuffersRef.current();
  }, []);

  const handleGlobalConfigSaved = useCallback((nextGlobal: GlobalConfig) => {
    updateMicParamsRef.current(nextGlobal);
  }, []);

  const handleSongConfigChanged = useCallback((changes: Partial<SongConfig>) => {
    const needsGraphRebuild =
      changes.offsetMs !== undefined ||
      changes.routeBackingToAudience !== undefined ||
      changes.routeBackingToMonitor !== undefined ||
      changes.routeVocalToAudience !== undefined ||
      changes.routeVocalToMonitor !== undefined;

    if (playingRef.current && needsGraphRebuild) {
      window.electronAPI.log('info', 'Live playback routing/offset changed. Rebuilding audio graph.');
      // Defer to next microtask after React commits updated songConfigRef
      queueMicrotask(() => {
        seekToRef.current(currentTimeBridgeRef.current.current);
      });
    }
  }, []);

  // Hook 1: Song Library Management
  const {
    songs,
    setSongs,
    searchTerm,
    setSearchTerm,
    refreshSongList,
    handleDeleteSong,
    handleRenameSong,
    onDrop
  } = useSongLibrary(
    locale,
    setStatusMessage,
    setProgress,
    defaultSongConfig,
    selectedSong,
    setSelectedSong,
    handleSetSongConfig,
    handleSelectedSongDeleted
  );

  // Hook 2: Config Syncing
  const {
    globalConfig,
    songConfig,
    setSongConfig,
    saveGlobal,
    loadGlobalConfig,
    updateConfig
  } = useConfigSync(
    defaultSongConfig,
    setLocale,
    selectedSong,
    setSelectedSong,
    setSongs,
    handleGlobalConfigSaved,
    handleSongConfigChanged
  );
  setSongConfigRef.current = setSongConfig;

  // Hook 3: Audio Engine
  const {
    playing,
    currentTimeRef,
    duration,
    startPlayback,
    pausePlayback,
    seekTo,
    loadBuffers,
    clearBuffers,
    updateMicParams
  } = useAudioEngine(locale, globalConfig, songConfig, selectedSong, setStatusMessage);

  clearBuffersRef.current = clearBuffers;
  updateMicParamsRef.current = updateMicParams;
  playingRef.current = playing;
  seekToRef.current = seekTo;
  currentTimeBridgeRef.current = currentTimeRef;

  const parsedLyrics = useMemo(() => {
    return parseLrc(songConfig.lrcText || '');
  }, [songConfig.lrcText]);

  const searchResults = useMemo(() => {
    if (!searchTerm.trim()) return songs.slice(0, 5);
    const lower = searchTerm.toLowerCase();
    return songs
      .filter((song) => {
        const display = (song.config?.displayName || song.name).toLowerCase();
        return display.includes(lower) || song.name.toLowerCase().includes(lower);
      })
      .slice(0, 5);
  }, [searchTerm, songs]);

  useEffect(() => {
    const init = async () => {
      await initializeDevices();
      await loadGlobalConfig();
      await refreshSongList();
    };
    init();

    const unsubProgress = window.electronAPI.onProgress((_, data) => setProgress(data.percent));
    const unsubStatus = window.electronAPI.onStatus((_, data) => setStatusMessage(data.message));

    return () => {
      unsubProgress?.();
      unsubStatus?.();
    };
  }, [initializeDevices, loadGlobalConfig, refreshSongList]);

  const localeRef = useRef(locale);
  localeRef.current = locale;

  useEffect(() => {
    if (selectedSong) {
      loadBuffers(selectedSong).catch(() => setStatusMessage(t(localeRef.current, 'unableToLoadAudioBuffers')));
    }
  }, [selectedSong?.name, loadBuffers]);

  useEffect(() => {
    setStatusMessage(t(locale, 'statusReady'));
  }, [locale]);

  const onDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t(locale, 'appTitle')}</h1>
          <p className="subtext">{t(locale, 'feedback')}</p>
        </div>
        <div className="language-switcher">
          <label>{t(locale, 'language')}</label>
          <select
            value={locale}
            onChange={(e) => {
              const language = e.target.value as Locale;
              setLocale(language);
              saveGlobal({ ...globalConfig, language });
            }}
          >
            <option value="en-US">{t(locale, 'english')}</option>
            <option value="zh-CN">{t(locale, 'chinese')}</option>
          </select>
        </div>
      </div>
      <div className="container">
        <div className="panel">
          <SongSelector
            locale={locale}
            progress={progress}
            statusMessage={statusMessage}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            searchResults={searchResults}
            selectedSong={selectedSong}
            setSelectedSong={setSelectedSong}
            onDrop={onDrop}
            onDragOver={onDragOver}
            handleRenameSong={handleRenameSong}
            handleDeleteSong={handleDeleteSong}
          />

          <PlaybackControls
            locale={locale}
            playing={playing}
            currentTimeRef={currentTimeRef}
            duration={duration}
            offsetMs={songConfig.offsetMs}
            startPlayback={startPlayback}
            pausePlayback={pausePlayback}
            seekTo={seekTo}
            updateConfig={updateConfig}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}>
          <KaraokeStage
            locale={locale}
            playing={playing}
            selectedSong={selectedSong}
            globalConfig={globalConfig}
            songConfig={songConfig}
            saveGlobal={saveGlobal}
            updateConfig={updateConfig}
            currentTimeRef={currentTimeRef}
            duration={duration}
          />

          <DeviceSelector
            locale={locale}
            globalConfig={globalConfig}
            songConfig={songConfig}
            devices={devices}
            saveGlobal={saveGlobal}
            updateConfig={updateConfig}
          />

          <div className="panel">
            <MixerPanel locale={locale} songConfig={songConfig} updateConfig={updateConfig} />
          </div>
        </div>

        <div className="panel note-panel" style={{ flexGrow: 1, minHeight: 0 }}>
          <MicMixerPanel locale={locale} globalConfig={globalConfig} saveGlobal={saveGlobal} />

          <LyricsNotesPanel
            locale={locale}
            playing={playing}
            selectedSong={selectedSong}
            globalConfig={globalConfig}
            saveGlobal={saveGlobal}
            songConfig={songConfig}
            updateConfig={updateConfig}
            setStatusMessage={setStatusMessage}
            setProgress={setProgress}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            editingLrc={editingLrc}
            setEditingLrc={setEditingLrc}
            parsedLyrics={parsedLyrics}
            currentTimeRef={currentTimeRef}
            duration={duration}
          />

          <div className="footer">
            <span>{t(locale, 'feedback')}</span>
            <span>
              {selectedSong ? selectedSong.config?.displayName || selectedSong.name : t(locale, 'noSongs')}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

export default function WrappedApp() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
