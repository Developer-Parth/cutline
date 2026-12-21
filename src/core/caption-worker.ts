type ChunkLike = { text: string; timestamp?: [number | null, number | null] };

interface TransformersModule {
  env: { allowLocalModels: boolean };
  pipeline: (
    task: string,
    model: string,
    options: Record<string, unknown>,
  ) => Promise<(audio: Float32Array, options: Record<string, unknown>) => Promise<{ text?: string; chunks?: ChunkLike[] }>>;
}

const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
const MODEL = 'Xenova/whisper-tiny.en';

type Incoming = { type: 'start'; audio: Float32Array };

function post(message: unknown): void {
  (self as unknown as Worker).postMessage(message);
}

self.onmessage = async (event: MessageEvent<Incoming>): Promise<void> => {
  const message = event.data;
  if (message.type !== 'start') return;
  try {
    post({ type: 'progress', progress: { stage: 'model', detail: 'loading runtime', progress: 0 } });
    const mod = (await import(/* @vite-ignore */ CDN)) as TransformersModule;
    mod.env.allowLocalModels = false;
    const transcriber = await mod.pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8',
      progress_callback: (info: { status?: string; file?: string; progress?: number }) => {
        post({
          type: 'progress',
          progress: {
            stage: 'model',
            detail: info.file ?? info.status ?? 'weights',
            progress: typeof info.progress === 'number' ? info.progress / 100 : undefined,
          },
        });
      },
    });
    post({ type: 'progress', progress: { stage: 'transcribe', detail: 'transcribing', progress: 0.05 } });
    const output = await transcriber(message.audio, {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
      language: 'en',
      task: 'transcribe',
    });
    const chunks: ChunkLike[] = output.chunks ?? (output.text ? [{ text: output.text }] : []);
    post({ type: 'done', chunks });
  } catch (error) {
    post({ type: 'error', message: String(error) });
  }
};
