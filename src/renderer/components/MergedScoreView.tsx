import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildMergedScore } from '../utils/mergedScore';
import { renderJianpuBody } from './JianpuView';

interface MergedScoreViewProps {
  lrcText: string;
  notesText: string;
  duration: number;
  playing: boolean;
  autoScroll: boolean;
  seekVersion: number;
  currentTimeRef: React.MutableRefObject<number>;
  placeholder: string;
}

export const MergedScoreView: React.FC<MergedScoreViewProps> = ({
  lrcText,
  notesText,
  duration,
  playing,
  autoScroll,
  seekVersion,
  currentTimeRef,
  placeholder
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const blockRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const activeIdxRef = useRef<number>(-1);

  const merged = useMemo(
    () => buildMergedScore(lrcText, notesText, duration),
    [lrcText, notesText, duration]
  );

  // Track active phrase block and smoothly scroll it into view when autoScroll is enabled
  useEffect(() => {
    let frameId: number | null = null;

    const findActiveIndex = (time: number): number => {
      const blocks = merged.blocks;
      if (blocks.length === 0) return -1;
      for (let i = blocks.length - 1; i >= 0; i--) {
        if (time >= blocks[i].startTime - 0.15) {
          return i;
        }
      }
      return 0;
    };

    const tick = () => {
      const nextIdx = findActiveIndex(currentTimeRef.current);
      if (nextIdx !== activeIdxRef.current) {
        activeIdxRef.current = nextIdx;
        setActiveIdx(nextIdx);
        if (autoScroll && nextIdx >= 0) {
          const el = blockRefs.current[nextIdx];
          const container = containerRef.current;
          if (el && container) {
            const targetTop = Math.max(0, el.offsetTop - container.clientHeight * 0.28);
            container.scrollTo({ top: targetTop, behavior: playing ? 'smooth' : 'auto' });
          }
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
  }, [merged.blocks, playing, autoScroll, seekVersion, currentTimeRef]);

  if (merged.blocks.length === 0) {
    return (
      <div ref={containerRef} className="jianpu-sheet jianpu-empty">
        {placeholder}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="jianpu-sheet merged-score-sheet">
      {merged.header && <div className="jp-header-line">{merged.header}</div>}

      {merged.blocks.map((block, idx) => {
        const isActive = idx === activeIdx;
        return (
          <div
            key={block.id}
            ref={(el) => {
              blockRefs.current[idx] = el;
            }}
            className={`merged-phrase-block ${isActive ? 'is-active' : ''}`}
          >
            {block.timestampLabel && <span className="jp-ts">{block.timestampLabel}</span>}
            <div className="merged-phrase-content">
              {block.jianpuLines.map((jp, jIdx) => (
                <div key={`jp-${jIdx}`} className="jp-measures">
                  {renderJianpuBody(jp, `${block.id}-j${jIdx}`)}
                </div>
              ))}
              {block.lyricLines.map((lyr, lIdx) => (
                <div key={`lyr-${lIdx}`} className="merged-lyric-line">
                  {lyr}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};
