import { Locale } from './i18n';

export type SongConfig = {
  displayName?: string;
  instrumentalVolume: number;
  instrumentalPitch: number;
  vocalVolume: number;
  vocalPitch: number;
  offsetMs: number;
  notes: string;
  lrcText?: string;
  autoScroll: boolean;
  routeBackingToAudience: boolean;
  routeBackingToMonitor: boolean;
  routeVocalToAudience: boolean;
  routeVocalToMonitor: boolean;
  preferVideo?: boolean;
};

export type SongItem = {
  name: string;
  file: string;
  sourcePath: string;
  vocalPath: string;
  instrumentalPath: string;
  hasVideo?: boolean;
  videoPath?: string | null;
  config: SongConfig | null;
};

export type GlobalConfig = {
  inputDevices: string[];
  outputDevices: string[];
  microphoneDevice: string;
  audienceDevice: string;
  monitorDevice: string;
  micVolume: number;
  micBass: number;
  micTreble: number;
  micReverb: number;
  micRoomSize: number;
  micDampening: number;
  micAutoTune: boolean;
  routeMicToAudience: boolean;
  routeMicToMonitor: boolean;
  whisperModel?: string;
  lrcLanguage?: string;
  karaokeUpcomingLines?: number;
  language: Locale;
};

export type DeviceItem = {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'audiooutput';
};
