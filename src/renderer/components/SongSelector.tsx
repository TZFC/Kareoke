import React from 'react';
import { t } from '../i18n';
import { ProcessingJobState, SongItem } from '../types';
import { BackgroundJobBar } from './BackgroundJobBar';

interface SongSelectorProps {
  locale: string;
  statusMessage: string;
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
  statusMessage,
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
    <div className="panel">
      <h2 className="panel-title">{t(locale, 'appTitle')}</h2>
      <div className="drop-zone" onDrop={onDrop} onDragOver={onDragOver}>
        <div style={{ padding: '0 12px' }}>
          <strong>{t(locale, 'dropHint')}</strong>
          <div className="status-badge" style={{ marginTop: 8 }}>
            {statusMessage}
          </div>
        </div>
      </div>

      <BackgroundJobBar
        locale={locale}
        job={processingJob}
        onDismiss={dismissProcessingJob}
      />

      <div className="search-area">
        <input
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
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    opacity: isReady ? 1 : 0.55,
                    cursor: isReady ? 'pointer' : 'default'
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {song.config?.displayName || song.name}
                      {song.hasVideo && (
                        <span
                          style={{
                            fontSize: '0.68rem',
                            padding: '1px 5px',
                            borderRadius: 6,
                            background: 'rgba(56, 189, 248, 0.2)',
                            color: '#38bdf8',
                            fontWeight: 600
                          }}
                        >
                          VIDEO
                        </span>
                      )}
                    </span>
                    <span style={{ fontSize: '0.8rem', opacity: 0.7 }}>
                      {!isReady
                        ? t(locale, 'processing')
                        : song.config?.lrcText?.trim()
                          ? t(locale, 'statusReady')
                          : t(locale, 'statusReadyNoLyrics')}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {isReady && (
                      <button
                        onClick={(e) => handleRenameSong(e, song)}
                        style={{
                          padding: '4px 8px',
                          background: 'rgba(59, 130, 246, 0.2)',
                          color: '#3b82f6',
                          border: '1px solid rgba(59, 130, 246, 0.5)',
                          borderRadius: 4,
                          cursor: 'pointer',
                          zIndex: 10
                        }}
                      >
                        {t(locale, 'rename')}
                      </button>
                    )}
                    <button
                      onClick={(e) => handleDeleteSong(e, song.name)}
                      style={{
                        padding: '4px 8px',
                        background: 'rgba(239, 68, 68, 0.2)',
                        color: '#ef4444',
                        border: '1px solid rgba(239, 68, 68, 0.5)',
                        borderRadius: 4,
                        cursor: 'pointer',
                        zIndex: 10
                      }}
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
    </div>
  );
};
