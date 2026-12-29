import { BroadcastSegment, CatchUpPlayerSnapshot, StoryCluster } from '../types';
import {
  buildOneHourBroadcastQueue,
  fnv1aHash,
  isValidWavHeader,
  TARGET_CATCHUP_SECONDS,
} from '../lib/broadcastScript';

const WAV_CACHE_NAME = 'aggronews-tts-wav-v1';
const VOICE_ID = 'af_heart';

interface SynthesizedChunk {
  segment: BroadcastSegment;
  blob: Blob;
  durationSec: number;
  startSec: number;
}

class NewsAudioPlayerController {
  private worker: Worker | null = null;
  private workerReadyPromise: Promise<void> | null = null;
  private pendingSynth = new Map<
    string,
    {
      resolve: (res: { wavBuffer: ArrayBuffer; durationSec: number; wallTimeMs: number }) => void;
      reject: (err: Error) => void;
    }
  >();

  private audioEl: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;

  private queue: BroadcastSegment[] = [];
  private readyChunks: SynthesizedChunk[] = [];
  private playingIndex = 0;
  private wantPlaying = false;
  private synthLoopActive = false;
  private listeners = new Set<(snap: CatchUpPlayerSnapshot) => void>();

  private snapshot: CatchUpPlayerSnapshot = {
    status: 'idle',
    modelLoadPct: 0,
    targetSeconds: TARGET_CATCHUP_SECONDS,
    generatedSeconds: 0,
    playedSeconds: 0,
    realTimeFactor: 0,
    audioSecPerMin: 0,
    etaSecondsToFullHour: null,
    chunksGenerated: 0,
    chunksTotal: 0,
    isGeneratingBackground: false,
    currentStoryId: null,
    currentStoryHeadline: null,
  };

  subscribe(listener: (snap: CatchUpPlayerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): CatchUpPlayerSnapshot {
    return this.snapshot;
  }

  private emit(patch: Partial<CatchUpPlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      try {
        fn(this.snapshot);
      } catch {}
    }
  }

