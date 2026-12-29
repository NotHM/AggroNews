import { joinRoom, scale, type MessageAction, type Room } from 'trystero';
import {
  EnrichedArticle,
  LocalVoteSignalRecord,
  P2PMeshStatus,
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

const SALT_KEY = 'aggronews:anon_voter_salt_v1';
const MY_VOTES_KEY = 'aggronews:my_votes_v1';
const CRDT_KEY = 'aggronews:p2p_vote_crdt_v1';
const BC_NAME = 'aggronews:p2p-votes-v1';
const TRYSTERO_APP_ID = 'nothm.github.io/AggroNews';
const TRYSTERO_ROOM_ID = 'anon-votes-v1';
const MAX_CRDT_RECORDS = 600;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

type BroadcastEnvelope =
  | { kind: 'delta'; delta: P2PVoteDelta }
  | { kind: 'sync-request' }
  | { kind: 'sync-batch'; deltas: P2PVoteDelta[] }
  | { kind: 'purge-all' };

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
  return true;
}

class P2PVotesService {
  private hydrated = false;
  private deviceSalt: string | null = null;
  private myVotes = new Map<string, LocalVoteSignalRecord>();
  private mySeqs = new Map<string, number>();
  private crdtMap = new Map<string, Map<string, P2PVoteDelta>>();

  private targetListeners = new Map<string, Set<(tally: VoteTally) => void>>();
  private globalListeners = new Set<() => void>();

  private channel: BroadcastChannel | null = null;
  private storageListenerAttached = false;
  private room: Room | null = null;
  private deltaAction: MessageAction<P2PVoteDelta> | null = null;
  private syncAction: MessageAction<P2PVoteDelta[]> | null = null;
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

    const rawCrdt = safeGet(CRDT_KEY);
    if (rawCrdt) {
      try {
        const parsed = JSON.parse(rawCrdt) as P2PVoteDelta[];
        if (Array.isArray(parsed)) {
          for (const d of parsed) {
            if (isValidVoteDelta(d)) {
              this.mergeDeltaIntoMap(d);
            }
          }
        }
      } catch {}
    }

    this.pruneCrdt();

