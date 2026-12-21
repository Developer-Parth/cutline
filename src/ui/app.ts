import { renderFrame } from '../core/compositor';
import type { FrameSampler } from '../core/compositor';
import { exportVideo, detectSupport, pickAudioCodec } from '../core/export';
import type { ExportStats } from '../core/export';
import { mixdown } from '../core/audio';
import { MediaStore } from '../core/media';
import { loadMedia, loadProject, saveMedia, saveProject } from '../core/persist';
import {
  clipEnd,
  clipsAt,
  findClip,
  makeMediaClip,
  makeTitleClip,
  moveClip,
  newProject,
  projectDuration,
  rippleDelete,
  setTransition,
  sourceTime,
  splitClip,
  trimClip,
  defaultTransform,
} from '../core/timeline';
import { formatBytes, formatClock, formatTimecode, secToFrame } from '../core/timecode';
import type { Animatable, Asset, Clip, EffectType, Id, Project, TransitionType } from '../core/types';
import { EFFECTS } from '../core/types';
import { clamp, clear, el, icon, ICONS } from './dom';
import { Inspector } from './inspector';
import { TimelineView } from './timeline-view';

const PREVIEW_MAX_FPS = 60;

export class App {
  private project: Project;
  private media = new MediaStore();
  private playhead = 0;
  private selection: Id | null = null;
  private playing = false;
  private zoom = 0.55;
  private scroll = 0;
  private snap = true;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private playStartedAt = 0;
  private playStartFrame = 0;
  private previewCanvas: HTMLCanvasElement;
  private previewCtx: CanvasRenderingContext2D;
  private timeline: TimelineView;
  private inspector: Inspector;
  private binList: HTMLElement;
  private timecodeEl: HTMLElement;
  private durationEl: HTMLElement;
  private playButton: HTMLButtonElement;
  private statusEl: HTMLElement;
  private thumbs = new Map<Id, string>();
  private saveTimer = 0;
  private busy = false;

  constructor(root: HTMLElement) {
    this.project = newProject('untitled sequence', 1920, 1080, 30);
    root.append(this.buildLayout());
    this.previewCanvas = root.querySelector('#preview') as HTMLCanvasElement;
    const ctx = this.previewCanvas.getContext('2d');
    if (!ctx) throw new Error('preview canvas unavailable');
    this.previewCtx = ctx;
    this.binList = root.querySelector('#bin-list') as HTMLElement;
    this.timecodeEl = root.querySelector('#timecode') as HTMLElement;
    this.durationEl = root.querySelector('#duration') as HTMLElement;
    this.playButton = root.querySelector('#play') as HTMLButtonElement;
    this.statusEl = root.querySelector('#status') as HTMLElement;
    const timelineCanvas = root.querySelector('#timeline-canvas') as HTMLCanvasElement;
    this.timeline = new TimelineView(timelineCanvas, {
      state: () => ({
        project: this.project,
        playhead: this.playhead,
        selection: this.selection,
        zoom: this.zoom,
        scroll: this.scroll,
        snap: this.snap,
      }),
      setPlayhead: (frame) => this.setPlayhead(frame),
      select: (clipId) => this.select(clipId),
      beginEdit: () => this.beginEdit(),
      moveClip: (clipId, start, trackId) => {
        moveClip(this.project, clipId, start, trackId);
        this.invalidate();
      },
      trim: (clipId, edge, frame) => {
        trimClip(this.project, clipId, edge, frame);
        this.invalidate();
      },
      toggleTrack: (trackId, field) => {
        const track = this.project.tracks.find((t) => t.id === trackId);
        if (track) track[field] = !track[field];
        this.invalidate();
      },
      commit: () => this.commit(),
    });
    this.inspector = new Inspector(root.querySelector('#inspector') as HTMLElement, {
      project: () => this.project,
      selection: () => (this.selection ? findClip(this.project, this.selection) ?? null : null),
      playhead: () => this.playhead,
      edit: (mutator) => this.edit(mutator),
      setKeyframe: () => undefined,
      toggleKeyframe: (prop) => this.toggleKeyframe(prop),
      addEffect: (type) => this.addEffect(type),
      removeEffect: (id) => this.removeEffect(id),
      setTransition: (type, duration) => this.applyTransition(type, duration),
      split: () => this.splitAtPlayhead(),
      rippleDelete: () => this.deleteSelection(true),
      duplicate: () => this.duplicateSelection(),
    });
    this.bindShortcuts();
    this.bindDrop();
    this.resizePreview();
    this.inspector.render();
    this.timeline.fit();
    this.drawPreview();
    this.updateTimecode();
    window.addEventListener('resize', () => {
      this.resizePreview();
      this.timeline.resize();
    });
    if (new URLSearchParams(location.search).get('demo') === '1') void this.loadDemo();
    else void this.restore();
    this.startLoop();
  }

