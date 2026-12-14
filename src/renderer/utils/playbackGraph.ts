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
  let audInstSource: AudioBufferSourceNode | null = null;
  let monInstSource: AudioBufferSourceNode | null = null;
  let audVocSource: AudioBufferSourceNode | null = null;
  let monVocSource: AudioBufferSourceNode | null = null;

  if (sConfig.routeBackingToAudience) {
    window.electronAPI.log('info', 'startPlayback: Connecting backing track to audience');
    const chain = connectStemChain(
      audienceCtx,
      instBuffer,
      sConfig.instrumentalVolume,
      sConfig.instrumentalPitch,
      'audience-inst'
    );
    audInstSource = chain.source;
    nodes.audInstGain = chain.gain;
    nodes.stNodeAudInst = chain.stNode;
  }

  if (sConfig.routeBackingToMonitor) {
    window.electronAPI.log('info', 'startPlayback: Connecting backing track to monitor');
    const chain = connectStemChain(
      monitorCtx,
      instBuffer,
      sConfig.instrumentalVolume,
      sConfig.instrumentalPitch,
      'monitor-inst'
    );
    monInstSource = chain.source;
    nodes.monInstGain = chain.gain;
    nodes.stNodeMonInst = chain.stNode;
  }

  if (sConfig.routeVocalToAudience) {
    window.electronAPI.log('info', 'startPlayback: Connecting vocal track to audience');
    const chain = connectStemChain(
      audienceCtx,
      vocBuffer,
      sConfig.vocalVolume,
      sConfig.vocalPitch,
      'audience-voc'
    );
    audVocSource = chain.source;
    nodes.audVocGain = chain.gain;
    nodes.stNodeAudVoc = chain.stNode;
  }

  if (sConfig.routeVocalToMonitor) {
    window.electronAPI.log('info', 'startPlayback: Connecting vocal track to monitor');
    const chain = connectStemChain(
      monitorCtx,
      vocBuffer,
      sConfig.vocalVolume,
      sConfig.vocalPitch,
      'monitor-voc'
    );
    monVocSource = chain.source;
    nodes.monVocGain = chain.gain;
    nodes.stNodeMonVoc = chain.stNode;
  }

  return { nodes, audInstSource, monInstSource, audVocSource, monVocSource };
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
