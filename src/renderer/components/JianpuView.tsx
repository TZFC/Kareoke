import React from 'react';

interface JianpuViewProps {
  text: string;
  placeholder: string;
  containerRef: React.RefObject<HTMLDivElement>;
}

interface ParsedJianpuNote {
  accidental: string;
  digit: string;
  dotsAbove: number;
  dotsBelow: number;
  underlines: 0 | 1 | 2;
  augDot: boolean;
}

const NOTE_TOKEN_REGEX = /([#b]?)([0-7])([\u0307\u0323]*)(__|_)?(\.?)/g;

function renderBeatGroup(group: string, keyPrefix: string): React.ReactNode {
  if (group === '|') {
    return (
      <span key={keyPrefix} className="jp-barline" aria-hidden="true">
        |
      </span>
    );
  }
  if (group === '-' || group === '-.') {
    return (
      <span key={keyPrefix} className="jp-dash">
        {group}
      </span>
    );
  }

  const notes: ParsedJianpuNote[] = [];
  let matchedChars = 0;
  NOTE_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NOTE_TOKEN_REGEX.exec(group)) !== null) {
    matchedChars += match[0].length;
    const mod = match[3] || '';
    const dotsAbove = (mod.match(/\u0307/g) || []).length;
    const dotsBelow = (mod.match(/\u0323/g) || []).length;
    const ul = match[4] === '__' ? 2 : match[4] === '_' ? 1 : 0;
    notes.push({
      accidental: match[1] || '',
      digit: match[2],
      dotsAbove,
      dotsBelow,
      underlines: ul,
      augDot: match[5] === '.'
    });
  }

  // If this token isn't pure Jianpu notation (e.g. user text), display verbatim
  if (notes.length === 0 || matchedChars !== group.length) {
    return (
      <span key={keyPrefix} className="jp-plain-word">
        {group}
      </span>
    );
  }

  return (
    <span key={keyPrefix} className="jp-beat">
      {notes.map((n, idx) => (
        <span key={`${keyPrefix}-${idx}`} className="jp-note-wrap">
          <span className="jp-note-col">
            <span className="jp-dots-above">
              {n.dotsAbove > 0 ? '•'.repeat(n.dotsAbove) : '\u00a0'}
            </span>
            <span
              className={`jp-digit ${
                n.underlines === 2 ? 'ul-2' : n.underlines === 1 ? 'ul-1' : ''
              }`}
            >
              {n.accidental && <sup className="jp-acc">{n.accidental}</sup>}
              {n.digit}
            </span>
            <span className="jp-dots-below">
              {n.dotsBelow > 0 ? '•'.repeat(n.dotsBelow) : '\u00a0'}
            </span>
          </span>
          {n.augDot && <span className="jp-aug-dot">·</span>}
        </span>
      ))}
    </span>
  );
}

function isJianpuScoreLine(line: string): boolean {
  return line.includes('|') || /(?:^|\s)[0-7][\u0307\u0323]*(?:__|_|[.])?(?:\s|$)/.test(line);
}

export function renderJianpuBody(body: string, keyPrefix: string): React.ReactNode {
  if (!isJianpuScoreLine(body)) {
    return <span className="jp-comment-line">{body}</span>;
  }
  const groups = body.split(/\s+/).filter(Boolean);
  return groups.map((g, gIdx) => renderBeatGroup(g, `${keyPrefix}-${gIdx}`));
}

export const JianpuView: React.FC<JianpuViewProps> = ({ text, placeholder, containerRef }) => {
  const trimmed = (text || '').trim();
  if (!trimmed) {
    return (
      <div ref={containerRef} className="jianpu-sheet jianpu-empty">
        {placeholder}
      </div>
    );
  }

  const lines = text.split(/\r?\n/);

  return (
    <div ref={containerRef} className="jianpu-sheet">
      {lines.map((rawLine, lineIdx) => {
        const line = rawLine.trim();
        if (!line) return <div key={lineIdx} className="jp-spacer" />;

        // Key/Tempo header line (`1 = D  4/4  ♩=80`)
        if (/^1\s*=\s*[A-G][#b]?/i.test(line)) {
          return (
            <div key={lineIdx} className="jp-header-line">
              {line}
            </div>
          );
        }

        // Optional leading timestamp `[00:12]`
        const tsMatch = /^(\[\d{1,3}:\d{2}(?:\.\d+)?\])\s*(.*)$/.exec(line);
        const timestamp = tsMatch ? tsMatch[1] : '';
        const body = tsMatch ? tsMatch[2] : line;

        if (!isJianpuScoreLine(body)) {
          return (
            <div key={lineIdx} className="jp-comment-line">
              {timestamp && <span className="jp-ts">{timestamp}</span>}
              <span>{body}</span>
            </div>
          );
        }

        const groups = body.split(/\s+/).filter(Boolean);
        return (
          <div key={lineIdx} className="jp-score-line">
            {timestamp && <span className="jp-ts">{timestamp}</span>}
            <div className="jp-measures">
              {groups.map((g, gIdx) => renderBeatGroup(g, `${lineIdx}-${gIdx}`))}
            </div>
          </div>
        );
      })}
    </div>
  );
};
