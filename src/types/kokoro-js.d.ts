declare module 'kokoro-js' {
  export interface KokoroRawAudio {
    audio: Float32Array;
    sampling_rate: number;
  }

  export class KokoroTTS {
    static from_pretrained(
      modelId: string,
      options?: {
        dtype?: 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';
        device?: 'wasm' | 'webgpu' | 'cpu' | null;
        progress_callback?: (info: unknown) => void;
      }
    ): Promise<KokoroTTS>;

    generate(
      text: string,
      options?: {
        voice?: string;
        speed?: number;
      }
    ): Promise<KokoroRawAudio>;
  }

  export const env: {
    wasmPaths: string | Record<string, string>;
  };
}
