import React, { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { KaraokeLine, computeKaraokeState } from '../utils/karaokeLyrics';

interface KaraokeLyricsViewProps {
  locale: string;
  lines: KaraokeLine[];
  upcomingCount: number;
  currentTimeRef: React.MutableRefObject<number>;
}

const SUNG_COLOR = '#38bdf8'; // bright karaoke blue (already sung)
const UNSUNG_COLOR = '#ffffff'; // crisp white (not sung yet)

export const KaraokeLyricsView: React.FC<KaraokeLyricsViewProps> = ({
  locale,
  lines,
  upcomingCount,
  currentTimeRef
}) => {
  const [primaryIndex, setPrimaryIndex] = useState<number>(() => (lines.length > 0 ? 0 : -1));
  const primaryIndexRef = useRef(primaryIndex);
  const tokenRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const countdownWrapRef = useRef<HTMLDivElement | null>(null);
  const countdownFillRef = useRef<HTMLDivElement | null>(null);
  const countdownLabelRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const initial = computeKaraokeState(lines, currentTimeRef.current);
    primaryIndexRef.current = initial.primaryIndex;
    setPrimaryIndex(initial.primaryIndex);
  }, [lines, currentTimeRef]);

  useEffect(() => {
    let frameId: number | null = null;

    const applyTokenFill = (line: KaraokeLine | undefined, progress: number) => {
      if (!line) return;
      for (let i = 0; i < line.tokens.length; i++) {
        const el = tokenRefs.current[i];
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
        primaryIndexRef.current = state.primaryIndex;
        setPrimaryIndex(state.primaryIndex);
      }

      const activeLine = state.primaryIndex >= 0 ? lines[state.primaryIndex] : undefined;
      applyTokenFill(activeLine, state.isSinging ? state.lineProgress : 0);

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

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, [lines, currentTimeRef]);

  if (lines.length === 0) {
    return (
      <div className="karaoke-empty">
        <span>{t(locale, 'karaokeNoLyrics')}</span>
      </div>
    );
  }

  const safePrimary = primaryIndex >= 0 ? primaryIndex : 0;
  const primaryLine = lines[safePrimary];
  const clampedUpcoming = Math.max(0, Math.min(8, upcomingCount));
  const upcomingLines = lines.slice(safePrimary + 1, safePrimary + 1 + clampedUpcoming);

  // Reset token refs array length to match current line
  tokenRefs.current = tokenRefs.current.slice(0, primaryLine?.tokens.length || 0);

  return (
    <div className="karaoke-stage-lyrics">
      <div ref={countdownWrapRef} className="karaoke-countdown" style={{ opacity: 0, visibility: 'hidden' }}>
        <div className="karaoke-countdown-header">
          <span>{t(locale, 'karaokeGetReady')}</span>
          <span ref={countdownLabelRef} className="karaoke-countdown-time" />
        </div>
        <div className="karaoke-countdown-track">
          <div ref={countdownFillRef} className="karaoke-countdown-bar" />
        </div>
      </div>

      <div className="karaoke-current-line" key={primaryLine?.index ?? -1}>
        {primaryLine?.tokens.map((tok, idx) => (
          <span
            key={idx}
            ref={(el) => {
              tokenRefs.current[idx] = el;
            }}
            className="karaoke-token"
          >
            {tok.text}
          </span>
        ))}
      </div>

      {upcomingLines.length > 0 && (
        <div className="karaoke-upcoming-list">
          {upcomingLines.map((line, i) => (
            <div
              key={line.index}
              className="karaoke-upcoming-line"
              style={{ opacity: Math.max(0.28, 0.72 - i * 0.14) }}
            >
              {line.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