  private buildLayout(): HTMLElement {
    const app = el('div', { class: 'app' });
    const topbar = el('div', { class: 'topbar' }, [
      el('a', { class: 'brand', href: '/', title: 'Back to the overview' }, [
        el('span', { class: 'brand-mark' }),
        el('span', { text: 'cutline' }),
      ]),
      el('input', {
        class: 'project-name',
        type: 'text',
        value: this.project.name,
        onchange: (event) => {
          this.edit((target) => {
            target.name = (event.target as HTMLInputElement).value;
          });
        },
      }),
      el('div', { class: 'badges' }, [
        el('span', { class: 'badge', id: 'badge-res', text: `${this.project.width}×${this.project.height}` }),
        el('span', { class: 'badge', id: 'badge-fps', text: `${this.project.fps} FPS` }),
      ]),
      el('div', { class: 'spacer' }),
      el('span', { class: 'status-line', id: 'status', text: '' }),
      el('button', { class: 'ghost', onclick: () => this.showShortcuts() }, ['Shortcuts ?']),
      el('button', { onclick: () => this.runCaptions() }, [icon(ICONS.captions), 'Auto-captions']),
      el('button', { class: 'primary', onclick: () => this.showExport() }, [icon(ICONS.export), 'Export']),
    ]);

    const workspace = el('div', { class: 'workspace' }, [
      el('div', { class: 'panel left' }, [
        el('div', { class: 'panel-head' }, [
          el('span', { text: 'Media' }),
          el('div', { class: 'spacer' }),
          el(
            'button',
            {
              class: 'ghost',
              title: 'Import video, audio or images',
              onclick: () => this.openPicker(),
            },
            [icon(ICONS.plus)],
          ),
        ]),
        el('div', { class: 'bin-list', id: 'bin-list' }),
      ]),
      el('div', { class: 'stage' }, [
        el('div', { class: 'preview-wrap' }, [el('canvas', { id: 'preview' })]),
        el('div', { class: 'transport' }, [
          el('button', { class: 'icon', title: 'Go to start (Home)', onclick: () => this.setPlayhead(0) }, [icon(ICONS.start)]),
          el('button', { class: 'icon', title: 'Previous frame (←)', onclick: () => this.step(-1) }, [icon(ICONS.stepBack)]),
          el('button', { class: 'icon', id: 'play', title: 'Play / pause (Space)', onclick: () => this.togglePlay() }, [icon(ICONS.play)]),
          el('button', { class: 'icon', title: 'Next frame (→)', onclick: () => this.step(1) }, [icon(ICONS.stepForward)]),
          el('button', { class: 'icon', title: 'Go to end (End)', onclick: () => this.setPlayhead(projectDuration(this.project)) }, [
            icon(ICONS.end),
          ]),
          el('div', { class: 'timecode', style: 'margin-left:8px' }, [
            el('span', { id: 'timecode', text: '00:00:00:00' }),
            el('span', { class: 'dim', text: ' / ' }),
            el('span', { id: 'duration', class: 'dim', text: '00:00:00:00' }),
          ]),
          el('div', { class: 'spacer' }),
          el('button', { class: 'ghost', title: 'Add a title at the playhead (T)', onclick: () => this.addTitle() }, ['+ Title']),
          el('button', { class: 'ghost', title: 'Split at playhead (S)', onclick: () => this.splitAtPlayhead() }, ['Split']),
          el('button', { class: 'ghost', title: 'Ripple delete (Delete)', onclick: () => this.deleteSelection(true) }, ['Ripple']),
        ]),
      ]),
      el('div', { class: 'panel right' }, [el('div', { id: 'inspector', style: 'display:contents' })]),
    ]);

    const timeline = el('div', { class: 'timeline' }, [
      el('div', { class: 'timeline-toolbar' }, [
        el('button', { class: 'ghost', title: 'Undo (⌘Z)', onclick: () => this.undo() }, [icon(ICONS.undo)]),
        el('button', { class: 'ghost', title: 'Redo (⇧⌘Z)', onclick: () => this.redo() }, [icon(ICONS.redo)]),
        el('button', { class: 'ghost', title: 'Split at playhead (S)', onclick: () => this.splitAtPlayhead() }, [icon(ICONS.split)]),
        el('button', { class: 'ghost', title: 'Ripple delete (Delete)', onclick: () => this.deleteSelection(true) }, [icon(ICONS.trash)]),
        el('button', { class: 'ghost', title: 'Add title (T)', onclick: () => this.addTitle() }, [icon(ICONS.plus)]),
        el('label', { class: 'small muted', style: 'display:flex;align-items:center;gap:6px;margin-left:6px' }, [
          el('input', {
            type: 'checkbox',
            checked: this.snap,
            onchange: (event) => {
              this.snap = (event.target as HTMLInputElement).checked;
              this.timeline.draw();
            },
          }),
          'Snap',
        ]),
        el('div', { class: 'spacer' }),
        el('div', { class: 'zoom' }, [
          el('span', { class: 'small muted', text: 'Zoom' }),
          el('input', {
            type: 'range',
            min: '0',
            max: '100',
            value: '30',
            oninput: (event) => {
              const value = Number((event.target as HTMLInputElement).value);
              this.zoom = 0.05 + (value / 100) ** 2 * 8;
              this.timeline.draw();
            },
          }),
        ]),
        el('button', { class: 'ghost', onclick: () => this.timeline.fit() }, ['Fit']),
      ]),
      el('div', { class: 'timeline-canvas-wrap' }, [el('canvas', { id: 'timeline-canvas' })]),
    ]);

    app.append(topbar, workspace, timeline);
    return app;
  }

