import { clipEnd, clipsOnTrack, projectDuration, snapFrame } from '../core/timeline';
import { formatTimecode } from '../core/timecode';
import type { Clip, Project } from '../core/types';
import { clamp } from './dom';

export interface TimelineState {
  project: Project;
  playhead: number;
  selection: string | null;
  zoom: number;
  scroll: number;
  snap: boolean;
}

export interface TimelineCallbacks {
  state: () => TimelineState;
  setPlayhead: (frame: number) => void;
  select: (clipId: string | null) => void;
  beginEdit: () => void;
  moveClip: (clipId: string, start: number, trackId: string) => void;
  trim: (clipId: string, edge: 'start' | 'end', frame: number) => void;
  toggleTrack: (trackId: string, field: 'muted' | 'hidden' | 'locked') => void;
  commit: () => void;
}

const GUTTER = 118;
const RULER = 26;
const TRACK_H = 46;
const TRACK_GAP = 2;

type DragMode = 'none' | 'scrub' | 'move' | 'trim-start' | 'trim-end';

interface Drag {
  mode: DragMode;
  clipId: string | null;
  grabFrame: number;
  originTrack: string;
}

const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 150, 300, 600, 1800, 3600, 7200];

export class TimelineView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: TimelineCallbacks;
  private drag: Drag = { mode: 'none', clipId: null, grabFrame: 0, originTrack: '' };
  private hoverTrack = -1;
  private dpr = Math.min(2, window.devicePixelRatio || 1);

  constructor(canvas: HTMLCanvasElement, callbacks: TimelineCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('timeline canvas has no 2d context');
    this.ctx = ctx;
    this.bind();
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
    this.draw();
  }

  private get state(): TimelineState {
    return this.callbacks.state();
  }

  frameAt(x: number): number {
    return Math.round((x - GUTTER) / this.state.zoom + this.state.scroll);
  }

  xAt(frame: number): number {
    return (frame - this.state.scroll) * this.state.zoom + GUTTER;
  }

  private trackAt(y: number): number {
    const index = Math.floor((y - RULER) / (TRACK_H + TRACK_GAP));
    return index >= 0 && index < this.state.project.tracks.length ? index : -1;
  }

  private clipAtPoint(x: number, y: number): { clip: Clip; edge: 'start' | 'end' | null } | null {
    const trackIndex = this.trackAt(y);
    if (trackIndex < 0) return null;
    const track = this.state.project.tracks[trackIndex];
    const frame = this.frameAt(x);
    const clips = clipsOnTrack(this.state.project, track.id);
    for (let i = clips.length - 1; i >= 0; i -= 1) {
      const clip = clips[i];
      if (frame < clip.start || frame >= clipEnd(clip)) continue;
      const startX = this.xAt(clip.start);
      const endX = this.xAt(clipEnd(clip));
      const edge = x - startX < 7 ? 'start' : endX - x < 7 ? 'end' : null;
      return { clip, edge };
    }
    return null;
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', (event) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      this.canvas.setPointerCapture(event.pointerId);
      if (y < RULER) {
        this.drag = { mode: 'scrub', clipId: null, grabFrame: 0, originTrack: '' };
        this.callbacks.setPlayhead(clamp(this.frameAt(x), 0, Math.max(0, projectDuration(this.state.project))));
        return;
      }
      if (x < GUTTER) {
        const track = this.state.project.tracks[this.trackAt(y)];
        if (!track) return;
        const field = x > 92 ? 'locked' : x > 62 ? 'hidden' : 'muted';
        this.callbacks.beginEdit();
        this.callbacks.toggleTrack(track.id, field);
        this.callbacks.commit();
        return;
      }
      const hit = this.clipAtPoint(x, y);
      if (hit) {
        this.callbacks.select(hit.clip.id);
        if (this.state.project.tracks.find((t) => t.id === hit.clip.trackId)?.locked) return;
        this.callbacks.beginEdit();
        this.drag = {
          mode: hit.edge === 'start' ? 'trim-start' : hit.edge === 'end' ? 'trim-end' : 'move',
          clipId: hit.clip.id,
          grabFrame: this.frameAt(x) - hit.clip.start,
          originTrack: hit.clip.trackId,
        };
        return;
      }
      this.callbacks.select(null);
      this.drag = { mode: 'scrub', clipId: null, grabFrame: 0, originTrack: '' };
      this.callbacks.setPlayhead(clamp(this.frameAt(x), 0, Math.max(0, projectDuration(this.state.project))));
    });

    this.canvas.addEventListener('pointermove', (event) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (this.drag.mode === 'none') {
        this.hoverTrack = this.trackAt(y);
        const hit = this.clipAtPoint(x, y);
        this.canvas.style.cursor =
          y < RULER ? 'ew-resize' : hit ? (hit.edge ? 'ew-resize' : 'grab') : x < GUTTER ? 'pointer' : 'default';
        return;
      }
      if (this.drag.mode === 'scrub') {
        this.callbacks.setPlayhead(clamp(this.frameAt(x), 0, Math.max(0, projectDuration(this.state.project))));
        return;
      }
      const state = this.state;
      const clipId = this.drag.clipId;
      if (!clipId) return;
      const clip = state.project.clips.find((c) => c.id === clipId);
      if (!clip) return;
      if (this.drag.mode === 'move') {
        const rawStart = this.frameAt(x) - this.drag.grabFrame;
        const trackIndex = this.trackAt(y);
        const targetTrack = state.project.tracks[trackIndex] ?? state.project.tracks.find((t) => t.id === this.drag.originTrack);
        if (!targetTrack) return;
        const threshold = Math.max(2, Math.round(6 / state.zoom));
        let start = rawStart;
        if (state.snap) {
          const snappedHead = snapFrame(state.project, rawStart, { threshold, playhead: state.playhead, ignoreClipId: clipId });
          const snappedTail =
            snapFrame(state.project, rawStart + clip.duration, { threshold, playhead: state.playhead, ignoreClipId: clipId }) - clip.duration;
          start = Math.abs(snappedHead - rawStart) <= Math.abs(snappedTail - rawStart) ? snappedHead : snappedTail;
        }
        this.callbacks.moveClip(clipId, Math.max(0, start), targetTrack.id);
        return;
      }
      this.callbacks.trim(clipId, this.drag.mode === 'trim-start' ? 'start' : 'end', this.frameAt(x));
    });

    const end = (): void => {
      if (this.drag.mode === 'move' || this.drag.mode === 'trim-start' || this.drag.mode === 'trim-end') {
        this.callbacks.commit();
      }
      this.drag = { mode: 'none', clipId: null, grabFrame: 0, originTrack: '' };
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);

    this.canvas.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          const rect = this.canvas.getBoundingClientRect();
          const x = event.clientX - rect.left;
          const anchorFrame = this.frameAt(x);
          const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
          const nextZoom = clamp(this.state.zoom * factor, 0.02, 24);
          this.state.zoom = nextZoom;
          this.state.scroll = Math.max(0, anchorFrame - (x - GUTTER) / nextZoom);
          this.draw();
          return;
        }
        event.preventDefault();
        this.state.scroll = Math.max(0, this.state.scroll + event.deltaY / this.state.zoom);
        this.draw();
      },
      { passive: false },
    );
  }

  fit(): void {
    const duration = Math.max(1, projectDuration(this.state.project));
    const width = this.canvas.getBoundingClientRect().width - GUTTER - 24;
    if (width <= 40) return;
    this.state.zoom = clamp(width / duration, 0.02, 24);
    this.state.scroll = 0;
    this.draw();
  }

  draw(): void {
    const { project, zoom, scroll, playhead, selection } = this.state;
    const ctx = this.ctx;
    const width = this.canvas.width / this.dpr;
    const height = this.canvas.height / this.dpr;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0d0f12';
    ctx.fillRect(0, 0, width, height);

    const step = TICK_STEPS.find((candidate) => candidate * zoom >= 68) ?? 7200;
    ctx.fillStyle = '#0a0c0f';
    ctx.fillRect(0, 0, width, RULER);
    ctx.strokeStyle = '#1c2026';
    ctx.beginPath();
    ctx.moveTo(0, RULER + 0.5);
    ctx.lineTo(width, RULER + 0.5);
    ctx.stroke();
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    const firstTick = Math.floor(scroll / step) * step;
    for (let frame = firstTick; frame <= scroll + (width - GUTTER) / zoom + step; frame += step) {
      if (frame < 0) continue;
      const x = this.xAt(frame);
      if (x < GUTTER) continue;
      const major = frame % (step * 2) === 0;
      ctx.fillStyle = major ? '#6c7380' : '#3a4048';
      ctx.fillRect(Math.round(x), RULER - (major ? 9 : 5), 1, major ? 9 : 5);
      ctx.fillStyle = '#6c7380';
      ctx.fillText(formatTimecode(frame, project.fps), x + 4, RULER - 13);
    }

    project.tracks.forEach((track, index) => {
      const top = RULER + index * (TRACK_H + TRACK_GAP) + TRACK_GAP;
      ctx.fillStyle = index === this.hoverTrack ? '#12151a' : '#0f1114';
      ctx.fillRect(0, top, width, TRACK_H);
      ctx.fillStyle = '#0b0d10';
      ctx.fillRect(0, top, GUTTER, TRACK_H);
      ctx.strokeStyle = '#181c21';
      ctx.beginPath();
      ctx.moveTo(GUTTER + 0.5, top);
      ctx.lineTo(GUTTER + 0.5, top + TRACK_H);
      ctx.stroke();
      ctx.fillStyle = track.kind === 'video' ? '#8fa4c8' : '#7fbfa8';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(track.name, 10, top + 17);
      ctx.font = '9.5px ui-monospace, Menlo, monospace';
      const badges: [string, boolean][] = [
        ['M', track.muted],
        ['H', track.hidden],
        ['L', track.locked],
      ];
      badges.forEach(([label, active], badgeIndex) => {
        const bx = 8 + badgeIndex * 30;
        ctx.fillStyle = active ? '#e8eaef' : '#3f454e';
        ctx.fillText(label, bx, top + 33);
      });
      const clips = clipsOnTrack(project, track.id);
      for (const clip of clips) {
        const x = this.xAt(clip.start);
        const w = Math.max(2, clip.duration * zoom);
        if (x + w < GUTTER || x > width) continue;
        const isSelected = clip.id === selection;
        const palette =
          clip.kind === 'title'
            ? { fill: '#3b3152', edge: '#7d68a8', text: '#e6dcff' }
            : track.kind === 'audio'
              ? { fill: '#1c3f37', edge: '#2f7361', text: '#c6f0e0' }
              : { fill: '#243352', edge: '#4a6ba8', text: '#d7e3ff' };
        const left = Math.max(GUTTER, x);
        const right = Math.min(width, x + w);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(left + 0.5, top + 5.5, Math.max(1, right - left - 1), TRACK_H - 11, 4);
        ctx.fillStyle = palette.fill;
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#8ea6ff' : palette.edge;
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.stroke();
        ctx.clip();
        const label =
          clip.kind === 'title' ? clip.title?.text.split('\n')[0] ?? 'Title' : project.assets.find((a) => a.id === clip.assetId)?.name ?? 'Clip';
        ctx.fillStyle = palette.text;
        ctx.font = '500 11px Inter, system-ui, sans-serif';
        ctx.fillText(label, left + 8, top + 18, Math.max(10, right - left - 16));
        ctx.fillStyle = 'rgba(255,255,255,0.34)';
        ctx.font = '9.5px ui-monospace, Menlo, monospace';
        ctx.fillText(formatTimecode(clip.duration, project.fps), left + 8, top + 32, Math.max(10, right - left - 16));
        for (const keys of Object.values(clip.keyframes)) {
          if (!keys) continue;
          for (const key of keys) {
            const kx = this.xAt(clip.start + key.frame);
            if (kx < left || kx > right) continue;
            ctx.fillStyle = 'rgba(160,190,255,0.85)';
            ctx.beginPath();
            ctx.moveTo(kx, top + TRACK_H - 13);
            ctx.lineTo(kx + 3, top + TRACK_H - 10);
            ctx.lineTo(kx, top + TRACK_H - 7);
            ctx.lineTo(kx - 3, top + TRACK_H - 10);
            ctx.closePath();
            ctx.fill();
          }
        }
        if (clip.transitionIn && clip.transitionIn.duration > 0) {
          const tw = Math.min(clip.transitionIn.duration * zoom, right - left);
          const gradient = ctx.createLinearGradient(left, 0, left + tw, 0);
          gradient.addColorStop(0, 'rgba(140,170,255,0.5)');
          gradient.addColorStop(1, 'rgba(140,170,255,0.04)');
          ctx.fillStyle = gradient;
          ctx.fillRect(left, top + 5, Math.max(2, tw), TRACK_H - 11);
          ctx.strokeStyle = 'rgba(180,200,255,0.75)';
          ctx.beginPath();
          ctx.moveTo(left, top + 5);
          ctx.lineTo(left + 6, top + TRACK_H / 2);
          ctx.lineTo(left, top + TRACK_H - 6);
          ctx.stroke();
        }
        ctx.restore();
      }
    });

    const playheadX = this.xAt(playhead);
    if (playheadX >= GUTTER) {
      ctx.strokeStyle = '#ff4d6d';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(playheadX + 0.5, RULER - 6);
      ctx.lineTo(playheadX + 0.5, height);
      ctx.stroke();
      ctx.fillStyle = '#ff4d6d';
      ctx.beginPath();
      ctx.moveTo(playheadX - 6, RULER - 12);
      ctx.lineTo(playheadX + 6, RULER - 12);
      ctx.lineTo(playheadX + 6, RULER - 7);
      ctx.lineTo(playheadX, RULER - 2);
      ctx.lineTo(playheadX - 6, RULER - 7);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#0a0c0f';
    ctx.fillRect(0, 0, GUTTER, RULER);
    ctx.fillStyle = '#4d545e';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillText('TIMELINE', 10, RULER / 2);
    ctx.fillStyle = '#2b313a';
    ctx.fillRect(0, 0, width, 1);
  }
}
