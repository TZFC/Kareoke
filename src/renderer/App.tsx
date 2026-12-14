import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { t, Locale } from './i18n';
import { SongConfig, SongItem, GlobalConfig, ProcessingJobState } from './types';
import { useAudioDevices } from './hooks/useAudioDevices';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useSongLibrary } from './hooks/useSongLibrary';
import { useConfigSync } from './hooks/useConfigSync';
import { usePanelLayout } from './hooks/usePanelLayout';

import { DeviceSelector } from './components/DeviceSelector';
import { MicEqControls, MicReverbPanel } from './components/MicMixerPanel';
import { RoutingMatrix } from './components/RoutingMatrix';
import { SongSelector } from './components/SongSelector';
import { PlaybackControls } from './components/PlaybackControls';
import { MixerPanel } from './components/MixerPanel';
import { LyricsNotesPanel, RightPanelTab } from './components/LyricsNotesPanel';
import { KaraokeStage } from './components/KaraokeStage';
import { UpdateButton } from './components/UpdateButton';
import { HorizontalResizeHandle, VerticalResizeHandle } from './components/ResizeHandles';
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
  linkPitchShift: true,
  offsetMs: 0,
  videoOffsetMs: 0,
  notes: '',
  lrcText: '',
  autoScroll: true,
  routeBackingToAudience: true,
  routeBackingToMonitor: true,
  routeVocalToAudience: false,
  routeVocalToMonitor: true,
  stageMode: 'video'
};

