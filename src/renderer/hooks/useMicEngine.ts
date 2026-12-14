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

  const stopMicInput = useCallback(() => {
    micStartSeqRef.current += 1;
    const state = micStateRef.current;
    if (state.detectLoop !== undefined) {
      cancelAnimationFrame(state.detectLoop);
    }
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
  }, []);

  const updateMicParams = useCallback((gConfig: GlobalConfig) => {
    const state = micStateRef.current;
    if (!state.audienceBranch || !state.monitorBranch) return;

    state.micAutoTuneEnabled = Boolean(gConfig.micAutoTune);

    const newTopologyState = computeDspTopologyState(gConfig);
    if (state.lastRoutingState !== newTopologyState) {
      connectMicBranch(state.audienceBranch, gConfig);
      connectMicBranch(state.monitorBranch, gConfig);
      if (state.analyser) {
        state.audienceBranch.source.connect(state.analyser);
      }
      state.lastRoutingState = newTopologyState;
    }

    updateMicBranchParams(state.audienceBranch, gConfig, Boolean(gConfig.routeMicToAudience));
    updateMicBranchParams(state.monitorBranch, gConfig, Boolean(gConfig.routeMicToMonitor));
  }, []);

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
        audienceBranch.source.connect(analyser);

        const state: ActiveMicState = {
          audienceBranch,
          monitorBranch,
          analyser,
          micAutoTuneEnabled: Boolean(gConfig.micAutoTune),
          currentTransposeSemitones: 0,
          lastRoutingState: computeDspTopologyState(gConfig)
        };
        micStateRef.current = state;

        const detector = PitchDetector.forFloat32Array(analyser.fftSize);
        const inputBuffer = new Float32Array(analyser.fftSize);

        const updatePitch = () => {
          if (micStateRef.current !== state || !state.audienceBranch) return;
          if (state.micAutoTuneEnabled) {
            analyser.getFloatTimeDomainData(inputBuffer);
            const [pitch, clarity] = detector.findPitch(inputBuffer, audienceCtx.sampleRate);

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
            state.monitorBranch?.pitchShift &&
              (state.monitorBranch.pitchShift.transpose = state.currentTransposeSemitones);
          } else if (state.currentTransposeSemitones !== 0) {
            state.currentTransposeSemitones = 0;
            state.audienceBranch.pitchShift.transpose = 0;
            if (state.monitorBranch) {
              state.monitorBranch.pitchShift.transpose = 0;
            }
          }
          state.detectLoop = requestAnimationFrame(updatePitch);
        };

        state.detectLoop = requestAnimationFrame(updatePitch);
      } catch (error: any) {
        window.electronAPI.log('error', `Failed to start mic input: ${error?.message || error}`);
        stopMicInput();
      }
    },
    [stopMicInput]
  );

  return { startMicInput, stopMicInput, updateMicParams, micStreamRef };
};