    if (typeof window !== 'undefined') {
      this.setupLocalTransports();
      this.startWebRtcMeshLazy();
    }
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
              if (isValidVoteDelta(d) && this.mergeDeltaIntoMap(d)) {
                changedAny = true;
                changedTargets.add(d.targetKey);
              }
            }
            if (changedAny) {
              this.pruneCrdt();
              this.persistCrdt();
              for (const tk of changedTargets) this.notifyTarget(tk);
              this.notifyGlobal();
            }
          } else if (msg.kind === 'purge-all') {
            safeRemove(SALT_KEY);
            safeRemove(MY_VOTES_KEY);
            safeRemove(CRDT_KEY);
            memoryFallback.clear();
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
        } else if (e.key === CRDT_KEY) {
          if (e.newValue === null) {
            this.resetInMemoryOnly();
          } else {
            try {
              const deltas = JSON.parse(e.newValue) as P2PVoteDelta[];
              if (Array.isArray(deltas)) {
                const touched = new Set<string>();
                for (const d of deltas) {
                  if (isValidVoteDelta(d) && this.mergeDeltaIntoMap(d)) {
                    touched.add(d.targetKey);
                  }
                }
                if (touched.size > 0) {
                  for (const tk of touched) this.notifyTarget(tk);
                  this.notifyGlobal();
                }
              }
            } catch {}
          }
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

  private startWebRtcMeshLazy(): void {
    if (this.meshStarted) return;
    if (typeof window === 'undefined' || typeof RTCPeerConnection === 'undefined') return;
    this.meshStarted = true;

    try {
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
        // Silent graceful fallback to BroadcastChannel tab-only mesh
      });

      const deltaAction = room.makeAction<P2PVoteDelta>('vote-delta');
      const syncAction = room.makeAction<P2PVoteDelta[]>('vote-sync');
      this.deltaAction = deltaAction;
      this.syncAction = syncAction;

      deltaAction.onMessage((data) => {
        this.ingestRemoteDelta(data);
      });

      syncAction.onMessage((deltas) => {
        if (!Array.isArray(deltas)) return;
        const touched = new Set<string>();
        for (const d of deltas.slice(0, MAX_CRDT_RECORDS)) {
          if (isValidVoteDelta(d) && this.mergeDeltaIntoMap(d)) {
            touched.add(d.targetKey);
          }
        }
        if (touched.size > 0) {
          this.pruneCrdt();
          this.persistCrdt();
          for (const tk of touched) this.notifyTarget(tk);
          this.notifyGlobal();
        }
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
        const batch = this.exportRecentDeltas(300);
        if (batch.length > 0) {
          void syncAction.send(batch, { target: peerId }).catch(() => {});
        }
      });

      room.onPeerLeave(() => {
        updatePeers();
      });
    } catch {
      this.room = null;
      this.deltaAction = null;
      this.syncAction = null;
      this.connectedPeers = 0;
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

  private persistCrdt(): void {
    const deltas = this.exportRecentDeltas(MAX_CRDT_RECORDS);
    if (deltas.length === 0 || deltas.every(d => d.vote === 0)) {
      safeRemove(CRDT_KEY);
      return;
    }
    safeSet(CRDT_KEY, JSON.stringify(deltas));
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

  private broadcastDelta(delta: P2PVoteDelta): void {
    try {
      this.channel?.postMessage({ kind: 'delta', delta } satisfies BroadcastEnvelope);
    } catch {}
    if (this.deltaAction && this.connectedPeers > 0) {
      void this.deltaAction.send(delta).catch(() => {});
    }
  }

  ingestRemoteDelta(delta: unknown): boolean {
    this.ensureHydrated();
    if (!isValidVoteDelta(delta)) return false;
    if (!this.mergeDeltaIntoMap(delta)) return false;
    this.pruneCrdt();
    this.persistCrdt();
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
    const nextSeq = (this.mySeqs.get(targetKey) || 0) + 1;
    this.mySeqs.set(targetKey, nextSeq);

    if (nextVote === 0) {
      this.myVotes.delete(targetKey);
    } else {
      const rec = buildRecord(nextSeq);
      if (rec) this.myVotes.set(targetKey, rec);
    }
    this.persistMyVotes();

    const salt = this.getOrCreateSalt();
    const voterToken = await deriveUnlinkableVoterToken(salt, targetKey);
    const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
    const delta: P2PVoteDelta = {
      targetKey,
      voterToken,
      vote: nextVote,
      seq: nextSeq,
      tsBucket,
    };

    this.mergeDeltaIntoMap(delta);
    this.pruneCrdt();
    this.persistCrdt();

    this.notifyTarget(targetKey);
    this.notifyGlobal();
    this.broadcastDelta(delta);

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
    for (const bucket of this.crdtMap.values()) {
      for (const d of bucket.values()) {
        if (d.vote !== 0) totalAnonVotesTracked++;
      }
    }
    const hasTab = this.channel !== null || typeof BroadcastChannel !== 'undefined';
    const transport: P2PMeshStatus['transport'] = this.room
      ? 'webrtc+tab'
      : hasTab
        ? 'tab-only'
        : 'offline';
    return {
      transport,
      connectedPeers: this.connectedPeers,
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

  private resetInMemoryOnly(): void {
    this.deviceSalt = null;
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

    // Best-effort retraction tombstones to remote WebRTC peers only (sibling tabs receive purge-all directly)
    if (this.deviceSalt && activeEntries.length > 0 && this.deltaAction && this.connectedPeers > 0) {
      const salt = this.deviceSalt;
      const action = this.deltaAction;
      const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
      const retractWork = Promise.all(
        activeEntries.map(async (rec) => {
          try {
            const voterToken = await deriveUnlinkableVoterToken(salt, rec.targetKey);
            const tombstone: P2PVoteDelta = {
              targetKey: rec.targetKey,
              voterToken,
              vote: 0,
              seq: (this.mySeqs.get(rec.targetKey) || rec.seq || 1) + 1,
              tsBucket,
            };
            await action.send(tombstone).catch(() => {});
          } catch {}
        })
      );
      await Promise.race([retractWork, new Promise(resolve => setTimeout(resolve, 120))]);
    }

    try {
      this.channel?.postMessage({ kind: 'purge-all' } satisfies BroadcastEnvelope);
    } catch {}

    if (this.room) {
      const leaving = this.room;
      this.room = null;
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

    safeRemove(SALT_KEY);
    safeRemove(MY_VOTES_KEY);
    safeRemove(CRDT_KEY);
    memoryFallback.clear();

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
