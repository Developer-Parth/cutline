import { newId } from './ids';
import { shiftKeys } from './keyframes';
import type { Asset, Clip, Id, Project, TitleStyle, Track, Transition, TransitionType } from './types';

export const MIN_CLIP_FRAMES = 1;

export const clipEnd = (clip: Clip): number => clip.start + clip.duration;

export function trackById(project: Project, id: Id): Track | undefined {
  return project.tracks.find((t) => t.id === id);
}

export function findClip(project: Project, id: Id): Clip | undefined {
  return project.clips.find((c) => c.id === id);
}

export function clipsOnTrack(project: Project, trackId: Id): Clip[] {
  return project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function projectDuration(project: Project): number {
  return project.clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0);
}

export function clipsAt(project: Project, trackId: Id, frame: number): Clip[] {
  return clipsOnTrack(project, trackId).filter((c) => frame >= c.start && frame < clipEnd(c));
}

export function clipAt(project: Project, trackId: Id, frame: number): Clip | null {
  const found = clipsAt(project, trackId, frame);
  return found.length > 0 ? found[found.length - 1] : null;
}

export function sourceTime(clip: Clip, frame: number, fps: number): number {
  return clip.inSec + ((frame - clip.start) / fps) * clip.speed;
}

export function sourceFrameCount(clip: Clip, fps: number): number {
  return (clip.duration / fps) * clip.speed;
}

