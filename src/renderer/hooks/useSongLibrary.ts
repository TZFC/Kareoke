import { useState, useRef, useCallback } from 'react';
import { SongItem, SongConfig } from '../types';
import { t } from '../i18n';

export const useSongLibrary = (
  locale: string,
  setStatusMessage: (msg: string) => void,
  defaultSongConfig: SongConfig,
  selectedSong: SongItem | null,
  setSelectedSong: (song: SongItem | null) => void,
  setSongConfig: (config: SongConfig) => void,
  onSelectedSongDeleted: () => void
) => {
  const [songs, setSongs] = useState<SongItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const selectedSongRef = useRef(selectedSong);
  selectedSongRef.current = selectedSong;

  const refreshSongList = useCallback(
    async (syncSelectedSongName?: string) => {
      const list = await window.electronAPI.loadSongList();
      setSongs(list);
      const current = selectedSongRef.current;
      if (current && (!syncSelectedSongName || syncSelectedSongName === current.name)) {
        const matched = list.find((song) => song.name === current.name);
        if (matched && syncSelectedSongName) {
          setSelectedSong(matched);
          setSongConfig({ ...defaultSongConfig, ...(matched.config || {}) });
        }
      }
    },
    [defaultSongConfig, setSelectedSong, setSongConfig]
  );

  const handleDeleteSong = useCallback(
    async (e: React.MouseEvent, songName: string) => {
      e.stopPropagation();
      if (window.confirm(t(locale, 'deleteConfirm').replace('{name}', songName))) {
        if (selectedSongRef.current?.name === songName) {
          onSelectedSongDeleted();
          setSelectedSong(null);
        }
        await window.electronAPI.deleteSong(songName);
        const newSongs = await window.electronAPI.loadSongList();
        setSongs(newSongs);
      }
    },
    [locale, onSelectedSongDeleted, setSelectedSong]
  );

  const handleRenameSong = useCallback(
    async (e: React.MouseEvent, song: SongItem) => {
      e.stopPropagation();
      const currentName = song.config?.displayName || song.name;
      const newName = window.prompt(t(locale, 'renamePrompt'), currentName);
      if (newName && newName.trim() && newName.trim() !== currentName) {
        window.electronAPI.log('info', `User input: Renamed song "${song.name}" to "${newName.trim()}"`);
        const updatedConfig = { ...defaultSongConfig, ...(song.config || {}), displayName: newName.trim() };
        await window.electronAPI.saveSongConfig(song.name, updatedConfig);
        await refreshSongList(song.name);
      }
    },
    [locale, defaultSongConfig, refreshSongList]
  );

  // Non-blocking drop: queues one or more files onto the background worker immediately
  const onDrop = useCallback(
    async (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (event.dataTransfer.files.length === 0) return;

      const droppedFiles = Array.from(event.dataTransfer.files);
      for (const file of droppedFiles) {
        const filePath = window.electronAPI.getPathForFile(file);
        if (!filePath) continue;
        try {
          await window.electronAPI.processFile(filePath);
          setStatusMessage(t(locale, 'queuedForProcessing'));
        } catch (e: any) {
          if (e?.message !== 'Cancelled') {
            setStatusMessage(e?.message || t(locale, 'errorOccurred'));
          }
        }
      }
      // Refresh list immediately so newly queued songs appear (marked as processing until done)
      await refreshSongList();
    },
    [locale, refreshSongList, setStatusMessage]
  );

  return {
    songs,
    setSongs,
    searchTerm,
    setSearchTerm,
    refreshSongList,
    handleDeleteSong,
    handleRenameSong,
    onDrop
  };
};