function App() {
  const [locale, setLocale] = useState<Locale>('en-US');
  const [selectedSong, setSelectedSong] = useState<SongItem | null>(null);
  const [processingJob, setProcessingJob] = useState<ProcessingJobState | null>(null);
  const [statusMessage, setStatusMessage] = useState(t('en-US', 'statusReady'));
  const { devices, initializeDevices } = useAudioDevices();
  const [activeTab, setActiveTab] = useState<RightPanelTab>('merged');
  const jobClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs bridging hooks cleanly without declaration-order or stale-closure bugs
  const setSongConfigRef = useRef<(config: SongConfig) => void>(() => {});
  const clearBuffersRef = useRef<() => void>(() => {});
  const updateMicParamsRef = useRef<(config?: GlobalConfig) => void>(() => {});
  const playingRef = useRef(false);
  const rescheduleSourcesRef = useRef<() => void>(() => {});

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
    // Reschedule only stem sources on timing offset change (keeps mic uninterrupted)
    if (playingRef.current && changes.offsetMs !== undefined) {
      window.electronAPI.log('info', 'Live playback offset changed. Rescheduling stem sources.');
      queueMicrotask(() => {
        rescheduleSourcesRef.current();
      });
    }
  }, []);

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
    defaultSongConfig,
    selectedSong,
    setSelectedSong,
    handleSetSongConfig,
    handleSelectedSongDeleted
  );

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

  const {
    playing,
    currentTimeRef,
    duration,
    seekVersion,
    startPlayback,
    pausePlayback,
    seekTo,
    rescheduleSourcesOnly,
    loadBuffers,
    clearBuffers,
    updateMicParams
  } = useAudioEngine(locale, globalConfig, songConfig, selectedSong, setStatusMessage);

  const { layout, activeDragKey, startResize, resetAxes } = usePanelLayout(globalConfig, saveGlobal);
  const devicesPanelRef = useRef<HTMLDivElement | null>(null);
  const mixPanelRef = useRef<HTMLDivElement | null>(null);

  clearBuffersRef.current = clearBuffers;
  updateMicParamsRef.current = updateMicParams;
  playingRef.current = playing;
  rescheduleSourcesRef.current = rescheduleSourcesOnly;

  // Show full scrollable song library (filtered by search term when typed)
  const searchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter((song) => {
      const display = (song.config?.displayName || song.name).toLowerCase();
      return display.includes(q) || song.name.toLowerCase().includes(q);
    });
  }, [searchTerm, songs]);

  const selectedSongNameRef = useRef<string | null>(null);
  selectedSongNameRef.current = selectedSong?.name ?? null;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  useEffect(() => {
    const init = async () => {
      await initializeDevices();
      await loadGlobalConfig();
      await refreshSongList();
    };
    init();

    const unsubJob = window.electronAPI.onProcessingJob((_, update: ProcessingJobState) => {
      if (jobClearTimerRef.current) {
        clearTimeout(jobClearTimerRef.current);
        jobClearTimerRef.current = null;
      }
      setProcessingJob(update);

      if (update.stage === 'done') {
        if (update.kind === 'lrc') {
          refreshSongList(update.songName);
          if (selectedSongNameRef.current === update.songName) {
            setStatusMessage(
              update.lrcText && update.lrcText.trim()
                ? t(localeRef.current, 'lrcGenerated')
                : t(localeRef.current, 'lrcEmpty')
            );
          }
        } else if (update.kind === 'nmn') {
          refreshSongList(update.songName);
          if (selectedSongNameRef.current === update.songName) {
            setStatusMessage(
              update.notesText && update.notesText.trim()
                ? t(localeRef.current, 'scoreGenerated')
                : t(localeRef.current, 'scoreEmpty')
            );
          }
        } else {
          refreshSongList();
          setStatusMessage(update.warning ? update.message : t(localeRef.current, 'statusReady'));
        }
        if (update.queuedCount === 0) {
          jobClearTimerRef.current = setTimeout(() => {
            setProcessingJob((prev) => (prev?.jobId === update.jobId && prev.stage === 'done' ? null : prev));
          }, 3000);
        }
      } else if (update.stage === 'error') {
        refreshSongList();
      }
    });

    return () => {
      unsubJob?.();
      if (jobClearTimerRef.current) clearTimeout(jobClearTimerRef.current);
    };
  }, [initializeDevices, loadGlobalConfig, refreshSongList]);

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
    <div className="studio-shell">
      <header className="studio-header">
        <div className="studio-brand">
          <h1>{t(locale, 'appTitle')}</h1>
          <span className="status-badge" title={statusMessage}>
            {statusMessage}
          </span>
        </div>

        <div className="studio-header-actions">
          <UpdateButton locale={locale} />

          <select
            className="header-lang-select"
            aria-label={t(locale, 'language')}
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
      </header>

      <main
        className="studio-grid"
        style={{
          gridTemplateColumns: `${layout.leftWidth}px 10px minmax(420px, 1fr) 10px ${layout.rightWidth}px`
        }}
      >
        <SongSelector
          locale={locale}
          processingJob={processingJob}
          dismissProcessingJob={() => setProcessingJob(null)}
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

        <VerticalResizeHandle
          axis="left"
          dragKey="left"
          activeDragKey={activeDragKey}
          startResize={startResize}
          resetAxes={resetAxes}
        />

        <section className="center-stage-col">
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
            seekVersion={seekVersion}
          />

          <HorizontalResizeHandle
            axis="stageBottom"
            activeDragKey={activeDragKey}
            startResize={startResize}
            resetAxes={resetAxes}
          />

          <div className="resizable-row-slot" style={{ height: layout.transportHeight }}>
            <PlaybackControls
              locale={locale}
              playing={playing}
              hasVideo={Boolean(selectedSong?.hasVideo)}
              currentTimeRef={currentTimeRef}
              duration={duration}
              seekVersion={seekVersion}
              offsetMs={songConfig.offsetMs}
              videoOffsetMs={songConfig.videoOffsetMs || 0}
              startPlayback={startPlayback}
              pausePlayback={pausePlayback}
              seekTo={seekTo}
              updateConfig={updateConfig}
            />
          </div>

          <HorizontalResizeHandle
            axis="transportBottom"
            activeDragKey={activeDragKey}
            startResize={startResize}
            resetAxes={resetAxes}
          />

          <div
            ref={devicesPanelRef}
            className="panel devices-mic-panel"
            style={{
              height: layout.devicesMicHeight,
              gridTemplateColumns: `${layout.devicesSplit}fr 10px ${1 - layout.devicesSplit}fr`
            }}
          >
            <div className="devices-mic-left">
              <DeviceSelector
                locale={locale}
                globalConfig={globalConfig}
                devices={devices}
                saveGlobal={saveGlobal}
              />
              <MicEqControls
                locale={locale}
                globalConfig={globalConfig}
                saveGlobal={saveGlobal}
              />
            </div>

            <VerticalResizeHandle
              axis="devicesSplit"
              dragKey="devicesSplit"
              activeDragKey={activeDragKey}
              inner
              containerRef={devicesPanelRef}
              startResize={startResize}
              resetAxes={resetAxes}
            />

            <MicReverbPanel
              locale={locale}
              globalConfig={globalConfig}
              saveGlobal={saveGlobal}
            />
          </div>

          <HorizontalResizeHandle
            axis="devicesBottom"
            activeDragKey={activeDragKey}
            startResize={startResize}
            resetAxes={resetAxes}
          />

          <div
            ref={mixPanelRef}
            className="panel mix-routing-strip"
            style={{
              height: layout.mixStripHeight,
              gridTemplateColumns: `${layout.mixSplit}fr 10px ${1 - layout.mixSplit}fr`
            }}
          >
            <MixerPanel locale={locale} songConfig={songConfig} updateConfig={updateConfig} />

            <VerticalResizeHandle
              axis="mixSplit"
              dragKey="mixSplit"
              activeDragKey={activeDragKey}
              inner
              containerRef={mixPanelRef}
              startResize={startResize}
              resetAxes={resetAxes}
            />

            <RoutingMatrix
              locale={locale}
              globalConfig={globalConfig}
              songConfig={songConfig}
              saveGlobal={saveGlobal}
              updateConfig={updateConfig}
            />
          </div>
        </section>

        <VerticalResizeHandle
          axis="right"
          dragKey="right"
          activeDragKey={activeDragKey}
          startResize={startResize}
          resetAxes={resetAxes}
        />

        <aside className="panel right-studio-panel">
          <LyricsNotesPanel
            locale={locale}
            playing={playing}
            selectedSong={selectedSong}
            globalConfig={globalConfig}
            saveGlobal={saveGlobal}
            songConfig={songConfig}
            updateConfig={updateConfig}
            setStatusMessage={setStatusMessage}
            isGeneratingLrc={Boolean(
              processingJob &&
                processingJob.kind === 'lrc' &&
                processingJob.songName === selectedSong?.name &&
                processingJob.stage !== 'done' &&
                processingJob.stage !== 'error'
            )}
            isGeneratingScore={Boolean(
              processingJob &&
                processingJob.kind === 'nmn' &&
                processingJob.songName === selectedSong?.name &&
                processingJob.stage !== 'done' &&
                processingJob.stage !== 'error'
            )}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            currentTimeRef={currentTimeRef}
            duration={duration}
            seekVersion={seekVersion}
          />
        </aside>
      </main>
    </div>
  );
}

export default function WrappedApp() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
