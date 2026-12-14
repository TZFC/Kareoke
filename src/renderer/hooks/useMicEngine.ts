import { useRef, useCallback } from 'react';
import { GlobalConfig } from '../types';
import { PitchDetector } from 'pitchy';
import {
  MicBranchNodes,
  createMicBranch,
  connectMicBranch,
  updateMicBranchParams,
  disposeMicBranch
} from '../utils/micGraph';

interface ActiveMicState {
  audienceBranch?: MicBranchNodes;
  monitorBranch?: MicBranchNodes;
  analyser?: AnalyserNode;
  detector?: PitchDetector<Float32Array>;
  inputBuffer?: Float32Array<ArrayBuffer>;
  sampleRate?: number;
  micAutoTuneEnabled: boolean;
  currentTransposeSemitones: number;
  detectLoop?: number;
  lastRoutingState?: string;
}

function computeDspTopologyState(gConfig: GlobalConfig): string {
  // Routing on/off is handled click-free via routeGain without rebuilding graph connections
  return JSON.stringify({
    micAutoTune: gConfig.micAutoTune,
    micBassActive: gConfig.micBass !== 0,
    micTrebleActive: gConfig.micTreble !== 0,
    micReverbActive: gConfig.micReverb > 0
  });
}

export const useMicEngine = () => {
  const micStreamRef = useRef<MediaStream | null>(null);
  const micStartSeqRef = useRef(0);
  const micStateRef = useRef<ActiveMicState>({
    micAutoTuneEnabled: false,
    currentTransposeSemitones: 0
  });

  const stopAutoTuneLoop = useCallback((state: ActiveMicState) => {
    if (state.detectLoop !== undefined) {
      cancelAnimationFrame(state.detectLoop);
      state.detectLoop = undefined;
    }
    if (state.currentTransposeSemitones !== 0) {
      state.currentTransposeSemitones = 0;
      if (state.audienceBranch) state.audienceBranch.pitchShift.transpose = 0;
      if (state.monitorBranch) state.monitorBranch.pitchShift.transpose = 0;
    }
  }, []);

  const startAutoTuneLoop = useCallback((state: ActiveMicState) => {
    if (state.detectLoop !== undefined || !state.micAutoTuneEnabled) return;
    if (!state.analyser || !state.detector || !state.inputBuffer || !state.sampleRate) return;

    const analyser = state.analyser;
    const detector = state.detector;
    const inputBuffer = state.inputBuffer;
    const sampleRate = state.sampleRate;

    const updatePitch = () => {
      if (micStateRef.current !== state || !state.audienceBranch || !state.micAutoTuneEnabled) {
        state.detectLoop = undefined;
        return;
      }
      analyser.getFloatTimeDomainData(inputBuffer);
      const [pitch, clarity] = detector.findPitch(inputBuffer, sampleRate);

      if (clarity > 0.8 && pitch > 60 && pitch < 1000) {
        const semitone = 12 * Math.log2(pitch / 440);
        const nearestSemitone = Math.round(semitone);
        const shiftAmount = nearestSemitone - semitone;
        state.currentTransposeSemitones += (shiftAmount - state.currentTransposeSemitones) * 0.5;
      } else {
        state.currentTransposeSemitones *= 0.9;
        if (Math.abs(state.currentTransposeSemitones) < 0.005) {
          state.currentTransposeSemitones = 0;
        }
      }

      state.audienceBranch.pitchShift.transpose = state.currentTransposeSemitones;
      if (state.monitorBranch) {
        state.monitorBranch.pitchShift.transpose = state.currentTransposeSemitones;
      }
      state.detectLoop = requestAnimationFrame(updatePitch);
    };

    state.detectLoop = requestAnimationFrame(updatePitch);
  }, []);

  const stopMicInput = useCallback(() => {
    micStartSeqRef.current += 1;
    const state = micStateRef.current;
    stopAutoTuneLoop(state);
    if (state.audienceBranch) {
      disposeMicBranch(state.audienceBranch);
    }
    if (state.monitorBranch) {
      disposeMicBranch(state.monitorBranch);
    }
    try { state.analyser?.disconnect(); } catch {}

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }

    micStateRef.current = {
      micAutoTuneEnabled: false,
      currentTransposeSemitones: 0
    };
  }, [stopAutoTuneLoop]);

  const updateMicParams = useCallback(
    (gConfig: GlobalConfig) => {
      const state = micStateRef.current;
      if (!state.audienceBranch || !state.monitorBranch) return;

      const autoTuneOn = Boolean(gConfig.micAutoTune);
      state.micAutoTuneEnabled = autoTuneOn;

      const newTopologyState = computeDspTopologyState(gConfig);
      if (state.lastRoutingState !== newTopologyState) {
        connectMicBranch(state.audienceBranch, gConfig);
        connectMicBranch(state.monitorBranch, gConfig);
        if (state.analyser && autoTuneOn) {
          state.audienceBranch.source.connect(state.analyser);
        }
        state.lastRoutingState = newTopologyState;
      }

      updateMicBranchParams(state.audienceBranch, gConfig, Boolean(gConfig.routeMicToAudience));
      updateMicBranchParams(state.monitorBranch, gConfig, Boolean(gConfig.routeMicToMonitor));

      // Only run PitchDetector rAF loop while Auto-Tune is actually enabled
      if (autoTuneOn) {
        startAutoTuneLoop(state);
      } else {
        stopAutoTuneLoop(state);
      }
    },
    [startAutoTuneLoop, stopAutoTuneLoop]
  );

  const startMicInput = useCallback(
    async (audienceCtx: AudioContext, monitorCtx: AudioContext, gConfig: GlobalConfig) => {
      stopMicInput();
      if (!gConfig.microphoneDevice) return;
      if (!gConfig.routeMicToAudience && !gConfig.routeMicToMonitor) return;

      const seq = micStartSeqRef.current;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: gConfig.microphoneDevice },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            latency: 0
          } as any
        });

        // If stopped or restarted while awaiting getUserMedia, release the stream immediately
        if (seq !== micStartSeqRef.current || audienceCtx.state === 'closed' || monitorCtx.state === 'closed') {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        micStreamRef.current = stream;

        const audienceBranch = createMicBranch(audienceCtx, stream, gConfig, Boolean(gConfig.routeMicToAudience));
        const monitorBranch = createMicBranch(monitorCtx, stream, gConfig, Boolean(gConfig.routeMicToMonitor));

        const analyser = audienceCtx.createAnalyser();
        analyser.fftSize = 2048;

        connectMicBranch(audienceBranch, gConfig);
        connectMicBranch(monitorBranch, gConfig);
        if (gConfig.micAutoTune) {
          audienceBranch.source.connect(analyser);
        }

        const state: ActiveMicState = {
          audienceBranch,
          monitorBranch,
          analyser,
          detector: PitchDetector.forFloat32Array(analyser.fftSize),
          inputBuffer: new Float32Array(analyser.fftSize),
          sampleRate: audienceCtx.sampleRate,
          micAutoTuneEnabled: Boolean(gConfig.micAutoTune),
          currentTransposeSemitones: 0,
          lastRoutingState: computeDspTopologyState(gConfig)
        };
        micStateRef.current = state;

        if (state.micAutoTuneEnabled) {
          startAutoTuneLoop(state);
        }
      } catch (error: any) {
        window.electronAPI.log('error', `Failed to start mic input: ${error?.message || error}`);
        stopMicInput();
      }
    },
    [stopMicInput, startAutoTuneLoop]
  );

  return { startMicInput, stopMicInput, updateMicParams, micStreamRef };
};
