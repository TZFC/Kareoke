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
  seekVersion: number;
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
  seekVersion,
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

  const paintPlayhead = React.useCallback(
    (current: number) => {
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
    },
    [duration, selectedSongDuration]
  );

  // Paint immediately on seek/load/pause, and only run 60fps rAF loop while playing
  React.useEffect(() => {
    paintPlayhead(currentTimeRef.current);
    if (!playing) return;

    const updateLoop = () => {
      paintPlayhead(currentTimeRef.current);
      animationFrameRef.current = requestAnimationFrame(updateLoop);
    };
    animationFrameRef.current = requestAnimationFrame(updateLoop);
    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [playing, seekVersion, paintPlayhead, currentTimeRef]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const targetTime = calcTimeFromClientX(event.clientX);
    if (targetTime === null) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    currentTimeRef.current = targetTime;
    paintPlayhead(targetTime);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const targetTime = calcTimeFromClientX(event.clientX);
    if (targetTime !== null) {
      currentTimeRef.current = targetTime;
      paintPlayhead(targetTime);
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
    <div className="panel transport-panel">
      <div className="transport-main-row">
        <button
          className="transport-play-btn"
          onClick={() => (playing ? pausePlayback() : startPlayback())}
        >
          {playing ? t(locale, 'pause') : t(locale, 'play')}
        </button>
        <button className="transport-reset-btn" onClick={() => seekTo(0)}>
          {t(locale, 'reset')}
        </button>

        <div
          ref={barRef}
          className="timeline-bar"
          title={t(locale, 'timelineHint')}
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

        <span ref={timeTextRef} className="transport-time">
          0:00 / {selectedSongDuration}
        </span>
      </div>

      <div className={`transport-offsets-row ${hasVideo ? 'has-video' : ''}`}>
        {/* Vocal Guide Lead Offset (compensates for reactive singing delay) */}
        <label className="compact-offset-control" title={t(locale, 'offsetHint')}>
          <div className="compact-offset-header">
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
              className="btn-tiny"
              onClick={() => updateConfig({ offsetMs: 0 })}
            >
              {t(locale, 'reset')}
            </button>
          </div>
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
          <label className="compact-offset-control" title={t(locale, 'videoOffsetHint')}>
            <div className="compact-offset-header">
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
                className="btn-tiny"
                onClick={() => updateConfig({ videoOffsetMs: 0 })}
              >
                {t(locale, 'reset')}
              </button>
            </div>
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
    </div>
  );
};
