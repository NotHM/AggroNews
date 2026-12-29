import { schnorr } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { P2PRelayConfig, P2PVoteDelta } from '../types';
import {
  DEFAULT_ROOM_KEY,
  createSignedNostrEvent,
  decryptRelayVoteEnvelope,
  deriveBlindedEpochTag,
  deriveBlindedTargetTag,
  encryptRelayVoteEnvelope,
  verifyPqVoteDelta,
  zeroizeBytes,
} from '../lib/pqCrypto';

export const DEFAULT_NOSTR_RELAYS = [
  'wss://relay.primal.net',
  'wss://nostr.oxtr.dev',
  'wss://relay.snort.social',
  'wss://nos.lol',
  'wss://offchain.pub',
];

export const RELAY_CONFIG_KEY = 'aggronews:pq_relay_config_v1';

export function loadRelayConfig(): P2PRelayConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(RELAY_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<P2PRelayConfig>;
        const relays = Array.isArray(parsed.relays)
          ? parsed.relays.filter((u) => typeof u === 'string' && u.startsWith('wss://'))
          : [...DEFAULT_NOSTR_RELAYS];
        return {
          enabled: parsed.enabled !== false,
          relays: relays.length > 0 ? relays : [...DEFAULT_NOSTR_RELAYS],
          roomKey:
            typeof parsed.roomKey === 'string' && parsed.roomKey.trim().length > 0
              ? parsed.roomKey.trim()
              : DEFAULT_ROOM_KEY,
        };
      }
    }
  } catch {}
  return {
    enabled: true,
    relays: [...DEFAULT_NOSTR_RELAYS],
    roomKey: DEFAULT_ROOM_KEY,
  };
}

export function saveRelayConfig(cfg: P2PRelayConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const cleanRelays = cfg.relays
        .map((r) => r.trim())
        .filter((r) => r.startsWith('wss://'));
      localStorage.setItem(
        RELAY_CONFIG_KEY,
        JSON.stringify({
          enabled: cfg.enabled,
          relays: cleanRelays.length > 0 ? cleanRelays : [...DEFAULT_NOSTR_RELAYS],
          roomKey: cfg.roomKey.trim() || DEFAULT_ROOM_KEY,
        })
      );
    }
  } catch {}
}

export function clearRelayConfig(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(RELAY_CONFIG_KEY);
    }
  } catch {}
}

class NostrRelayPool {
  private sockets = new Map<string, WebSocket>();
  private openRelays = new Set<string>();
  private authedRelays = new Set<string>();
  private authSecretKey: Uint8Array | null = null;
  private authPubkeyHex: string | null = null;
  private subId = 'aggronews-pq-v2';
  private activeConfig: P2PRelayConfig = loadRelayConfig();
  private started = false;
  private pendingFrames: string[] = [];

  private onVerifiedDelta: ((delta: P2PVoteDelta) => void) | null = null;
  private onStatusChange: (() => void) | null = null;

  getStatus(): { connectedRelays: number; totalRelays: number; enabled: boolean } {
    return {
      connectedRelays: this.openRelays.size,
      totalRelays: this.activeConfig.enabled ? this.activeConfig.relays.length : 0,
      enabled: this.activeConfig.enabled,
    };
  }

  getRoomKey(): string {
    return this.activeConfig.roomKey || DEFAULT_ROOM_KEY;
  }

  start(handlers: {
    onVerifiedDelta: (delta: P2PVoteDelta) => void;
    onStatusChange: () => void;
  }): void {
    this.onVerifiedDelta = handlers.onVerifiedDelta;
    this.onStatusChange = handlers.onStatusChange;

    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    this.activeConfig = loadRelayConfig();
    if (!this.activeConfig.enabled) return;
    if (this.started) return;
    this.started = true;

    const kp = schnorr.keygen();
    this.authSecretKey = kp.secretKey;
    this.authPubkeyHex = bytesToHex(kp.publicKey);

    for (const url of this.activeConfig.relays) {
      this.connectRelay(url);
    }
  }

  restartWithConfig(cfg: P2PRelayConfig): void {
    this.disconnectAll();
    saveRelayConfig(cfg);
    this.activeConfig = loadRelayConfig();
    if (this.activeConfig.enabled && this.onVerifiedDelta && this.onStatusChange) {
      this.start({
        onVerifiedDelta: this.onVerifiedDelta,
        onStatusChange: this.onStatusChange,
      });
    } else {
      this.onStatusChange?.();
    }
  }

  private sendSubscription(ws: WebSocket): void {
    const rk = this.getRoomKey();
    const epochNow = deriveBlindedEpochTag(rk, Date.now(), 0);
    const epochPrev = deriveBlindedEpochTag(rk, Date.now(), -1);
    try {
      ws.send(
        JSON.stringify([
          'REQ',
          this.subId,
          {
            kinds: [30078],
            '#t': [epochNow, epochPrev],
            limit: 350,
          },
        ])
      );
    } catch {}
  }

