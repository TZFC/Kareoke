import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { KaraokeLine, computeKaraokeState } from '../utils/karaokeLyrics';

interface KaraokeLyricsViewProps {
  locale: string;
  playing: boolean;
  seekVersion: number;
  lines: KaraokeLine[];
  upcomingCount: number;
  currentTimeRef: React.MutableRefObject<number>;
  overlay?: boolean;
}

const PAST_LINES_COUNT = 2;
const SUNG_COLOR = '#38bdf8'; // bright karaoke blue (already sung)
const UNSUNG_COLOR = '#ffffff'; // crisp white (not sung yet)

function resetLineTokensColor(tokenElements: Array<HTMLSpanElement | null> | undefined, color: string) {
  if (!tokenElements) return;
  for (let i = 0; i < tokenElements.length; i++) {
    const el = tokenElements[i];
    if (!el) continue;
    el.style.backgroundImage = 'none';
    el.style.webkitBackgroundClip = 'initial';
    el.style.backgroundClip = 'initial';
    el.style.color = color;
  }
}

export const KaraokeLyricsView: React.FC<KaraokeLyricsViewProps> = ({
  locale,
  playing,
  seekVersion,
  lines,
  upcomingCount,
  currentTimeRef,
  overlay = false
}) => {
  const [primaryIndex, setPrimaryIndex] = useState<number>(() => (lines.length > 0 ? 0 : -1));
  const primaryIndexRef = useRef(primaryIndex);
  const hasMountedPositionRef = useRef(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tokenRefsMatrix = useRef<Array<Array<HTMLSpanElement | null>>>([]);

  const countdownWrapRef = useRef<HTMLDivElement | null>(null);
  const countdownFillRef = useRef<HTMLDivElement | null>(null);
  const countdownLabelRef = useRef<HTMLSpanElement | null>(null);

  const clampedUpcoming = Math.max(1, Math.min(8, upcomingCount));

  // Reset initial scroll anchor when song lyrics change
  useEffect(() => {
    hasMountedPositionRef.current = false;
    const initial = computeKaraokeState(lines, currentTimeRef.current);
    primaryIndexRef.current = initial.primaryIndex;
    setPrimaryIndex(initial.primaryIndex);
  }, [lines, currentTimeRef]);

  // Smoothly scroll the lyrics track so the active line glides to a fixed anchor position
  const updateTrackPosition = (instant = false) => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    const safeIdx = primaryIndexRef.current >= 0 ? primaryIndexRef.current : 0;
    const activeEl = lineRefs.current[safeIdx];
    if (!viewport || !track || !activeEl) return;

    const viewportHeight = viewport.clientHeight;
    if (viewportHeight <= 0) return;

    // In overlay mode anchor slightly lower so the top half of the video stays clear
    const totalSlots = PAST_LINES_COUNT + 1 + clampedUpcoming;
    const anchorRatio = overlay
      ? Math.max(0.46, Math.min(0.62, (PAST_LINES_COUNT + 1.1) / totalSlots))
      : Math.max(0.32, Math.min(0.46, (PAST_LINES_COUNT + 0.5) / totalSlots));
    const anchorY = viewportHeight * anchorRatio;
    const lineCenterY = activeEl.offsetTop + activeEl.offsetHeight / 2;
    const translateY = anchorY - lineCenterY;

    if (instant) {
      track.style.transition = 'none';
      track.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0)`;
      // Force reflow before re-enabling smooth transition
      void track.offsetHeight;
      track.style.transition = '';
    } else {
      track.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0)`;
    }
  };

  useLayoutEffect(() => {
    if (lines.length === 0) return;
    const isInitial = !hasMountedPositionRef.current;
    updateTrackPosition(isInitial);
    hasMountedPositionRef.current = true;
  }, [primaryIndex, lines, clampedUpcoming, overlay]);

  // Re-center immediately when viewport resizes (e.g., entering/exiting fullscreen)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      updateTrackPosition(true);
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [lines, clampedUpcoming, overlay]);

  // 60fps direct-DOM word sweep + shrinking countdown bar
  useEffect(() => {
    let frameId: number | null = null;
    let lastColoredIdx = -1;

    const applyTokenFill = (lineIdx: number, progress: number) => {
      const line = lines[lineIdx];
      const tokenEls = tokenRefsMatrix.current[lineIdx];
      if (!line || !tokenEls) return;

      for (let i = 0; i < line.tokens.length; i++) {
        const el = tokenEls[i];
        if (!el) continue;
        const tok = line.tokens[i];

        if (progress <= tok.startFrac) {
          el.style.backgroundImage = 'none';
          el.style.webkitBackgroundClip = 'initial';
          el.style.backgroundClip = 'initial';
          el.style.color = UNSUNG_COLOR;
        } else if (progress >= tok.endFrac) {
          el.style.backgroundImage = 'none';
          el.style.webkitBackgroundClip = 'initial';
          el.style.backgroundClip = 'initial';
          el.style.color = SUNG_COLOR;
        } else {
          const span = Math.max(1e-4, tok.endFrac - tok.startFrac);
          const localPct = Math.max(0, Math.min(100, ((progress - tok.startFrac) / span) * 100));
          el.style.backgroundImage = `linear-gradient(90deg, ${SUNG_COLOR} ${localPct.toFixed(2)}%, ${UNSUNG_COLOR} ${localPct.toFixed(2)}%)`;
          el.style.webkitBackgroundClip = 'text';
          el.style.backgroundClip = 'text';
          el.style.color = 'transparent';
        }
      }
    };

    const tick = () => {
      const state = computeKaraokeState(lines, currentTimeRef.current);

      if (state.primaryIndex !== primaryIndexRef.current) {
        const prevIdx = primaryIndexRef.current;
        primaryIndexRef.current = state.primaryIndex;
        setPrimaryIndex(state.primaryIndex);

        // Cleanly set color of any line we just left (blue if now past, white if seeked backwards)
        if (prevIdx >= 0 && prevIdx !== state.primaryIndex) {
          const targetColor = prevIdx < state.primaryIndex ? SUNG_COLOR : UNSUNG_COLOR;
          resetLineTokensColor(tokenRefsMatrix.current[prevIdx], targetColor);
        }
      }

      if (state.primaryIndex >= 0) {
        if (lastColoredIdx !== state.primaryIndex) {
          // Ensure all lines before primaryIndex are solid sung blue and all after are solid unsung white
          for (let i = 0; i < lines.length; i++) {
            if (i < state.primaryIndex) {
              resetLineTokensColor(tokenRefsMatrix.current[i], SUNG_COLOR);
            } else if (i > state.primaryIndex) {
              resetLineTokensColor(tokenRefsMatrix.current[i], UNSUNG_COLOR);
            }
          }
          lastColoredIdx = state.primaryIndex;
        }
        applyTokenFill(state.primaryIndex, state.isSinging ? state.lineProgress : 0);
      }

      if (countdownWrapRef.current && countdownFillRef.current && countdownLabelRef.current) {
        if (state.countdown && state.countdown.active) {
          countdownWrapRef.current.style.opacity = '1';
          countdownWrapRef.current.style.visibility = 'visible';
          countdownFillRef.current.style.width = `${(state.countdown.ratio * 100).toFixed(2)}%`;

          const rem = state.countdown.remainingSec;
          const isImminent = rem <= 3.0;
          countdownFillRef.current.style.background = isImminent
            ? 'linear-gradient(90deg, #38bdf8, #60a5fa)'
            : 'linear-gradient(90deg, #818cf8, #38bdf8)';
          countdownFillRef.current.style.boxShadow = isImminent
            ? '0 0 14px rgba(56, 189, 248, 0.75)'
            : 'none';
          countdownLabelRef.current.innerText =
            rem <= 3.0 ? `${Math.ceil(rem)}...` : `${rem.toFixed(1)}s`;
        } else {
          countdownWrapRef.current.style.opacity = '0';
          countdownWrapRef.current.style.visibility = 'hidden';
          countdownFillRef.current.style.width = '0%';
          countdownLabelRef.current.innerText = '';
        }
      }

      if (playing) {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, [lines, playing, seekVersion, currentTimeRef]);

  if (lines.length === 0) {
    // In video overlay mode with no lyrics, leave the video completely unobstructed
    if (overlay) return null;
    return (
      <div className="karaoke-empty">
        <span>{t(locale, 'karaokeNoLyrics')}</span>
      </div>
    );
  }

  const safePrimary = primaryIndex >= 0 ? primaryIndex : 0;

  return (
    <div className={`karaoke-stage-lyrics ${overlay ? 'is-overlay' : ''}`}>
      {/* Dedicated fixed countdown header so appearing/disappearing never shifts lyric lines */}
      <div ref={countdownWrapRef} className="karaoke-countdown" style={{ opacity: 0, visibility: 'hidden' }}>
        <div className="karaoke-countdown-header">
          <span>{t(locale, 'karaokeGetReady')}</span>
          <span ref={countdownLabelRef} className="karaoke-countdown-time" />
        </div>
        <div className="karaoke-countdown-track">
          <div ref={countdownFillRef} className="karaoke-countdown-bar" />
        </div>
      </div>

      <div ref={viewportRef} className="karaoke-scroll-viewport">
        <div ref={trackRef} className="karaoke-scroll-track">
          {lines.map((line, lineIdx) => {
            const delta = lineIdx - safePrimary;
            let opacity = 0;
            let roleClass = 'is-hidden';

            if (delta === 0) {
              opacity = 1;
              roleClass = 'is-current';
            } else if (delta < 0 && delta >= -PAST_LINES_COUNT) {
              // Keep 2 lines of past lyrics visible above the current line
              opacity = overlay ? (delta === -1 ? 0.68 : 0.4) : delta === -1 ? 0.45 : 0.24;
              roleClass = 'is-past';
            } else if (delta > 0 && delta <= clampedUpcoming) {
              // Show upcoming N lines below the current line
              opacity = overlay
                ? Math.max(0.42, 0.88 - (delta - 1) * 0.14)
                : Math.max(0.24, 0.72 - (delta - 1) * 0.14);
              roleClass = 'is-upcoming';
            }

            if (!tokenRefsMatrix.current[lineIdx]) {
              tokenRefsMatrix.current[lineIdx] = [];
            }

            return (
              <div
                key={line.index}
                ref={(el) => {
                  lineRefs.current[lineIdx] = el;
                }}
                className={`karaoke-line-item ${roleClass}`}
                style={{ opacity }}
              >
                {line.tokens.map((tok, tokIdx) => (
                  <span
                    key={tokIdx}
                    ref={(el) => {
                      if (el) {
                        if (!tokenRefsMatrix.current[lineIdx]) {
                          tokenRefsMatrix.current[lineIdx] = [];
                        }
                        tokenRefsMatrix.current[lineIdx][tokIdx] = el;
                      } else if (tokenRefsMatrix.current[lineIdx]) {
                        tokenRefsMatrix.current[lineIdx][tokIdx] = null;
                      }
                    }}
                    className="karaoke-token"
                    style={{ color: delta < 0 ? SUNG_COLOR : UNSUNG_COLOR }}
                  >
                    {tok.text}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
