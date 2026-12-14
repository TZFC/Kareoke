import { useRef, useEffect, useCallback } from 'react';
import { SongItem, SongConfig, GlobalConfig } from '../types';
import { useAudioContexts } from './useAudioContexts';
import { useMicEngine } from './useMicEngine';
import { usePlaybackEngine } from './usePlaybackEngine';

export const useAudioEngine = (
  locale: string,
  globalConfig: GlobalConfig,
  songConfig: SongConfig,
  selectedSong: SongItem | null,
  setStatusMessage: (msg: string) => void
) => {
  // Update refs synchronously on render so callbacks never observe stale config
  const globalConfigRef = useRef(globalConfig);
  const songConfigRef = useRef(songConfig);
  const selectedSongRef = useRef(selectedSong);
  globalConfigRef.current = globalConfig;
  songConfigRef.current = songConfig;
  selectedSongRef.current = selectedSong;

  const { audienceContextRef, monitorContextRef, needBuildAudioContext } = useAudioContexts(globalConfig);
  const { startMicInput, stopMicInput, updateMicParams, micStreamRef } = useMicEngine();

  const {
    playing,
    playingRef,
    currentTimeRef,
    duration,
    playbackNodesRef,
    startPlayback,
    pausePlayback,
    stopPlayback,
    seekTo,
    loadBuffers,
    clearBuffers
  } = usePlaybackEngine(
    locale,
    globalConfigRef,
    songConfigRef,
    selectedSongRef,
    setStatusMessage,
    audienceContextRef,
    monitorContextRef,
    needBuildAudioContext,
    startMicInput,
    stopMicInput
  );

  // Apply live volume and pitch changes instantly
  useEffect(() => {
    const nodes = playbackNodesRef.current;
    if (nodes.audInstGain) nodes.audInstGain.gain.value = songConfig.instrumentalVolume;
    if (nodes.monInstGain) nodes.monInstGain.gain.value = songConfig.instrumentalVolume;
    if (nodes.audVocGain) nodes.audVocGain.gain.value = songConfig.vocalVolume;
    if (nodes.monVocGain) nodes.monVocGain.gain.value = songConfig.vocalVolume;

    if (nodes.stNodeAudInst) nodes.stNodeAudInst.pitchSemitones.value = songConfig.instrumentalPitch;
    if (nodes.stNodeMonInst) nodes.stNodeMonInst.pitchSemitones.value = songConfig.instrumentalPitch;
    if (nodes.stNodeAudVoc) nodes.stNodeAudVoc.pitchSemitones.value = songConfig.vocalPitch;
    if (nodes.stNodeMonVoc) nodes.stNodeMonVoc.pitchSemitones.value = songConfig.vocalPitch;

    if (playingRef.current) {
      window.electronAPI.log(
        'info',
        `Live audio param updated: InstVol=${songConfig.instrumentalVolume.toFixed(2)}, VocVol=${songConfig.vocalVolume.toFixed(2)}, InstPitch=${songConfig.instrumentalPitch}, VocPitch=${songConfig.vocalPitch}`
      );
    }
  }, [
    songConfig.instrumentalVolume,
    songConfig.vocalVolume,
    songConfig.instrumentalPitch,
    songConfig.vocalPitch,
    playbackNodesRef,
    playingRef
  ]);

  // Restart mic input live when the user switches microphone device or enables mic routing while playing
  const prevMicDeviceRef = useRef(globalConfig.microphoneDevice);
  useEffect(() => {
    const prevDevice = prevMicDeviceRef.current;
    prevMicDeviceRef.current = globalConfig.microphoneDevice;
    if (
      prevDevice !== globalConfig.microphoneDevice &&
      playingRef.current &&
      audienceContextRef.current &&
      monitorContextRef.current &&
      audienceContextRef.current.state !== 'closed' &&
      monitorContextRef.current.state !== 'closed'
    ) {
      startMicInput(audienceContextRef.current, monitorContextRef.current, globalConfig);
    }
  }, [globalConfig, playingRef, audienceContextRef, monitorContextRef, startMicInput]);

  // Keep latest stopPlayback in a ref so cleanup runs ONLY on true component unmount
  const stopPlaybackRef = useRef(stopPlayback);
  stopPlaybackRef.current = stopPlayback;

  useEffect(() => {
    return () => {
      stopPlaybackRef.current();
      if (audienceContextRef.current && audienceContextRef.current.state !== 'closed') {
        audienceContextRef.current.close().catch(() => {});
      }
      audienceContextRef.current = null;
      if (monitorContextRef.current && monitorContextRef.current.state !== 'closed') {
        monitorContextRef.current.close().catch(() => {});
      }
      monitorContextRef.current = null;
    };
  }, [audienceContextRef, monitorContextRef]);

  const handleUpdateMicParams = useCallback(
    (nextConfig?: GlobalConfig) => {
      const cfg = nextConfig ?? globalConfigRef.current;
      const micWanted = Boolean(cfg.routeMicToAudience || cfg.routeMicToMonitor);
      if (playingRef.current) {
        if (
          micWanted &&
          !micStreamRef.current &&
          cfg.microphoneDevice &&
          audienceContextRef.current &&
          monitorContextRef.current &&
          audienceContextRef.current.state !== 'closed' &&
          monitorContextRef.current.state !== 'closed'
        ) {
          startMicInput(audienceContextRef.current, monitorContextRef.current, cfg);
          return;
        }
        if (!micWanted && micStreamRef.current) {
          stopMicInput();
          return;
        }
      }
      updateMicParams(cfg);
    },
    [updateMicParams, startMicInput, stopMicInput, micStreamRef, playingRef, audienceContextRef, monitorContextRef]
  );

  return {
    playing,
    currentTimeRef,
    duration,
    startPlayback,
    pausePlayback,
    stopPlayback,
    seekTo,
    loadBuffers,
    clearBuffers,
    updateMicParams: handleUpdateMicParams,
    needBuildAudioContext: () => needBuildAudioContext(globalConfigRef.current)
  };
};
