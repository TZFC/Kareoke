import React from 'react';
import { t } from '../i18n';
import { ProcessingJobState, SongItem } from '../types';
import { BackgroundJobBar } from './BackgroundJobBar';

interface SongSelectorProps {
  locale: string;
  processingJob: ProcessingJobState | null;
  dismissProcessingJob: () => void;
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  searchResults: SongItem[];
  selectedSong: SongItem | null;
  setSelectedSong: (song: SongItem | null) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void;
  handleRenameSong: (e: React.MouseEvent, song: SongItem) => void;
  handleDeleteSong: (e: React.MouseEvent, songName: string) => void;
}

export const SongSelector: React.FC<SongSelectorProps> = ({
  locale,
  processingJob,
  dismissProcessingJob,
  searchTerm,
  setSearchTerm,
  searchResults,
  selectedSong,
  setSelectedSong,
  onDrop,
  onDragOver,
  handleRenameSong,
  handleDeleteSong
}) => {
  return (
    <div className="panel library-panel">
      <div className="drop-zone" onDrop={onDrop} onDragOver={onDragOver}>
        <span>{t(locale, 'dropHint')}</span>
      </div>

      <BackgroundJobBar
        locale={locale}
        job={processingJob}
        onDismiss={dismissProcessingJob}
      />

      <input
        className="library-search"
        value={searchTerm}
        placeholder={t(locale, 'searchPlaceholder')}
        onChange={(e) => setSearchTerm(e.target.value)}
      />

      <div className="suggestions">
        {searchResults.length ? (
          searchResults.map((song) => {
            const isReady = song.ready !== false && Boolean(song.config);
            return (
              <div
                key={song.name}
                className={`suggestion ${selectedSong?.name === song.name ? 'active' : ''}`}
                onClick={() => {
                  if (!isReady) return;
                  window.electronAPI.log('info', `User input: Selected song "${song.name}"`);
                  setSelectedSong(song);
                }}
                style={{
                  opacity: isReady ? 1 : 0.55,
                  cursor: isReady ? 'pointer' : 'default'
                }}
              >
                <div className="suggestion-info">
                  <span className="suggestion-title">
                    <span className="suggestion-name">{song.config?.displayName || song.name}</span>
                    {song.hasVideo && <span className="video-badge">VIDEO</span>}
                  </span>
                  <span className="suggestion-status">
                    {!isReady
                      ? t(locale, 'processing')
                      : song.config?.lrcText?.trim()
                        ? t(locale, 'statusReady')
                        : t(locale, 'statusReadyNoLyrics')}
                  </span>
                </div>
                <div className="suggestion-actions">
                  {isReady && (
                    <button
                      className="btn-inline-rename"
                      onClick={(e) => handleRenameSong(e, song)}
                    >
                      {t(locale, 'rename')}
                    </button>
                  )}
                  <button
                    className="btn-inline-delete"
                    onClick={(e) => handleDeleteSong(e, song.name)}
                  >
                    {t(locale, 'delete')}
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <div className="suggestion">{t(locale, 'noSongs')}</div>
        )}
      </div>
    </div>
  );
};
