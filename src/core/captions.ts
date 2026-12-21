import type { MixResult } from './audio';

export interface Cue {
  start: number;
  end: number;
  text: string;
}

export interface CaptionProgress {
  stage: 'model' | 'transcribe' | 'done';
  progress?: number;
  detail: string;
}

export interface ChunkLike {
  text: string;
  timestamp?: [number | null, number | null];
}

export const WHISPER_RATE = 16000;

export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = channels[0].length;
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[i] ?? 0;
    mono[i] = sum / channels.length;
  }
  return mono;
}

export function resample(input: Float32Array, sourceRate: number, targetRate = WHISPER_RATE): Float32Array {
  if (sourceRate === targetRate) return input;
  const ratio = targetRate / sourceRate;
  const length = Math.max(1, Math.floor(input.length * ratio));
  const output = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i / ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = input[index] ?? 0;
    const b = input[index + 1] ?? a;
    output[i] = a + (b - a) * fraction;
  }
  return output;
}

export function cuesFromChunks(chunks: ChunkLike[], durationSec: number): Cue[] {
  const cues: Cue[] = [];
  for (const chunk of chunks) {
    const text = chunk.text.replace(/\s+/g, ' ').trim();
    if (text.length === 0) continue;
    const previousEnd = cues.length > 0 ? cues[cues.length - 1].end : 0;
    const start = chunk.timestamp?.[0] ?? previousEnd;
    const end = chunk.timestamp?.[1] ?? Math.min(durationSec, start + 2.4);
    cues.push({ start: Math.max(0, start), end: Math.max(start + 0.2, Math.min(durationSec, end)), text });
  }
  return cues;
}

export function audioForWhisper(mix: MixResult): Float32Array {
  return resample(downmix(mix.channels), mix.sampleRate, WHISPER_RATE);
}

export async function transcribe(mix: MixResult, onProgress: (progress: CaptionProgress) => void): Promise<Cue[]> {
  const audio = audioForWhisper(mix);
  const worker = new Worker(new URL('./caption-worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Cue[]>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data as
        | { type: 'progress'; progress: CaptionProgress }
        | { type: 'done'; chunks: ChunkLike[] }
        | { type: 'error'; message: string };
      if (message.type === 'progress') {
        onProgress(message.progress);
        return;
      }
      if (message.type === 'done') {
        worker.terminate();
        const cues = cuesFromChunks(message.chunks, mix.durationSec);
        onProgress({ stage: 'done', progress: 1, detail: `${cues.length} cues` });
        resolve(cues);
        return;
      }
      worker.terminate();
      reject(new Error(message.message));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'caption worker failed'));
    };
    const copy = audio.slice();
    worker.postMessage({ type: 'start', audio: copy, sampleRate: WHISPER_RATE }, [copy.buffer]);
  });
}