  private primeAudioElement(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = 'auto';

      this.audioEl.ontimeupdate = () => {
        const chunk = this.readyChunks[this.playingIndex];
        if (!chunk || !this.audioEl) return;
        const played = Math.min(this.snapshot.generatedSeconds, chunk.startSec + this.audioEl.currentTime);
        this.emit({ playedSeconds: Number(played.toFixed(1)) });
      };

      this.audioEl.onended = () => {
        this.playingIndex++;
        if (this.wantPlaying) {
          this.playCurrentOrBuffer();
        }
      };

      this.audioEl.onerror = () => {
        this.playingIndex++;
        if (this.wantPlaying) {
          this.playCurrentOrBuffer();
        }
      };
    }
    return this.audioEl;
  }

  private ensureWorker(): Promise<void> {
    if (this.workerReadyPromise) return this.workerReadyPromise;

    this.workerReadyPromise = new Promise<void>((resolve, reject) => {
      const baseUrl = (import.meta as any).env?.BASE_URL || './';
      const resolvedBase = new URL(baseUrl, window.location.href).href;

      const worker = new Worker(new URL('../workers/tts.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;

      worker.onmessage = (event: MessageEvent) => {
        const msg = event.data;
        if (msg.type === 'model-progress') {
          const pct = msg.totalBytes > 0 ? Math.min(99, Math.round((msg.loadedBytes / msg.totalBytes) * 100)) : 0;
          this.emit({ modelLoadPct: pct, status: this.snapshot.status === 'idle' ? 'loading-model' : this.snapshot.status });
        } else if (msg.type === 'ready') {
          this.emit({ modelLoadPct: 100 });
          resolve();
        } else if (msg.type === 'error') {
          this.workerReadyPromise = null;
          this.emit({
            status: 'error',
            errorMessage: msg.message || 'Could not load bundled voice model.',
          });
          reject(new Error(msg.message));
        } else if (msg.type === 'synthesized') {
          const p = this.pendingSynth.get(msg.id);
          if (p) {
            this.pendingSynth.delete(msg.id);
            p.resolve({
              wavBuffer: msg.wavBuffer,
              durationSec: msg.durationSec,
              wallTimeMs: msg.wallTimeMs,
            });
          }
        } else if (msg.type === 'synth-error') {
          const p = this.pendingSynth.get(msg.id);
          if (p) {
            this.pendingSynth.delete(msg.id);
            p.reject(new Error(msg.message));
          }
        }
      };

      worker.onerror = (err) => {
        this.workerReadyPromise = null;
        this.emit({
          status: 'error',
          errorMessage: err.message || 'TTS Worker error.',
        });
        reject(new Error(err.message || 'TTS Worker error.'));
      };

      worker.postMessage({ type: 'init', baseUrl: resolvedBase });
    });

    return this.workerReadyPromise;
  }

  private cacheKeyForText(text: string): string {
    return `${new URL((import.meta as any).env?.BASE_URL || './', window.location.href).href}__tts_cache__/${VOICE_ID}_${fnv1aHash(text)}.wav`;
  }

  private async readCachedWav(text: string): Promise<ArrayBuffer | null> {
    if (typeof caches === 'undefined') return null;
    try {
      const cache = await caches.open(WAV_CACHE_NAME);
      const match = await cache.match(this.cacheKeyForText(text));
      if (!match) return null;
      const buf = await match.arrayBuffer();
      if (!isValidWavHeader(new Uint8Array(buf))) return null;
      return buf;
    } catch {
      return null;
    }
  }

  private async writeCachedWav(text: string, buf: ArrayBuffer): Promise<void> {
    if (typeof caches === 'undefined') return;
    try {
      const cache = await caches.open(WAV_CACHE_NAME);
      await cache.put(
        this.cacheKeyForText(text),
        new Response(buf.slice(0), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        })
      );
    } catch {}
  }

  private parseWavDurationSec(buf: ArrayBuffer): number {
    if (buf.byteLength <= 44) return 0;
    const view = new DataView(buf);
    const byteRate = view.getUint32(28, true);
    const dataSize = Math.max(0, buf.byteLength - 44);
    return byteRate > 0 ? dataSize / byteRate : 0;
  }

  private synthesizeOne(segment: BroadcastSegment): Promise<{
    wavBuffer: ArrayBuffer;
    durationSec: number;
    wallTimeMs: number;
  }> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('TTS worker not initialized'));
        return;
      }
      this.pendingSynth.set(segment.id, { resolve, reject });
      this.worker.postMessage({
        type: 'synthesize',
        id: segment.id,
        text: segment.text,
        voice: VOICE_ID,
        speed: 1.0,
      });
    });
  }

  private async runBackgroundSynthesis(): Promise<void> {
    if (this.synthLoopActive) return;
    this.synthLoopActive = true;
    this.emit({ isGeneratingBackground: true });

    try {
      await this.ensureWorker();
      let startCursor = this.readyChunks.reduce((acc, c) => acc + c.durationSec, 0);

      for (let i = this.readyChunks.length; i < this.queue.length; i++) {
        if (startCursor >= TARGET_CATCHUP_SECONDS) break;
        const segment = this.queue[i];

        let wavBuffer: ArrayBuffer;
        let durationSec: number;
        let wallTimeMs: number | null = null;

        const cached = await this.readCachedWav(segment.text);
        if (cached) {
          wavBuffer = cached;
          durationSec = this.parseWavDurationSec(cached);
        } else {
          const result = await this.synthesizeOne(segment);
          wavBuffer = result.wavBuffer;
          durationSec = result.durationSec;
          wallTimeMs = result.wallTimeMs;
          void this.writeCachedWav(segment.text, wavBuffer);
        }

        const chunk: SynthesizedChunk = {
          segment,
          blob: new Blob([wavBuffer], { type: 'audio/wav' }),
          durationSec,
          startSec: startCursor,
        };
        this.readyChunks.push(chunk);
        startCursor += durationSec;

        let rtf = this.snapshot.realTimeFactor;
        if (wallTimeMs !== null && wallTimeMs > 0) {
          const instantRtf = durationSec / (wallTimeMs / 1000);
          rtf = rtf > 0 ? 0.65 * rtf + 0.35 * instantRtf : instantRtf;
        }
        const remainingSec = Math.max(0, TARGET_CATCHUP_SECONDS - startCursor);
        const eta = rtf > 0.01 ? Math.round(remainingSec / rtf) : null;

        this.emit({
          generatedSeconds: Number(startCursor.toFixed(1)),
          chunksGenerated: this.readyChunks.length,
          realTimeFactor: Number(rtf.toFixed(2)),
          audioSecPerMin: Math.round(rtf * 60),
          etaSecondsToFullHour: startCursor >= TARGET_CATCHUP_SECONDS ? 0 : eta,
        });

        // Auto-start playback as soon as the next awaited chunk lands
        if (this.wantPlaying && (this.snapshot.status === 'loading-model' || this.snapshot.status === 'buffering' || this.snapshot.status === 'generating')) {
          if (this.playingIndex < this.readyChunks.length) {
            this.playCurrentOrBuffer();
          }
        }
      }
    } catch (err: any) {
      this.emit({
        status: 'error',
        errorMessage: err?.message || 'ONNX synthesis interrupted.',
      });
    } finally {
      this.synthLoopActive = false;
      this.emit({ isGeneratingBackground: false });
    }
  }

  private playCurrentOrBuffer(): void {
    const chunk = this.readyChunks[this.playingIndex];
    if (!chunk) {
      if (this.synthLoopActive) {
        this.emit({ status: 'buffering' });
      } else {
        this.wantPlaying = false;
        this.emit({ status: 'paused', currentStoryHeadline: '1-hour catch-up complete' });
      }
      return;
    }

    const audio = this.primeAudioElement();
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    const objUrl = URL.createObjectURL(chunk.blob);
    this.activeObjectUrl = objUrl;
    audio.src = objUrl;
    audio.preservesPitch = true;

    this.emit({
      status: 'playing',
      currentStoryId: chunk.segment.clusterId,
      currentStoryHeadline: chunk.segment.storyHeadline,
      playedSeconds: Number(chunk.startSec.toFixed(1)),
    });

    audio.play().catch(() => {
      // Autoplay might be deferred if tab loses gesture; remain ready to resume
      this.wantPlaying = false;
      this.emit({ status: 'paused' });
    });
  }

  async togglePlayPause(clusters: StoryCluster[]): Promise<void> {
    this.primeAudioElement();

    if (this.snapshot.status === 'playing') {
      // Pause playback immediately; background synthesis continues toward 60:00
      this.wantPlaying = false;
      this.audioEl?.pause();
      this.emit({ status: 'paused' });
      return;
    }

    if (this.snapshot.status === 'loading-model' || this.snapshot.status === 'buffering' || this.snapshot.status === 'generating') {
      this.wantPlaying = false;
      this.emit({ status: 'paused' });
      return;
    }

    if (this.snapshot.status === 'paused' && this.readyChunks.length > 0) {
      this.wantPlaying = true;
      const chunk = this.readyChunks[this.playingIndex];
      if (chunk && this.audioEl && this.audioEl.src && !this.audioEl.ended) {
        this.emit({ status: 'playing' });
        await this.audioEl.play().catch(() => {});
      } else {
        this.playCurrentOrBuffer();
      }
      if (!this.synthLoopActive && this.snapshot.generatedSeconds < TARGET_CATCHUP_SECONDS) {
        void this.runBackgroundSynthesis();
      }
      return;
    }

    // Fresh start from idle / error
    this.queue = buildOneHourBroadcastQueue(clusters, TARGET_CATCHUP_SECONDS);
    if (this.queue.length === 0) {
      this.emit({ status: 'error', errorMessage: 'No stories loaded yet to broadcast.' });
      return;
    }

    this.readyChunks = [];
    this.playingIndex = 0;
    this.wantPlaying = true;
    this.emit({
      status: 'loading-model',
      modelLoadPct: this.worker ? 100 : 0,
      generatedSeconds: 0,
      playedSeconds: 0,
      chunksGenerated: 0,
      chunksTotal: this.queue.length,
      errorMessage: undefined,
      currentStoryId: this.queue[0].clusterId,
      currentStoryHeadline: this.queue[0].storyHeadline,
    });

    void this.runBackgroundSynthesis();
  }

  seekToRatio(ratio: number): void {
    const clamped = Math.max(0, Math.min(1, ratio));
    const targetSec = clamped * TARGET_CATCHUP_SECONDS;
    if (this.readyChunks.length === 0) return;

    let targetIdx = this.readyChunks.findIndex(
      c => targetSec >= c.startSec && targetSec < c.startSec + c.durationSec
    );
    if (targetIdx === -1) {
      targetIdx = this.readyChunks.length - 1;
    }
    this.playingIndex = targetIdx;
    const chunk = this.readyChunks[targetIdx];
    const audio = this.primeAudioElement();
    if (this.activeObjectUrl) URL.revokeObjectURL(this.activeObjectUrl);
    this.activeObjectUrl = URL.createObjectURL(chunk.blob);
    audio.src = this.activeObjectUrl;
    audio.currentTime = Math.max(0, Math.min(chunk.durationSec - 0.1, targetSec - chunk.startSec));
    this.emit({
      playedSeconds: Number((chunk.startSec + audio.currentTime).toFixed(1)),
      currentStoryId: chunk.segment.clusterId,
      currentStoryHeadline: chunk.segment.storyHeadline,
    });
    if (this.wantPlaying) {
      void audio.play().catch(() => {});
    }
  }

  purgeAndReset(): boolean {
    const hadSession =
      this.worker !== null ||
      this.audioEl !== null ||
      this.readyChunks.length > 0 ||
      this.queue.length > 0;

    this.wantPlaying = false;
    this.synthLoopActive = false;

    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.removeAttribute('src');
        this.audioEl.load();
      } catch {}
    }

    if (this.activeObjectUrl) {
      try {
        URL.revokeObjectURL(this.activeObjectUrl);
      } catch {}
      this.activeObjectUrl = null;
    }

    for (const p of this.pendingSynth.values()) {
      try {
        p.reject(new Error('Session purged'));
      } catch {}
    }
    this.pendingSynth.clear();

    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    this.workerReadyPromise = null;

    this.queue = [];
    this.readyChunks = [];
    this.playingIndex = 0;

    this.emit({
      status: 'idle',
      modelLoadPct: 0,
      targetSeconds: TARGET_CATCHUP_SECONDS,
      generatedSeconds: 0,
      playedSeconds: 0,
      realTimeFactor: 0,
      audioSecPerMin: 0,
      etaSecondsToFullHour: null,
      chunksGenerated: 0,
      chunksTotal: 0,
      isGeneratingBackground: false,
      currentStoryId: null,
      currentStoryHeadline: null,
      errorMessage: undefined,
    });

    return hadSession;
  }
}

export const newsAudioPlayer = new NewsAudioPlayerController();