export function defaultTransform() {
  return { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
}

export function makeMediaClip(asset: Asset, trackId: Id, start: number, fps: number): Clip {
  const duration = asset.kind === 'image' ? Math.round(fps * 5) : Math.max(1, Math.round(asset.durationSec * fps));
  return {
    id: newId('clip'),
    trackId,
    assetId: asset.id,
    kind: 'media',
    start: Math.max(0, Math.round(start)),
    duration,
    inSec: 0,
    speed: 1,
    volume: 1,
    transform: defaultTransform(),
    keyframes: {},
    effects: [],
    transitionIn: null,
    title: null,
  };
}

export function makeTitleClip(trackId: Id, start: number, fps: number, style?: Partial<TitleStyle>): Clip {
  return {
    id: newId('clip'),
    trackId,
    assetId: null,
    kind: 'title',
    start: Math.max(0, Math.round(start)),
    duration: Math.round(fps * 4),
    inSec: 0,
    speed: 1,
    volume: 1,
    transform: defaultTransform(),
    keyframes: {},
    effects: [],
    transitionIn: null,
    title: {
      text: 'Title',
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: 96,
      weight: 700,
      color: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 0,
      align: 'center',
      background: '',
      padding: 28,
      letterSpacing: 0,
      lineHeight: 1.15,
      uppercase: false,
      ...style,
    },
  };
}

export function addClip(project: Project, clip: Clip): void {
  project.clips.push(clip);
}

export function removeClip(project: Project, clipId: Id): void {
  project.clips = project.clips.filter((c) => c.id !== clipId);
}

export function splitClip(project: Project, clipId: Id, frame: number, fps: number): Id | null {
  const clip = findClip(project, clipId);
  if (!clip) return null;
  const at = Math.round(frame);
  if (at <= clip.start || at >= clipEnd(clip)) return null;
  const localOffset = at - clip.start;
  const right: Clip = {
    ...clip,
    id: newId('clip'),
    start: at,
    duration: clip.duration - localOffset,
    inSec: clip.inSec + (localOffset / fps) * clip.speed,
    transitionIn: null,
    transform: { ...clip.transform },
    keyframes: {},
    effects: clip.effects.map((e) => ({ ...e })),
    title: clip.title ? { ...clip.title } : null,
  };
  const props = Object.keys(clip.keyframes) as (keyof Clip['keyframes'])[];
  for (const prop of props) {
    const keys = clip.keyframes[prop];
    if (!keys) continue;
    const left = keys.filter((k) => k.frame < localOffset).map((k) => ({ ...k }));
    const moved = keys
      .filter((k) => k.frame >= localOffset)
      .map((k) => ({ ...k, frame: k.frame - localOffset }));
    clip.keyframes[prop] = left;
    right.keyframes[prop] = moved;
  }
  clip.duration = localOffset;
  project.clips.push(right);
  return right.id;
}

function previousClip(project: Project, clip: Clip): Clip | null {
  const list = clipsOnTrack(project, clip.trackId);
  const index = list.findIndex((c) => c.id === clip.id);
  return index > 0 ? list[index - 1] : null;
}

function nextClip(project: Project, clip: Clip): Clip | null {
  const list = clipsOnTrack(project, clip.trackId);
  const index = list.findIndex((c) => c.id === clip.id);
  return index >= 0 && index < list.length - 1 ? list[index + 1] : null;
}

export function sourceLimitFrames(project: Project, clip: Clip): number {
  if (clip.kind === 'title') return Number.POSITIVE_INFINITY;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (!asset || asset.kind === 'image') return Number.POSITIVE_INFINITY;
  const available = (asset.durationSec - clip.inSec) / clip.speed;
  return Math.max(MIN_CLIP_FRAMES, Math.floor(available * project.fps));
}

export function trimClip(project: Project, clipId: Id, edge: 'start' | 'end', frame: number): void {
  const clip = findClip(project, clipId);
  if (!clip) return;
  const at = Math.round(frame);
  if (edge === 'start') {
    const headroom = clip.kind === 'title' ? Number.POSITIVE_INFINITY : Math.floor((clip.inSec / clip.speed) * project.fps);
    const minStart = clip.start - headroom;
    const prev = previousClip(project, clip);
    const prevEnd = prev ? clipEnd(prev) : 0;
    const lowest = Math.max(0, minStart, prevEnd);
    const highest = clipEnd(clip) - MIN_CLIP_FRAMES;
    const target = Math.min(highest, Math.max(lowest, at));
    const delta = target - clip.start;
    if (delta === 0) return;
    clip.start = target;
    clip.duration -= delta;
    clip.inSec += (delta / project.fps) * clip.speed;
    shiftKeys(clip, -delta);
    return;
  }
  const next = nextClip(project, clip);
  const nextStart = next ? next.start : Number.POSITIVE_INFINITY;
  const limit = sourceLimitFrames(project, clip);
  const lowest = clip.start + MIN_CLIP_FRAMES;
  const highest = Math.min(nextStart, clip.start + limit);
  const target = Math.min(highest, Math.max(lowest, at));
  clip.duration = Math.max(MIN_CLIP_FRAMES, target - clip.start);
}

export function rippleDelete(project: Project, clipId: Id): void {
  const clip = findClip(project, clipId);
  if (!clip) return;
  const removedDuration = clip.duration;
  const removedStart = clip.start;
  const trackId = clip.trackId;
  project.clips = project.clips.filter((c) => c.id !== clipId);
  for (const other of project.clips) {
    if (other.trackId !== trackId) continue;
    if (other.start >= removedStart + removedDuration) {
      other.start = Math.max(0, other.start - removedDuration);
    }
  }
}

export function liftDelete(project: Project, clipId: Id): void {
  project.clips = project.clips.filter((c) => c.id !== clipId);
}

export interface MoveOptions {
  allowOverlap?: boolean;
}

export function moveClip(project: Project, clipId: Id, start: number, trackId: Id, options: MoveOptions = {}): void {
  const clip = findClip(project, clipId);
  if (!clip) return;
  const track = trackById(project, trackId);
  if (!track) return;
  if (clip.kind === 'title' && track.kind !== 'video') return;
  if (clip.kind === 'media') {
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (asset && asset.kind === 'audio' && track.kind !== 'audio') return;
    if (asset && asset.kind !== 'audio' && track.kind === 'audio') return;
  }
  const duration = clip.duration;
  const others = project.clips.filter((c) => c.id !== clipId && c.trackId === trackId);
  let target = Math.max(0, Math.round(start));
  if (!options.allowOverlap) {
    const overlaps = (position: number): boolean =>
      others.some((other) => position < clipEnd(other) && position + duration > other.start);
    const candidates = [0];
    for (const other of others) {
      candidates.push(clipEnd(other));
      candidates.push(Math.max(0, other.start - duration));
    }
    let best = Number.NaN;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      if (candidate < 0 || overlaps(candidate)) continue;
      const distance = Math.abs(candidate - start);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (!Number.isNaN(best)) target = best;
  }
  clip.start = target;
  clip.trackId = trackId;
}

export interface SnapOptions {
  threshold: number;
  playhead?: number;
  ignoreClipId?: Id;
  trackId?: Id;
}

export function snapTargets(project: Project, options: SnapOptions): number[] {
  const targets = [0];
  for (const clip of project.clips) {
    if (clip.id === options.ignoreClipId) continue;
    if (options.trackId && clip.trackId !== options.trackId) continue;
    targets.push(clip.start, clipEnd(clip));
  }
  if (typeof options.playhead === 'number') targets.push(options.playhead);
  return targets;
}

export function snapFrame(project: Project, frame: number, options: SnapOptions): number {
  const targets = snapTargets(project, options);
  let best = frame;
  let bestDistance = options.threshold + 1;
  for (const target of targets) {
    const distance = Math.abs(target - frame);
    if (distance <= options.threshold && distance < bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  return Math.round(best);
}

export function transitionWindow(project: Project, clip: Clip): { start: number; end: number; prev: Clip } | null {
  if (!clip.transitionIn || clip.transitionIn.duration <= 0) return null;
  const prev = previousClip(project, clip);
  if (!prev) return null;
  const duration = Math.min(clip.transitionIn.duration, prev.duration, clip.duration);
  if (duration <= 0) return null;
  return { start: clip.start, end: clip.start + duration, prev };
}

export function setTransition(project: Project, clipId: Id, type: TransitionType, frames: number): void {
  const clip = findClip(project, clipId);
  if (!clip) return;
  const prev = previousClip(project, clip);
  if (!prev) return;
  const duration = Math.max(1, Math.min(Math.round(frames), prev.duration, clip.duration, clip.start));
  if (!clip.transitionIn) {
    clip.start = Math.max(0, clip.start - duration);
  }
  clip.transitionIn = { type, duration };
}

export function removeTransition(project: Project, clipId: Id): void {
  const clip = findClip(project, clipId);
  if (!clip || !clip.transitionIn) return;
  clip.start += clip.transitionIn.duration;
  clip.transitionIn = null;
}

export function linkedAudioClips(project: Project, clip: Clip): Clip[] {
  return project.clips.filter(
    (c) => c.id !== clip.id && c.assetId === clip.assetId && c.kind === 'media' && c.trackId !== clip.trackId,
  );
}

export function newProject(name: string, width: number, height: number, fps: number): Project {
  return {
    version: 1,
    id: newId('proj'),
    name,
    fps,
    width,
    height,
    background: '#000000',
    tracks: [
      { id: newId('track'), kind: 'video', name: 'Overlay', muted: false, hidden: false, locked: false },
      { id: newId('track'), kind: 'video', name: 'Video 1', muted: false, hidden: false, locked: false },
      { id: newId('track'), kind: 'audio', name: 'Audio 1', muted: false, hidden: false, locked: false },
    ],
    clips: [],
    assets: [],
  };
}

export function defaultTransition(type: TransitionType): Transition {
  return { type, duration: 12 };
}
