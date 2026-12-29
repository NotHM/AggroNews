import { describe, it, expect } from 'vitest';
import { buildStorySummaryParagraphs } from '../storySummarizer';
import {
  buildOneHourBroadcastQueue,
  encodeFloat32ToWav,
  isValidWavHeader,
  normalizeForSpokenNews,
  TARGET_CATCHUP_SECONDS,
} from '../broadcastScript';
import { EnrichedArticle, StoryCluster } from '../../types';

const makeArticle = (
  id: string,
  title: string,
  description: string,
  domain: string,
  name: string,
  bias: EnrichedArticle['outlet']['bias'],
  biasScore: number,
  factuality: EnrichedArticle['outlet']['factuality'] = 'high',
  owner = 'Test Media'
): EnrichedArticle => ({
  id,
  title,
  description,
  url: `https://${domain}/${id}`,
  sourceName: name,
  domain,
  publishedAt: new Date().toISOString(),
  category: 'world',
  feedSource: 'test',
  outlet: {
    domain,
    name,
    bias,
    biasScore,
    factuality,
    ownershipType: 'conglomerate',
    owner,
    country: 'US',
    paywall: false,
  },
  analysis: {
    algoVersion: 'AggroBias-v1.0',
    method: 'hybrid',
    priorScore: biasScore,
    lexicalScore: 0,
    clusterDivergenceScore: 0,
    empiricalOutletScore: 0,
    finalScore: biasScore,
    predictedBias: bias,
    confidence: 0.8,
    objectivityScore: 86,
    sensationalismScore: 10,
    sensationalismLevel: 'low',
    isOpinion: false,
    matchedSignals: [],
  },
});

describe('2-Paragraph Story Summarizer', () => {
  it('builds 2 distinct non-repetitive paragraphs for multi-outlet clusters', () => {
    const rep = makeArticle(
      '1',
      'Global energy pact signed by 40 nations in Geneva',
      'Diplomats from forty countries finalized a binding framework to expand grid storage capacity by 35% before 2030. Officials confirmed the treaty sets annual verification milestones and creates a $12 billion transition fund. The agreement follows six months of technical negotiations across regional blocs.',
      'reuters.com',
      'Reuters',
      'center',
      0,
      'very-high',
      'Thomson Reuters'
    );
    const left = makeArticle(
      '2',
      'Clean energy treaty pushes faster shift away from fossil fuels',
      'Climate advocates welcomed the new Geneva agreement while urging stronger enforcement measures on industrial emitters.',
      'theguardian.com',
      'The Guardian',
      'left',
      -1.5,
      'high',
      'Scott Trust'
    );
    const right = makeArticle(
      '3',
      'Critics question cost of Geneva energy mandate for consumers',
      'Industry groups warned that compliance targets could increase electricity prices in manufacturing states during the first five years.',
      'foxnews.com',
      'Fox News',
      'right',
      1.7,
      'mixed',
      'Fox Corp'
    );

    const paragraphs = buildStorySummaryParagraphs({
      group: [rep, left, right],
      representative: rep,
      bias: {
        left: 1,
        leanLeft: 0,
        center: 1,
        leanRight: 0,
        right: 1,
        unrated: 0,
        ratedTotal: 3,
        leftGroupPct: 33,
        centerPct: 34,
        rightGroupPct: 33,
      },
      blindspot: null,
      framing: {
        leftTerms: ['clean', 'advocates'],
        centerTerms: ['binding', 'storage'],
        rightTerms: ['cost', 'consumers'],
      },
      analysisSummary: {
        avgObjectivity: 84,
        avgSensationalism: 12,
        rhetoricalSpread: 3.2,
        algoRatedCount: 3,
      },
    });

    expect(paragraphs.length).toBe(2);
    expect(paragraphs[0].length).toBeGreaterThanOrEqual(180);
    expect(paragraphs[1].length).toBeGreaterThanOrEqual(140);
    expect(paragraphs[1]).toContain('33% Left/Lean-Left');
    expect(paragraphs[1]).toContain('The Guardian');
    expect(paragraphs[1]).toContain('Fox News');
    expect(paragraphs[0]).not.toMatch(/<[^>]+>/);
  });

  it('builds 2 grounded paragraphs even for headline-only single-outlet articles', () => {
    const solo = makeArticle(
      's1',
      'Central bank signals pause on quarterly rate adjustments',
      '',
      'apnews.com',
      'Associated Press',
      'center',
      0,
      'very-high',
      'AP Cooperative'
    );

    const paragraphs = buildStorySummaryParagraphs({
      group: [solo],
      representative: solo,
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
      framing: { leftTerms: [], centerTerms: ['bank'], rightTerms: [] },
      analysisSummary: {
        avgObjectivity: 90,
        avgSensationalism: 6,
        rhetoricalSpread: 0,
        algoRatedCount: 1,
      },
    });

    expect(paragraphs.length).toBe(2);
    expect(paragraphs[0].length).toBeGreaterThanOrEqual(150);
    expect(paragraphs[1]).toContain('AP Cooperative');
    expect(paragraphs[1]).toContain('90/100 objectivity');
  });
});

