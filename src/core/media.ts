import { newId } from './ids';
import type { Asset, Id } from './types';

interface Entry {
  asset: Asset;
  url: string;
  file: File;
  video: HTMLVideoElement | null;
  image: HTMLImageElement | null;
}

function waitFor(target: HTMLMediaElement | HTMLImageElement, event: string, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`${event} timed out`));
    }, timeoutMs);
    const done = (): void => {
      cleanup();
      resolve();
    };
    const fail = (): void => {
      cleanup();
      reject(new Error(`${event} failed`));
    };
    function cleanup(): void {
      window.clearTimeout(timer);
      target.removeEventListener(event, done);
      target.removeEventListener('error', fail);
    }
    target.addEventListener(event, done, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

export async function probeFile(file: File): Promise<{ kind: Asset['kind']; width: number; height: number; durationSec: number }> {
  if (file.type.startsWith('image/')) {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    await waitFor(image, 'load');
    const result = { kind: 'image' as const, width: image.naturalWidth, height: image.naturalHeight, durationSec: 0 };
    URL.revokeObjectURL(url);
    return result;
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.src = url;
  await waitFor(video, 'loadedmetadata');
  const result = {
    kind: file.type.startsWith('audio/') ? ('audio' as const) : ('video' as const),
    width: video.videoWidth,
    height: video.videoHeight,
    durationSec: Number.isFinite(video.duration) ? video.duration : 0,
  };
  URL.revokeObjectURL(url);
  return result;
}

export class MediaStore {
  private entries = new Map<Id, Entry>();

  get size(): number {
    return this.entries.size;
  }

  has(assetId: Id): boolean {
    return this.entries.has(assetId);
  }

  async add(file: File): Promise<Asset> {
    const probe = await probeFile(file);
    const asset: Asset = {
      id: newId('asset'),
      name: file.name,
      kind: probe.kind,
      width: probe.width,
      height: probe.height,
      durationSec: probe.durationSec,
      mime: file.type || 'application/octet-stream',
      hasAudio: probe.kind === 'video' || probe.kind === 'audio',
    };
    this.register(asset, file);
    return asset;
  }

  register(asset: Asset, file: File): void {
    const url = URL.createObjectURL(file);
    const entry: Entry = { asset, url, file, video: null, image: null };
    this.entries.set(asset.id, entry);
  }

  file(assetId: Id): File | null {
    return this.entries.get(assetId)?.file ?? null;
  }

  element(assetId: Id): HTMLVideoElement | HTMLImageElement | null {
    const entry = this.entries.get(assetId);
    if (!entry) return null;
    if (entry.asset.kind === 'image') {
      if (!entry.image) {
        const image = new Image();
        image.src = entry.url;
        entry.image = image;
      }
      return entry.image;
    }
    if (!entry.video) {
      const video = document.createElement('video');
      video.src = entry.url;
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = false;
      video.crossOrigin = 'anonymous';
      entry.video = video;
    }
    return entry.video;
  }

  frame(assetId: Id, timeSec: number): CanvasImageSource | null {
    const entry = this.entries.get(assetId);
    if (!entry) return null;
    const element = this.element(assetId);
    if (!element) return null;
    if (element instanceof HTMLImageElement) return element.complete ? element : null;
    if (element.readyState < 2) return null;
    void timeSec;
    return element;
  }

  async seek(assetId: Id, timeSec: number): Promise<void> {
    const entry = this.entries.get(assetId);
    if (!entry || entry.asset.kind !== 'video') return;
    const video = this.element(assetId);
    if (!(video instanceof HTMLVideoElement)) return;
    const limit = Math.max(0, (entry.asset.durationSec || video.duration || 0) - 0.001);
    const target = Math.min(limit, Math.max(0, timeSec));
    if (Math.abs(video.currentTime - target) < 1 / 240) {
      if (video.readyState >= 2) return;
    }
    video.pause();
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', finish);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, 3000);
      video.addEventListener('seeked', finish, { once: true });
      video.currentTime = target;
    });
  }

  async ready(assetId: Id): Promise<void> {
    const element = this.element(assetId);
    if (!element) return;
    if (element instanceof HTMLImageElement) {
      if (!element.complete) await waitFor(element, 'load');
      return;
    }
    if (element.readyState < 1) await waitFor(element, 'loadedmetadata');
    if (element.readyState < 2) await waitFor(element, 'loadeddata');
  }

  remove(assetId: Id): void {
    const entry = this.entries.get(assetId);
    if (!entry) return;
    URL.revokeObjectURL(entry.url);
    this.entries.delete(assetId);
  }

  clear(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
  }

  list(): Asset[] {
    return [...this.entries.values()].map((e) => e.asset);
  }

  async readBuffer(assetId: Id): Promise<ArrayBuffer | null> {
    const entry = this.entries.get(assetId);
    if (!entry) return null;
    return entry.file.arrayBuffer();
  }
}
