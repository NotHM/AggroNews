import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveUnlinkableVoterToken,
  isValidVoteDelta,
  p2pVotes,
} from '../../services/p2pVotes';
import {
  getArticleVoteKey,
  inferPersonalBiasProfile,
  scoreToAffinityRating,
} from '../personalBiasAlgo';
import {
  getReadingHistoryEntries,
  recordArticleRead,
} from '../readingHistory';
import {
  purgeAllClientData,
  recordSpaNavigation,
  resetSpaNavigationDepth,
} from '../../services/privacyPurge';
import {
  EnrichedArticle,
  LocalVoteSignalRecord,
  P2PVoteDelta,
  StoryCluster,
} from '../../types';

function makeLocalVote(overrides: Partial<LocalVoteSignalRecord>): LocalVoteSignalRecord {
  return {
    targetKey: overrides.targetKey || `story-${Math.random().toString(36).slice(2, 8)}`,
    kind: overrides.kind || 'story',
    vote: overrides.vote ?? 1,
    seq: overrides.seq ?? 1,
    votedAt: overrides.votedAt || new Date().toISOString(),
    headline: overrides.headline || 'Sample headline',
    category: overrides.category || 'politics',
    itemBiasScore: overrides.itemBiasScore ?? 0,
    predictedBias: overrides.predictedBias || scoreToAffinityRating(overrides.itemBiasScore ?? 0),
    leftShare: overrides.leftShare ?? 0.33,
    centerShare: overrides.centerShare ?? 0.34,
    rightShare: overrides.rightShare ?? 0.33,
    objectivityScore: overrides.objectivityScore ?? 80,
    sensationalismScore: overrides.sensationalismScore ?? 10,
    blindspotSide: overrides.blindspotSide ?? null,
    matchedTerms: overrides.matchedTerms || [],
  };
}

function makeMockStory(id: string, biasScore: number): StoryCluster {
  return {
    id,
    headline: `Story ${id}`,
    summary: 'Paragraph one.\n\nParagraph two.',
    summaryParagraphs: ['Paragraph one.', 'Paragraph two.'],
    category: 'politics',
    latestPublishedAt: new Date().toISOString(),
    articles: [
      {
        id: `a-${id}`,
        title: `Headline ${id}`,
        description: 'Desc',
        url: `https://example.com/${id}`,
        sourceName: 'Test Outlet',
        domain: 'example.com',
        publishedAt: new Date().toISOString(),
        category: 'politics',
        feedSource: 'test',
        outlet: {
          domain: 'example.com',
          name: 'Test Outlet',
          bias: scoreToAffinityRating(biasScore),
          biasScore,
          factuality: 'high',
          ownershipType: 'independent',
          owner: 'Independent',
          country: 'US',
          paywall: false,
        },
      },
    ],
    uniqueOutletCount: 1,
    bias: {
      left: biasScore < -0.25 ? 1 : 0,
      leanLeft: 0,
      center: Math.abs(biasScore) <= 0.25 ? 1 : 0,
      leanRight: 0,
      right: biasScore > 0.25 ? 1 : 0,
      unrated: 0,
      ratedTotal: 1,
      leftGroupPct: biasScore < -0.25 ? 100 : 0,
      centerPct: Math.abs(biasScore) <= 0.25 ? 100 : 0,
      rightGroupPct: biasScore > 0.25 ? 100 : 0,
    },
    blindspot: null,
    factualitySummary: {
      'very-high': 0,
      high: 1,
      'mostly-factual': 0,
      mixed: 0,
      low: 0,
      unknown: 0,
    },
    ownershipSummary: {
      independent: 1,
      public: 0,
      nonprofit: 0,
      conglomerate: 0,
      billionaire: 0,
      state: 0,
      unknown: 0,
    },
    framing: { leftTerms: [], centerTerms: [], rightTerms: [] },
    keywords: ['test'],
    rankScore: 50,
    analysisSummary: {
      avgObjectivity: 82,
      avgSensationalism: 12,
      rhetoricalSpread: 0,
      algoRatedCount: 1,
    },
  };
}

describe('deriveUnlinkableVoterToken', () => {
  it('is deterministic for the same salt+target, uncorrelated across targets, and rotates with salt', async () => {
    const saltA = 'a'.repeat(64);
    const saltB = 'b'.repeat(64);

    const t1 = await deriveUnlinkableVoterToken(saltA, 'story-alpha');
    const t1Repeat = await deriveUnlinkableVoterToken(saltA, 'story-alpha');
    const t2 = await deriveUnlinkableVoterToken(saltA, 'story-beta');
    const t1Rotated = await deriveUnlinkableVoterToken(saltB, 'story-alpha');

    expect(t1).toMatch(/^[0-9a-f]{24}$/);
    expect(t1).toBe(t1Repeat);
    expect(t1).not.toBe(t2);
    expect(t1).not.toBe(t1Rotated);
  });
});

