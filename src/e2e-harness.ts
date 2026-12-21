import { renderFrame } from './core/compositor';
import type { FrameSampler } from './core/compositor';
import { exportVideo } from './core/export';
import type { ExportStats } from './core/export';
import { MediaStore } from './core/media';
import { makeMediaClip, makeTitleClip, newProject, projectDuration, setTransition, sourceTime } from './core/timeline';
import type { Project } from './core/types';

async function fileFromUrl(url: string, name: string): Promise<File> {
  const response = await fetch(url);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type || 'video/mp4' });
}

interface Harness {
  setup: () => Promise<{ width: number; height: number; fps: number; duration: number }>;
  support: () => Promise<Record<string, unknown>>;
  hashFrame: (frame: number) => Promise<string>;
  runExport: () => Promise<{ stats: ExportStats; base64: string }>;
  projectJson: () => string;
}

let media: MediaStore | null = null;
let project: Project | null = null;

function requireState(): { media: MediaStore; project: Project } {
  if (!media || !project) throw new Error('setup() has not run');
  return { media, project };
}

async function hashAt(frame: number): Promise<string> {
  const state = requireState();
  const canvas = document.createElement('canvas');
  canvas.width = state.project.width;
  canvas.height = state.project.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  const active = state.project.clips.filter((c) => c.kind === 'media' && c.assetId && frame >= c.start && frame < c.start + c.duration);
  for (const clip of active) {
    await state.media.seek(clip.assetId as string, sourceTime(clip, frame, state.project.fps));
  }
  const sampler: FrameSampler = { frame: (assetId, timeSec) => state.media.frame(assetId, timeSec) };
  renderFrame(ctx, state.project, frame, sampler);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const harness: Harness = {
  setup: async () => {
    media = new MediaStore();
    const assetA = await media.add(await fileFromUrl('/fixtures/a.mp4', 'a.mp4'));
    const assetB = await media.add(await fileFromUrl('/fixtures/b.mp4', 'b.mp4'));
    const created = newProject('e2e', 1280, 720, 30);
    created.assets.push(assetA, assetB);
    const videoTrack = created.tracks.find((t) => t.name === 'Video 1')!.id;
    const overlayTrack = created.tracks.find((t) => t.name === 'Overlay')!.id;
    const first = makeMediaClip(assetA, videoTrack, 0, 30);
    first.duration = 60;
    first.keyframes.scale = [
      { frame: 0, value: 1, ease: 'easeOut' },
      { frame: 60, value: 1.2, ease: 'linear' },
    ];
    const second = makeMediaClip(assetB, videoTrack, 60, 30);
    second.duration = 60;
    second.effects.push({ id: 'fx1', type: 'vignette', amount: 0.7 });
    const title = makeTitleClip(overlayTrack, 15, 30, { text: 'cutline export', fontSize: 90, strokeWidth: 4 });
    title.duration = 45;
    title.keyframes.opacity = [
      { frame: 0, value: 0, ease: 'easeOut' },
      { frame: 12, value: 1, ease: 'linear' },
    ];
    created.clips.push(first, second, title);
    setTransition(created, second.id, 'crossfade', 12);
    project = created;
    for (const asset of created.assets) await media.ready(asset.id);
    return { width: created.width, height: created.height, fps: created.fps, duration: projectDuration(created) };
  },
  support: async () => {
    const out: Record<string, unknown> = { video: {}, audio: {} };
    const video = out.video as Record<string, unknown>;
    const audio = out.audio as Record<string, unknown>;
    for (const codec of ['avc1.640034', 'avc1.640028', 'avc1.4d0028', 'avc1.42E01F', 'av01.0.08M.08', 'vp09.00.10.08']) {
      try {
        const result = await VideoEncoder.isConfigSupported({ codec, width: 1280, height: 720, bitrate: 4_000_000, framerate: 30 });
        video[codec] = result.supported;
      } catch (error) {
        video[codec] = `err:${String(error)}`;
      }
    }
    for (const codec of ['mp4a.40.2', 'opus']) {
      try {
        const result = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
        audio[codec] = result.supported;
      } catch (error) {
        audio[codec] = `err:${String(error)}`;
      }
    }
    return out;
  },
  hashFrame: hashAt,
  runExport: async () => {
    const state = requireState();
    const result = await exportVideo(
      state.project,
      state.media,
      { includeAudio: true, bitrate: 6_000_000, scale: 1 },
      () => undefined,
    );
    const buffer = await result.blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return { stats: result.stats, base64: btoa(binary) };
  },
  projectJson: () => JSON.stringify(requireState().project),
};

(window as unknown as { cutline: Harness }).cutline = harness;
