import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import { isSoundTouchReady } from '../hooks/useAudioContexts';
import { SongConfig } from '../types';

export interface PlaybackNodes {
  audInstGain?: GainNode;
  monInstGain?: GainNode;
  audVocGain?: GainNode;
  monVocGain?: GainNode;
  stNodeAudInst?: SoundTouchNode;
  stNodeMonInst?: SoundTouchNode;
  stNodeAudVoc?: SoundTouchNode;
  stNodeMonVoc?: SoundTouchNode;
}

export interface BuiltPlaybackGraph {
  nodes: PlaybackNodes;
  audInstSource: AudioBufferSourceNode | null;
  monInstSource: AudioBufferSourceNode | null;
  audVocSource: AudioBufferSourceNode | null;
  monVocSource: AudioBufferSourceNode | null;
}

export function disconnectPlaybackNodes(nodes: PlaybackNodes) {
  Object.values(nodes).forEach((node) => {
    try {
      node?.disconnect();
    } catch {
      // ignore already disconnected nodes
    }
  });
}

function connectStemChain(
  ctx: AudioContext,
  buffer: AudioBuffer,
  volume: number,
  pitchSemitones: number,
  label: string
): { source: AudioBufferSourceNode; gain: GainNode; stNode?: SoundTouchNode } {
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const gain = ctx.createGain();
  gain.gain.value = volume;

  if (isSoundTouchReady(ctx)) {
    const stNode = new SoundTouchNode({ context: ctx });
    stNode.pitchSemitones.value = pitchSemitones;
    source.connect(stNode);
    stNode.connect(gain);
    gain.connect(ctx.destination);
    return { source, gain, stNode };
  }

  window.electronAPI.log('warn', `SoundTouch worklet unavailable for ${label}; bypassing pitch shift.`);
  source.connect(gain);
  gain.connect(ctx.destination);
  return { source, gain };
}

export function buildPlaybackGraph(
  audienceCtx: AudioContext,
  monitorCtx: AudioContext,
  instBuffer: AudioBuffer,
  vocBuffer: AudioBuffer,
  sConfig: SongConfig
): BuiltPlaybackGraph {
  const nodes: PlaybackNodes = {};

  // Always connect all 4 stem chains (muted to 0 when unrouted) so toggling any checkbox
  // in the Audio Routing Matrix smoothly crossfades gain with zero audio hiccup or mic restart.
  const audInst = connectStemChain(
    audienceCtx,
    instBuffer,
    sConfig.routeBackingToAudience ? sConfig.instrumentalVolume : 0,
    sConfig.instrumentalPitch,
    'audience-inst'
  );
  nodes.audInstGain = audInst.gain;
  nodes.stNodeAudInst = audInst.stNode;

  const monInst = connectStemChain(
    monitorCtx,
    instBuffer,
    sConfig.routeBackingToMonitor ? sConfig.instrumentalVolume : 0,
    sConfig.instrumentalPitch,
    'monitor-inst'
  );
  nodes.monInstGain = monInst.gain;
  nodes.stNodeMonInst = monInst.stNode;

  const audVoc = connectStemChain(
    audienceCtx,
    vocBuffer,
    sConfig.routeVocalToAudience ? sConfig.vocalVolume : 0,
    sConfig.vocalPitch,
    'audience-voc'
  );
  nodes.audVocGain = audVoc.gain;
  nodes.stNodeAudVoc = audVoc.stNode;

  const monVoc = connectStemChain(
    monitorCtx,
    vocBuffer,
    sConfig.routeVocalToMonitor ? sConfig.vocalVolume : 0,
    sConfig.vocalPitch,
    'monitor-voc'
  );
  nodes.monVocGain = monVoc.gain;
  nodes.stNodeMonVoc = monVoc.stNode;

  return {
    nodes,
    audInstSource: audInst.source,
    monInstSource: monInst.source,
    audVocSource: audVoc.source,
    monVocSource: monVoc.source
  };
}

export function schedulePlaybackSources(
  graph: BuiltPlaybackGraph,
  audienceCtx: AudioContext,
  monitorCtx: AudioContext,
  instBuffer: AudioBuffer,
  vocBuffer: AudioBuffer,
  startOffsetSeconds: number,
  offsetMs: number
): { activeSources: AudioBufferSourceNode[]; audienceStartTime: number } {
  const lookahead = 0.05;
  const audienceNow = audienceCtx.currentTime + lookahead;
  const monitorNow = monitorCtx.currentTime + lookahead;

  // offsetMs <= 0 means vocal guide plays early (ahead in buffer by |offsetSeconds|)
  const offsetSeconds = offsetMs / 1000;
  const instOffset = Math.max(0, startOffsetSeconds);
  const rawVocOffset = instOffset - offsetSeconds;
  const vocDelay = rawVocOffset < 0 ? -rawVocOffset : 0;
  const vocOffset = Math.max(0, rawVocOffset);

  window.electronAPI.log(
    'info',
    `startPlayback: Scheduling sources. instOffset=${instOffset.toFixed(3)}s, vocOffset=${vocOffset.toFixed(3)}s, vocDelay=${vocDelay.toFixed(3)}s`
  );

  const activeSources: AudioBufferSourceNode[] = [];
  if (graph.audInstSource && instOffset < instBuffer.duration) {
    graph.audInstSource.start(audienceNow, instOffset);
    activeSources.push(graph.audInstSource);
  }
  if (graph.monInstSource && instOffset < instBuffer.duration) {
    graph.monInstSource.start(monitorNow, instOffset);
    activeSources.push(graph.monInstSource);
  }
  if (graph.audVocSource && vocOffset < vocBuffer.duration) {
    graph.audVocSource.start(audienceNow + vocDelay, vocOffset);
    activeSources.push(graph.audVocSource);
  }
  if (graph.monVocSource && vocOffset < vocBuffer.duration) {
    graph.monVocSource.start(monitorNow + vocDelay, vocOffset);
    activeSources.push(graph.monVocSource);
  }

  return { activeSources, audienceStartTime: audienceNow };
}
