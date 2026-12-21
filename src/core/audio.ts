import { clipEnd } from './timeline';
import type { Id, Project } from './types';

export interface MixResult {
  channels: Float32Array[];
  sampleRate: number;
  durationSec: number;
}

export async function mixdown(
  project: Project,
  readBuffer: (assetId: Id) => Promise<ArrayBuffer | null>,
  sampleRate = 48000,
): Promise<MixResult | null> {
  const durationFrames = project.clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0);
  if (durationFrames <= 0) return null;
  const durationSec = durationFrames / project.fps;
  const decodeContext = new OfflineAudioContext(2, Math.ceil(sampleRate * 0.1), sampleRate);
  const decoded = new Map<Id, AudioBuffer>();
  let any = false;
  for (const clip of project.clips) {
    if (!clip.assetId) continue;
    if (decoded.has(clip.assetId)) continue;
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset || (asset.kind !== 'video' && asset.kind !== 'audio')) continue;
    const buffer = await readBuffer(clip.assetId);
    if (!buffer) continue;
    try {
      const audio = await decodeContext.decodeAudioData(buffer.slice(0));
      decoded.set(clip.assetId, audio);
    } catch {
      decoded.set(clip.assetId, decodeContext.createBuffer(2, 1, sampleRate));
    }
  }
  const offline = new OfflineAudioContext(2, Math.ceil(sampleRate * durationSec), sampleRate);
  for (const clip of project.clips) {
    if (!clip.assetId) continue;
    const track = project.tracks.find((t) => t.id === clip.trackId);
    if (!track || track.muted) continue;
    const buffer = decoded.get(clip.assetId);
    if (!buffer || buffer.length === 0) continue;
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = clip.speed;
    const gain = offline.createGain();
    gain.gain.value = Math.max(0, Math.min(2, clip.volume));
    source.connect(gain).connect(offline.destination);
    const when = clip.start / project.fps;
    const sourceOffset = Math.min(clip.inSec, Math.max(0, buffer.duration - 0.001));
    const sourceDuration = Math.min((clip.duration / project.fps) * clip.speed, buffer.duration - sourceOffset);
    if (sourceDuration <= 0) continue;
    source.start(when, sourceOffset, sourceDuration);
    any = true;
  }
  if (!any) return null;
  const rendered = await offline.startRendering();
  const channels: Float32Array[] = [];
  for (let i = 0; i < rendered.numberOfChannels; i += 1) {
    channels.push(rendered.getChannelData(i).slice());
  }
  return { channels, sampleRate, durationSec };
}

export function peakOf(channels: Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      const value = Math.abs(channel[i]);
      if (value > peak) peak = value;
    }
  }
  return peak;
}
