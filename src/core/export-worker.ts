import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export interface WorkerConfig {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  codec: 'avc' | 'av1' | 'vp9';
  codecString: string;
  audio: { sampleRate: number; channels: number; bitrate: number; codec: 'aac' | 'opus'; codecString: string } | null;
}

type StartMessage = { type: 'start'; config: WorkerConfig };
type FrameMessage = { type: 'frame'; bitmap: ImageBitmap; timestampUs: number; durationUs: number; keyFrame: boolean };
type AudioMessage = { type: 'audio'; channels: Float32Array[]; sampleRate: number };
type EndMessage = { type: 'end' };

type Incoming = StartMessage | FrameMessage | AudioMessage | EndMessage;

let muxer: Muxer<ArrayBufferTarget> | null = null;
let target: ArrayBufferTarget | null = null;
let videoEncoder: VideoEncoder | null = null;
let audioEncoder: AudioEncoder | null = null;
let config: WorkerConfig | null = null;
let videoChunks = 0;
let audioChunks = 0;
let encodedFrames = 0;
let encodeMs = 0;

function post(message: unknown, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(message, transfer);
}

function initVideo(cfg: WorkerConfig): void {
  config = cfg;
  target = new ArrayBufferTarget();
  muxer = new Muxer({
    target,
    video: { codec: cfg.codec, width: cfg.width, height: cfg.height, frameRate: cfg.fps },
    ...(cfg.audio
      ? { audio: { codec: cfg.audio.codec, numberOfChannels: cfg.audio.channels, sampleRate: cfg.audio.sampleRate } }
      : {}),
    fastStart: 'in-memory',
  });
  videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      videoChunks += 1;
      muxer?.addVideoChunk(chunk, meta);
    },
    error: (error) => post({ type: 'error', message: String(error) }),
  });
  videoEncoder.configure({
    codec: cfg.codecString,
    width: cfg.width,
    height: cfg.height,
    bitrate: cfg.bitrate,
    framerate: cfg.fps,
    latencyMode: 'quality',
    ...(cfg.codec === 'avc' ? { avc: { format: 'avc' as const } } : {}),
  });
  if (cfg.audio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        audioChunks += 1;
        muxer?.addAudioChunk(chunk, meta);
      },
      error: (error) => post({ type: 'error', message: String(error) }),
    });
    try {
      audioEncoder.configure({
        codec: cfg.audio.codecString,
        sampleRate: cfg.audio.sampleRate,
        numberOfChannels: cfg.audio.channels,
        bitrate: cfg.audio.bitrate,
      });
    } catch (error) {
      post({ type: 'audio-unsupported', message: String(error) });
      audioEncoder = null;
    }
  }
}

function encodeAudio(channels: Float32Array[], sampleRate: number): void {
  if (!audioEncoder) return;
  const channelCount = channels.length;
  const frames = channels[0].length;
  const block = 1024;
  for (let offset = 0; offset < frames; offset += block) {
    const count = Math.min(block, frames - offset);
    const interleaved = new Float32Array(count * channelCount);
    for (let channel = 0; channel < channelCount; channel += 1) {
      const source = channels[channel];
      for (let i = 0; i < count; i += 1) {
        interleaved[i * channelCount + channel] = source[offset + i];
      }
    }
    const data = new AudioData({
      format: 'f32',
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: channelCount,
      timestamp: Math.round((offset / sampleRate) * 1e6),
      data: interleaved,
    });
    audioEncoder.encode(data);
    data.close();
  }
}

self.onmessage = async (event: MessageEvent<Incoming>): Promise<void> => {
  const message = event.data;
  if (message.type === 'start') {
    initVideo(message.config);
    post({ type: 'ready' });
    return;
  }
  if (message.type === 'audio') {
    encodeAudio(message.channels, message.sampleRate);
    return;
  }
  if (message.type === 'frame') {
    if (!videoEncoder) return;
    const started = performance.now();
    const frame = new VideoFrame(message.bitmap, {
      timestamp: message.timestampUs,
      duration: message.durationUs,
    });
    videoEncoder.encode(frame, { keyFrame: message.keyFrame });
    frame.close();
    message.bitmap.close();
    encodedFrames += 1;
    encodeMs += performance.now() - started;
    post({ type: 'encoded', count: encodedFrames });
    return;
  }
  if (message.type === 'end') {
    try {
      if (videoEncoder) await videoEncoder.flush();
      if (audioEncoder) await audioEncoder.flush();
      muxer?.finalize();
      const buffer = target?.buffer ?? new ArrayBuffer(0);
      post(
        {
          type: 'done',
          buffer,
          stats: { videoChunks, audioChunks, encodedFrames, encodeMs, codec: config?.codecString ?? '' },
        },
        [buffer],
      );
    } catch (error) {
      post({ type: 'error', message: String(error) });
    }
  }
};
