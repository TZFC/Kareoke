import * as Tone from 'tone';
// @ts-ignore
import PitchShift from 'soundbank-pitch-shift';
import { GlobalConfig } from '../types';

// Reuse one Tone.Context wrapper per native AudioContext so we never leak Tone tickers
// and never close the underlying native AudioContext on mic teardown.
const toneContextCache = new WeakMap<AudioContext, Tone.Context>();

function getToneContext(nativeCtx: AudioContext): Tone.Context {
  let toneCtx = toneContextCache.get(nativeCtx);
  if (!toneCtx) {
    toneCtx = new Tone.Context(nativeCtx);
    toneContextCache.set(nativeCtx, toneCtx);
  }
  return toneCtx;
}

export interface MicBranchNodes {
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  pitchShift: any;
  gain: GainNode;
  bassFilter: BiquadFilterNode;
  trebleFilter: BiquadFilterNode;
  preDelay: DelayNode;
  reverb: Tone.Freeverb | null;
  reverbGain: GainNode;
  compressor: DynamicsCompressorNode;
  routeGain: GainNode;
}

export function createMicBranch(
  ctx: AudioContext,
  stream: MediaStream,
  gConfig: GlobalConfig,
  initiallyRouted: boolean
): MicBranchNodes {
  const source = ctx.createMediaStreamSource(stream);

  const pitchShift = PitchShift(ctx);
  // soundbank-pitch-shift defaults to +12 semitones on creation; reset to 0 immediately
  pitchShift.transpose = 0;
  pitchShift.wet.value = gConfig.micAutoTune ? 1 : 0;
  pitchShift.dry.value = gConfig.micAutoTune ? 0 : 1;

  const gain = ctx.createGain();
  gain.gain.value = gConfig.micVolume;

  const bassFilter = ctx.createBiquadFilter();
  bassFilter.type = 'lowshelf';
  bassFilter.frequency.value = 150;
  bassFilter.gain.value = gConfig.micBass;

  const trebleFilter = ctx.createBiquadFilter();
  trebleFilter.type = 'highshelf';
  trebleFilter.frequency.value = 8000;
  trebleFilter.gain.value = gConfig.micTreble;

  const preDelay = ctx.createDelay(1.0);
  preDelay.delayTime.value = 0.04;

  // Skip allocating Tone.Freeverb DSP nodes entirely when reverb is 0
  const reverb =
    gConfig.micReverb > 0
      ? new Tone.Freeverb({
          context: getToneContext(ctx),
          roomSize: gConfig.micRoomSize ?? 0.8,
          dampening: gConfig.micDampening ?? 3000,
          wet: 1
        })
      : null;

  const reverbGain = ctx.createGain();
  reverbGain.gain.value = gConfig.micReverb;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -5;
  compressor.knee.value = 15;
  compressor.ratio.value = 10;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.25;

  const routeGain = ctx.createGain();
  routeGain.gain.value = initiallyRouted ? 1 : 0;

  return {
    ctx,
    source,
    pitchShift,
    gain,
    bassFilter,
    trebleFilter,
    preDelay,
    reverb,
    reverbGain,
    compressor,
    routeGain
  };
}

function disconnectPitchShift(pitchShift: any) {
  try {
    // custom-audio-node's disconnect() passes undefined to _output.disconnect(param),
    // which throws in Web Audio API; disconnect _output directly with 0 args instead.
    if (pitchShift?._output && typeof pitchShift._output.disconnect === 'function') {
      pitchShift._output.disconnect();
    }
  } catch {
    // ignore
  }
}

export function disconnectMicBranch(branch: MicBranchNodes) {
  try { branch.source.disconnect(); } catch {}
  disconnectPitchShift(branch.pitchShift);
  try { branch.bassFilter.disconnect(); } catch {}
  try { branch.trebleFilter.disconnect(); } catch {}
  try { branch.gain.disconnect(); } catch {}
  try { branch.preDelay.disconnect(); } catch {}
  try { branch.reverb?.disconnect(); } catch {}
  try { branch.reverbGain.disconnect(); } catch {}
  try { branch.compressor.disconnect(); } catch {}
  try { branch.routeGain.disconnect(); } catch {}
}

export function connectMicBranch(
  branch: MicBranchNodes,
  gConfig: GlobalConfig
) {
  disconnectMicBranch(branch);

  let current: AudioNode = branch.source;
  if (gConfig.micAutoTune) {
    current.connect(branch.pitchShift);
    current = branch.pitchShift;
  }
  if (gConfig.micBass !== 0) {
    current.connect(branch.bassFilter);
    current = branch.bassFilter;
  }
  if (gConfig.micTreble !== 0) {
    current.connect(branch.trebleFilter);
    current = branch.trebleFilter;
  }
  current.connect(branch.gain);

  // Always keep output chain connected through routeGain so toggling mic routing fades smoothly without clicks
  branch.gain.connect(branch.compressor);
  if (gConfig.micReverb > 0) {
    if (!branch.reverb) {
      branch.reverb = new Tone.Freeverb({
        context: getToneContext(branch.ctx),
        roomSize: gConfig.micRoomSize ?? 0.8,
        dampening: gConfig.micDampening ?? 3000,
        wet: 1
      });
    }
    branch.gain.connect(branch.preDelay);
    Tone.connect(branch.preDelay, branch.reverb);
    Tone.connect(branch.reverb, branch.reverbGain);
    branch.reverbGain.connect(branch.compressor);
  } else if (branch.reverb) {
    // Dispose Tone.Freeverb immediately when reverb is turned off/reset so zero DSP CPU is consumed
    try { branch.reverb.dispose(); } catch {}
    branch.reverb = null;
  }
  branch.compressor.connect(branch.routeGain);
  branch.routeGain.connect(branch.ctx.destination);
}

export function updateMicBranchParams(branch: MicBranchNodes, gConfig: GlobalConfig, routed: boolean) {
  const now = branch.ctx.currentTime;
  branch.gain.gain.setTargetAtTime(gConfig.micVolume, now, 0.01);
  branch.bassFilter.gain.setTargetAtTime(gConfig.micBass, now, 0.01);
  branch.trebleFilter.gain.setTargetAtTime(gConfig.micTreble, now, 0.01);
  branch.reverbGain.gain.setTargetAtTime(gConfig.micReverb, now, 0.01);
  branch.routeGain.gain.setTargetAtTime(routed ? 1 : 0, now, 0.015);
  if (branch.reverb) {
    branch.reverb.roomSize.value = gConfig.micRoomSize ?? 0.8;
    branch.reverb.dampening = gConfig.micDampening ?? 3000;
  }
  branch.pitchShift.wet.value = gConfig.micAutoTune ? 1 : 0;
  branch.pitchShift.dry.value = gConfig.micAutoTune ? 0 : 1;
}

export function disposeMicBranch(branch: MicBranchNodes) {
  disconnectMicBranch(branch);
  try { branch.reverb?.dispose(); } catch {}
  branch.reverb = null;
}
