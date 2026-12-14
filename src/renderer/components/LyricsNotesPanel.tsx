import React, { useRef, useEffect, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig, SongItem } from '../types';
import { JianpuView } from './JianpuView';
import { MergedScoreView } from './MergedScoreView';

export type RightPanelTab = 'merged' | 'lyrics' | 'notes';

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
  isGeneratingScore: boolean;
  activeTab: RightPanelTab;
  setActiveTab: (tab: RightPanelTab) => void;
  currentTimeRef: React.MutableRefObject<number>;
  duration: number;
  seekVersion: number;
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
  isGeneratingScore,
  activeTab,
  setActiveTab,
  currentTimeRef,
  duration,
  seekVersion
}) => {
  const lrcTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const jianpuViewRef = useRef<HTMLDivElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const lastScrolledTimeRef = useRef<number>(-1);
  const [enqueuingLrc, setEnqueuingLrc] = useState(false);
  const [enqueuingScore, setEnqueuingScore] = useState(false);
  const [lyricsLocked, setLyricsLocked] = useState(true);
  const [notesLocked, setNotesLocked] = useState(true);

  const lrcBusy = enqueuingLrc || isGeneratingLrc;
  const scoreBusy = enqueuingScore || isGeneratingScore;

  useEffect(() => {
    setLyricsLocked(Boolean(selectedSong?.config?.lrcText?.trim()));
    setNotesLocked(Boolean(selectedSong?.config?.notes?.trim()));
  }, [selectedSong?.name]);

  const handleGenerateLrc = async () => {
    if (!selectedSong || lrcBusy) return;
    setEnqueuingLrc(true);
    setStatusMessage(t(locale, 'generatingLrc'));
    try {
      await window.electronAPI.generateSongLrc(selectedSong.name, {
        model: globalConfig.whisperModel || 'onnx-community/whisper-small',
        language: globalConfig.lrcLanguage || 'auto'
      });
    } catch (err: any) {
      setStatusMessage(err?.message || t(locale, 'errorOccurred'));
    } finally {
      setEnqueuingLrc(false);
    }
  };

  const handleGenerateScore = async () => {
    if (!selectedSong || scoreBusy) return;
    setEnqueuingScore(true);
    setStatusMessage(t(locale, 'generatingScore'));
    try {
      await window.electronAPI.generateSongNmn(selectedSong.name);
    } catch (err: any) {
      setStatusMessage(err?.message || t(locale, 'errorOccurred'));
    } finally {
      setEnqueuingScore(false);
    }
  };

  // Proportional auto-scroll for raw Lyrics and Jianpu-only tabs (MergedScoreView handles exact timed scroll itself)
  useEffect(() => {
    if (activeTab === 'merged') return;
    lastScrolledTimeRef.current = -1;

    const applyScroll = () => {
      const current = currentTimeRef.current;
      if (songConfig.autoScroll && duration > 0 && current !== lastScrolledTimeRef.current) {
        const ratio = Math.max(0, Math.min(1, current / duration));
        if (activeTab === 'notes') {
          const targetEl = notesLocked ? jianpuViewRef.current : noteRef.current;
          if (targetEl) {
            const tot = targetEl.scrollHeight - targetEl.clientHeight;
            if (tot > 0) targetEl.scrollTop = tot * ratio;
          }
        } else if (activeTab === 'lyrics' && lyricsLocked && lrcTextareaRef.current) {
          const tot = lrcTextareaRef.current.scrollHeight - lrcTextareaRef.current.clientHeight;
          if (tot > 0) lrcTextareaRef.current.scrollTop = tot * ratio;
        }
        lastScrolledTimeRef.current = current;
      }
    };

    applyScroll();
    if (!playing || !songConfig.autoScroll) return;

    const updateLoop = () => {
      applyScroll();
      animationFrameRef.current = requestAnimationFrame(updateLoop);
    };

    animationFrameRef.current = requestAnimationFrame(updateLoop);
    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [playing, songConfig.autoScroll, duration, activeTab, lyricsLocked, notesLocked, seekVersion, currentTimeRef]);

  return (
    <>
      <div className="right-tabs-bar">
        <button
          className={`right-tab-btn ${activeTab === 'merged' ? 'active' : ''}`}
          onClick={() => setActiveTab('merged')}
        >
          {t(locale, 'mergedTab')}
        </button>
        <button
          className={`right-tab-btn ${activeTab === 'lyrics' ? 'active' : ''}`}
          onClick={() => setActiveTab('lyrics')}
        >
          {t(locale, 'lyricsTab')}
        </button>
        <button
          className={`right-tab-btn ${activeTab === 'notes' ? 'active' : ''}`}
          onClick={() => setActiveTab('notes')}
        >
          {t(locale, 'notesTab')}
        </button>
      </div>

      {activeTab === 'merged' ? (
        <div className="right-tab-fill">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={handleGenerateLrc}
              disabled={!selectedSong || lrcBusy}
              style={{ fontSize: '0.76rem', padding: '4px 8px', opacity: !selectedSong || lrcBusy ? 0.5 : 1 }}
            >
              {lrcBusy ? t(locale, 'generatingLrc') : t(locale, 'generateLrc')}
            </button>
            <button
              onClick={handleGenerateScore}
              disabled={!selectedSong || scoreBusy}
              style={{ fontSize: '0.76rem', padding: '4px 8px', opacity: !selectedSong || scoreBusy ? 0.5 : 1 }}
            >
              {scoreBusy ? t(locale, 'generatingScore') : t(locale, 'generateScore')}
            </button>
          </div>

          <MergedScoreView
            lrcText={songConfig.lrcText || ''}
            notesText={songConfig.notes || ''}
            duration={duration}
            playing={playing}
            autoScroll={songConfig.autoScroll}
            seekVersion={seekVersion}
            currentTimeRef={currentTimeRef}
            placeholder={t(locale, 'mergedPlaceholder')}
          />

          <label className="checkbox-row" style={{ fontSize: '0.82rem' }}>
            <input
              type="checkbox"
              checked={songConfig.autoScroll}
              onChange={(e) => updateConfig({ autoScroll: e.target.checked })}
            />
            <span>{t(locale, 'autoScroll')}</span>
          </label>
        </div>
      ) : activeTab === 'lyrics' ? (
        <div className="right-tab-fill">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              title={t(locale, 'whisperModel')}
              value={globalConfig.whisperModel || 'onnx-community/whisper-small'}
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
              style={{ minWidth: 74, fontSize: '0.8rem', padding: '4px 6px' }}
            >
              <option value="auto">{t(locale, 'langAuto')}</option>
              <option value="zh">中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
            </select>
            <button
              onClick={handleGenerateLrc}
              disabled={!selectedSong || lrcBusy}
              style={{ fontSize: '0.78rem', padding: '4px 9px', opacity: !selectedSong || lrcBusy ? 0.5 : 1 }}
            >
              {lrcBusy ? t(locale, 'generatingLrc') : t(locale, 'generateLrc')}
            </button>
            <button
              onClick={() => setLyricsLocked((prev) => !prev)}
              title={lyricsLocked ? t(locale, 'unlockToEdit') : t(locale, 'editLocked')}
              style={{
                fontSize: '0.78rem',
                padding: '4px 9px',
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
            className="studio-textarea"
            style={{
              opacity: lyricsLocked ? 0.82 : 1,
              cursor: lyricsLocked ? 'default' : 'text',
              borderColor: lyricsLocked ? 'var(--border)' : 'rgba(16, 185, 129, 0.5)'
            }}
          />

          <label className="checkbox-row" style={{ fontSize: '0.82rem' }}>
            <input
              type="checkbox"
              checked={songConfig.autoScroll}
              onChange={(e) => updateConfig({ autoScroll: e.target.checked })}
            />
            <span>{t(locale, 'autoScroll')}</span>
          </label>
        </div>
      ) : (
        <div className="right-tab-fill">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={handleGenerateScore}
              disabled={!selectedSong || scoreBusy}
              style={{ fontSize: '0.78rem', padding: '4px 9px', opacity: !selectedSong || scoreBusy ? 0.5 : 1 }}
            >
              {scoreBusy ? t(locale, 'generatingScore') : t(locale, 'generateScore')}
            </button>
            <button
              onClick={() => setNotesLocked((prev) => !prev)}
              title={notesLocked ? t(locale, 'unlockToEditScore') : t(locale, 'editLocked')}
              style={{
                fontSize: '0.78rem',
                padding: '4px 9px',
                background: notesLocked ? 'rgba(255,255,255,0.06)' : 'rgba(16, 185, 129, 0.22)',
                borderColor: notesLocked ? 'var(--border)' : 'rgba(16, 185, 129, 0.55)',
                color: notesLocked ? 'var(--muted)' : '#34d399'
              }}
            >
              {notesLocked ? `🔒 ${t(locale, 'editLocked')}` : `🔓 ${t(locale, 'editUnlocked')}`}
            </button>
          </div>

          {notesLocked ? (
            <JianpuView
              text={songConfig.notes || ''}
              placeholder={t(locale, 'notesPlaceholder')}
              containerRef={jianpuViewRef}
            />
          ) : (
            <textarea
              ref={noteRef}
              value={songConfig.notes}
              onChange={(event) => updateConfig({ notes: event.target.value })}
              placeholder={t(locale, 'notesPlaceholder')}
              className="studio-textarea"
              style={{ borderColor: 'rgba(16, 185, 129, 0.5)' }}
            />
          )}

          <label className="checkbox-row" style={{ fontSize: '0.82rem' }}>
            <input
              type="checkbox"
              checked={songConfig.autoScroll}
              onChange={(e) => updateConfig({ autoScroll: e.target.checked })}
            />
            <span>{t(locale, 'autoScroll')}</span>
          </label>
        </div>
      )}
    </>
  );
};