describe('Broadcast Script & WAV Encoder', () => {
  it('normalizes currency, percentages, U.S., and shouting ALL-CAPS for natural speech', () => {
    const out = normalizeForSpokenNews('BREAKING: U.S. inflation drops to 2.4% amid $1.8B tech shift');
    expect(out).toContain('breaking');
    expect(out).toContain('US');
    expect(out).toContain('2.4 percent');
    expect(out).toContain('1.8 billion dollars');
  });

  it('encodes valid 24 kHz 16-bit mono RIFF WAV buffers', () => {
    const samples = new Float32Array(2400);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((i / 24000) * 440 * Math.PI * 2) * 0.5;
    }
    const wav = encodeFloat32ToWav(samples, 24000);
    const bytes = new Uint8Array(wav);
    expect(isValidWavHeader(bytes)).toBe(true);
    expect(wav.byteLength).toBe(44 + samples.length * 2);
  });

  it('builds a 1-hour broadcast queue with a fast-start opening segment', () => {
    const clusters: StoryCluster[] = Array.from({ length: 200 }, (_, i) => ({
      id: `story-${i}`,
      headline: `Major development ${i + 1} shapes global energy and trade policy`,
      summary: 'Summary text.',
      summaryParagraphs: [
        'Diplomats from forty countries finalized a comprehensive framework to stabilize grid storage capacity before 2030. Officials confirmed new verification milestones and funding structures across regional blocs.',
        'Across five reporting outlets, coverage splits evenly across the spectrum with high objectivity and restrained factual reporting.',
      ],
      category: 'world',
      latestPublishedAt: new Date().toISOString(),
      articles: [],
      uniqueOutletCount: 5,
      bias: {
        left: 1, leanLeft: 1, center: 1, leanRight: 1, right: 1, unrated: 0, ratedTotal: 5,
        leftGroupPct: 40, centerPct: 20, rightGroupPct: 40,
      },
      blindspot: null,
      factualitySummary: { 'very-high': 2, high: 3, 'mostly-factual': 0, mixed: 0, low: 0, unknown: 0 },
      ownershipSummary: { independent: 2, public: 1, nonprofit: 1, conglomerate: 1, billionaire: 0, state: 0, unknown: 0 },
      framing: { leftTerms: [], centerTerms: [], rightTerms: [] },
      keywords: [],
      rankScore: 100 - i,
    }));

    const queue = buildOneHourBroadcastQueue(clusters, TARGET_CATCHUP_SECONDS);
    expect(queue.length).toBeGreaterThan(20);
    expect(queue[0].text.split(/\s+/).length).toBeLessThanOrEqual(25);
    const totalEst = queue.reduce((s, q) => s + q.estimatedDurationSec, 0);
    expect(totalEst).toBeGreaterThanOrEqual(TARGET_CATCHUP_SECONDS - 15);
  });
});
