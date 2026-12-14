import React, { useRef, useEffect, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig, SongItem } from '../types';
import { LyricLine } from '../utils/helpers';

interface LyricsNotesPanelProps {
  locale: string;
  playing: boolean;
  selectedSong: SongItem | null;
  globalConfig: GlobalConfig;
  saveGlobal: (config: GlobalConfig) => void;
  songConfig: SongConfig;
  updateConfig: (changes: Partial<SongConfig>) => void;
  setStatusMessage: (msg: string) => void;
  setProgress: (progress: number) => void;
  activeTab: 'lyrics' | 'notes';
  setActiveTab: (tab: 'lyrics' | 'notes') => void;
  editingLrc: boolean;
  setEditingLrc: (editing: boolean) => void;
  parsedLyrics: LyricLine[];
  currentTimeRef: React.MutableRefObject<number>;
  duration: number;
}

export const LyricsNotesPanel: React.FC<LyricsNotesPanelProps> = ({
  locale,
  playing,
  selectedSong,
  globalConfig,
  saveGlobal,
  songConfig,
  updateConfig,
  setStatusMessage,
  setProgress,
  activeTab,
  setActiveTab,
  editingLrc,
  setEditingLrc,
  parsedLyrics,
  currentTimeRef,
  duration
}) => {
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const lyricsContainerRef = useRef<HTMLDivElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const lastActiveIdxRef = useRef<number>(-2);
  const lastScrolledTimeRef = useRef<number>(-1);
  const [generatingLrc, setGeneratingLrc] = useState(false);

  const handleGenerateLrc = async () => {
    if (!selectedSong || generatingLrc) return;
    setGeneratingLrc(true);
    setProgress(1);
    setStatusMessage(t(locale, 'generatingLrc'));
    try {
      const { lrcText } = await window.electronAPI.generateSongLrc(selectedSong.name, {
        model: globalConfig.whisperModel || 'Xenova/whisper-base',
        language: globalConfig.lrcLanguage || 'auto'
      });
      if (lrcText && lrcText.trim()) {
        updateConfig({ lrcText });
        setEditingLrc(false);
        setStatusMessage(t(locale, 'lrcGenerated'));
      } else {
        setStatusMessage(t(locale, 'lrcEmpty'));
      }
    } catch (err: any) {
      setStatusMessage(err?.message || t(locale, 'errorOccurred'));
    } finally {
      setGeneratingLrc(false);
      setProgress(0);
    }
  };

  useEffect(() => {
    lastActiveIdxRef.current = -2;
    lastScrolledTimeRef.current = -1;

    const updateLoop = () => {
      const current = currentTimeRef.current;

      if (
        activeTab === 'notes' &&
        songConfig.autoScroll &&
        noteRef.current &&
        duration > 0 &&
        (playing || current !== lastScrolledTimeRef.current)
      ) {
        const ratio = Math.max(0, Math.min(1, current / duration));
        const tot = noteRef.current.scrollHeight - noteRef.current.clientHeight;
        if (tot > 0) {
          noteRef.current.scrollTop = tot * ratio;
        }
        lastScrolledTimeRef.current = current;
      }

      if (activeTab === 'lyrics' && !editingLrc && lyricsContainerRef.current) {
        const container = lyricsContainerRef.current;
        let activeIdx = -1;
        for (let i = 0; i < parsedLyrics.length; i++) {
          if (current >= parsedLyrics[i].time) {
            activeIdx = i;
          } else {
            break;
          }
        }

        if (activeIdx !== lastActiveIdxRef.current) {
          const prevIdx = lastActiveIdxRef.current;
          if (prevIdx >= 0 && prevIdx < container.children.length) {
            const prevEl = container.children[prevIdx] as HTMLElement;
            prevEl.style.fontSize = '1rem';
            prevEl.style.fontWeight = 'normal';
            prevEl.style.color = 'var(--muted)';
          } else if (prevIdx === -2) {
            for (let i = 0; i < container.children.length; i++) {
              const el = container.children[i] as HTMLElement;
              el.style.fontSize = '1rem';
              el.style.fontWeight = 'normal';
              el.style.color = 'var(--muted)';
            }
          }

          if (activeIdx >= 0 && activeIdx < container.children.length) {
            const activeEl = container.children[activeIdx] as HTMLElement;
            activeEl.style.fontSize = '1.25rem';
            activeEl.style.fontWeight = 'bold';
            activeEl.style.color = '#a78bfa';

            if (songConfig.autoScroll) {
              const top = activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
              container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
            }
          }

          lastActiveIdxRef.current = activeIdx;
        }
      }

      animationFrameRef.current = requestAnimationFrame(updateLoop);
    };

    animationFrameRef.current = requestAnimationFrame(updateLoop);
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [playing, songConfig.autoScroll, duration, activeTab, editingLrc, parsedLyrics, currentTimeRef]);

  return (
    <>
      <div style={{ display: 'flex', gap: 10, borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
        <button
          style={{
            flex: 1,
            background: activeTab === 'lyrics' ? 'var(--accent)' : 'transparent',
            borderColor: activeTab === 'lyrics' ? 'var(--accent)' : 'var(--border)'
          }}
          onClick={() => setActiveTab('lyrics')}
        >
          {t(locale, 'lyricsTab')}
        </button>
        <button
          style={{
            flex: 1,
            background: activeTab === 'notes' ? 'var(--accent)' : 'transparent',
            borderColor: activeTab === 'notes' ? 'var(--accent)' : 'var(--border)'
          }}
          onClick={() => setActiveTab('notes')}
        >
          {t(locale, 'notesTab')}
        </button>
      </div>

      {activeTab === 'lyrics' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              title={t(locale, 'whisperModel')}
              value={globalConfig.whisperModel || 'Xenova/whisper-base'}
              onChange={(e) => saveGlobal({ ...globalConfig, whisperModel: e.target.value })}
              style={{ flex: 1, minWidth: 110, fontSize: '0.8rem', padding: '4px 6px' }}
            >
              <option value="Xenova/whisper-tiny">Whisper Tiny</option>
              <option value="Xenova/whisper-base">Whisper Base</option>
              <option value="Xenova/whisper-small">Whisper Small</option>
            </select>
            <select
              title={t(locale, 'lrcLanguage')}
              value={globalConfig.lrcLanguage || 'auto'}
              onChange={(e) => saveGlobal({ ...globalConfig, lrcLanguage: e.target.value })}
              style={{ minWidth: 85, fontSize: '0.8rem', padding: '4px 6px' }}
            >
              <option value="auto">{t(locale, 'langAuto')}</option>
              <option value="zh">中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
            </select>
            <button
              onClick={handleGenerateLrc}
              disabled={!selectedSong || generatingLrc}
              style={{ fontSize: '0.8rem', padding: '4px 10px', opacity: !selectedSong || generatingLrc ? 0.5 : 1 }}
            >
              {generatingLrc ? t(locale, 'generatingLrc') : t(locale, 'generateLrc')}
            </button>
          </div>

          {!songConfig.lrcText || editingLrc ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
              <textarea
                style={{ flex: 1, minHeight: 240 }}
                value={songConfig.lrcText || ''}
                onChange={(e) => updateConfig({ lrcText: e.target.value })}
                placeholder={t(locale, 'lrcPlaceholder')}
              />
              <button onClick={() => setEditingLrc(false)}>{t(locale, 'doneEditing')}</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
              <div
                ref={lyricsContainerRef}
                style={{
                  flex: 1,
                  overflowY: 'auto',
                  padding: 10,
                  background: '#0a0d12',
                  borderRadius: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  scrollBehavior: 'smooth'
                }}
              >
                {parsedLyrics.map((line, idx) => (
                  <div
                    key={idx}
                    style={{
                      textAlign: 'center',
                      fontSize: '1rem',
                      fontWeight: 'normal',
                      color: 'var(--muted)',
                      transition: 'all 0.2s ease',
                      padding: '4px 0'
                    }}
                  >
                    {line.text}
                  </div>
                ))}
              </div>
              <button onClick={() => setEditingLrc(true)}>{t(locale, 'editLyrics')}</button>
            </div>
          )}
        </div>
      ) : (
        <textarea
          ref={noteRef}
          value={songConfig.notes}
          onChange={(event) => updateConfig({ notes: event.target.value })}
          placeholder={t(locale, 'notes')}
          style={{ flex: 1, minHeight: 320 }}
        />
      )}

      <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
        <input
          type="checkbox"
          checked={songConfig.autoScroll}
          onChange={(e) => updateConfig({ autoScroll: e.target.checked })}
        />
        {t(locale, 'autoScroll')}
      </label>
    </>
  );
};
