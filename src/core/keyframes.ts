import type { Animatable, Clip, EaseKind, Keyframe } from './types';

type Bezier = [number, number, number, number];

const CURVES: Record<Exclude<EaseKind, 'hold'>, Bezier> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
};

function bezierAt(p1: number, p2: number, t: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t;
}

function bezierSlope(p1: number, p2: number, t: number): number {
  const inv = 1 - t;
  return 3 * inv * inv * p1 + 6 * inv * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

export function easeValue(kind: EaseKind, t: number): number {
  if (kind === 'hold') return 0;
  const clamped = Math.min(1, Math.max(0, t));
  if (kind === 'linear') return clamped;
  const [x1, y1, x2, y2] = CURVES[kind];
  let u = clamped;
  for (let i = 0; i < 8; i += 1) {
    const x = bezierAt(x1, x2, u) - clamped;
    if (Math.abs(x) < 1e-6) break;
    const slope = bezierSlope(x1, x2, u);
    if (Math.abs(slope) < 1e-6) break;
    u -= x / slope;
    u = Math.min(1, Math.max(0, u));
  }
  return bezierAt(y1, y2, u);
}

export function sortKeys(keys: Keyframe[]): Keyframe[] {
  return [...keys].sort((a, b) => a.frame - b.frame);
}

export function sampleTrack(keys: Keyframe[], frame: number, fallback: number): number {
  if (keys.length === 0) return fallback;
  const sorted = sortKeys(keys);
  if (frame <= sorted[0].frame) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) return last.value;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      const span = b.frame - a.frame;
      if (span <= 0) return b.value;
      const t = (frame - a.frame) / span;
      const eased = easeValue(a.ease, t);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return last.value;
}

export function setKey(keys: Keyframe[], frame: number, value: number, ease: EaseKind = 'linear'): Keyframe[] {
  const at = Math.round(frame);
  const next = keys.filter((k) => k.frame !== at);
  next.push({ frame: at, value, ease });
  return sortKeys(next);
}

export function removeKey(keys: Keyframe[], frame: number): Keyframe[] {
  return keys.filter((k) => k.frame !== Math.round(frame));
}

export function hasKeys(clip: Clip, prop: Animatable): boolean {
  const keys = clip.keyframes[prop];
  return !!keys && keys.length > 0;
}

export function valueAt(clip: Clip, prop: Animatable, frame: number): number {
  const base = clip.transform[prop];
  const keys = clip.keyframes[prop];
  if (!keys || keys.length === 0) return base;
  return sampleTrack(keys, frame - clip.start, base);
}

export function transformAt(clip: Clip, frame: number): { x: number; y: number; scale: number; rotation: number; opacity: number } {
  return {
    x: valueAt(clip, 'x', frame),
    y: valueAt(clip, 'y', frame),
    scale: valueAt(clip, 'scale', frame),
    rotation: valueAt(clip, 'rotation', frame),
    opacity: valueAt(clip, 'opacity', frame),
  };
}

export function shiftKeys(clip: Clip, delta: number): void {
  const props: Animatable[] = ['x', 'y', 'scale', 'rotation', 'opacity'];
  for (const prop of props) {
    const keys = clip.keyframes[prop];
    if (!keys) continue;
    const moved = keys
      .map((k) => ({ ...k, frame: k.frame + delta }))
      .filter((k) => k.frame >= 0);
    clip.keyframes[prop] = moved;
  }
}
