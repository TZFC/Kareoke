import { useRef, useState, useCallback, MutableRefObject } from 'react';
import { SongItem, SongConfig, GlobalConfig } from '../types';
import { loadAudioBuffer } from '../utils/audio';
import {
  PlaybackNodes,
  disconnectPlaybackNodes,
  buildPlaybackGraph,
  schedulePlaybackSources
} from '../utils/playbackGraph';
import { t } from '../i18n';

export const usePlaybackEngine = (
  locale: string,
  globalConfigRef: MutableRefObject<GlobalConfig>,
  songConfigRef: MutableRefObject<SongConfig>,
  selectedSongRef: MutableRefObject<SongItem | null>,
  setStatusMessage: (msg: string) => void,
  audienceContextRef: MutableRefObject<AudioContext | null>,
  monitorContextRef: MutableRefObject<AudioContext | null>,
  needBuildAudioContext: (gConfig: GlobalConfig) => Promise<void>,
  startMicInput: (aud: AudioContext, mon: AudioContext, gConfig: GlobalConfig) => Promise<void>,
  stopMicInput: () => void
) => {
  const [playing, setPlaying] = useState(false);
  const currentTimeRef = useRef(0);
  const [duration, setDuration] = useState(0);
  const [seekVersion, setSeekVersion] = useState(0);
  const durationRef = useRef(0);
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const playingRef = useRef(false);
  const playStartRef = useRef<number>(0);
  const pauseOffsetRef = useRef<number>(0);
  const autoScrollFrame = useRef<number | null>(null);
  const startRequestIdRef = useRef(0);
  const loadRequestIdRef = useRef(0);

  const instrumentBufferRef = useRef<AudioBuffer | null>(null);
  const vocalBufferRef = useRef<AudioBuffer | null>(null);
  const playSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playbackNodesRef = useRef<PlaybackNodes>({});

  const stopSourcesOnly = useCallback(() => {
    playSourcesRef.current.forEach((src) => {
      try { src.stop(); } catch {}
      try { src.disconnect(); } catch {}
    });
    playSourcesRef.current = [];
    disconnectPlaybackNodes(playbackNodesRef.current);
    playbackNodesRef.current = {};
  }, []);

  const stopPlayback = useCallback(() => {
    startRequestIdRef.current += 1;
    playingRef.current = false;
    setPlaying(false);
    stopSourcesOnly();
    stopMicInput();
    pauseOffsetRef.current = currentTimeRef.current;
    if (autoScrollFrame.current !== null) {
      cancelAnimationFrame(autoScrollFrame.current);
      autoScrollFrame.current = null;
    }
  }, [stopSourcesOnly, stopMicInput]);

  const syncProgress = useCallback(() => {
    if (!playingRef.current || !audienceContextRef.current) return;
    const totalDuration = durationRef.current;
    const elapsed = Math.max(0, audienceContextRef.current.currentTime - playStartRef.current);
    const clamped = Math.min(pauseOffsetRef.current + elapsed, totalDuration);
    currentTimeRef.current = clamped;

    if (totalDuration > 0 && clamped >= totalDuration) {
      stopPlayback();
      currentTimeRef.current = 0;
      pauseOffsetRef.current = 0;
      setSeekVersion((v) => v + 1);
    } else {
      autoScrollFrame.current = requestAnimationFrame(syncProgress);
    }
  }, [audienceContextRef, stopPlayback]);

  /**
   * Reschedules only the instrumental & vocal AudioBufferSourceNodes while keeping
   * the live microphone stream & DSP chain completely uninterrupted (zero mic dropout on seek/offset/pitch).
   */
  const rescheduleSourcesOnly = useCallback(
    (targetTime?: number) => {
      if (!playingRef.current) return;
      const audienceCtx = audienceContextRef.current;
      const monitorCtx = monitorContextRef.current;
      const instBuffer = instrumentBufferRef.current;
      const vocBuffer = vocalBufferRef.current;
      if (
        !audienceCtx ||
        !monitorCtx ||
        audienceCtx.state === 'closed' ||
        monitorCtx.state === 'closed' ||
        !instBuffer ||
        !vocBuffer
      ) {
        return;
      }

      const nextPos = Math.max(
        0,
        Math.min(targetTime ?? currentTimeRef.current, durationRef.current)
      );
      stopSourcesOnly();
      currentTimeRef.current = nextPos;
      pauseOffsetRef.current = nextPos;

      const graph = buildPlaybackGraph(audienceCtx, monitorCtx, instBuffer, vocBuffer, songConfigRef.current);
      playbackNodesRef.current = graph.nodes;

      const { activeSources, audienceStartTime } = schedulePlaybackSources(
        graph,
        audienceCtx,
        monitorCtx,
        instBuffer,
        vocBuffer,
        nextPos,
        songConfigRef.current.offsetMs
      );
      playSourcesRef.current = activeSources;
      playStartRef.current = audienceStartTime;
      setSeekVersion((v) => v + 1);
    },
    [audienceContextRef, monitorContextRef, songConfigRef, stopSourcesOnly]
  );

  const startPlayback = useCallback(async () => {
    const requestId = ++startRequestIdRef.current;
    try {
      window.electronAPI.log('info', 'startPlayback: Initiated');
      const selSong = selectedSongRef.current;
      if (!selSong || !instrumentBufferRef.current || !vocalBufferRef.current) {
        window.electronAPI.log('warn', 'startPlayback: Missing song or buffers');
        setStatusMessage(t(localeRef.current, 'errorNoSong'));
        return;
      }

      const gConfig = globalConfigRef.current;
      const sConfig = songConfigRef.current;

      const needsMic = gConfig.routeMicToAudience || gConfig.routeMicToMonitor;
      const needsAudience =
        sConfig.routeBackingToAudience || sConfig.routeVocalToAudience || gConfig.routeMicToAudience;
      const needsMonitor =
        sConfig.routeBackingToMonitor || sConfig.routeVocalToMonitor || gConfig.routeMicToMonitor;

      const missingDevices: string[] = [];
      if (needsMic && !gConfig.microphoneDevice) missingDevices.push(t(localeRef.current, 'microphoneDevice'));
      if (needsAudience && !gConfig.audienceDevice) missingDevices.push(t(localeRef.current, 'audienceDevice'));
      if (needsMonitor && !gConfig.monitorDevice) missingDevices.push(t(localeRef.current, 'monitorDevice'));
      if (missingDevices.length > 0) {
        const msg = t(localeRef.current, 'selectDevicesBeforePlay').replace('{devices}', missingDevices.join(', '));
        window.electronAPI.log('warn', `startPlayback: ${msg}`);
        setStatusMessage(msg);
        return;
      }

      window.electronAPI.log('info', 'startPlayback: Ensuring AudioContexts are built');
      await needBuildAudioContext(gConfig);
      if (requestId !== startRequestIdRef.current) return;

      const audienceCtx = audienceContextRef.current!;
      const monitorCtx = monitorContextRef.current!;

      if (audienceCtx.state === 'suspended') {
        window.electronAPI.log('info', 'startPlayback: Resuming Audience Context');
        await audienceCtx.resume();
      }
      if (monitorCtx.state === 'suspended') {
        window.electronAPI.log('info', 'startPlayback: Resuming Monitor Context');
        await monitorCtx.resume();
      }
      if (requestId !== startRequestIdRef.current) return;

      stopSourcesOnly();

      // Start mic BEFORE capturing playback timestamps so getUserMedia latency doesn't desync tracks
      window.electronAPI.log('info', 'startPlayback: Starting Mic Input');
      await startMicInput(audienceCtx, monitorCtx, gConfig);
      if (requestId !== startRequestIdRef.current) {
        stopMicInput();
        return;
      }

      const instBuffer = instrumentBufferRef.current!;
      const vocBuffer = vocalBufferRef.current!;

      if (durationRef.current > 0 && pauseOffsetRef.current >= durationRef.current - 0.05) {
        pauseOffsetRef.current = 0;
        currentTimeRef.current = 0;
      }

      const graph = buildPlaybackGraph(audienceCtx, monitorCtx, instBuffer, vocBuffer, sConfig);
      playbackNodesRef.current = graph.nodes;

      const { activeSources, audienceStartTime } = schedulePlaybackSources(
        graph,
        audienceCtx,
        monitorCtx,
        instBuffer,
        vocBuffer,
        pauseOffsetRef.current,
        sConfig.offsetMs
      );

      playSourcesRef.current = activeSources;
      playStartRef.current = audienceStartTime;
      playingRef.current = true;
      setPlaying(true);
      setStatusMessage(t(localeRef.current, 'playback'));
      window.electronAPI.log('info', 'startPlayback: Success');

      if (autoScrollFrame.current !== null) cancelAnimationFrame(autoScrollFrame.current);
      autoScrollFrame.current = requestAnimationFrame(syncProgress);
    } catch (err: any) {
      window.electronAPI.log('error', `startPlayback crashed: ${err.message}\n${err.stack}`);
      setStatusMessage(`Error: ${err.message}`);
    }
  }, [
    audienceContextRef,
    monitorContextRef,
    globalConfigRef,
    songConfigRef,
    selectedSongRef,
    setStatusMessage,
    needBuildAudioContext,
    stopSourcesOnly,
    startMicInput,
    stopMicInput,
    syncProgress
  ]);

  const pausePlayback = useCallback(() => {
    window.electronAPI.log('info', 'User input: pausePlayback');
    stopPlayback();
  }, [stopPlayback]);

  const seekTo = useCallback(
    (time: number) => {
      window.electronAPI.log('info', `User input: seekTo ${time.toFixed(2)}s`);
      const clamped = Math.max(0, Math.min(time, durationRef.current));
      if (playingRef.current) {
        // Keep mic stream alive during seek (zero mic dropout)
        rescheduleSourcesOnly(clamped);
      } else {
        currentTimeRef.current = clamped;
        pauseOffsetRef.current = clamped;
        setSeekVersion((v) => v + 1);
      }
    },
    [rescheduleSourcesOnly]
  );

  const clearBuffers = useCallback(() => {
    loadRequestIdRef.current += 1;
    stopPlayback();
    instrumentBufferRef.current = null;
    vocalBufferRef.current = null;
    currentTimeRef.current = 0;
    pauseOffsetRef.current = 0;
    durationRef.current = 0;
    setDuration(0);
    setSeekVersion((v) => v + 1);
  }, [stopPlayback]);

  const loadBuffers = useCallback(
    async (song: SongItem) => {
      const loadId = ++loadRequestIdRef.current;
      try {
        stopPlayback();
        currentTimeRef.current = 0;
        pauseOffsetRef.current = 0;
        setSeekVersion((v) => v + 1);
        window.electronAPI.log('info', `loadBuffers: Starting parallel load for "${song.name}"`);

        await needBuildAudioContext(globalConfigRef.current);
        if (loadId !== loadRequestIdRef.current) return;

        const context = audienceContextRef.current!;

        // Fetch and decode instrumental + vocal stems concurrently
        const [instrumental, vocal] = await Promise.all([
          loadAudioBuffer(song.instrumentalPath, context),
          loadAudioBuffer(song.vocalPath, context)
        ]);
        if (loadId !== loadRequestIdRef.current) return;

        instrumentBufferRef.current = instrumental;
        vocalBufferRef.current = vocal;

        const newDuration = Math.max(instrumental.duration, vocal.duration);
        durationRef.current = newDuration;
        setDuration(newDuration);
        setSeekVersion((v) => v + 1);
        window.electronAPI.log('info', `loadBuffers: Complete for "${song.name}"`);
      } catch (err: any) {
        if (loadId !== loadRequestIdRef.current) return;
        window.electronAPI.log('error', `loadBuffers CRASHED: ${err.message}\n${err.stack}`);
        setStatusMessage(t(localeRef.current, 'failedToLoadAudio').replace('{error}', err.message));
      }
    },
    [audienceContextRef, globalConfigRef, needBuildAudioContext, setStatusMessage, stopPlayback]
  );

  return {
    playing,
    playingRef,
    currentTimeRef,
    duration,
    seekVersion,
    playbackNodesRef,
    startPlayback,
    pausePlayback,
    stopPlayback,
    seekTo,
    rescheduleSourcesOnly,
    loadBuffers,
    clearBuffers
  };
};