describe('p2pVotes CRDT & validation', () => {
  beforeEach(async () => {
    await p2pVotes.purgeAllVotesAndDisconnect();
  });

  afterEach(async () => {
    await p2pVotes.purgeAllVotesAndDisconnect();
  });

  it('rejects malformed vote deltas and merges valid LWW deltas idempotently', () => {
    const nowBucket = Math.floor(Date.now() / 60_000) * 60_000;
    const valid: P2PVoteDelta = {
      targetKey: 'story-crdt-1',
      voterToken: '0123456789abcdef01234567',
      vote: 1,
      seq: 1,
      tsBucket: nowBucket,
    };

    expect(isValidVoteDelta(valid)).toBe(true);
    expect(isValidVoteDelta({ ...valid, vote: 99 })).toBe(false);
    expect(isValidVoteDelta({ ...valid, voterToken: 'bad' })).toBe(false);
    expect(isValidVoteDelta({ ...valid, seq: 0 })).toBe(false);
    expect(isValidVoteDelta({ ...valid, tsBucket: Date.now() + 9_999_999 })).toBe(false);

    expect(p2pVotes.ingestRemoteDelta(valid)).toBe(true);
    expect(p2pVotes.ingestRemoteDelta(valid)).toBe(false); // replay idempotent
    expect(p2pVotes.getTally('story-crdt-1')).toEqual({ up: 1, down: 0, score: 1, myVote: 0 });

    // Higher seq flips vote from +1 to -1
    expect(p2pVotes.ingestRemoteDelta({ ...valid, vote: -1, seq: 2 })).toBe(true);
    expect(p2pVotes.getTally('story-crdt-1')).toEqual({ up: 0, down: 1, score: -1, myVote: 0 });

    // Stale seq is ignored
    expect(p2pVotes.ingestRemoteDelta({ ...valid, vote: 1, seq: 1 })).toBe(false);
    expect(p2pVotes.getTally('story-crdt-1')).toEqual({ up: 0, down: 1, score: -1, myVote: 0 });
  });

  it('supports toggling +1 -> -1 -> 0 and full purge disconnect', async () => {
    const story = makeMockStory('story-toggle-1', -0.8);

    const tUp = await p2pVotes.voteStory(story, 1);
    expect(tUp).toEqual({ up: 1, down: 0, score: 1, myVote: 1 });

    const tDown = await p2pVotes.voteStory(story, -1);
    expect(tDown).toEqual({ up: 0, down: 1, score: -1, myVote: -1 });

    const tCleared = await p2pVotes.voteStory(story, -1);
    expect(tCleared).toEqual({ up: 0, down: 0, score: 0, myVote: 0 });

    await p2pVotes.voteStory(story, 1);
    expect(p2pVotes.getLocalVotes().length).toBe(1);

    const retracted = await p2pVotes.purgeAllVotesAndDisconnect();
    expect(retracted).toBe(1);
    expect(p2pVotes.getLocalVotes().length).toBe(0);
    expect(p2pVotes.getTally(story.id)).toEqual({ up: 0, down: 0, score: 0, myVote: 0 });
  });
});

describe('AggroAffinity-v1.0 personalBiasAlgo', () => {
  it('returns unrated empty state with zero signals', () => {
    const p = inferPersonalBiasProfile([], []);
    expect(p.hasSignals).toBe(false);
    expect(p.inferredBias).toBe('unrated');
    expect(p.confidence).toBe(0);
    expect(p.editorialArchetype).toBe('Undetermined');
  });

  it('infers Left affinity from left upvotes and right downvotes', () => {
    const votes = [
      makeLocalVote({ vote: 1, itemBiasScore: -1.4, leftShare: 1, centerShare: 0, rightShare: 0 }),
      makeLocalVote({ vote: 1, itemBiasScore: -0.9, leftShare: 0.8, centerShare: 0.2, rightShare: 0 }),
      makeLocalVote({ vote: -1, itemBiasScore: 1.5, leftShare: 0, centerShare: 0, rightShare: 1 }),
    ];
    const p = inferPersonalBiasProfile(votes, []);
    expect(p.hasSignals).toBe(true);
    expect(p.inferredScore).toBeLessThan(-0.85);
    expect(p.inferredBias).toBe('left');
    expect(p.affinityLeftPct).toBeGreaterThan(p.affinityRightPct);
  });

  it('infers Right affinity from right upvotes and left downvotes', () => {
    const votes = [
      makeLocalVote({ vote: 1, itemBiasScore: 1.4, leftShare: 0, centerShare: 0, rightShare: 1 }),
      makeLocalVote({ vote: 1, itemBiasScore: 0.95, leftShare: 0, centerShare: 0.2, rightShare: 0.8 }),
      makeLocalVote({ vote: -1, itemBiasScore: -1.35, leftShare: 1, centerShare: 0, rightShare: 0 }),
    ];
    const p = inferPersonalBiasProfile(votes, []);
    expect(p.inferredScore).toBeGreaterThan(0.85);
    expect(p.inferredBias).toBe('right');
    expect(p.affinityRightPct).toBeGreaterThan(p.affinityLeftPct);
  });

  it('infers Anti-Spin Centrist when favoring high-objectivity center and avoiding polarized spin', () => {
    const votes = [
      makeLocalVote({ vote: 1, itemBiasScore: 0.02, objectivityScore: 93, sensationalismScore: 6, leftShare: 0.3, centerShare: 0.4, rightShare: 0.3 }),
      makeLocalVote({ vote: -1, itemBiasScore: -1.5, objectivityScore: 45, sensationalismScore: 52, leftShare: 1, centerShare: 0, rightShare: 0 }),
      makeLocalVote({ vote: -1, itemBiasScore: 1.5, objectivityScore: 44, sensationalismScore: 55, leftShare: 0, centerShare: 0, rightShare: 1 }),
    ];
    const p = inferPersonalBiasProfile(votes, []);
    expect(Math.abs(p.inferredScore)).toBeLessThan(0.25);
    expect(p.inferredBias).toBe('center');
    expect(p.spinTolerance).toBe('low');
    expect(p.objectivityAffinity).toBeGreaterThanOrEqual(78);
  });

  it('prevents neutral tragedy downvotes from distorting directional bias', () => {
    const votes = [
      makeLocalVote({ vote: -1, itemBiasScore: 0, objectivityScore: 90, sensationalismScore: 8 }),
      makeLocalVote({ vote: -1, itemBiasScore: 0.02, objectivityScore: 88, sensationalismScore: 7 }),
    ];
    const p = inferPersonalBiasProfile(votes, []);
    expect(Math.abs(p.inferredScore)).toBeLessThan(0.1);
    expect(p.inferredBias).toBe('center');
  });

  it('derives stable canonical article vote keys ignoring trailing slash and case', () => {
    const k1 = getArticleVoteKey({ id: '1', url: 'https://Example.com/news/story/' });
    const k2 = getArticleVoteKey({ id: '2', url: 'https://example.com/news/story' });
    expect(k1).toBe(k2);
    expect(k1.startsWith('art-')).toBe(true);
  });
});

