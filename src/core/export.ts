import { activeVideoClips, renderFrame } from './compositor';
import type { FrameSampler } from './compositor';
import { mixdown } from './audio';
import type { MediaStore } from './media';
import { projectDuration, sourceTime } from './timeline';
import type { Project } from './types';
import type { WorkerConfig } from './export-worker';

export type ExportCodec = 'avc' | 'av1' | 'vp9';

export interface ExportOptions {
  includeAudio: boolean;
  bitrate: number;
  scale: number;
  startFrame?: number;
  endFrame?: number;
  codecPreference?: ExportCodec[];
}

export interface ExportStats {
  codec: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationSec: number;
  bytes: number;
  elapsedMs: number;
  renderMs: number;
  encodeMs: number;
  renderFps: number;
  audio: boolean;
  audioChunks: number;
  audioCodec: string | null;
}

export interface ExportResult {
  blob: Blob;
  stats: ExportStats;
}

export interface ExportProgress {
  frame: number;
  total: number;
  phase: 'prepare' | 'render' | 'finalize' | 'done';
}

const CODEC_CANDIDATES: { codec: ExportCodec; string: string }[] = [
  { codec: 'avc', string: 'avc1.640034' },
  { codec: 'avc', string: 'avc1.640033' },
  { codec: 'avc', string: 'avc1.640028' },
  { codec: 'avc', string: 'avc1.4d0028' },
  { codec: 'avc', string: 'avc1.42E01F' },
  { codec: 'av1', string: 'av01.0.08M.08' },
  { codec: 'vp9', string: 'vp09.00.10.08' },
];

export async function detectSupport(): Promise<{ codec: ExportCodec; codecString: string }[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  const supported: { codec: ExportCodec; codecString: string }[] = [];
  for (const candidate of CODEC_CANDIDATES) {
    try {
      const result = await VideoEncoder.isConfigSupported({
        codec: candidate.string,
        width: 1280,
        height: 720,
        bitrate: 4_000_000,
        framerate: 30,
      });
      if (result.supported) supported.push({ codec: candidate.codec, codecString: candidate.string });
    } catch {
      continue;
    }
  }
  return supported;
}

