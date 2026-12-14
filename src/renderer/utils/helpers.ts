export const formatTime = (seconds: number) => {
  if (Number.isNaN(seconds) || !isFinite(seconds)) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const secondsRem = Math.floor(seconds % 60);
  return `${minutes}:${secondsRem.toString().padStart(2, '0')}`;
};
