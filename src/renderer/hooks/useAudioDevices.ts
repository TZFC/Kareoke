import { useState, useCallback, useEffect } from 'react';
import { DeviceItem } from '../types';

export const useAudioDevices = () => {
  const [devices, setDevices] = useState<DeviceItem[]>([]);

  const enumerateAudioDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    const formatted = all
      .filter((device) => device.kind === 'audioinput' || device.kind === 'audiooutput')
      .map((device) => ({
        deviceId: device.deviceId,
        label: device.label || device.kind,
        kind: device.kind as 'audioinput' | 'audiooutput'
      }));
    setDevices(formatted);
  }, []);

  const initializeDevices = useCallback(async () => {
    try {
      const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Immediately release the permission probe stream so the microphone isn't held open
      probeStream.getTracks().forEach((track) => track.stop());
    } catch {
      // permission denied or no mic available
    }
    await enumerateAudioDevices();
  }, [enumerateAudioDevices]);

  useEffect(() => {
    const handleDeviceChange = () => {
      enumerateAudioDevices().catch(() => {});
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
    };
  }, [enumerateAudioDevices]);

  return { devices, initializeDevices };
};
