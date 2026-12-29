import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  createXWingSessionKeypair,
  decapsulateXWingPeerKey,
  decryptRelayVoteEnvelope,
  deriveBlindedEpochTag,
  deriveBlindedTargetTag,
  encapsulateXWingPeerKey,
  encryptRelayVoteEnvelope,
  generatePqMasterSeed,
  signPqVoteDelta,
  verifyPqVoteDelta,
  zeroizeBytes,
} from '../pqCrypto';
import { p2pVotes } from '../../services/p2pVotes';
import { addOrUpdateCustomFeed, clearCustomFeeds, loadCustomFeeds } from '../../services/customFeeds';
import { clearRelayConfig, loadRelayConfig, saveRelayConfig } from '../../services/nostrRelayPool';
import { purgeAllClientData } from '../../services/privacyPurge';
import { StoryCluster } from '../../types';

function makeStory(id: string): StoryCluster {
  return {
    id,
    headline: `Story ${id}`,
    summary: 'Para one.\n\nPara two.',
    summaryParagraphs: ['Para one.', 'Para two.'],
    category: 'world',
    latestPublishedAt: new Date().toISOString(),
    articles: [
      {
        id: `a-${id}`,
        title: `Story ${id}`,
        description: 'Desc',
        url: `https://reuters.com/${id}`,
        sourceName: 'Reuters',
        domain: 'reuters.com',
        publishedAt: new Date().toISOString(),
        category: 'world',
        feedSource: 'test',
        outlet: {
          domain: 'reuters.com',
          name: 'Reuters',
          bias: 'center',
          biasScore: 0,
          factuality: 'very-high',
          ownershipType: 'conglomerate',
          owner: 'Thomson Reuters',
          country: 'UK',
          paywall: false,
          accessTier: 'free',
        },
      },
    ],
    uniqueOutletCount: 1,
    bias: {
      left: 0,
      leanLeft: 0,
      center: 1,
      leanRight: 0,
      right: 0,
      unrated: 0,
      ratedTotal: 1,
      leftGroupPct: 0,
      centerPct: 100,
      rightGroupPct: 0,
    },
    blindspot: null,
    factualitySummary: {
      'very-high': 1,
      high: 0,
      'mostly-factual': 0,
      mixed: 0,
      low: 0,
      unknown: 0,
    },
    ownershipSummary: {
      independent: 0,
      public: 0,
      nonprofit: 0,
      conglomerate: 1,
      billionaire: 0,
      state: 0,
      unknown: 0,
    },
    framing: { leftTerms: [], centerTerms: [], rightTerms: [] },
    keywords: ['story'],
    rankScore: 50,
  };
}

describe('post-quantum cryptography (FIPS 204 ML-DSA-65 & FIPS 203 X-Wing)', () => {
  it('derives unlinkable per-target ML-DSA-65 signatures and rejects forged modifications', () => {
    const seed = generatePqMasterSeed();
    const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;

    const s1 = signPqVoteDelta(seed, 'story-one', 1, 1, tsBucket);
    const s2 = signPqVoteDelta(seed, 'story-two', 1, 1, tsBucket);

    expect(s1.delta.pqAlg).toBe('ML-DSA-65');
    expect(s1.delta.voterToken).not.toBe(s2.delta.voterToken);
    expect(s1.delta.pqPubKey).not.toBe(s2.delta.pqPubKey);
    expect(s1.nostrPublicKeyHex).not.toBe(s2.nostrPublicKeyHex);

    expect(verifyPqVoteDelta(s1.delta)).toBe(true);
    expect(verifyPqVoteDelta({ ...s1.delta, vote: -1 })).toBe(false);
    expect(verifyPqVoteDelta({ ...s1.delta, seq: 2 })).toBe(false);
    expect(verifyPqVoteDelta({ ...s1.delta, voterToken: s2.delta.voterToken })).toBe(false);

    zeroizeBytes(seed);
    expect(seed.every(b => b === 0)).toBe(true);
  });

  it('negotiates identical X-Wing (ML-KEM-768+X25519) session keys and protects AES-256-GCM tunnels', async () => {
    const receiver = createXWingSessionKeypair();
    const { cipherTextB64, sessionKey32: senderKey } = encapsulateXWingPeerKey(receiver.publicKeyB64);
    const receiverKey = decapsulateXWingPeerKey(cipherTextB64, receiver.secretKey);

    expect(senderKey).toEqual(receiverKey);

    const aad = new TextEncoder().encode('aggronews-xwing-test');
    const pt = new TextEncoder().encode('{"hello":"post-quantum"}');
    const ct = await aesGcmEncrypt(senderKey, pt, aad);
    const dec = await aesGcmDecrypt(receiverKey, ct, aad);
    expect(dec).toEqual(pt);

    const wrongAad = new TextEncoder().encode('wrong-aad');
    expect(await aesGcmDecrypt(receiverKey, ct, wrongAad)).toBeNull();

    zeroizeBytes(senderKey);
    zeroizeBytes(receiverKey);
    zeroizeBytes(receiver.secretKey);
  });

  it('blinds NIP-78 target tags and encrypts/decrypts relay vote envelopes with room key isolation', async () => {
    const seed = generatePqMasterSeed();
    const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
    const { delta } = signPqVoteDelta(seed, 'story-secret-42', 1, 1, tsBucket);

    const tagA = deriveBlindedTargetTag('story-secret-42', 'room-alpha');
    const tagB = deriveBlindedTargetTag('story-secret-42', 'room-beta');
    expect(tagA).not.toContain('story-secret-42');
    expect(tagA).not.toBe(tagB);

    const epochTag = deriveBlindedEpochTag('room-alpha', Date.now(), 0);
    expect(epochTag).toMatch(/^[0-9a-f]{20}$/);

    const ct = await encryptRelayVoteEnvelope(delta, 'room-alpha');
    expect(ct).not.toContain('story-secret-42');

    const ok = await decryptRelayVoteEnvelope(ct, 'room-alpha');
    expect(ok).toEqual(delta);
    expect(verifyPqVoteDelta(ok!)).toBe(true);

    const wrongRoom = await decryptRelayVoteEnvelope(ct, 'room-beta');
    expect(wrongRoom).toBeNull();
  });
});

