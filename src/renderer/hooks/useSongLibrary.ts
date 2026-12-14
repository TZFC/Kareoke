import { useState, useRef, useCallback } from 'react';
import { SongItem, SongConfig } from '../types';
import { t } from '../i18n';

export const useSongLibrary = (
  locale: string,
  setStatusMessage: (msg: string) => void,
  setProgress: (progress: number) => void,
  defaultSongConfig: SongConfig,
  selectedSong: SongItem | null,
  setSelectedSong: (song: SongItem | null) => void,
  setSongConfig: (config: SongConfig) => void,
  onSelectedSongDeleted: () => void
) => {
  const [songs, setSongs] = useState<SongItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const processingRef = useRef(false);
  const selectedSongRef = useRef(selectedSong);
  selectedSongRef.current = selectedSong;

  const refreshSongList = useCallback(async () => {
    const list = await window.electronAPI.loadSongList();
    setSongs(list);
    const current = selectedSongRef.current;
    if (current) {
      const matched = list.find((song) => song.name === current.name);
      if (matched) {
        setSelectedSong(matched);
        setSongConfig({ ...defaultSongConfig, ...(matched.config || {}) });
      }
    }
  }, [defaultSongConfig, setSelectedSong, setSongConfig]);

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
        await refreshSongList();
      }
    },
    [locale, defaultSongConfig, refreshSongList]
  );

  const onDrop = useCallback(
    async (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (processingRef.current) return;
      if (event.dataTransfer.files.length === 0) return;
      const file = event.dataTransfer.files[0];
      const filePath = (file as any)?.path;
      if (!filePath) return;

      processingRef.current = true;
      setProgress(1);
      setStatusMessage(t(locale, 'processing'));
      try {
        await window.electronAPI.processFile(filePath);
        await refreshSongList();
        setStatusMessage(t(locale, 'statusReady'));
      } catch (e: any) {
        setStatusMessage(e?.message || t(locale, 'errorOccurred'));
      } finally {
        processingRef.current = false;
        setProgress(0);
      }
    },
    [locale, refreshSongList, setProgress, setStatusMessage]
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
