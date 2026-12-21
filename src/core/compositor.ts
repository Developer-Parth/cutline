import { transformAt } from './keyframes';
import { clipsAt, clipEnd, sourceTime, transitionWindow } from './timeline';
import { drawTitle } from './titles';
import type { Clip, EffectInstance, Id, Project, Transition } from './types';

export interface FrameSampler {
  frame(assetId: Id, timeSec: number): CanvasImageSource | null;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const pool: AnyCanvas[] = [];

function acquire(width: number, height: number): AnyCanvas {
  const canvas = pool.pop();
  if (canvas) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d') as Ctx2D | null;
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      ctx.clearRect(0, 0, width, height);
    }
    return canvas;
  }
  return makeCanvas(width, height);
}

function release(canvas: AnyCanvas): void {
  if (pool.length < 8) pool.push(canvas);
}

function contextOf(canvas: AnyCanvas): Ctx2D {
  const ctx = canvas.getContext('2d') as Ctx2D | null;
  if (!ctx) throw new Error('2d context unavailable');
  return ctx;
}

export function sourceSize(source: CanvasImageSource): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) return { width: source.videoWidth, height: source.videoHeight };
  if (source instanceof HTMLImageElement) return { width: source.naturalWidth, height: source.naturalHeight };
  if (source instanceof VideoFrame) return { width: source.displayWidth, height: source.displayHeight };
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) return { width: source.width, height: source.height };
  const anySource = source as { width?: number; height?: number };
  return { width: anySource.width ?? 0, height: anySource.height ?? 0 };
}

export function filterFor(effects: EffectInstance[]): string {
  const parts: string[] = [];
  for (const effect of effects) {
    switch (effect.type) {
      case 'brightness':
        parts.push(`brightness(${effect.amount})`);
        break;
      case 'contrast':
        parts.push(`contrast(${effect.amount})`);
        break;
      case 'saturation':
        parts.push(`saturate(${effect.amount})`);
        break;
      case 'hue':
        parts.push(`hue-rotate(${effect.amount}deg)`);
        break;
      case 'blur':
        parts.push(`blur(${effect.amount}px)`);
        break;
      case 'grayscale':
        parts.push(`grayscale(${effect.amount})`);
        break;
      case 'sepia':
        parts.push(`sepia(${effect.amount})`);
        break;
      case 'invert':
        parts.push(`invert(${effect.amount})`);
        break;
      default:
        break;
    }
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function effectAmount(clip: Clip, type: EffectInstance['type']): number {
  const found = clip.effects.find((e) => e.type === type);
  return found ? found.amount : 0;
}

function applyVignette(ctx: Ctx2D, project: Project, amount: number): void {
  if (amount <= 0) return;
  const gradient = ctx.createRadialGradient(
    project.width / 2,
    project.height / 2,
    Math.min(project.width, project.height) * 0.25,
    project.width / 2,
    project.height / 2,
    Math.max(project.width, project.height) * 0.72,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, `rgba(0,0,0,${Math.min(1, amount)})`);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, project.width, project.height);
  ctx.restore();
}

function drawMedia(
  ctx: Ctx2D,
  project: Project,
  clip: Clip,
  frame: number,
  sampler: FrameSampler,
  transform: { x: number; y: number; scale: number; rotation: number },
): void {
  if (!clip.assetId) return;
  const source = sampler.frame(clip.assetId, sourceTime(clip, frame, project.fps));
  if (!source) return;
  const size = sourceSize(source);
  if (size.width === 0 || size.height === 0) return;
  const cover = Math.max(project.width / size.width, project.height / size.height);
  const scale = cover * transform.scale;
  const drawWidth = size.width * scale;
  const drawHeight = size.height * scale;
  const centerX = project.width / 2 + transform.x * project.width;
  const centerY = project.height / 2 + transform.y * project.height;
  const pixelate = effectAmount(clip, 'pixelate');
  let drawSource: CanvasImageSource = source;
  let scratch: AnyCanvas | null = null;
  if (pixelate >= 2) {
    const step = pixelate * (project.height / 1080);
    const smallWidth = Math.max(1, Math.round(drawWidth / step));
    const smallHeight = Math.max(1, Math.round(drawHeight / step));
    scratch = makeCanvas(smallWidth, smallHeight);
    const sctx = contextOf(scratch);
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(source, 0, 0, smallWidth, smallHeight);
    drawSource = scratch;
  }
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.filter = filterFor(clip.effects);
  ctx.imageSmoothingEnabled = pixelate < 2;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawSource, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  ctx.restore();
  applyVignette(ctx, project, effectAmount(clip, 'vignette'));
}

export function renderClipLayer(
  ctx: Ctx2D,
  project: Project,
  clip: Clip,
  frame: number,
  sampler: FrameSampler,
): void {
  const transform = transformAt(clip, frame);
  if (clip.kind === 'title') {
    drawTitle(ctx, project, clip, transform);
    return;
  }
  drawMedia(ctx, project, clip, frame, sampler, transform);
}

function compositeTransition(
  ctx: Ctx2D,
  project: Project,
  prev: Clip,
  next: Clip,
  frame: number,
  sampler: FrameSampler,
  transition: Transition,
): void {
  const width = project.width;
  const height = project.height;
  const progress = Math.min(1, Math.max(0, (frame - next.start) / Math.max(1, transition.duration)));
  const layerA = acquire(width, height);
  const layerB = acquire(width, height);
  const ctxA = contextOf(layerA);
  const ctxB = contextOf(layerB);
  renderClipLayer(ctxA, project, prev, frame, sampler);
  renderClipLayer(ctxB, project, next, frame, sampler);
  const drawA = (): void => {
    ctx.globalAlpha = 1;
    ctx.drawImage(layerA, 0, 0);
  };
  const drawB = (alpha: number): void => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(layerB, 0, 0);
    ctx.globalAlpha = 1;
  };
  switch (transition.type) {
    case 'crossfade':
      drawA();
      drawB(progress);
      break;
    case 'dipBlack':
    case 'dipWhite': {
      const color = transition.type === 'dipBlack' ? '#000000' : '#ffffff';
      const fade = 1 - Math.abs(progress * 2 - 1);
      if (progress < 0.5) {
        drawA();
      } else {
        drawB(1);
      }
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'wipeLeft':
      drawA();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width * progress, height);
      ctx.clip();
      drawB(1);
      ctx.restore();
      break;
    case 'wipeRight':
      drawA();
      ctx.save();
      ctx.beginPath();
      ctx.rect(width * (1 - progress), 0, width * progress, height);
      ctx.clip();
      drawB(1);
      ctx.restore();
      break;
    case 'wipeUp':
      drawA();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, height * (1 - progress), width, height * progress);
      ctx.clip();
      drawB(1);
      ctx.restore();
      break;
    case 'wipeDown':
      drawA();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, height * progress);
      ctx.clip();
      drawB(1);
      ctx.restore();
      break;
    case 'slideLeft':
      ctx.drawImage(layerA, -width * progress, 0);
      ctx.drawImage(layerB, width * (1 - progress), 0);
      break;
    case 'slideRight':
      ctx.drawImage(layerA, width * progress, 0);
      ctx.drawImage(layerB, -width * (1 - progress), 0);
      break;
    case 'zoomIn': {
      drawA();
      const scale = 1 + progress * 0.35;
      const w = width * scale;
      const h = height * scale;
      ctx.save();
      ctx.globalAlpha = progress;
      ctx.drawImage(layerB, (width - w) / 2, (height - h) / 2, w, h);
      ctx.restore();
      break;
    }
    case 'zoomOut': {
      drawA();
      const scale = 0.65 + progress * 0.35;
      const w = width * scale;
      const h = height * scale;
      ctx.save();
      ctx.globalAlpha = progress;
      ctx.drawImage(layerB, (width - w) / 2, (height - h) / 2, w, h);
      ctx.restore();
      break;
    }
    case 'circle': {
      drawA();
      ctx.save();
      ctx.beginPath();
      const radius = progress * Math.hypot(width, height) * 0.55;
      ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
      ctx.clip();
      drawB(1);
      ctx.restore();
      break;
    }
    case 'blurDissolve': {
      ctx.save();
      ctx.filter = `blur(${progress * 18}px)`;
      drawA();
      ctx.restore();
      ctx.save();
      ctx.filter = `blur(${(1 - progress) * 18}px)`;
      drawB(progress);
      ctx.restore();
      break;
    }
    default:
      drawA();
      drawB(progress);
      break;
  }
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  release(layerA);
  release(layerB);
}

