export function frameToSec(frame: number, fps: number): number {
  return frame / fps;
}

export function secToFrame(sec: number, fps: number): number {
  return Math.floor(sec * fps + 1e-6);
}

export function roundFrame(sec: number, fps: number): number {
  return Math.round(sec * fps);
}

export function formatTimecode(frame: number, fps: number): string {
  const safe = Math.max(0, Math.round(frame));
  const wholeFps = Math.round(fps);
  const frames = safe % wholeFps;
  const totalSeconds = Math.floor(safe / wholeFps);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number, size = 2): string => n.toString().padStart(size, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`;
}

export function formatClock(frame: number, fps: number): string {
  const totalSeconds = frame / fps;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}
