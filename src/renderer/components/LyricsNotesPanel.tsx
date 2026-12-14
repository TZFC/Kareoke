import React, { useRef, useEffect, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig, SongItem } from '../types';

interface LyricsNotesPanelProps {
  locale: string;
  playing: boolean;
  selectedSong: SongItem | null;
  globalConfig: GlobalConfig;
  saveGlobal: (config: GlobalConfig) => void;
  songConfig: SongConfig;
  updateConfig: (changes: Partial<SongConfig>) => void;
  setStatusMessage: (msg: string) => void;
  isGeneratingLrc: boolean;
  activeTab: 'lyrics' | 'notes';
  setActiveTab: (tab: 'lyrics' | 'notes') => void;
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
  isGeneratingLrc,
  activeTab,
  setActiveTab,
  currentTimeRef,
  duration
}) => {
  const lrcTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const lastScrolledTimeRef = useRef<number>(-1);
  const [enqueuing, setEnqueuing] = useState(false);
  // Edit lock defaults to locked so users don't accidentally overwrite lyrics while singing
  const [lyricsLocked, setLyricsLocked] = useState(true);

  const busy = enqueuing || isGeneratingLrc;

  // Lock lyrics editor by default when switching to a song that already has lyrics
  useEffect(() => {
    setLyricsLocked(Boolean(selectedSong?.config?.lrcText?.trim()));
  }, [selectedSong?.name]);

  const handleGenerateLrc = async () => {
    if (!selectedSong || busy) return;
    setEnqueuing(true);
    setStatusMessage(t(locale, 'generatingLrc'));
    try {
      await window.electronAPI.generateSongLrc(selectedSong.name, {
        model: globalConfig.whisperModel || 'onnx-community/whisper-small',
        language: globalConfig.lrcLanguage || 'auto'
      });
    } catch (err: any) {
      setStatusMessage(err?.message || t(locale, 'errorOccurred'));
    } finally {
      setEnqueuing(false);
    }
  };

  useEffect(() => {
    lastScrolledTimeRef.current = -1;

    const updateLoop = () => {
      const current = currentTimeRef.current;

      if (
        songConfig.autoScroll &&
        duration > 0 &&
        (playing || current !== lastScrolledTimeRef.current)
      ) {
        const ratio = Math.max(0, Math.min(1, current / duration));
        if (activeTab === 'notes' && noteRef.current) {
          const tot = noteRef.current.scrollHeight - noteRef.current.clientHeight;
          if (tot > 0) noteRef.current.scrollTop = tot * ratio;
        } else if (activeTab === 'lyrics' && lyricsLocked && lrcTextareaRef.current) {
          const tot = lrcTextareaRef.current.scrollHeight - lrcTextareaRef.current.clientHeight;
          if (tot > 0) lrcTextareaRef.current.scrollTop = tot * ratio;
        }
        lastScrolledTimeRef.current = current;
      }

      animationFrameRef.current = requestAnimationFrame(updateLoop);
    };

    animationFrameRef.current = requestAnimationFrame(updateLoop);
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [playing, songConfig.autoScroll, duration, activeTab, lyricsLocked, currentTimeRef]);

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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              title={t(locale, 'whisperModel')}
              value={(globalConfig.whisperModel || 'onnx-community/whisper-small').replace(/^Xenova\//i, 'onnx-community/')}
              onChange={(e) => saveGlobal({ ...globalConfig, whisperModel: e.target.value })}
              style={{ flex: 1, minWidth: 115, fontSize: '0.8rem', padding: '4px 6px' }}
            >
              <option value="onnx-community/whisper-tiny">Whisper Tiny</option>
              <option value="onnx-community/whisper-base">Whisper Base</option>
              <option value="onnx-community/whisper-small">Whisper Small</option>
              <option value="onnx-community/whisper-large-v3-turbo">Whisper Large v3 Turbo</option>
            </select>
            <select
              title={t(locale, 'lrcLanguage')}
              value={globalConfig.lrcLanguage || 'auto'}
              onChange={(e) => saveGlobal({ ...globalConfig, lrcLanguage: e.target.value })}
              style={{ minWidth: 78, fontSize: '0.8rem', padding: '4px 6px' }}
            >
              <option value="auto">{t(locale, 'langAuto')}</option>
              <option value="zh">中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
            </select>
            <button
              onClick={handleGenerateLrc}
              disabled={!selectedSong || busy}
              style={{ fontSize: '0.8rem', padding: '4px 10px', opacity: !selectedSong || busy ? 0.5 : 1 }}
            >
              {busy ? t(locale, 'generatingLrc') : t(locale, 'generateLrc')}
            </button>
            <button
              onClick={() => setLyricsLocked((prev) => !prev)}
              title={lyricsLocked ? t(locale, 'unlockToEdit') : t(locale, 'editLocked')}
              style={{
                fontSize: '0.8rem',
                padding: '4px 10px',
                background: lyricsLocked ? 'rgba(255,255,255,0.06)' : 'rgba(16, 185, 129, 0.22)',
                borderColor: lyricsLocked ? 'var(--border)' : 'rgba(16, 185, 129, 0.55)',
                color: lyricsLocked ? 'var(--muted)' : '#34d399'
              }}
            >
              {lyricsLocked ? `🔒 ${t(locale, 'editLocked')}` : `🔓 ${t(locale, 'editUnlocked')}`}
            </button>
          </div>

          <textarea
            ref={lrcTextareaRef}
            readOnly={lyricsLocked}
            value={songConfig.lrcText || ''}
            onChange={(e) => updateConfig({ lrcText: e.target.value })}
            placeholder={lyricsLocked ? t(locale, 'unlockToEdit') : t(locale, 'lrcPlaceholder')}
            style={{
              flex: 1,
              minHeight: 280,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: '0.85rem',
              lineHeight: 1.55,
              opacity: lyricsLocked ? 0.82 : 1,
              cursor: lyricsLocked ? 'default' : 'text',
              borderColor: lyricsLocked ? 'var(--border)' : 'rgba(16, 185, 129, 0.5)'
            }}
          />
        </div>
      ) : (
        <textarea
          ref={noteRef}
          value={songConfig.notes}
          onChange={(event) => updateConfig({ notes: event.target.value })}
          placeholder={t(locale, 'notesPlaceholder')}
          style={{
            flex: 1,
            minHeight: 320,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: '0.84rem',
            lineHeight: 1.55
          }}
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
