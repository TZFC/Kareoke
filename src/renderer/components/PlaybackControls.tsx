import React from 'react';
import { t } from '../i18n';
import { formatTime } from '../utils/helpers';
import { SongConfig } from '../types';
import { EditableNumber } from './EditableNumber';

interface PlaybackControlsProps {
  locale: string;
  playing: boolean;
  hasVideo: boolean;
  currentTimeRef: React.MutableRefObject<number>;
  duration: number;
  offsetMs: number;
  videoOffsetMs: number;
  startPlayback: () => void;
  pausePlayback: () => void;
  seekTo: (time: number) => void;
  updateConfig: (changes: Partial<SongConfig>) => void;
}

export const PlaybackControls: React.FC<PlaybackControlsProps> = ({
  locale,
  playing,
  hasVideo,
  currentTimeRef,
  duration,
  offsetMs,
  videoOffsetMs,
  startPlayback,
  pausePlayback,
  seekTo,
  updateConfig
}) => {
  const selectedSongDuration = formatTime(duration);

  const barRef = React.useRef<HTMLDivElement | null>(null);
  const progressRef = React.useRef<HTMLDivElement | null>(null);
  const playheadRef = React.useRef<HTMLDivElement | null>(null);
  const timeTextRef = React.useRef<HTMLSpanElement | null>(null);
  const animationFrameRef = React.useRef<number | null>(null);
  const draggingRef = React.useRef(false);

  const calcTimeFromClientX = (clientX: number): number | null => {
    if (!barRef.current || duration <= 0) return null;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  React.useEffect(() => {
    const updateLoop = () => {
      const current = currentTimeRef.current;
      const pct = duration > 0 ? Math.max(0, Math.min(100, (current / duration) * 100)) : 0;
      if (progressRef.current) {
        progressRef.current.style.width = `${pct}%`;
      }
      if (playheadRef.current) {
        playheadRef.current.style.left = `${pct}%`;
      }
      if (timeTextRef.current) {
        timeTextRef.current.innerText = `${formatTime(current)} / ${selectedSongDuration}`;
      }
      animationFrameRef.current = requestAnimationFrame(updateLoop);
    };
    animationFrameRef.current = requestAnimationFrame(updateLoop);
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [duration, selectedSongDuration, currentTimeRef]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const targetTime = calcTimeFromClientX(event.clientX);
    if (targetTime === null) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    currentTimeRef.current = targetTime;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const targetTime = calcTimeFromClientX(event.clientX);
    if (targetTime !== null) {
      currentTimeRef.current = targetTime;
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {}
    const targetTime = calcTimeFromClientX(event.clientX);
    if (targetTime !== null) {
      seekTo(targetTime);
    }
  };

  return (
    <div className="timeline">
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
        <span>{t(locale, 'timelineHint')}</span>
        <span ref={timeTextRef}>0:00 / {selectedSongDuration}</span>
      </div>
      <div
        ref={barRef}
        className="timeline-bar"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <div
          ref={progressRef}
          className="timeline-progress"
          style={{ width: '0%', pointerEvents: 'none' }}
        />
        <div
          ref={playheadRef}
          className="playhead"
          style={{ left: '0%', pointerEvents: 'none' }}
        />
      </div>
      <div style={{ display: 'flex', gap: '10px', marginTop: 10 }}>
        <button onClick={() => (playing ? pausePlayback() : startPlayback())}>
          {playing ? t(locale, 'pause') : t(locale, 'play')}
        </button>
        <button onClick={() => seekTo(0)}>{t(locale, 'reset')}</button>
      </div>

      {/* Vocal Guide Lead Offset (compensates for reactive singing delay) */}
      <label className="range-label" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <span>
            {t(locale, 'offsetMs')}:{' '}
            <EditableNumber
              value={offsetMs}
              onChange={(val) => updateConfig({ offsetMs: Math.round(val) })}
              toFixed={0}
              suffix=" ms"
              min={-1000}
              max={0}
            />
            {offsetMs < 0 ? ` (${t(locale, 'early')})` : ` (${t(locale, 'inSync')})`}
          </span>
          <button
            onClick={() => updateConfig({ offsetMs: 0 })}
            style={{ fontSize: '0.75rem', padding: '2px 6px', opacity: 0.8 }}
          >
            {t(locale, 'reset')}
          </button>
        </div>
        <span style={{ fontSize: '0.74rem', opacity: 0.72, lineHeight: 1.35 }}>
          {t(locale, 'offsetHint')}
        </span>
        <input
          type="range"
          min="-1000"
          max="0"
          step="10"
          value={offsetMs}
          onChange={(e) => updateConfig({ offsetMs: Number(e.target.value) })}
        />
      </label>

      {/* Video Lead Offset (pulls video ahead so burned-in MV lyrics show early) */}
      {hasVideo && (
        <label className="range-label" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <span>
              {t(locale, 'videoOffsetMs')}:{' '}
              <EditableNumber
                value={videoOffsetMs}
                onChange={(val) => updateConfig({ videoOffsetMs: Math.round(val) })}
                toFixed={0}
                suffix=" ms"
                min={-1000}
                max={3000}
              />
              {videoOffsetMs > 0
                ? ` (${t(locale, 'videoAhead')})`
                : videoOffsetMs < 0
                  ? ` (${t(locale, 'videoBehind')})`
                  : ` (${t(locale, 'inSync')})`}
            </span>
            <button
              onClick={() => updateConfig({ videoOffsetMs: 0 })}
              style={{ fontSize: '0.75rem', padding: '2px 6px', opacity: 0.8 }}
            >
              {t(locale, 'reset')}
            </button>
          </div>
          <span style={{ fontSize: '0.74rem', opacity: 0.72, lineHeight: 1.35 }}>
            {t(locale, 'videoOffsetHint')}
          </span>
          <input
            type="range"
            min="-1000"
            max="3000"
            step="50"
            value={videoOffsetMs}
            onChange={(e) => updateConfig({ videoOffsetMs: Number(e.target.value) })}
          />
        </label>
      )}
    </div>
  );
};
