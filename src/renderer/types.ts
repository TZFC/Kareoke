import { Locale } from './i18n';

export type StageMode = 'video' | 'overlay' | 'lyrics';

export type SongConfig = {
  displayName?: string;
  instrumentalVolume: number;
  instrumentalPitch: number;
  vocalVolume: number;
  vocalPitch: number;
  linkPitchShift?: boolean;
  offsetMs: number;
  videoOffsetMs?: number;
  notes: string;
  lrcText?: string;
  autoScroll: boolean;
  routeBackingToAudience: boolean;
  routeBackingToMonitor: boolean;
  routeVocalToAudience: boolean;
  routeVocalToMonitor: boolean;
  stageMode?: StageMode;
};

export type SongItem = {
  name: string;
  file: string;
  sourcePath: string;
  vocalPath: string;
  instrumentalPath: string;
  hasVideo?: boolean;
  videoPath?: string | null;
  ready?: boolean;
  config: SongConfig | null;
};

export type ProcessingJobState = {
  jobId: string;
  songName: string;
  kind: 'import' | 'lrc' | 'nmn';
  stage: 'queued' | 'separation' | 'lyrics' | 'done' | 'error';
  percent: number;
  message: string;
  queuedCount: number;
  lrcText?: string;
  notesText?: string;
  warning?: string;
  error?: string;
};

export type PanelLayout = {
  leftWidth: number;
  rightWidth: number;
  transportHeight: number;
  devicesMicHeight: number;
  mixStripHeight: number;
  devicesSplit: number;
  mixSplit: number;
};

export type ReverbProfile = {
  id: string;
  name: string;
  micReverb: number;
  micRoomSize: number;
  micDampening: number;
};

export type GlobalConfig = {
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
  reverbProfiles?: ReverbProfile[];
  panelLayout?: Partial<PanelLayout>;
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
