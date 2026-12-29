import { joinRoom, scale, type MessageAction, type Room } from 'trystero';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  EnrichedArticle,
  LocalVoteSignalRecord,
  P2PMeshStatus,
  P2PRelayConfig,
  P2PVoteDelta,
  StoryCluster,
  VoteTally,
  VoteValue,
} from '../types';
import {
  buildArticleVoteSignal,
  buildStoryVoteSignal,
  getArticleVoteKey,
} from '../lib/personalBiasAlgo';
import { fnv1aHash } from '../lib/broadcastScript';
import {
  ephemeralIdbDel,
  ephemeralIdbGet,
  ephemeralIdbSet,
  getPurgeEpoch,
} from '../lib/ephemeralIdb';
import {
  PQ_CIPHER_SUITE,
  aesGcmDecrypt,
  aesGcmEncrypt,
  base64ToBytes,
  bytesToBase64,
  createXWingSessionKeypair,
  decapsulateXWingPeerKey,
  encapsulateXWingPeerKey,
  generatePqMasterSeed,
  signPqVoteDelta,
  verifyPqVoteDelta,
  zeroizeBytes,
} from '../lib/pqCrypto';
import { nostrRelayPool, saveRelayConfig } from './nostrRelayPool';

const SALT_KEY = 'aggronews:anon_voter_salt_v1';
const PQ_SEED_KEY = 'aggronews:pq_master_seed_v1';
const MY_VOTES_KEY = 'aggronews:my_votes_v1';
const CRDT_KEY = 'aggronews:p2p_vote_crdt_v1';
const PQ_VAULT_KEY = 'aggronews:pq_crdt_vault_v1';
const BC_NAME = 'aggronews:p2p-votes-v1';
const TRYSTERO_APP_ID = 'nothm.github.io/AggroNews';
const TRYSTERO_ROOM_ID = 'anon-votes-pq-v2';
const MAX_CRDT_RECORDS = 600;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VAULT_AAD = utf8ToBytes('aggronews-crdt-vault-v1');
const XWING_DELTA_AAD = utf8ToBytes('aggronews-xwing-delta-v1');
const XWING_SYNC_AAD = utf8ToBytes('aggronews-xwing-sync-v1');

type BroadcastEnvelope =
  | { kind: 'delta'; delta: P2PVoteDelta }
  | { kind: 'sync-request' }
  | { kind: 'sync-batch'; deltas: P2PVoteDelta[] }
  | { kind: 'purge-all' };

type KemFrame =
  | { kind: 'hello'; pubKeyB64: string }
  | { kind: 'ack'; cipherTextB64: string }
  | { kind: 'ready' };

type EncryptedFrame = { ct: string };

const memoryFallback = new Map<string, string>();

function safeGet(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {}
  return memoryFallback.get(key) ?? null;
}

function safeSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {}
  memoryFallback.set(key, value);
}

function safeRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
  memoryFallback.delete(key);
}