  private resizePreview(): void {
    this.previewCanvas.width = this.project.width;
    this.previewCanvas.height = this.project.height;
    this.previewCanvas.style.aspectRatio = `${this.project.width} / ${this.project.height}`;
    this.drawPreview();
  }

  private sampler(): FrameSampler {
    return { frame: (assetId, timeSec) => this.media.frame(assetId, timeSec) };
  }

  private drawPreview(): void {
    renderFrame(this.previewCtx, this.project, this.playhead, this.sampler());
  }

  private invalidate(): void {
    this.drawPreview();
    this.timeline.draw();
    this.updateTimecode();
    this.scheduleSave();
  }

  private updateTimecode(): void {
    this.timecodeEl.textContent = formatTimecode(this.playhead, this.project.fps);
    this.durationEl.textContent = formatTimecode(projectDuration(this.project), this.project.fps);
    const res = document.querySelector('#badge-res');
    const fps = document.querySelector('#badge-fps');
    if (res) res.textContent = `${this.project.width}×${this.project.height}`;
    if (fps) fps.textContent = `${this.project.fps} FPS`;
  }

  private setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  private scheduleSave(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      void saveProject(this.project);
    }, 600);
  }

  private async restore(): Promise<void> {
    try {
      const saved = await loadProject();
      if (!saved || saved.clips.length === 0) {
        this.refreshBin();
        return;
      }
      for (const asset of saved.assets) {
        const file = await loadMedia(asset.id);
        if (file) this.media.register(asset, file);
      }
      this.project = saved;
      this.refreshBin();
      this.resizePreview();
      this.updateTimecode();
      this.inspector.render();
      requestAnimationFrame(() => this.timeline.fit());
      this.setStatus('restored last session');
    } catch {
      this.refreshBin();
    }
  }

  private async loadDemo(): Promise<void> {
    const load = async (url: string, name: string): Promise<Asset | null> => {
      try {
        const response = await fetch(url);
        const blob = await response.blob();
        const file = new File([blob], name, { type: blob.type || 'video/mp4' });
        const asset = await this.media.add(file);
        this.project.assets.push(asset);
        await this.makeThumb(asset);
        return asset;
      } catch {
        return null;
      }
    };
    const first = await load(new URL('demo/city.mp4', location.href).href, 'city.mp4');
    const second = await load(new URL('demo/bars.mp4', location.href).href, 'bars.mp4');
    this.refreshBin();
    if (!first || !second) return;
    const videoTrack = this.project.tracks.find((t) => t.name === 'Video 1');
    const overlay = this.project.tracks.find((t) => t.name === 'Overlay');
    if (!videoTrack || !overlay) return;
    const clipA = makeMediaClip(first, videoTrack.id, 0, this.project.fps);
    clipA.duration = Math.round(this.project.fps * 3);
    const clipB = makeMediaClip(second, videoTrack.id, clipA.duration, this.project.fps);
    clipB.duration = Math.round(this.project.fps * 3);
    const title = makeTitleClip(overlay.id, Math.round(this.project.fps * 0.4), this.project.fps, {
      text: 'cutline',
      fontSize: 120,
      weight: 700,
      strokeWidth: 5,
    });
    title.duration = Math.round(this.project.fps * 2.2);
    this.project.clips.push(clipA, clipB, title);
    setTransition(this.project, clipB.id, 'crossfade', Math.round(this.project.fps / 2));
    this.selection = clipB.id;
    this.playhead = Math.round(this.project.fps * 1.2);
    await this.media.ready(first.id);
    await this.media.ready(second.id);
    this.resizePreview();
    this.updateTimecode();
    this.inspector.render();
    await this.seekTo(this.playhead);
    requestAnimationFrame(() => this.timeline.fit());
    this.setStatus('demo project');
  }

  private openPicker(): void {
    const input = el('input', { type: 'file', accept: 'video/*,audio/*,image/*', multiple: true }) as HTMLInputElement;
    input.onchange = () => {
      if (input.files) void this.importFiles([...input.files]);
    };
    input.click();
  }

  private bindDrop(): void {
    window.addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    window.addEventListener('drop', (event) => {
      event.preventDefault();
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) void this.importFiles([...files]);
    });
  }

  async importFiles(files: File[]): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const file of files) {
        this.setStatus(`importing ${file.name}`);
        const asset = await this.media.add(file);
        this.project.assets.push(asset);
        await saveMedia(asset.id, file);
        await this.makeThumb(asset);
        this.insertAsset(asset);
      }
      this.refreshBin();
      this.invalidate();
      this.setStatus(`${this.project.assets.length} media`);
    } catch (error) {
      this.setStatus(`import failed: ${String(error)}`);
    } finally {
      this.busy = false;
    }
  }

  private async makeThumb(asset: Asset): Promise<void> {
    if (asset.kind === 'image') {
      const element = this.media.element(asset.id);
      if (element instanceof HTMLImageElement) {
        await new Promise<void>((resolve) => {
          if (element.complete) resolve();
          else element.onload = () => resolve();
        });
        this.thumbs.set(asset.id, element.src);
      }
      return;
    }
    const element = this.media.element(asset.id);
    if (!(element instanceof HTMLVideoElement)) return;
    await this.media.ready(asset.id).catch(() => undefined);
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 54;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const grab = (): void => {
      try {
        ctx.drawImage(element, 0, 0, canvas.width, canvas.height);
        this.thumbs.set(asset.id, canvas.toDataURL('image/jpeg', 0.6));
      } catch {
        this.thumbs.delete(asset.id);
      }
    };
    element.addEventListener('seeked', grab, { once: true });
    element.currentTime = Math.min(0.2, Math.max(0, element.duration * 0.05));
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1200);
    });
    grab();
  }

  private refreshBin(): void {
    clear(this.binList);
    if (this.project.assets.length === 0) {
      this.binList.append(
        el('div', { class: 'empty-hint' }, [
          'Drop video, audio or images here, or press the + above.',
          el('br'),
          el('br'),
          'Files stay in this browser. Nothing is uploaded.',
        ]),
      );
      return;
    }
    for (const asset of this.project.assets) {
      const thumb = this.thumbs.get(asset.id);
      const item = el(
        'div',
        {
          class: 'bin-item',
          title: 'Double-click to add at the playhead',
          ondblclick: () => {
            this.beginEdit();
            this.insertAsset(asset);
            this.commit();
          },
        },
        [
          el('div', {
            class: 'bin-thumb',
            style: thumb ? `background-image:url(${thumb})` : '',
          }),
          el('div', { class: 'bin-meta' }, [
            el('div', { class: 'bin-name', text: asset.name }),
            el('div', {
              class: 'bin-sub',
              text: `${asset.kind === 'image' ? 'still' : formatClock(secToFrame(asset.durationSec, this.project.fps), this.project.fps)} · ${asset.width || '—'}×${asset.height || '—'}`,
            }),
          ]),
        ],
      );
      this.binList.append(item);
    }
  }

  private insertAsset(asset: Asset): void {
    const wantsAudio = asset.kind === 'audio';
    const track = this.project.tracks.find((t) => t.kind === (wantsAudio ? 'audio' : 'video') && !t.locked);
    if (!track) return;
    const clip = makeMediaClip(asset, track.id, this.playhead, this.project.fps);
    const conflict = clipsAt(this.project, track.id, clip.start).length > 0;
    if (conflict) {
      const last = Math.max(...this.project.clips.filter((c) => c.trackId === track.id).map(clipEnd), 0);
      clip.start = last;
    }
    this.project.clips.push(clip);
    this.selection = clip.id;
    void this.media.ready(asset.id);
  }

  private startLoop(): void {
    const tick = (): void => {
      if (this.playing) {
        const elapsed = (performance.now() - this.playStartedAt) / 1000;
        const frame = this.playStartFrame + Math.round(elapsed * this.project.fps);
        const end = projectDuration(this.project);
        if (frame >= end) {
          this.playhead = end;
          this.pause();
        } else {
          this.playhead = frame;
        }
        this.drawPreview();
        this.timeline.draw();
        this.updateTimecode();
      }
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
    void PREVIEW_MAX_FPS;
  }

  private syncPlayback(playing: boolean): void {
    const active = new Set<Id>();
    for (const track of this.project.tracks) {
      for (const clip of clipsAt(this.project, track.id, this.playhead)) {
        if (!clip.assetId) continue;
        active.add(clip.assetId);
        const element = this.media.element(clip.assetId);
        if (!(element instanceof HTMLVideoElement)) continue;
        element.playbackRate = clip.speed;
        element.volume = Math.min(1, clip.volume) * (track.muted ? 0 : 1);
        element.muted = track.muted || clip.volume === 0;
        if (playing) {
          const target = sourceTime(clip, this.playhead, this.project.fps);
          if (Math.abs(element.currentTime - target) > 0.12) element.currentTime = target;
          void element.play().catch(() => undefined);
        } else {
          element.pause();
        }
      }
    }
    for (const asset of this.project.assets) {
      if (active.has(asset.id)) continue;
      const element = this.media.element(asset.id);
      if (element instanceof HTMLVideoElement) element.pause();
    }
  }

  private togglePlay(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  private play(): void {
    if (projectDuration(this.project) === 0) return;
    if (this.playhead >= projectDuration(this.project)) this.playhead = 0;
    this.playing = true;
    this.playStartedAt = performance.now();
    this.playStartFrame = this.playhead;
    this.syncPlayback(true);
    this.playButton.replaceChildren(icon(ICONS.pause));
  }

  private pause(): void {
    this.playing = false;
    this.syncPlayback(false);
    this.playButton.replaceChildren(icon(ICONS.play));
    void this.seekTo(this.playhead);
  }

  private setPlayhead(frame: number): void {
    this.playhead = clamp(Math.round(frame), 0, Math.max(0, projectDuration(this.project)));
    this.playStartFrame = this.playhead;
    this.playStartedAt = performance.now();
    this.updateTimecode();
    this.timeline.draw();
    void this.seekTo(this.playhead);
    this.inspector.render();
  }

  private step(delta: number): void {
    this.pause();
    this.setPlayhead(this.playhead + delta);
  }

  private async seekTo(frame: number): Promise<void> {
    const active = new Set<Id>();
    for (const track of this.project.tracks) {
      for (const clip of clipsAt(this.project, track.id, frame)) {
        if (!clip.assetId) continue;
        active.add(clip.assetId);
        await this.media.seek(clip.assetId, sourceTime(clip, frame, this.project.fps));
      }
    }
    for (const asset of this.project.assets) {
      if (active.has(asset.id)) continue;
      const element = this.media.element(asset.id);
      if (element instanceof HTMLVideoElement && !element.paused) element.pause();
    }
    this.drawPreview();
  }

  private beginEdit(): void {
    this.undoStack.push(JSON.stringify(this.project));
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private commit(): void {
    this.invalidate();
    this.inspector.render();
  }

  private edit(mutator: (project: Project, clip: Clip | null) => void): void {
    this.beginEdit();
    const clip = this.selection ? findClip(this.project, this.selection) ?? null : null;
    mutator(this.project, clip);
    this.commit();
  }

  private undo(): void {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return;
    this.redoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(snapshot) as Project;
    this.selection = null;
    this.resizePreview();
    this.refreshBin();
    this.commit();
  }

  private redo(): void {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return;
    this.undoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(snapshot) as Project;
    this.resizePreview();
    this.refreshBin();
    this.commit();
  }

  private select(clipId: Id | null): void {
    this.selection = clipId;
    this.inspector.render();
    this.timeline.draw();
  }

  private splitAtPlayhead(): void {
    if (!this.selection) return;
    this.beginEdit();
    const right = splitClip(this.project, this.selection, this.playhead, this.project.fps);
    if (right) this.selection = right;
    this.commit();
  }

  private deleteSelection(ripple: boolean): void {
    if (!this.selection) return;
    this.beginEdit();
    if (ripple) rippleDelete(this.project, this.selection);
    else this.project.clips = this.project.clips.filter((c) => c.id !== this.selection);
    this.selection = null;
    this.commit();
  }

  private duplicateSelection(): void {
    if (!this.selection) return;
    const clip = findClip(this.project, this.selection);
    if (!clip) return;
    this.beginEdit();
    const copy: Clip = {
      ...clip,
      id: `${clip.id}_copy_${Math.random().toString(36).slice(2, 6)}`,
      start: clipEnd(clip),
      transform: { ...clip.transform },
      keyframes: JSON.parse(JSON.stringify(clip.keyframes)) as Clip['keyframes'],
      effects: clip.effects.map((e) => ({ ...e })),
      title: clip.title ? { ...clip.title } : null,
      transitionIn: null,
    };
    this.project.clips.push(copy);
    this.selection = copy.id;
    this.commit();
  }

  private addTitle(): void {
    const track = this.project.tracks.find((t) => t.kind === 'video' && !t.locked);
    if (!track) return;
    this.beginEdit();
    const clip = makeTitleClip(track.id, this.playhead, this.project.fps);
    clip.transform = { ...defaultTransform(), y: 0.28 };
    this.project.clips.push(clip);
    this.selection = clip.id;
    this.commit();
  }

  private toggleKeyframe(prop: Animatable): void {
    const clip = this.selection ? findClip(this.project, this.selection) : null;
    if (!clip) return;
    this.beginEdit();
    const local = this.playhead - clip.start;
    const keys = clip.keyframes[prop] ?? [];
    const index = keys.findIndex((k) => k.frame === local);
    if (index >= 0) {
      keys.splice(index, 1);
      if (keys.length === 0) delete clip.keyframes[prop];
      else clip.keyframes[prop] = keys;
    } else {
      const value = clip.transform[prop];
      clip.keyframes[prop] = [...keys, { frame: local, value, ease: 'easeInOut' as const }].sort((a, b) => a.frame - b.frame);
    }
    this.commit();
  }

  private addEffect(type: EffectType): void {
    const clip = this.selection ? findClip(this.project, this.selection) : null;
    if (!clip) return;
    this.beginEdit();
    clip.effects.push({ id: `fx_${Math.random().toString(36).slice(2, 8)}`, type, amount: EFFECTS[type].initial });
    this.commit();
  }

  private removeEffect(id: string): void {
    const clip = this.selection ? findClip(this.project, this.selection) : null;
    if (!clip) return;
    this.beginEdit();
    clip.effects = clip.effects.filter((e) => e.id !== id);
    this.commit();
  }

  private applyTransition(type: TransitionType | null, duration: number): void {
    if (!this.selection) return;
    this.beginEdit();
    if (type === null) {
      const clip = findClip(this.project, this.selection);
      if (clip?.transitionIn) {
        clip.start += clip.transitionIn.duration;
        clip.transitionIn = null;
      }
    } else {
      setTransition(this.project, this.selection, type, duration);
    }
    this.commit();
  }

  private bindShortcuts(): void {
    window.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        this.showExport();
        return;
      }
      switch (event.key) {
        case ' ':
          event.preventDefault();
          this.togglePlay();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          this.step(event.shiftKey ? -10 : -1);
          break;
        case 'ArrowRight':
          event.preventDefault();
          this.step(event.shiftKey ? 10 : 1);
          break;
        case 'Home':
          this.setPlayhead(0);
          break;
        case 'End':
          this.setPlayhead(projectDuration(this.project));
          break;
        case 's':
        case 'S':
          this.splitAtPlayhead();
          break;
        case 't':
        case 'T':
          this.addTitle();
          break;
        case 'Delete':
        case 'Backspace':
          this.deleteSelection(true);
          break;
        case 'd':
        case 'D':
          this.duplicateSelection();
          break;
        case 'Escape':
          this.select(null);
          break;
        case '+':
        case '=':
          this.zoom = Math.min(24, this.zoom * 1.25);
          this.timeline.draw();
          break;
        case '-':
          this.zoom = Math.max(0.02, this.zoom / 1.25);
          this.timeline.draw();
          break;
        case '?':
          this.showShortcuts();
          break;
        default:
          break;
      }
    });
  }

  private dialog(content: HTMLElement, options: { wide?: boolean } = {}): HTMLElement {
    const backdrop = el('div', { class: 'dialog-backdrop' });
    const box = el('div', { class: 'dialog', style: options.wide ? 'width:min(720px,94vw)' : '' }, [content]);
    backdrop.append(box);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) backdrop.remove();
    });
    document.body.append(backdrop);
    return backdrop;
  }

  private showShortcuts(): void {
    const rows: [string, string][] = [
      ['Play / pause', 'Space'],
      ['Step 1 frame', '← / →'],
      ['Step 10 frames', '⇧ ← / →'],
      ['Start / end', 'Home / End'],
      ['Split at playhead', 'S'],
      ['Ripple delete', 'Delete'],
      ['Duplicate', 'D'],
      ['Add title', 'T'],
      ['Undo / redo', '⌘Z / ⇧⌘Z'],
      ['Export', '⌘E'],
      ['Zoom timeline', '⌘ scroll'],
      ['Deselect', 'Esc'],
    ];
    const grid = el('div', { class: 'shortcut-grid' }, rows.map(([label, keys]) => el('div', {}, [el('span', { class: 'small muted', text: label }), el('kbd', { text: keys })])));
    this.dialog(
      el('div', { style: 'display:flex;flex-direction:column;gap:14px' }, [
        el('h2', { text: 'Keyboard' }),
        grid,
        el('div', { class: 'dialog-actions' }, [el('button', { onclick: () => document.querySelector('.dialog-backdrop')?.remove() }, ['Close'])]),
      ]),
    );
  }

  private async showExport(): Promise<void> {
    const duration = projectDuration(this.project);
    const support = await detectSupport();
    const audioCodec = await pickAudioCodec();
    const state = { scale: 1, bitrate: 8_000_000, audio: !!audioCodec, running: false };
    const status = el('div', { class: 'small muted', text: `${duration} frames at ${this.project.fps} fps` });
    const progressBar = el('div', { class: 'progress' }, [el('div', {})]);
    const result = el('div', { class: 'small muted' });
    const start = el('button', { class: 'primary' }, ['Start export']) as HTMLButtonElement;

    const scaleSelect = el(
      'select',
      { onchange: (event) => {
        state.scale = Number((event.target as HTMLSelectElement).value);
      } },
      [1, 0.75, 0.5].map((value) => el('option', { value: String(value) }, [`${this.project.width * value}×${this.project.height * value}`])),
    );
    const bitrateSelect = el(
      'select',
      { onchange: (event) => {
        state.bitrate = Number((event.target as HTMLSelectElement).value);
      } },
      [
        [4_000_000, '4 Mbps'],
        [8_000_000, '8 Mbps'],
        [16_000_000, '16 Mbps'],
        [28_000_000, '28 Mbps'],
      ].map(([value, label]) => el('option', { value: String(value), selected: value === 8_000_000 }, [String(label)])),
    );
    const audioToggle = el('input', {
      type: 'checkbox',
      checked: state.audio,
      disabled: !audioCodec,
      onchange: (event) => {
        state.audio = (event.target as HTMLInputElement).checked;
      },
    });

    const codecLine = el('div', { class: 'small muted' }, [
      support.length > 0
        ? `Video encoder: ${support[0].codecString}${support.length > 1 ? ` (+${support.length - 1} more)` : ''}`
        : 'This browser exposes no WebCodecs video encoder. Export will not run here.',
      el('br'),
      audioCodec
        ? `Audio encoder: ${audioCodec.codecString}`
        : 'No audio encoder in this browser, so exports will be silent.',
    ]);

    const close = el('button', { onclick: () => backdrop.remove() }, ['Close']);
    const content = el('div', { style: 'display:flex;flex-direction:column;gap:14px' }, [
      el('h2', { text: 'Export MP4' }),
      el('p', { text: 'Rendered frame by frame on this machine, encoded with WebCodecs, muxed in a worker so the interface keeps responding.' }),
      el('div', { class: 'field' }, [el('label', { text: 'Size' }), scaleSelect]),
      el('div', { class: 'field' }, [el('label', { text: 'Bitrate' }), bitrateSelect]),
      el('div', { class: 'field' }, [el('label', { text: 'Audio' }), el('div', { class: 'field-row' }, [audioToggle, el('span', { class: 'small muted', text: audioCodec ? 'mix of the timeline' : 'unavailable' })])]),
      codecLine,
      progressBar,
      status,
      result,
      el('div', { class: 'dialog-actions' }, [close, start]),
    ]);
    const backdrop = this.dialog(content);

    start.onclick = async () => {
      if (state.running) return;
      if (support.length === 0) {
        result.textContent = 'No WebCodecs encoder here. Try Chrome or Edge on desktop.';
        return;
      }
      state.running = true;
      start.disabled = true;
      const bar = progressBar.firstElementChild as HTMLElement;
      const started = performance.now();
      try {
        const output = await exportVideo(
          this.project,
          this.media,
          { includeAudio: state.audio, bitrate: state.bitrate, scale: state.scale },
          (progress) => {
            const ratio = progress.frame / Math.max(1, progress.total);
            bar.style.width = `${Math.round(ratio * 100)}%`;
            status.textContent = `${progress.phase} · ${progress.frame}/${progress.total} frames`;
          },
        );
        const stats: ExportStats = output.stats;
        const url = URL.createObjectURL(output.blob);
        const filename = `${this.project.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}-${stats.height}p.mp4`;
        result.replaceChildren(
          el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [
            el('div', { class: 'mono', text: `${filename} · ${formatBytes(stats.bytes)}` }),
            el('div', {
              class: 'small muted',
              text: `${stats.frames} frames · ${stats.durationSec.toFixed(2)} s · ${stats.codec} · render ${stats.renderFps.toFixed(1)} fps · ${((performance.now() - started) / 1000).toFixed(1)} s wall`,
            }),
            el('a', { href: url, download: filename, class: 'primary', style: 'text-decoration:none;padding:8px 12px;border-radius:6px;display:inline-flex;width:fit-content' }, ['Download MP4']),
          ]),
        );
        status.textContent = 'done';
      } catch (error) {
        result.textContent = `Export failed: ${String(error)}`;
        status.textContent = 'failed';
      } finally {
        state.running = false;
        start.disabled = false;
      }
    };
  }

  private async runCaptions(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const status = el('div', { class: 'small muted', text: 'Decoding the timeline audio…' });
    const progress = el('div', { class: 'progress' }, [el('div', {})]);
    const backdrop = this.dialog(
      el('div', { style: 'display:flex;flex-direction:column;gap:12px' }, [
        el('h2', { text: 'Auto-captions' }),
        el('p', {
          text: 'Whisper runs in this tab through WebAssembly. The model is downloaded once from the Hugging Face CDN and cached by the browser; your audio never leaves the machine.',
        }),
        progress,
        status,
        el('div', { class: 'dialog-actions' }, [el('button', { onclick: () => backdrop.remove() }, ['Cancel'])]),
      ]),
    );
    try {
      const mix = await mixdown(this.project, (id) => this.media.readBuffer(id));
      if (!mix) {
        status.textContent = 'The timeline has no audio to transcribe.';
        return;
      }
      const { transcribe } = await import('../core/captions');
      const cues = await transcribe(mix, (info) => {
        if (info.stage === 'model') status.textContent = `Loading Whisper (${info.detail})…`;
        else if (info.stage === 'transcribe') status.textContent = `Transcribing… ${Math.round((info.progress ?? 0) * 100)}%`;
        else status.textContent = info.detail;
        const bar = progress.firstElementChild as HTMLElement;
        if (typeof info.progress === 'number') bar.style.width = `${Math.round(info.progress * 100)}%`;
      });
      this.beginEdit();
      this.applyCaptions(cues);
      this.commit();
      status.textContent = `${cues.length} caption cues added on a new track.`;
    } catch (error) {
      status.textContent = `Captions failed: ${String(error)}`;
    } finally {
      this.busy = false;
    }
  }

  private applyCaptions(cues: { start: number; end: number; text: string }[]): void {
    const track = {
      id: `track_caption_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'video' as const,
      name: 'Captions',
      muted: false,
      hidden: false,
      locked: false,
    };
    this.project.tracks.unshift(track);
    for (const cue of cues) {
      const start = Math.max(0, Math.round(cue.start * this.project.fps));
      const end = Math.max(start + 1, Math.round(cue.end * this.project.fps));
      const clip = makeTitleClip(track.id, start, this.project.fps, {
        text: cue.text,
        fontSize: 52,
        weight: 600,
        strokeWidth: 6,
        strokeColor: '#000000',
        background: 'rgba(0,0,0,0.45)',
        padding: 16,
        align: 'center',
      });
      clip.duration = end - start;
      clip.transform = { ...defaultTransform(), y: 0.33 };
      this.project.clips.push(clip);
    }
  }
}
