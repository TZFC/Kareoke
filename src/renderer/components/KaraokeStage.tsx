import React, { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig, SongItem, StageMode } from '../types';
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
  seekVersion: number;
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
  duration,
  seekVersion
}) => {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const hasVideo = Boolean(selectedSong?.hasVideo && selectedSong?.videoPath);
  const activeMode: StageMode = hasVideo ? songConfig.stageMode || 'video' : 'lyrics';
  const showVideo = activeMode === 'video' || activeMode === 'overlay';
  const showLyrics = activeMode === 'lyrics' || activeMode === 'overlay';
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

  // Synchronize muted <video> playback with Web Audio clock using smooth playbackRate nudging
  // (avoids frame-stutter hard seeks for small drift, and stops rAF completely while paused).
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
        if (Math.abs(video.currentTime - target) > 0.06) {
          video.currentTime = target;
        }
      }
    };

    if (!playing) {
      video.playbackRate = 1.0;
      video.pause();
      syncImmediately();
      return;
    }

    syncImmediately();
    video.play().catch(() => {});

    let frameId: number | null = null;
    const syncLoop = () => {
      if (video.readyState >= 1) {
        const target = getTargetVideoTime();
        const drift = target - video.currentTime;
        const absDrift = Math.abs(drift);

        if (absDrift > 0.25) {
          video.playbackRate = 1.0;
          video.currentTime = target;
        } else if (absDrift > 0.035) {
          video.playbackRate = Math.max(0.95, Math.min(1.05, 1 + drift * 0.4));
        } else if (video.playbackRate !== 1.0) {
          video.playbackRate = 1.0;
        }

        if (video.paused && target < (video.duration || Infinity) - 0.1) {
          video.play().catch(() => {});
        }
      }
      frameId = requestAnimationFrame(syncLoop);
    };

    frameId = requestAnimationFrame(syncLoop);
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      video.playbackRate = 1.0;
    };
  }, [showVideo, playing, videoUrl, songConfig.videoOffsetMs, seekVersion, currentTimeRef]);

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
                className={activeMode === 'video' ? 'active' : ''}
                onClick={() => updateConfig({ stageMode: 'video' })}
              >
                {t(locale, 'stageVideoMode')}
              </button>
              <button
                className={activeMode === 'overlay' ? 'active' : ''}
                onClick={() => updateConfig({ stageMode: 'overlay' })}
              >
                {t(locale, 'stageOverlayMode')}
              </button>
              <button
                className={activeMode === 'lyrics' ? 'active' : ''}
                onClick={() => updateConfig({ stageMode: 'lyrics' })}
              >
                {t(locale, 'stageKaraokeMode')}
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {showLyrics && (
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
        ) : (
          <>
            {showVideo && (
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
            )}
            {showLyrics && (
              <div className={activeMode === 'overlay' ? 'karaoke-video-overlay' : 'karaoke-lyrics-fill'}>
                <KaraokeLyricsView
                  locale={locale}
                  playing={playing}
                  seekVersion={seekVersion}
                  lines={karaokeLines}
                  upcomingCount={upcomingLinesCount}
                  currentTimeRef={currentTimeRef}
                  overlay={activeMode === 'overlay'}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