function generateRandomHex(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

function deriveVaultKey(masterSeed: Uint8Array): Uint8Array {
  return sha3_256(concatBytes(utf8ToBytes('aggronews-pq-vault-key-v1:'), masterSeed));
}

export async function deriveUnlinkableVoterToken(
  deviceSalt: string,
  targetKey: string
): Promise<string> {
  const material = `aggronews-v1:${deviceSalt}:${targetKey}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const bytes = new TextEncoder().encode(material);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 24);
    }
  } catch {}
  // Deterministic 24-hex fallback using salted multi-round FNV-1a
  const h1 = fnv1aHash(material).padStart(8, '0');
  const h2 = fnv1aHash(`r2:${material}`).padStart(8, '0');
  const h3 = fnv1aHash(`r3:${material}`).padStart(8, '0');
  return `${h1}${h2}${h3}`.slice(0, 24);
}

export function isValidVoteDelta(d: unknown): d is P2PVoteDelta {
  if (!d || typeof d !== 'object') return false;
  const obj = d as Record<string, unknown>;
  if (typeof obj.targetKey !== 'string' || !/^[a-z0-9:_-]{4,72}$/i.test(obj.targetKey)) {
    return false;
  }
  if (typeof obj.voterToken !== 'string' || !/^[0-9a-f]{16,32}$/.test(obj.voterToken)) {
    return false;
  }
  if (obj.vote !== 1 && obj.vote !== -1 && obj.vote !== 0) {
    return false;
  }
  if (typeof obj.seq !== 'number' || !Number.isInteger(obj.seq) || obj.seq < 1 || obj.seq > 100000) {
    return false;
  }
  if (typeof obj.tsBucket !== 'number' || !Number.isFinite(obj.tsBucket)) {
    return false;
  }
  const now = Date.now();
  if (obj.tsBucket < now - TTL_MS - 300_000 || obj.tsBucket > now + 300_000) {
    return false;
  }
  if (obj.pqAlg !== undefined || obj.pqPubKey !== undefined || obj.pqSig !== undefined) {
    if (obj.pqAlg !== 'ML-DSA-65') return false;
    if (typeof obj.pqPubKey !== 'string' || obj.pqPubKey.length < 1000 || obj.pqPubKey.length > 4000) {
      return false;
    }
    if (typeof obj.pqSig !== 'string' || obj.pqSig.length < 2000 || obj.pqSig.length > 6000) {
      return false;
    }
  }
  return true;
}

class P2PVotesService {
  private hydrated = false;
  private deviceSalt: string | null = null;
  private masterSeedBytes: Uint8Array | null = null;
  private myVotes = new Map<string, LocalVoteSignalRecord>();
  private mySeqs = new Map<string, number>();
  private crdtMap = new Map<string, Map<string, P2PVoteDelta>>();

  private targetListeners = new Map<string, Set<(tally: VoteTally) => void>>();
  private globalListeners = new Set<() => void>();

  private channel: BroadcastChannel | null = null;
  private storageListenerAttached = false;
  private room: Room | null = null;
  private kemAction: MessageAction<KemFrame> | null = null;
  private deltaAction: MessageAction<EncryptedFrame> | null = null;
  private syncAction: MessageAction<EncryptedFrame> | null = null;
  private xwingKeypair: ReturnType<typeof createXWingSessionKeypair> | null = null;
  private peerTunnelKeys = new Map<string, Uint8Array>();
  private meshStarted = false;
  private connectedPeers = 0;

  private ensureHydrated(): void {
    if (this.hydrated) return;
    this.hydrated = true;

    const rawMyVotes = safeGet(MY_VOTES_KEY);
    if (rawMyVotes) {
      try {
        const parsed = JSON.parse(rawMyVotes) as LocalVoteSignalRecord[];
        if (Array.isArray(parsed)) {
          for (const rec of parsed) {
            if (rec && typeof rec.targetKey === 'string' && (rec.vote === 1 || rec.vote === -1)) {
              this.myVotes.set(rec.targetKey, rec);
              this.mySeqs.set(rec.targetKey, Math.max(1, rec.seq || 1));
            }
          }
        }
      } catch {}
    }

    // Hydrate any legacy v4 CRDT records if valid (PQ-bearing records strictly verified)
    const rawCrdt = safeGet(CRDT_KEY);
    if (rawCrdt) {
      try {
        const parsed = JSON.parse(rawCrdt) as P2PVoteDelta[];
        if (Array.isArray(parsed)) {
          for (const d of parsed) {
            if (this.isAcceptableDelta(d, false)) {
              this.mergeDeltaIntoMap(d);
            }
          }
        }
      } catch {}
    }

    this.pruneCrdt();

    if (typeof window !== 'undefined') {
      void this.hydrateVaultAsync();
      this.setupLocalTransports();
      this.startNostrRelays();
      this.startWebRtcMeshLazy();
    }
  }

  private getExistingSeed(): Uint8Array | null {
    if (this.masterSeedBytes) return this.masterSeedBytes;
    const raw = safeGet(PQ_SEED_KEY);
    if (!raw) return null;
    try {
      const decoded = base64ToBytes(raw);
      if (decoded.byteLength === 32) {
        this.masterSeedBytes = decoded;
        return decoded;
      }
      zeroizeBytes(decoded);
    } catch {}
    return null;
  }

  private getOrCreateMasterSeed(): Uint8Array {
    const existing = this.getExistingSeed();
    if (existing) return existing;
    const created = generatePqMasterSeed();
    this.masterSeedBytes = created;
    safeSet(PQ_SEED_KEY, bytesToBase64(created));
    return created;
  }

  private getOrCreateSalt(): string {
    if (this.deviceSalt) return this.deviceSalt;
    const stored = safeGet(SALT_KEY);
    if (stored && /^[0-9a-f]{32,128}$/.test(stored)) {
      this.deviceSalt = stored;
      return stored;
    }
    const created = generateRandomHex(32);
    this.deviceSalt = created;
    safeSet(SALT_KEY, created);
    return created;
  }

  private isAcceptableDelta(delta: unknown, requirePq: boolean): delta is P2PVoteDelta {
    if (!isValidVoteDelta(delta)) return false;
    const hasPq = Boolean(delta.pqAlg || delta.pqPubKey || delta.pqSig);
    if (requirePq && !hasPq) return false;
    if (hasPq && !verifyPqVoteDelta(delta)) return false;
    return true;
  }

  private async hydrateVaultAsync(): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    const startEpoch = getPurgeEpoch();
    const seed = this.getExistingSeed();
    if (!seed) return;
    try {
      const cipherB64 = await ephemeralIdbGet<string>(PQ_VAULT_KEY);
      if (!cipherB64 || getPurgeEpoch() !== startEpoch) return;
      const vaultKey = deriveVaultKey(seed);
      const plain = await aesGcmDecrypt(vaultKey, cipherB64, VAULT_AAD);
      zeroizeBytes(vaultKey);
      if (!plain || getPurgeEpoch() !== startEpoch) return;
      const text = new TextDecoder().decode(plain);
      zeroizeBytes(plain);
      const parsed = JSON.parse(text) as P2PVoteDelta[];
      if (!Array.isArray(parsed)) return;

      const touched = new Set<string>();
      for (const d of parsed.slice(0, MAX_CRDT_RECORDS)) {
        if (this.isAcceptableDelta(d, false) && this.mergeDeltaIntoMap(d)) {
          touched.add(d.targetKey);
        }
      }
      if (touched.size > 0 && getPurgeEpoch() === startEpoch) {
        this.pruneCrdt();
        for (const tk of touched) this.notifyTarget(tk);
        this.notifyGlobal();
      }
    } catch {}
  }

  private persistVaultAsync(startEpoch: number): void {
    if (typeof indexedDB === 'undefined') return;
    if (getPurgeEpoch() !== startEpoch) return;
    const deltas = this.exportRecentDeltas(MAX_CRDT_RECORDS);
    if (deltas.length === 0 || deltas.every(d => d.vote === 0)) {
      void ephemeralIdbDel(PQ_VAULT_KEY).catch(() => {});
      return;
    }
    const seed = this.getExistingSeed();
    if (!seed) return;

    void (async () => {
      const vaultKey = deriveVaultKey(seed);
      try {
        const plain = utf8ToBytes(JSON.stringify(deltas));
        const cipherB64 = await aesGcmEncrypt(vaultKey, plain, VAULT_AAD);
        zeroizeBytes(plain);
        if (getPurgeEpoch() !== startEpoch) return;
        await ephemeralIdbSet(PQ_VAULT_KEY, cipherB64);
      } catch {} finally {
        zeroizeBytes(vaultKey);
      }
    })();
  }

  private startNostrRelays(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    nostrRelayPool.start({
      onVerifiedDelta: (delta) => {
        this.ingestSignedNetworkDelta(delta);
      },
      onStatusChange: () => {
        this.notifyGlobal();
      },
    });
  }

  reconfigureRelays(cfg: P2PRelayConfig): void {
    this.ensureHydrated();
    saveRelayConfig(cfg);
    if (cfg.enabled) {
      nostrRelayPool.restartWithConfig(cfg);
      nostrRelayPool.start({
        onVerifiedDelta: (delta) => {
          this.ingestSignedNetworkDelta(delta);
        },
        onStatusChange: () => {
          this.notifyGlobal();
        },
      });
    } else {
      nostrRelayPool.restartWithConfig(cfg);
    }
    this.notifyGlobal();
  }

  private setupLocalTransports(sendInitialSyncRequest = true): void {
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(BC_NAME);
        this.channel.onmessage = (event: MessageEvent<BroadcastEnvelope>) => {
          const msg = event.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.kind === 'delta') {
            this.ingestRemoteDelta(msg.delta);
          } else if (msg.kind === 'sync-request') {
            const deltas = this.exportRecentDeltas(300);
            if (deltas.length > 0) {
              try {
                this.channel?.postMessage({ kind: 'sync-batch', deltas } satisfies BroadcastEnvelope);
              } catch {}
            }
          } else if (msg.kind === 'sync-batch' && Array.isArray(msg.deltas)) {
            let changedAny = false;
            const changedTargets = new Set<string>();
            for (const d of msg.deltas) {
              if (this.isAcceptableDelta(d, false) && this.mergeDeltaIntoMap(d)) {
                changedAny = true;
                changedTargets.add(d.targetKey);
              }
            }
            if (changedAny) {
              this.pruneCrdt();
              this.persistVaultAsync(getPurgeEpoch());
              for (const tk of changedTargets) this.notifyTarget(tk);
              this.notifyGlobal();
            }
          } else if (msg.kind === 'purge-all') {
            this.wipeStorageKeysOnly();
            this.resetInMemoryOnly();
          }
        };
        if (sendInitialSyncRequest) {
          try {
            this.channel.postMessage({ kind: 'sync-request' } satisfies BroadcastEnvelope);
          } catch {}
        }
      } catch {
        this.channel = null;
      }
    }

    if (!this.storageListenerAttached && typeof window !== 'undefined') {
      this.storageListenerAttached = true;
      window.addEventListener('storage', (e: StorageEvent) => {
        if (e.key === MY_VOTES_KEY) {
          this.reloadLocalVotesFromStorage();
        } else if (e.key === PQ_SEED_KEY && e.newValue === null) {
          this.resetInMemoryOnly();
        }
      });
    }
  }

  private reloadLocalVotesFromStorage(): void {
    const prevKeys = new Set(this.myVotes.keys());
    this.myVotes.clear();
    const raw = safeGet(MY_VOTES_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as LocalVoteSignalRecord[];
        if (Array.isArray(parsed)) {
          for (const rec of parsed) {
            if (rec && typeof rec.targetKey === 'string' && (rec.vote === 1 || rec.vote === -1)) {
              this.myVotes.set(rec.targetKey, rec);
              this.mySeqs.set(rec.targetKey, Math.max(this.mySeqs.get(rec.targetKey) || 0, rec.seq || 1));
              prevKeys.add(rec.targetKey);
            }
          }
        }
      } catch {}
    }
    for (const tk of prevKeys) this.notifyTarget(tk);
    this.notifyGlobal();
  }

  private sendEncryptedSyncToPeer(peerId: string): void {
    const key = this.peerTunnelKeys.get(peerId);
    const action = this.syncAction;
    if (!key || !action) return;
    const batch = this.exportRecentDeltas(300).filter(d => d.pqAlg === 'ML-DSA-65' && d.pqSig);
    if (batch.length === 0) return;
    void (async () => {
      try {
        const ct = await aesGcmEncrypt(key, utf8ToBytes(JSON.stringify(batch)), XWING_SYNC_AAD);
        await action.send({ ct }, { target: peerId });
      } catch {}
    })();
  }

  private broadcastEncryptedDeltaToPeers(delta: P2PVoteDelta): void {
    const action = this.deltaAction;
    if (!action || this.peerTunnelKeys.size === 0) return;
    if (delta.pqAlg !== 'ML-DSA-65' || !delta.pqSig) return;
    const plain = utf8ToBytes(JSON.stringify(delta));
    for (const [peerId, key] of this.peerTunnelKeys.entries()) {
      void (async () => {
        try {
          const ct = await aesGcmEncrypt(key, plain, XWING_DELTA_AAD);
          await action.send({ ct }, { target: peerId });
        } catch {}
      })();
    }
  }

  private startWebRtcMeshLazy(): void {
    if (this.meshStarted) return;
    if (typeof window === 'undefined' || typeof RTCPeerConnection === 'undefined') return;
    this.meshStarted = true;

    try {
      this.xwingKeypair = createXWingSessionKeypair();
      const room = joinRoom(
        {
          appId: TRYSTERO_APP_ID,
          identity: 'none',
          use: [scale()],
          relayConfig: { warnOnRelayFailure: false },
        },
        TRYSTERO_ROOM_ID
      );
      this.room = room;

      room.onError(() => {
        // Silent graceful fallback to Nostr relays + BroadcastChannel
      });

      const kemAction = room.makeAction<KemFrame>('pq-kem');
      const deltaAction = room.makeAction<EncryptedFrame>('vote-delta-pq');
      const syncAction = room.makeAction<EncryptedFrame>('vote-sync-pq');
      this.kemAction = kemAction;
      this.deltaAction = deltaAction;
      this.syncAction = syncAction;

      kemAction.onMessage((frame, { peerId }) => {
        if (!frame || typeof frame !== 'object' || !this.xwingKeypair) return;
        if (frame.kind === 'hello' && typeof frame.pubKeyB64 === 'string') {
          // Deterministic symmetry breaker: higher public key encapsulates shared X-Wing secret
          if (this.xwingKeypair.publicKeyB64 > frame.pubKeyB64) {
            try {
              const { cipherTextB64, sessionKey32 } = encapsulateXWingPeerKey(frame.pubKeyB64);
              const old = this.peerTunnelKeys.get(peerId);
              if (old) zeroizeBytes(old);
              this.peerTunnelKeys.set(peerId, sessionKey32);
              void kemAction.send({ kind: 'ack', cipherTextB64 }, { target: peerId }).catch(() => {});
              this.notifyGlobal();
            } catch {}
          }
        } else if (frame.kind === 'ack' && typeof frame.cipherTextB64 === 'string') {
          try {
            const sessionKey32 = decapsulateXWingPeerKey(frame.cipherTextB64, this.xwingKeypair.secretKey);
            const old = this.peerTunnelKeys.get(peerId);
            if (old) zeroizeBytes(old);
            this.peerTunnelKeys.set(peerId, sessionKey32);
            void kemAction.send({ kind: 'ready' }, { target: peerId }).catch(() => {});
            this.sendEncryptedSyncToPeer(peerId);
            this.notifyGlobal();
          } catch {}
        } else if (frame.kind === 'ready') {
          this.sendEncryptedSyncToPeer(peerId);
        }
      });

      deltaAction.onMessage((frame, { peerId }) => {
        if (!frame || typeof frame.ct !== 'string') return;
        const key = this.peerTunnelKeys.get(peerId);
        if (!key) return;
        void (async () => {
          const plain = await aesGcmDecrypt(key, frame.ct, XWING_DELTA_AAD);
          if (!plain) return;
          try {
            const delta = JSON.parse(new TextDecoder().decode(plain)) as unknown;
            zeroizeBytes(plain);
            this.ingestSignedNetworkDelta(delta);
          } catch {
            zeroizeBytes(plain);
          }
        })();
      });

      syncAction.onMessage((frame, { peerId }) => {
        if (!frame || typeof frame.ct !== 'string') return;
        const key = this.peerTunnelKeys.get(peerId);
        if (!key) return;
        void (async () => {
          const plain = await aesGcmDecrypt(key, frame.ct, XWING_SYNC_AAD);
          if (!plain) return;
          try {
            const deltas = JSON.parse(new TextDecoder().decode(plain)) as unknown[];
            zeroizeBytes(plain);
            if (!Array.isArray(deltas)) return;
            const touched = new Set<string>();
            for (const d of deltas.slice(0, MAX_CRDT_RECORDS)) {
              if (this.isAcceptableDelta(d, true) && this.mergeDeltaIntoMap(d)) {
                touched.add(d.targetKey);
              }
            }
            if (touched.size > 0) {
              this.pruneCrdt();
              this.persistVaultAsync(getPurgeEpoch());
              for (const tk of touched) this.notifyTarget(tk);
              this.notifyGlobal();
            }
          } catch {
            zeroizeBytes(plain);
          }
        })();
      });

      const updatePeers = () => {
        try {
          this.connectedPeers = Object.keys(room.getPeers()).length;
        } catch {
          this.connectedPeers = 0;
        }
        this.notifyGlobal();
      };

      room.onPeerJoin(({ peerId }) => {
        updatePeers();
        if (this.xwingKeypair) {
          void kemAction
            .send({ kind: 'hello', pubKeyB64: this.xwingKeypair.publicKeyB64 }, { target: peerId })
            .catch(() => {});
        }
      });

      room.onPeerLeave(({ peerId }) => {
        const key = this.peerTunnelKeys.get(peerId);
        if (key) {
          zeroizeBytes(key);
          this.peerTunnelKeys.delete(peerId);
        }
        updatePeers();
      });
    } catch {
      this.room = null;
      this.kemAction = null;
      this.deltaAction = null;
      this.syncAction = null;
      this.connectedPeers = 0;
      if (this.xwingKeypair) {
        zeroizeBytes(this.xwingKeypair.secretKey);
        this.xwingKeypair = null;
      }
    }
  }

  private mergeDeltaIntoMap(delta: P2PVoteDelta): boolean {
    let bucket = this.crdtMap.get(delta.targetKey);
    if (!bucket) {
      bucket = new Map<string, P2PVoteDelta>();
      this.crdtMap.set(delta.targetKey, bucket);
    }
    const existing = bucket.get(delta.voterToken);
    if (existing) {
      if (delta.seq < existing.seq) return false;
      if (delta.seq === existing.seq && delta.tsBucket <= existing.tsBucket) return false;
    }
    bucket.set(delta.voterToken, delta);
    return true;
  }

  private pruneCrdt(): void {
    const cutoff = Date.now() - TTL_MS;
    const all: P2PVoteDelta[] = [];
    for (const [targetKey, bucket] of this.crdtMap.entries()) {
      for (const [tok, d] of bucket.entries()) {
        if (d.tsBucket < cutoff) {
          bucket.delete(tok);
        } else {
          all.push(d);
        }
      }
      if (bucket.size === 0) {
        this.crdtMap.delete(targetKey);
      }
    }

    if (all.length > MAX_CRDT_RECORDS) {
      all.sort((a, b) => a.tsBucket - b.tsBucket);
      const toDrop = all.length - MAX_CRDT_RECORDS;
      for (let i = 0; i < toDrop; i++) {
        const d = all[i];
        const bucket = this.crdtMap.get(d.targetKey);
        if (bucket) {
          bucket.delete(d.voterToken);
          if (bucket.size === 0) this.crdtMap.delete(d.targetKey);
        }
      }
    }
  }

  private exportRecentDeltas(limit = 300): P2PVoteDelta[] {
    const all: P2PVoteDelta[] = [];
    for (const bucket of this.crdtMap.values()) {
      for (const d of bucket.values()) {
        all.push(d);
      }
    }
    all.sort((a, b) => b.tsBucket - a.tsBucket);
    return all.slice(0, limit);
  }

  private persistMyVotes(): void {
    if (this.myVotes.size === 0) {
      safeRemove(MY_VOTES_KEY);
      return;
    }
    safeSet(MY_VOTES_KEY, JSON.stringify(Array.from(this.myVotes.values())));
  }

  private notifyTarget(targetKey: string): void {
    const listeners = this.targetListeners.get(targetKey);
    if (!listeners || listeners.size === 0) return;
    const tally = this.getTally(targetKey);
    for (const fn of listeners) {
      try {
        fn(tally);
      } catch {}
    }
  }

  private notifyAllTargets(): void {
    for (const tk of this.targetListeners.keys()) {
      this.notifyTarget(tk);
    }
  }

  private notifyGlobal(): void {
    for (const fn of this.globalListeners) {
      try {
        fn();
      } catch {}
    }
  }

  private broadcastDelta(
    delta: P2PVoteDelta,
    nostrSecretKey: Uint8Array,
    nostrPublicKeyHex: string
  ): void {
    try {
      this.channel?.postMessage({ kind: 'delta', delta } satisfies BroadcastEnvelope);
    } catch {}
    this.broadcastEncryptedDeltaToPeers(delta);
    void nostrRelayPool
      .publishVoteDelta(delta, nostrSecretKey, nostrPublicKeyHex)
      .finally(() => {
        zeroizeBytes(nostrSecretKey);
      });
  }

  ingestSignedNetworkDelta(delta: unknown): boolean {
    this.ensureHydrated();
    if (!this.isAcceptableDelta(delta, true)) return false;
    if (!this.mergeDeltaIntoMap(delta)) return false;
    this.pruneCrdt();
    this.persistVaultAsync(getPurgeEpoch());
    this.notifyTarget(delta.targetKey);
    this.notifyGlobal();
    return true;
  }

  ingestRemoteDelta(delta: unknown): boolean {
    this.ensureHydrated();
    if (!this.isAcceptableDelta(delta, false)) return false;
    if (!this.mergeDeltaIntoMap(delta)) return false;
    this.pruneCrdt();
    this.persistVaultAsync(getPurgeEpoch());
    this.notifyTarget(delta.targetKey);
    this.notifyGlobal();
    return true;
  }

  private async commitVote(
    targetKey: string,
    nextVote: VoteValue,
    buildRecord: (seq: number) => LocalVoteSignalRecord | null
  ): Promise<VoteTally> {
    this.ensureHydrated();
    const startEpoch = getPurgeEpoch();
    const nextSeq = (this.mySeqs.get(targetKey) || 0) + 1;
    this.mySeqs.set(targetKey, nextSeq);

    if (nextVote === 0) {
      this.myVotes.delete(targetKey);
    } else {
      const rec = buildRecord(nextSeq);
      if (rec) this.myVotes.set(targetKey, rec);
    }
    this.persistMyVotes();

    // Ensure legacy salt exists only if needed by external checks, while PQ seed drives signing
    this.getOrCreateSalt();
    const masterSeed = this.getOrCreateMasterSeed();
    const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
    const { delta, nostrSecretKey, nostrPublicKeyHex } = signPqVoteDelta(
      masterSeed,
      targetKey,
      nextVote,
      nextSeq,
      tsBucket
    );

    this.mergeDeltaIntoMap(delta);
    this.pruneCrdt();
    this.persistVaultAsync(startEpoch);

    this.notifyTarget(targetKey);
    this.notifyGlobal();
    this.broadcastDelta(delta, nostrSecretKey, nostrPublicKeyHex);

    return this.getTally(targetKey);
  }

  async voteStory(cluster: StoryCluster, clickedVote: 1 | -1): Promise<VoteTally> {
    this.ensureHydrated();
    const existing = this.myVotes.get(cluster.id)?.vote ?? 0;
    const nextVote: VoteValue = existing === clickedVote ? 0 : clickedVote;
    return this.commitVote(cluster.id, nextVote, (seq) =>
      nextVote === 0 ? null : buildStoryVoteSignal(cluster, nextVote, seq)
    );
  }

  async voteArticle(article: EnrichedArticle, clickedVote: 1 | -1): Promise<VoteTally> {
    this.ensureHydrated();
    const targetKey = getArticleVoteKey(article);
    const existing = this.myVotes.get(targetKey)?.vote ?? 0;
    const nextVote: VoteValue = existing === clickedVote ? 0 : clickedVote;
    return this.commitVote(targetKey, nextVote, (seq) =>
      nextVote === 0 ? null : buildArticleVoteSignal(article, nextVote, seq)
    );
  }

  async removeLocalVote(targetKey: string): Promise<void> {
    this.ensureHydrated();
    if (!this.myVotes.has(targetKey)) return;
    await this.commitVote(targetKey, 0, () => null);
  }

  getTally(targetKey: string): VoteTally {
    this.ensureHydrated();
    let up = 0;
    let down = 0;
    const bucket = this.crdtMap.get(targetKey);
    if (bucket) {
      for (const d of bucket.values()) {
        if (d.vote === 1) up++;
        else if (d.vote === -1) down++;
      }
    }
    const myVote: VoteValue = this.myVotes.get(targetKey)?.vote ?? 0;
    return { up, down, score: up - down, myVote };
  }

  getLocalVotes(): LocalVoteSignalRecord[] {
    this.ensureHydrated();
    return Array.from(this.myVotes.values());
  }

  getMeshStatus(): P2PMeshStatus {
    this.ensureHydrated();
    let totalAnonVotesTracked = 0;
    let pqVerifiedVotes = 0;
    for (const bucket of this.crdtMap.values()) {
      for (const d of bucket.values()) {
        if (d.vote !== 0) {
          totalAnonVotesTracked++;
          if (d.pqAlg === 'ML-DSA-65' && d.pqSig) pqVerifiedVotes++;
        }
      }
    }
    const relayStatus = nostrRelayPool.getStatus();
    const hasTab = this.channel !== null || typeof BroadcastChannel !== 'undefined';
    const hasNetwork = this.room !== null || relayStatus.connectedRelays > 0;
    const transport: P2PMeshStatus['transport'] = hasNetwork
      ? 'webrtc+tab'
      : hasTab
        ? 'tab-only'
        : 'offline';
    return {
      transport,
      connectedPeers: this.connectedPeers,
      connectedRelays: relayStatus.connectedRelays,
      totalRelays: relayStatus.totalRelays,
      pqVerifiedVotes,
      cipherSuite: PQ_CIPHER_SUITE,
      totalAnonVotesTracked,
      myVoteCount: this.myVotes.size,
    };
  }

  subscribeTarget(targetKey: string, listener: (tally: VoteTally) => void): () => void {
    this.ensureHydrated();
    let set = this.targetListeners.get(targetKey);
    if (!set) {
      set = new Set();
      this.targetListeners.set(targetKey, set);
    }
    set.add(listener);
    return () => {
      const current = this.targetListeners.get(targetKey);
      if (current) {
        current.delete(listener);
        if (current.size === 0) this.targetListeners.delete(targetKey);
      }
    };
  }

  subscribeGlobal(listener: () => void): () => void {
    this.ensureHydrated();
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  private wipeStorageKeysOnly(): void {
    safeRemove(SALT_KEY);
    safeRemove(PQ_SEED_KEY);
    safeRemove(MY_VOTES_KEY);
    safeRemove(CRDT_KEY);
    memoryFallback.clear();
    void ephemeralIdbDel(PQ_VAULT_KEY).catch(() => {});
  }

  private resetInMemoryOnly(): void {
    this.deviceSalt = null;
    if (this.masterSeedBytes) {
      zeroizeBytes(this.masterSeedBytes);
      this.masterSeedBytes = null;
    }
    if (this.xwingKeypair) {
      zeroizeBytes(this.xwingKeypair.secretKey);
      this.xwingKeypair = null;
    }
    for (const key of this.peerTunnelKeys.values()) {
      zeroizeBytes(key);
    }
    this.peerTunnelKeys.clear();
    this.myVotes.clear();
    this.mySeqs.clear();
    this.crdtMap.clear();
    this.notifyAllTargets();
    this.notifyGlobal();
  }

  async purgeAllVotesAndDisconnect(): Promise<number> {
    this.ensureHydrated();
    const activeEntries = Array.from(this.myVotes.values());
    const votesRetracted = activeEntries.length;

    // Best-effort ML-DSA-65 signed retraction tombstones + NIP-09 deletions (bounded 180ms)
    const seed = this.getExistingSeed();
    const hasRelay = nostrRelayPool.getStatus().connectedRelays > 0;
    const hasWebRtcPeers = this.peerTunnelKeys.size > 0 && this.deltaAction !== null;
    if (seed && activeEntries.length > 0 && (hasRelay || hasWebRtcPeers)) {
      const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
      const retractWork = Promise.all(
        activeEntries.map(async (rec) => {
          try {
            const nextSeq = (this.mySeqs.get(rec.targetKey) || rec.seq || 1) + 1;
            const { delta, nostrSecretKey, nostrPublicKeyHex } = signPqVoteDelta(
              seed,
              rec.targetKey,
              0,
              nextSeq,
              tsBucket
            );
            this.broadcastEncryptedDeltaToPeers(delta);
            try {
              await nostrRelayPool.publishVoteDelta(delta, nostrSecretKey, nostrPublicKeyHex);
            } finally {
              zeroizeBytes(nostrSecretKey);
            }
          } catch {}
        })
      );
      await Promise.race([retractWork, new Promise(resolve => setTimeout(resolve, 180))]);
    }

    try {
      this.channel?.postMessage({ kind: 'purge-all' } satisfies BroadcastEnvelope);
    } catch {}

    nostrRelayPool.disconnectAll();

    if (this.room) {
      const leaving = this.room;
      this.room = null;
      this.kemAction = null;
      this.deltaAction = null;
      this.syncAction = null;
      this.connectedPeers = 0;
      await Promise.race([
        leaving.leave().catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 150)),
      ]);
    }
    this.meshStarted = false;

    if (this.channel) {
      try {
        this.channel.close();
      } catch {}
      this.channel = null;
    }

    this.wipeStorageKeysOnly();
    this.resetInMemoryOnly();
    return votesRetracted;
  }

  reinitializeCleanSession(): void {
    this.hydrated = true;
    if (typeof window !== 'undefined') {
      this.setupLocalTransports(false);
    }
  }
}

export const p2pVotes = new P2PVotesService();