export async function pickAudioCodec(): Promise<{ codec: 'aac' | 'opus'; codecString: string } | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const candidates: { codec: 'aac' | 'opus'; codecString: string }[] = [
    { codec: 'aac', codecString: 'mp4a.40.2' },
    { codec: 'opus', codecString: 'opus' },
  ];
  for (const candidate of candidates) {
    try {
      const result = await AudioEncoder.isConfigSupported({
        codec: candidate.codecString,
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 160_000,
      });
      if (result.supported) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export function evenValue(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export async function exportVideo(
  project: Project,
  media: MediaStore,
  options: ExportOptions,
  onProgress: (progress: ExportProgress) => void,
): Promise<ExportResult> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('This browser has no WebCodecs encoder, so export is not possible here.');
  }
  const scale = options.scale;
  const width = evenValue(project.width * scale);
  const height = evenValue(project.height * scale);
  const fps = project.fps;
  const total = projectDuration(project);
  const startFrame = Math.max(0, Math.min(total, options.startFrame ?? 0));
  const endFrame = Math.max(startFrame + 1, Math.min(total, options.endFrame ?? total));
  const frameCount = endFrame - startFrame;
  if (frameCount <= 0) throw new Error('Nothing to export: the timeline is empty.');

  const supported = await detectSupport();
  const preferred = options.codecPreference ?? ['avc', 'av1', 'vp9'];
  const pick =
    preferred.map((codec) => supported.find((s) => s.codec === codec)).find((entry) => !!entry) ?? null;
  if (!pick) throw new Error('No supported WebCodecs encoder was found in this browser.');

  onProgress({ frame: 0, total: frameCount, phase: 'prepare' });
  const audio = options.includeAudio ? await mixdown(project, (id) => media.readBuffer(id)) : null;
  const audioCodec = audio ? await pickAudioCodec() : null;

  const output: Project = {
    ...project,
    width,
    height,
    tracks: project.tracks.map((t) => ({ ...t })),
    clips: project.clips.map((c) => ({ ...c })),
  };

  const worker = new Worker(new URL('./export-worker.ts', import.meta.url), { type: 'module' });
  const config: WorkerConfig = {
    width,
    height,
    fps,
    bitrate: Math.round(options.bitrate),
    codec: pick.codec,
    codecString: pick.codecString,
    audio:
      audio && audioCodec
        ? {
            sampleRate: audio.sampleRate,
            channels: audio.channels.length,
            bitrate: 160_000,
            codec: audioCodec.codec,
            codecString: audioCodec.codecString,
          }
        : null,
  };
  const started = performance.now();
  let encodeMs = 0;
  let audioChunks = 0;
  let encodedCount = 0;
  let wake: (() => void) | null = null;
  let failure: Error | null = null;
  let markReady: (() => void) | null = null;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });

  const done = new Promise<{ buffer: ArrayBuffer; stats: { encodeMs: number; audioChunks: number } }>(
    (resolve, reject) => {
      worker.onmessage = (event: MessageEvent) => {
        const message = event.data as
          | { type: 'ready' }
          | { type: 'encoded'; count: number }
          | { type: 'done'; buffer: ArrayBuffer; stats: { encodeMs: number; audioChunks: number } }
          | { type: 'error'; message: string };
        if (message.type === 'ready') {
          if (markReady) markReady();
          return;
        }
        if (message.type === 'encoded') {
          encodedCount = message.count;
          if (wake) {
            const resume = wake;
            wake = null;
            resume();
          }
          return;
        }
        if (message.type === 'done') {
          resolve({ buffer: message.buffer, stats: message.stats });
          return;
        }
        if (message.type === 'error') {
          failure = new Error(message.message);
          if (wake) {
            const resume = wake;
            wake = null;
            resume();
          }
          reject(failure);
        }
      };
      worker.onerror = (event) => reject(new Error(event.message || 'export worker failed'));
    },
  );

  worker.postMessage({ type: 'start', config });
  await ready;
  if (audio) {
    worker.postMessage({ type: 'audio', channels: audio.channels, sampleRate: audio.sampleRate });
  }

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
  const sampler: FrameSampler = {
    frame: (assetId, timeSec) => media.frame(assetId, timeSec),
  };

  let renderMs = 0;
  const frameDurationUs = Math.round(1e6 / fps);
  for (let index = 0; index < frameCount; index += 1) {
    const frame = startFrame + index;
    const renderStart = performance.now();
    const active = activeVideoClips(output, frame);
    const seen = new Set<string>();
    const seeks: Promise<void>[] = [];
    for (const clip of active) {
      if (!clip.assetId || seen.has(clip.assetId)) continue;
      seen.add(clip.assetId);
      seeks.push(media.seek(clip.assetId, sourceTime(clip, frame, fps)));
    }
    await Promise.all(seeks);
    renderFrame(ctx, output, frame, sampler);
    const bitmap = canvas.transferToImageBitmap();
    renderMs += performance.now() - renderStart;
    const keyFrame = index % Math.max(1, Math.round(fps * 2)) === 0;
    worker.postMessage(
      {
        type: 'frame',
        bitmap,
        timestampUs: index * frameDurationUs,
        durationUs: frameDurationUs,
        keyFrame,
      },
      [bitmap],
    );
    if (encodedCount < index - 2) {
      await new Promise<void>((resolve) => {
        wake = resolve;
        window.setTimeout(resolve, 5000);
      });
    }
    if (failure) throw failure;
    if (index % 4 === 0 || index === frameCount - 1) {
      onProgress({ frame: index + 1, total: frameCount, phase: 'render' });
    }
  }

  onProgress({ frame: frameCount, total: frameCount, phase: 'finalize' });
  worker.postMessage({ type: 'end' });
  const result = await done;
  worker.terminate();
  const elapsedMs = performance.now() - started;
  encodeMs = result.stats.encodeMs;
  audioChunks = result.stats.audioChunks;
  const blob = new Blob([result.buffer], { type: 'video/mp4' });
  const stats: ExportStats = {
    codec: pick.codecString,
    width,
    height,
    fps,
    frames: frameCount,
    durationSec: frameCount / fps,
    bytes: blob.size,
    elapsedMs,
    renderMs,
    encodeMs,
    renderFps: (frameCount / Math.max(1, renderMs)) * 1000,
    audio: !!audio && !!audioCodec,
    audioChunks,
    audioCodec: audioCodec ? audioCodec.codecString : null,
  };
  onProgress({ frame: frameCount, total: frameCount, phase: 'done' });
  return { blob, stats };
}
