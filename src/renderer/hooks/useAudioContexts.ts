import { useRef, useEffect, useCallback } from 'react';
import { GlobalConfig } from '../types';
import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import soundtouchProcessorCode from '@soundtouchjs/audio-worklet/processor?raw';

let cachedWorkletBlobUrl: string | null = null;
function getSoundTouchWorkletUrl(): string {
  if (!cachedWorkletBlobUrl) {
    const blob = new Blob([soundtouchProcessorCode], { type: 'application/javascript' });
    cachedWorkletBlobUrl = URL.createObjectURL(blob);
  }
  return cachedWorkletBlobUrl;
}

const soundTouchReadyMap = new WeakMap<AudioContext, boolean>();

export function isSoundTouchReady(ctx: AudioContext | null): boolean {
  return Boolean(ctx && ctx.state !== 'closed' && soundTouchReadyMap.get(ctx));
}

async function applySinkId(ctx: AudioContext, deviceId: string, label: string) {
  if (!deviceId || ctx.state === 'closed') return;
  const setSinkId = (ctx as any).setSinkId;
  if (typeof setSinkId !== 'function') return;
  try {
    await setSinkId.call(ctx, deviceId);
  } catch (error: any) {
    window.electronAPI.log('error', `Failed to set ${label} device sinkId to ${deviceId}: ${error.message}`);
  }
}

export const useAudioContexts = (globalConfig: GlobalConfig) => {
  const audienceContextRef = useRef<AudioContext | null>(null);
  const monitorContextRef = useRef<AudioContext | null>(null);
  const buildPromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const ctx = audienceContextRef.current;
    if (ctx && ctx.state !== 'closed' && globalConfig.audienceDevice) {
      window.electronAPI.log('info', `Routing: Applying Audience device sinkId: ${globalConfig.audienceDevice}`);
      applySinkId(ctx, globalConfig.audienceDevice, 'audience');
    }
  }, [globalConfig.audienceDevice]);

  useEffect(() => {
    const ctx = monitorContextRef.current;
    if (ctx && ctx.state !== 'closed' && globalConfig.monitorDevice) {
      window.electronAPI.log('info', `Routing: Applying Monitor device sinkId: ${globalConfig.monitorDevice}`);
      applySinkId(ctx, globalConfig.monitorDevice, 'monitor');
    }
  }, [globalConfig.monitorDevice]);

  const needBuildAudioContext = useCallback(async (gConfig: GlobalConfig) => {
    if (buildPromiseRef.current) {
      await buildPromiseRef.current;
      // Re-verify contexts are still open after awaiting an in-flight build
      if (
        audienceContextRef.current &&
        audienceContextRef.current.state !== 'closed' &&
        monitorContextRef.current &&
        monitorContextRef.current.state !== 'closed'
      ) {
        return;
      }
    }

    const buildTask = (async () => {
      const workletUrl = getSoundTouchWorkletUrl();

      if (!audienceContextRef.current || audienceContextRef.current.state === 'closed') {
        const ctx = new AudioContext({ latencyHint: 'interactive' });
        audienceContextRef.current = ctx;
        try {
          await SoundTouchNode.register(ctx, workletUrl);
          soundTouchReadyMap.set(ctx, true);
        } catch (error: any) {
          soundTouchReadyMap.set(ctx, false);
          window.electronAPI.log('warn', `Failed to register SoundTouchNode on audienceCtx: ${error?.message || error}`);
        }
        if (gConfig.audienceDevice) {
          await applySinkId(ctx, gConfig.audienceDevice, 'audience');
        }
      }

      if (!monitorContextRef.current || monitorContextRef.current.state === 'closed') {
        const ctx = new AudioContext({ latencyHint: 'interactive' });
        monitorContextRef.current = ctx;
        try {
          await SoundTouchNode.register(ctx, workletUrl);
          soundTouchReadyMap.set(ctx, true);
        } catch (error: any) {
          soundTouchReadyMap.set(ctx, false);
          window.electronAPI.log('warn', `Failed to register SoundTouchNode on monitorCtx: ${error?.message || error}`);
        }
        if (gConfig.monitorDevice) {
          await applySinkId(ctx, gConfig.monitorDevice, 'monitor');
        }
      }
    })();

    buildPromiseRef.current = buildTask;
    try {
      await buildTask;
    } finally {
      if (buildPromiseRef.current === buildTask) {
        buildPromiseRef.current = null;
      }
    }
  }, []);

  return { audienceContextRef, monitorContextRef, needBuildAudioContext };
};
