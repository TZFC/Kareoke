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
    seekVersion,
    playbackNodesRef,
    startPlayback,
    pausePlayback,
    stopPlayback,
    seekTo,
    rescheduleSourcesOnly,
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

  // Apply live volume, routing matrix, and pitch changes seamlessly (click-free 15ms gain crossfade)
  useEffect(() => {
    const nodes = playbackNodesRef.current;
    const audNow = audienceContextRef.current?.currentTime ?? 0;
    const monNow = monitorContextRef.current?.currentTime ?? 0;
    const rampTau = 0.015;

    if (nodes.audInstGain) {
      nodes.audInstGain.gain.setTargetAtTime(
        songConfig.routeBackingToAudience ? songConfig.instrumentalVolume : 0,
        audNow,
        rampTau
      );
    }
    if (nodes.monInstGain) {
      nodes.monInstGain.gain.setTargetAtTime(
        songConfig.routeBackingToMonitor ? songConfig.instrumentalVolume : 0,
        monNow,
        rampTau
      );
    }
    if (nodes.audVocGain) {
      nodes.audVocGain.gain.setTargetAtTime(
        songConfig.routeVocalToAudience ? songConfig.vocalVolume : 0,
        audNow,
        rampTau
      );
    }
    if (nodes.monVocGain) {
      nodes.monVocGain.gain.setTargetAtTime(
        songConfig.routeVocalToMonitor ? songConfig.vocalVolume : 0,
        monNow,
        rampTau
      );
    }

    // If pitch crossed 0 <-> non-zero while playing, attach/bypass SoundTouchNode without interrupting mic
    const needsInstShift = songConfig.instrumentalPitch !== 0;
    const needsVocShift = songConfig.vocalPitch !== 0;
    if (
      playingRef.current &&
      (needsInstShift !== Boolean(nodes.usesInstPitchShift) ||
        needsVocShift !== Boolean(nodes.usesVocPitchShift))
    ) {
      rescheduleSourcesOnly();
      return;
    }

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
    songConfig.routeBackingToAudience,
    songConfig.routeBackingToMonitor,
    songConfig.routeVocalToAudience,
    songConfig.routeVocalToMonitor,
    playbackNodesRef,
    playingRef,
    audienceContextRef,
    monitorContextRef,
    rescheduleSourcesOnly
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
      // If mic wasn't started yet (e.g., microphoneDevice was selected mid-song), start it once
      if (
        playingRef.current &&
        !micStreamRef.current &&
        cfg.microphoneDevice &&
        (cfg.routeMicToAudience || cfg.routeMicToMonitor) &&
        audienceContextRef.current &&
        monitorContextRef.current &&
        audienceContextRef.current.state !== 'closed' &&
        monitorContextRef.current.state !== 'closed'
      ) {
        startMicInput(audienceContextRef.current, monitorContextRef.current, cfg);
        return;
      }
      // Keep mic stream alive when toggling routing checkboxes so mute/unmute is an instant 15ms fade
      updateMicParams(cfg);
    },
    [updateMicParams, startMicInput, micStreamRef, playingRef, audienceContextRef, monitorContextRef]
  );

  return {
    playing,
    currentTimeRef,
    duration,
    seekVersion,
    startPlayback,
    pausePlayback,
    stopPlayback,
    seekTo,
    rescheduleSourcesOnly,
    loadBuffers,
    clearBuffers,
    updateMicParams: handleUpdateMicParams
  };
};