describe('purgeAllClientData', () => {
  it('clears localStorage, sessionStorage, cookies, reading history, P2P votes, and URL hash', async () => {
    const lsStore = new Map<string, string>();
    const ssStore = new Map<string, string>();
    let cookieJar = 'aggronews_test_cookie=1; other=2';
    const replaceStateSpy = vi.fn();

    vi.stubGlobal('localStorage', {
      get length() { return lsStore.size; },
      getItem: (k: string) => lsStore.get(k) ?? null,
      setItem: (k: string, v: string) => { lsStore.set(k, String(v)); },
      removeItem: (k: string) => { lsStore.delete(k); },
      clear: () => { lsStore.clear(); },
    });
    vi.stubGlobal('sessionStorage', {
      get length() { return ssStore.size; },
      getItem: (k: string) => ssStore.get(k) ?? null,
      setItem: (k: string, v: string) => { ssStore.set(k, String(v)); },
      removeItem: (k: string) => { ssStore.delete(k); },
      clear: () => { ssStore.clear(); },
    });
    vi.stubGlobal('document', {
      get cookie() { return cookieJar; },
      set cookie(val: string) {
        if (val.includes('max-age=0')) {
          const name = val.split('=')[0].trim();
          cookieJar = cookieJar
            .split(';')
            .map(s => s.trim())
            .filter(s => s && !s.startsWith(`${name}=`))
            .join('; ');
        } else {
          cookieJar = cookieJar ? `${cookieJar}; ${val}` : val;
        }
      },
      title: 'AggroNews — Dirty',
      querySelector: () => null,
    });
    vi.stubGlobal('window', {
      location: { hostname: 'localhost', pathname: '/AggroNews/', hash: '#/my-bias' },
      history: {
        go: vi.fn(),
        replaceState: replaceStateSpy,
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getSelection: () => ({ removeAllRanges: vi.fn() }),
    });

    try {
      lsStore.set('foo', 'bar');
      ssStore.set('tmp', '123');
      recordSpaNavigation();

      const art = makeMockStory('s1', 0.5).articles[0] as EnrichedArticle;
      recordArticleRead(art, 's1');
      await p2pVotes.voteStory(makeMockStory('s2', -0.9), 1);

      expect(getReadingHistoryEntries().length).toBe(1);
      expect(p2pVotes.getLocalVotes().length).toBe(1);

      const report = await purgeAllClientData();

      expect(report.votesRetracted).toBe(1);
      expect(report.localStorageKeysCleared).toBeGreaterThanOrEqual(2);
      expect(report.sessionStorageKeysCleared).toBe(1);
      expect(report.cookiesCleared).toBe(2);
      expect(report.historyEntriesRewound).toBe(1);

      expect(lsStore.size).toBe(0);
      expect(ssStore.size).toBe(0);
      expect(cookieJar).toBe('');
      expect(getReadingHistoryEntries().length).toBe(0);
      expect(p2pVotes.getLocalVotes().length).toBe(0);
      expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/AggroNews/');
    } finally {
      resetSpaNavigationDepth();
      vi.unstubAllGlobals();
    }
  });
});