export function renderTrack(
  ctx: Ctx2D,
  project: Project,
  trackId: Id,
  frame: number,
  sampler: FrameSampler,
): void {
  const active = clipsAt(project, trackId, frame);
  let index = 0;
  while (index < active.length) {
    const clip = active[index];
    const next = active[index + 1];
    if (next) {
      const window = transitionWindow(project, next);
      if (window && frame >= window.start && frame < window.end) {
        compositeTransition(ctx, project, clip, next, frame, sampler, next.transitionIn as Transition);
        index += 2;
        continue;
      }
    }
    const layer = acquire(project.width, project.height);
    const layerCtx = contextOf(layer);
    renderClipLayer(layerCtx, project, clip, frame, sampler);
    const opacity = transformAt(clip, frame).opacity;
    ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
    ctx.drawImage(layer, 0, 0);
    ctx.globalAlpha = 1;
    release(layer);
    index += 1;
  }
}

export function renderFrame(
  ctx: Ctx2D,
  project: Project,
  frame: number,
  sampler: FrameSampler,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, project.width, project.height);
  const videoTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden);
  for (let i = videoTracks.length - 1; i >= 0; i -= 1) {
    renderTrack(ctx, project, videoTracks[i].id, frame, sampler);
  }
  ctx.restore();
}

export function activeVideoClips(project: Project, frame: number): Clip[] {
  const out: Clip[] = [];
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.hidden) continue;
    for (const clip of clipsAt(project, track.id, frame)) {
      if (clip.kind === 'media' && clip.assetId) out.push(clip);
      const window = transitionWindow(project, clip);
      if (window && frame >= window.start && frame < window.end) out.push(window.prev);
    }
  }
  return out;
}

export function clipVisibleAt(project: Project, clip: Clip, frame: number): boolean {
  return frame >= clip.start && frame < clipEnd(clip);
}