describe('p2pVotes strict PQ verification & purge cleanup', () => {
  beforeEach(async () => {
    await p2pVotes.purgeAllVotesAndDisconnect();
    clearCustomFeeds();
    clearRelayConfig();
  });

  afterEach(async () => {
    await p2pVotes.purgeAllVotesAndDisconnect();
    clearCustomFeeds();
    clearRelayConfig();
  });

  it('rejects unsigned or forged PQ deltas on ingestSignedNetworkDelta and accepts valid ML-DSA-65 deltas', () => {
    const seed = generatePqMasterSeed();
    const tsBucket = Math.floor(Date.now() / 60_000) * 60_000;
    const { delta } = signPqVoteDelta(seed, 'story-net-1', 1, 1, tsBucket);

    expect(
      p2pVotes.ingestSignedNetworkDelta({
        targetKey: 'story-net-1',
        voterToken: '0123456789abcdef01234567',
        vote: 1,
        seq: 1,
        tsBucket,
      })
    ).toBe(false);

    expect(p2pVotes.ingestSignedNetworkDelta({ ...delta, vote: -1 })).toBe(false);
    expect(p2pVotes.ingestSignedNetworkDelta(delta)).toBe(true);
    expect(p2pVotes.getMeshStatus().pqVerifiedVotes).toBe(1);
  });

  it('clears custom RSS feeds, relay config, and PQ votes on purgeAllClientData', async () => {
    const lsStore = new Map<string, string>();
    const prevLs = (globalThis as { localStorage?: unknown }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() { return lsStore.size; },
        getItem: (k: string) => lsStore.get(k) ?? null,
        setItem: (k: string, v: string) => { lsStore.set(k, String(v)); },
        removeItem: (k: string) => { lsStore.delete(k); },
        clear: () => { lsStore.clear(); },
      },
    });
    try {
      addOrUpdateCustomFeed({
        id: 'c1',
        url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
        title: 'BBC World',
        domain: 'bbc.co.uk',
        category: 'world',
        enabled: true,
        directOnly: false,
        addedAt: new Date().toISOString(),
      });
      saveRelayConfig({
        enabled: false,
        relays: ['wss://relay.primal.net'],
        roomKey: 'private-test-room',
      });
      await p2pVotes.voteStory(makeStory('story-purge-pq'), 1);

      expect(loadCustomFeeds()).toHaveLength(1);
      expect(loadRelayConfig().roomKey).toBe('private-test-room');
      expect(p2pVotes.getLocalVotes()).toHaveLength(1);

      await purgeAllClientData();

      expect(lsStore.size).toBe(0);
      expect(loadCustomFeeds()).toHaveLength(0);
      expect(loadRelayConfig().enabled).toBe(true);
      expect(loadRelayConfig().roomKey).toBe('public-global-v1');
      expect(p2pVotes.getLocalVotes()).toHaveLength(0);
      expect(p2pVotes.getMeshStatus().pqVerifiedVotes).toBe(0);
    } finally {
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLs });
      }
    }
  });
});