  private connectRelay(url: string): void {
    if (!url.startsWith('wss://')) return;
    try {
      const ws = new WebSocket(url);
      this.sockets.set(url, ws);

      ws.onopen = () => {
        if (this.sockets.get(url) !== ws) return;
        this.openRelays.add(url);
        this.sendSubscription(ws);
        for (const frame of this.pendingFrames.slice(-40)) {
          try {
            ws.send(frame);
          } catch {}
        }
        this.onStatusChange?.();
      };

      ws.onmessage = (ev: MessageEvent) => {
        if (this.sockets.get(url) !== ws) return;
        void this.handleMessage(url, ws, String(ev.data || ''));
      };

      ws.onerror = () => {
        // Silent graceful degradation
      };

      ws.onclose = () => {
        if (this.sockets.get(url) === ws) {
          this.sockets.delete(url);
        }
        this.openRelays.delete(url);
        this.authedRelays.delete(url);
        this.onStatusChange?.();
      };
    } catch {
      this.openRelays.delete(url);
    }
  }

  private async handleMessage(url: string, ws: WebSocket, raw: string): Promise<void> {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(msg) || msg.length < 2) return;
    const type = msg[0];

    if (type === 'AUTH' && typeof msg[1] === 'string' && this.authSecretKey && this.authPubkeyHex) {
      if (this.authedRelays.has(url)) return;
      this.authedRelays.add(url);
      try {
        const challenge = msg[1];
        const authEv = createSignedNostrEvent({
          kind: 22242,
          tags: [
            ['relay', url],
            ['challenge', challenge],
          ],
          content: '',
          secretKey: this.authSecretKey,
          pubkeyHex: this.authPubkeyHex,
        });
        ws.send(JSON.stringify(['AUTH', authEv]));
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            this.sendSubscription(ws);
          }
        }, 200);
      } catch {}
      return;
    }

    if (type === 'EVENT' && msg.length >= 3 && msg[2] && typeof msg[2] === 'object') {
      const ev = msg[2] as { kind?: number; content?: string };
      if (ev.kind !== 30078 || typeof ev.content !== 'string' || !ev.content) return;
      const delta = await decryptRelayVoteEnvelope(ev.content, this.getRoomKey());
      if (!delta) return;
      if (!verifyPqVoteDelta(delta)) return;
      this.onVerifiedDelta?.(delta);
    }
  }

  async publishVoteDelta(
    delta: P2PVoteDelta,
    nostrSecretKey: Uint8Array,
    nostrPublicKeyHex: string,
    roomKeyOverride?: string
  ): Promise<void> {
    if (!this.activeConfig.enabled) return;
    const rk = roomKeyOverride || this.getRoomKey();
    const blindedTarget = deriveBlindedTargetTag(delta.targetKey, rk);
    const epochNow = deriveBlindedEpochTag(rk, Date.now(), 0);
    const content = await encryptRelayVoteEnvelope(delta, rk);

    const voteEvent = createSignedNostrEvent({
      kind: 30078,
      tags: [
        ['d', blindedTarget],
        ['t', epochNow],
        ['t', blindedTarget],
      ],
      content,
      secretKey: nostrSecretKey,
      pubkeyHex: nostrPublicKeyHex,
    });

    const frames = [JSON.stringify(['EVENT', voteEvent])];

    // On retraction/purge, also broadcast NIP-09 deletion referencing the replaceable coordinate
    if (delta.vote === 0) {
      const deleteEvent = createSignedNostrEvent({
        kind: 5,
        tags: [['a', `30078:${nostrPublicKeyHex}:${blindedTarget}`]],
        content: '',
        secretKey: nostrSecretKey,
        pubkeyHex: nostrPublicKeyHex,
      });
      frames.push(JSON.stringify(['EVENT', deleteEvent]));
    }

    if (this.openRelays.size === 0) {
      for (const f of frames) {
        this.pendingFrames.push(f);
      }
      if (this.pendingFrames.length > 60) {
        this.pendingFrames = this.pendingFrames.slice(-60);
      }
      return;
    }

    for (const url of this.openRelays) {
      const ws = this.sockets.get(url);
      if (ws && ws.readyState === WebSocket.OPEN) {
        for (const f of frames) {
          try {
            ws.send(f);
          } catch {}
        }
      }
    }
  }

  disconnectAll(): void {
    this.started = false;
    this.pendingFrames = [];
    for (const ws of this.sockets.values()) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch {}
    }
    this.sockets.clear();
    this.openRelays.clear();
    this.authedRelays.clear();
    zeroizeBytes(this.authSecretKey);
    this.authSecretKey = null;
    this.authPubkeyHex = null;
    this.onStatusChange?.();
  }
}

export const nostrRelayPool = new NostrRelayPool();
