import { KokoroTTS, env } from 'kokoro-js';
import { encodeFloat32ToWav } from '../lib/broadcastScript';

const MODEL_CACHE_NAME = 'aggronews-kokoro-model-v1';
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

interface ShardManifest {
  totalBytes: number;
  shards: { file: string; bytes: number }[];
  voice: string;
  sampleRate: number;
}

const originalFetch = self.fetch.bind(self);
let appBaseUrl = '/';
let ttsInstance: KokoroTTS | null = null;
let loadPromise: Promise<KokoroTTS> | null = null;
let manifestPromise: Promise<ShardManifest> | null = null;
let fetchPatched = false;

function ensureTrailingSlash(u: string): string {
  return u.endsWith('/') ? u : `${u}/`;
}

async function getManifest(): Promise<ShardManifest> {
  if (!manifestPromise) {
    manifestPromise = originalFetch(`${appBaseUrl}models/kokoro/manifest.json`).then(async res => {
      if (!res.ok) throw new Error(`Failed to load Kokoro manifest: HTTP ${res.status}`);
      return (await res.json()) as ShardManifest;
    });
  }
  return manifestPromise;
}

async function loadAssembledOnnxModel(): Promise<Uint8Array> {
  const cacheUrl = `${appBaseUrl}models/kokoro/onnx/model_quantized.onnx`;

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(cacheUrl);
      if (cached) {
        const buf = new Uint8Array(await cached.arrayBuffer());
        self.postMessage({ type: 'model-progress', loadedBytes: buf.byteLength, totalBytes: buf.byteLength });
        return buf;
      }
    }
  } catch {}

  const manifest = await getManifest();
  const assembled = new Uint8Array(manifest.totalBytes);
  let offset = 0;

  for (const shard of manifest.shards) {
    const shardUrl = `${appBaseUrl}models/kokoro/onnx/${shard.file}`;
    const res = await originalFetch(shardUrl);
    if (!res.ok) {
      throw new Error(`Failed to load model shard ${shard.file}: HTTP ${res.status}`);
    }
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          assembled.set(value, offset);
          offset += value.byteLength;
          self.postMessage({
            type: 'model-progress',
            loadedBytes: offset,
            totalBytes: manifest.totalBytes,
          });
        }
      }
    } else {
      const chunk = new Uint8Array(await res.arrayBuffer());
      assembled.set(chunk, offset);
      offset += chunk.byteLength;
      self.postMessage({
        type: 'model-progress',
        loadedBytes: offset,
        totalBytes: manifest.totalBytes,
      });
    }
  }

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(MODEL_CACHE_NAME);
      await cache.put(
        cacheUrl,
        new Response(assembled, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(assembled.byteLength),
          },
        })
      );
    }
  } catch {}

  return assembled;
}

function patchWorkerFetch(): void {
  if (fetchPatched) return;
  fetchPatched = true;

  self.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    // Intercept all HuggingFace model/voice requests and serve strictly from bundled local files
    if (rawUrl.includes('Kokoro-82M-v1.0-ONNX')) {
      const isHead = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase() === 'HEAD';

      if (rawUrl.endsWith('onnx/model_quantized.onnx')) {
        if (isHead) {
          const manifest = await getManifest();
          return new Response(null, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(manifest.totalBytes),
            },
          });
        }
        const bytes = await loadAssembledOnnxModel();
        return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(bytes.byteLength),
          },
        });
      }

      const voiceMatch = rawUrl.match(/\/voices\/([a-z0-9_]+\.bin)/i);
      if (voiceMatch) {
        return originalFetch(`${appBaseUrl}models/kokoro/voices/${voiceMatch[1]}`, init);
      }

      for (const fname of ['config.json', 'tokenizer.json', 'tokenizer_config.json']) {
        if (rawUrl.endsWith(`/${fname}`)) {
          return originalFetch(`${appBaseUrl}models/kokoro/${fname}`, init);
        }
      }
    }

    return originalFetch(input, init);
  };
}

async function ensureModelLoaded(): Promise<KokoroTTS> {
  if (ttsInstance) return ttsInstance;
  if (!loadPromise) {
    loadPromise = (async () => {
      patchWorkerFetch();
      env.wasmPaths = `${appBaseUrl}ort-wasm/`;
      const model = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: 'q8',
        device: 'wasm',
      });
      ttsInstance = model;
      return model;
    })();
  }
  return loadPromise;
}

self.onmessage = async (
  event: MessageEvent<
    | { type: 'init'; baseUrl: string }
    | { type: 'synthesize'; id: string; text: string; voice?: string; speed?: number }
  >
) => {
  const msg = event.data;
  if (msg.type === 'init') {
    appBaseUrl = ensureTrailingSlash(new URL(msg.baseUrl, self.location.origin).href);
    try {
      await ensureModelLoaded();
      self.postMessage({ type: 'ready' });
    } catch (err: any) {
      loadPromise = null;
      self.postMessage({
        type: 'error',
        message: err?.message || 'Failed to initialize bundled Kokoro-82M ONNX engine',
      });
    }
    return;
  }

  if (msg.type === 'synthesize') {
    try {
      const model = await ensureModelLoaded();
      const t0 = performance.now();
      const result = await model.generate(msg.text, {
        voice: msg.voice || 'af_heart',
        speed: msg.speed ?? 1.0,
      });
      const wallTimeMs = Math.max(1, performance.now() - t0);
      const sampleRate = result.sampling_rate || 24000;
      const wavBuffer = encodeFloat32ToWav(result.audio, sampleRate);
      const durationSec = result.audio.length / sampleRate;

      (self as unknown as DedicatedWorkerGlobalScope).postMessage(
        {
          type: 'synthesized',
          id: msg.id,
          wavBuffer,
          durationSec,
          wallTimeMs,
        },
        [wavBuffer]
      );
    } catch (err: any) {
      self.postMessage({
        type: 'synth-error',
        id: msg.id,
        message: err?.message || 'Speech synthesis failed',
      });
    }
  }
};
