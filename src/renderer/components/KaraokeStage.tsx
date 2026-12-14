import React, { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig, SongItem } from '../types';
import { parseKaraokeLines } from '../utils/karaokeLyrics';
import { KaraokeLyricsView } from './KaraokeLyricsView';

interface KaraokeStageProps {
  locale: string;
  playing: boolean;
  selectedSong: SongItem | null;
  globalConfig: GlobalConfig;
  songConfig: SongConfig;
  saveGlobal: (config: GlobalConfig) => void;
  updateConfig: (changes: Partial<SongConfig>) => void;
  currentTimeRef: React.MutableRefObject<number>;
  duration: number;
}

export const KaraokeStage: React.FC<KaraokeStageProps> = ({
  locale,
  playing,
  selectedSong,
  globalConfig,
  songConfig,
  saveGlobal,
  updateConfig,
  currentTimeRef,
  duration
}) => {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const hasVideo = Boolean(selectedSong?.hasVideo && selectedSong?.videoPath);
  const showVideo = hasVideo && songConfig.preferVideo !== false;
  const upcomingLinesCount = globalConfig.karaokeUpcomingLines ?? 3;

  const videoUrl = useMemo(() => {
    if (!hasVideo || !selectedSong?.videoPath) return '';
    return `http://127.0.0.1:42899/?path=${encodeURIComponent(selectedSong.videoPath)}`;
  }, [hasVideo, selectedSong?.videoPath]);

  const karaokeLines = useMemo(
    () => parseKaraokeLines(songConfig.lrcText || '', duration),
    [songConfig.lrcText, duration]
  );

  const videoOffsetSecRef = useRef((songConfig.videoOffsetMs || 0) / 1000);
  videoOffsetSecRef.current = (songConfig.videoOffsetMs || 0) / 1000;

  // Synchronize muted <video> playback, scrubbing, and video lead offset tightly with Web Audio currentTimeRef
  useEffect(() => {
    const video = videoRef.current;
    if (!showVideo || !video) return;

    const getTargetVideoTime = () => {
      const raw = currentTimeRef.current + videoOffsetSecRef.current;
      const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      return Math.max(0, Math.min(maxDur, raw));
    };

    const syncImmediately = () => {
      if (video.readyState >= 1 && Number.isFinite(currentTimeRef.current)) {
        const target = getTargetVideoTime();
        if (Math.abs(video.currentTime - target) > 0.1) {
          video.currentTime = target;
        }
      }
    };

    if (playing) {
      syncImmediately();
      video.play().catch(() => {});
    } else {
      video.pause();
      syncImmediately();
    }

    let frameId: number | null = null;
    const syncLoop = () => {
      if (video.readyState >= 1) {
        const target = getTargetVideoTime();
        const threshold = playing ? 0.2 : 0.06;
        if (Math.abs(video.currentTime - target) > threshold) {
          video.currentTime = target;
        }
        if (playing && video.paused && target < (video.duration || Infinity) - 0.1) {
          video.play().catch(() => {});
        }
      }
      frameId = requestAnimationFrame(syncLoop);
    };

    frameId = requestAnimationFrame(syncLoop);
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, [showVideo, playing, videoUrl, songConfig.videoOffsetMs, currentTimeRef]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = () => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div ref={stageContainerRef} className={`panel karaoke-stage-panel ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <div className="karaoke-stage-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 className="panel-title" style={{ margin: 0 }}>
            {t(locale, 'stageTitle')}
          </h3>
          {hasVideo && (
            <div className="stage-mode-toggle">
              <button
                className={showVideo ? 'active' : ''}
                onClick={() => updateConfig({ preferVideo: true })}
              >
                {t(locale, 'stageVideoMode')}
              </button>
              <button
                className={!showVideo ? 'active' : ''}
                onClick={() => updateConfig({ preferVideo: false })}
              >
                {t(locale, 'stageKaraokeMode')}
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!showVideo && (
            <label className="stage-upcoming-control">
              <span>{t(locale, 'upcomingLinesLabel')}</span>
              <select
                value={upcomingLinesCount}
                onChange={(e) =>
                  saveGlobal({ ...globalConfig, karaokeUpcomingLines: Number(e.target.value) })
                }
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            onClick={toggleFullscreen}
            style={{ fontSize: '0.8rem', padding: '5px 10px' }}
          >
            {isFullscreen ? t(locale, 'exitFullscreen') : t(locale, 'fullscreen')}
          </button>
        </div>
      </div>

      <div className="karaoke-stage-viewport">
        {!selectedSong ? (
          <div className="karaoke-empty">
            <span>{t(locale, 'errorNoSong')}</span>
          </div>
        ) : showVideo ? (
          <video
            ref={videoRef}
            key={videoUrl}
            src={videoUrl}
            muted
            playsInline
            preload="auto"
            className="karaoke-video-element"
            onLoadedMetadata={() => {
              if (videoRef.current) {
                const target = Math.max(0, currentTimeRef.current + videoOffsetSecRef.current);
                videoRef.current.currentTime = Math.min(videoRef.current.duration || target, target);
                if (playing) videoRef.current.play().catch(() => {});
              }
            }}
          />
        ) : (
          <KaraokeLyricsView
            locale={locale}
            lines={karaokeLines}
            upcomingCount={upcomingLinesCount}
            currentTimeRef={currentTimeRef}
          />
        )}
      </div>
    </div>
  );
};
