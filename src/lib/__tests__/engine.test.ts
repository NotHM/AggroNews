import { describe, it, expect, beforeEach } from 'vitest';
import {
  normalizeDomain,
  extractDomainFromIconUrl,
  resolveOutlet,
  parseOutletRegistryPayload,
} from '../../services/outletRegistry';
import { sanitizeExternalUrl, stripHtmlToText, parseRssXmlBrowser } from '../../services/newsFetcher';
import { computeBiasBreakdown, detectBlindspot } from '../biasMath';
import { normalizeHeadline, buildStoryClusters, analyzeAndClusterCorpus } from '../clustering';
import {
  analyzeArticleBias,
  analyzeTextSignals,
  computeEmpiricalOutletStats,
  scoreToBiasRating,
} from '../biasAnalyzer';
import { recordArticleRead, getReadingProfile, clearReadingHistory } from '../readingHistory';
import { EnrichedArticle, RawArticle, OutletInfo } from '../../types';

describe('AggroNews Engine & AggroBias v1.0 Unit Tests', () => {
  describe('Outlet Registry & Normalization', () => {
    it('parses object-map outlets.json payloads as well as array payloads', () => {
      const mapPayload = {
        'reuters.com': {
          domain: 'reuters.com',
          name: 'Reuters',
          bias: 'center',
          biasScore: 0,
          factuality: 'very-high',
          ownershipType: 'conglomerate',
          owner: 'Thomson Reuters',
          country: 'GB',
          paywall: false,
        },
        'foxnews.com': {
          domain: 'foxnews.com',
          name: 'Fox News',
          bias: 'right',
          biasScore: 1.7,
          factuality: 'mixed',
          ownershipType: 'conglomerate',
          owner: 'Fox Corp',
          country: 'US',
          paywall: false,
        },
      };
      const parsedMap = parseOutletRegistryPayload(mapPayload);
      expect(Object.keys(parsedMap).length).toBe(2);
      expect(parsedMap['reuters.com'].name).toBe('Reuters');
      expect(parsedMap['foxnews.com'].bias).toBe('right');

      const parsedArr = parseOutletRegistryPayload({ outlets: Object.values(mapPayload) });
      expect(Object.keys(parsedArr).length).toBe(2);
    });

    it('normalizes domains correctly (strips prefixes, ports, paths)', () => {
      expect(normalizeDomain('https://www.reuters.com/world/')).toBe('reuters.com');
      expect(normalizeDomain('m.bbc.co.uk')).toBe('bbc.co.uk');
      expect(normalizeDomain('https://abcnews.go.com/Politics/story')).toBe('abcnews.go.com');
      expect(normalizeDomain('edition.cnn.com:8080')).toBe('cnn.com');
    });

    it('extracts domain from favicon icon URL', () => {
      const iconUrl = 'https://encrypted-tbn2.gstatic.com/faviconV2?url=https://www.reuters.com&client=NEWS_GEOMETRY';
      expect(extractDomainFromIconUrl(iconUrl)).toBe('reuters.com');
      expect(extractDomainFromIconUrl(undefined)).toBeNull();
    });

    it('resolves outlets with exact, suffix, alias or unrated fallback', () => {
      const registry: Record<string, OutletInfo> = {
        'reuters.com': {
          domain: 'reuters.com',
          name: 'Reuters',
          bias: 'center',
          biasScore: 0,
          factuality: 'very-high',
          ownershipType: 'independent',
          owner: 'Thomson Reuters',
          country: 'GB',
          paywall: false,
          aliases: ['Reuters News'],
        },
      };

      expect(resolveOutlet(registry, 'sub.reuters.com').name).toBe('Reuters');
      expect(resolveOutlet(registry, 'unknown.com', 'Reuters News').name).toBe('Reuters');
      const fallback = resolveOutlet(registry, 'unknown.com', 'Random Blog');
      expect(fallback.bias).toBe('unrated');
      expect(fallback.factuality).toBe('unknown');
    });
  });

  describe('News Fetcher Helpers & XML/RDF Parser', () => {
    it('sanitizes external URLs and blocks javascript/data schemes', () => {
      expect(sanitizeExternalUrl('https://example.com/news')).toBe('https://example.com/news');
      expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
      expect(sanitizeExternalUrl('data:text/html,...')).toBeNull();
      expect(sanitizeExternalUrl('not-a-url')).toBeNull();
    });

    it('strips HTML tags and decodes entities', () => {
      const html = '<p>Hello &amp; welcome to <b>AggroNews</b>!</p>';
      expect(stripHtmlToText(html)).toBe('Hello & welcome to AggroNews!');
    });

    it('parses RSS 2.0, Atom <entry>, and RDF <item rdf:about="..."> feeds', () => {
      const rss = `<rss><channel><item><title>RSS Story</title><link>https://example.com/rss</link><description>Summary here</description><pubDate>Mon, 28 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
      const parsedRss = parseRssXmlBrowser(rss, 'world', 'Example', 'example.com', 'direct');
      expect(parsedRss.length).toBe(1);
      expect(parsedRss[0].title).toBe('RSS Story');

      const rdf = `<rdf:RDF><item rdf:about="https://dw.com/en/1"><title>RDF DW Story</title><link>https://dw.com/en/1</link><description>DW Desc</description></item></rdf:RDF>`;
      const parsedRdf = parseRssXmlBrowser(rdf, 'world', 'DW', 'dw.com', 'direct');
      expect(parsedRdf.length).toBe(1);
      expect(parsedRdf[0].title).toBe('RDF DW Story');

      const atom = `<feed><entry xml:lang="en"><title>Atom Entry</title><link href="https://theverge.com/1"/><summary>Tech update</summary></entry></feed>`;
      const parsedAtom = parseRssXmlBrowser(atom, 'technology', 'The Verge', 'theverge.com', 'direct');
      expect(parsedAtom.length).toBe(1);
      expect(parsedAtom[0].url).toBe('https://theverge.com/1');
    });
  });

  describe('AggroBias v1.0 Open-Source Algorithm', () => {
    it('scores left-framed text negative and right-framed text positive', () => {
      const left = analyzeTextSignals(
        'Fossil fuel lobby stalls green transition as climate crisis worsens wealth inequality',
        'Critics blame corporate greed and dark money for blocking voting rights.'
      );
      const right = analyzeTextSignals(
        'Border crisis intensifies as lawmakers warn of open borders and illegal aliens',
        'Critics blast radical left agenda and government overreach threatening energy independence.'
      );
      expect(left.lexicalScore).toBeLessThan(-0.8);
      expect(right.lexicalScore).toBeGreaterThan(0.8);
    });

    it('detects neutral fact-anchored wire copy with high objectivity', () => {
      const neutral = analyzeTextSignals(
        'Federal Reserve holds benchmark rate at 4.25%, officials said data shows slower inflation',
        'According to a quarterly statement, researchers confirmed federal data showed a 2 percent decline.'
      );
      expect(Math.abs(neutral.lexicalScore)).toBeLessThan(0.1);
      expect(neutral.objectivityScore).toBeGreaterThanOrEqual(80);
      expect(neutral.sensationalismLevel).toBe('low');
    });

    it('flags loaded tabloid language and ALL-CAPS emphasis as high sensationalism', () => {
      const spin = analyzeTextSignals(
        'BOMBSHELL: Senator EVISCERATES rival in SHOCKING meltdown over reckless scheme!',
        'Outrage and chaos erupt after a brutal, humiliating backlash.'
      );
      expect(spin.sensationalismScore).toBeGreaterThanOrEqual(40);
      expect(spin.sensationalismLevel).toBe('high');
      expect(spin.matchedSignals.some(s => s.category === 'loaded-language')).toBe(true);
    });

    it('dampens partisan cues when explicitly negated', () => {
      const direct = analyzeTextSignals('Lawmakers cite border crisis in new bill', '');
      const negated = analyzeTextSignals('Report rejects border crisis claim in new bill', '');
      expect(negated.lexicalScore).toBeLessThan(direct.lexicalScore);
    });

    it('supports algo-only and hybrid modes and shrinks low-sample empirical outlet stats', () => {
      const unratedOutlet: OutletInfo = {
        domain: 'newblog.example',
        name: 'New Blog',
        bias: 'unrated',
        biasScore: 0,
        factuality: 'unknown',
        ownershipType: 'unknown',
        owner: 'Unknown',
        country: 'US',
        paywall: false,
      };
      const pure = analyzeArticleBias({
        title: 'Critics blame corporate greed and climate crisis for rising costs',
        outlet: unratedOutlet,
        mode: 'algo-only',
      });
      expect(pure.predictedBias === 'left' || pure.predictedBias === 'lean-left').toBe(true);
      expect(pure.priorScore).toBeNull();

      const stats = computeEmpiricalOutletStats([
        { domain: 'a.com', name: 'A', priorBias: 'unrated', priorScore: null, rawAlgoScore: 1.5, objectivityScore: 60, sensationalismScore: 30 },
      ], 4);
      // 1 sample gets shrunk strongly toward 0 instead of sticking at 1.5
      expect(stats['a.com'].measuredScore).toBeLessThan(0.8);
      expect(stats['a.com'].measuredScore).toBeGreaterThan(0);
      expect(scoreToBiasRating(0, 0.05)).toBe('unrated');
    });
  });

  describe('Bias Math & Blindspot Analysis', () => {
    const mockRegistry: Record<string, OutletInfo> = {
      'left.com': { domain: 'left.com', name: 'Left Outlet', bias: 'left', biasScore: -2, factuality: 'high', ownershipType: 'independent', owner: 'A', country: 'US', paywall: false },
      'center.com': { domain: 'center.com', name: 'Center Outlet', bias: 'center', biasScore: 0, factuality: 'very-high', ownershipType: 'independent', owner: 'B', country: 'US', paywall: false },
      'right1.com': { domain: 'right1.com', name: 'Right Outlet 1', bias: 'right', biasScore: 2, factuality: 'high', ownershipType: 'independent', owner: 'C', country: 'US', paywall: false },
      'right2.com': { domain: 'right2.com', name: 'Right Outlet 2', bias: 'right', biasScore: 2, factuality: 'high', ownershipType: 'independent', owner: 'D', country: 'US', paywall: false },
      'unrated.com': { domain: 'unrated.com', name: 'Unrated Outlet', bias: 'unrated', biasScore: 0, factuality: 'unknown', ownershipType: 'unknown', owner: 'E', country: 'US', paywall: false },
    };

    it('computes distinct-outlet bias breakdown and excludes unrated from center', () => {
      const articles: EnrichedArticle[] = [
        { id: '1', title: 'A', description: '', url: 'https://left.com/1', sourceName: 'Left', domain: 'left.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['left.com'] },
        { id: '2', title: 'A2', description: '', url: 'https://left.com/2', sourceName: 'Left', domain: 'left.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['left.com'] },
        { id: '3', title: 'B', description: '', url: 'https://center.com/1', sourceName: 'Center', domain: 'center.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['center.com'] },
        { id: '4', title: 'C', description: '', url: 'https://right1.com/1', sourceName: 'Right1', domain: 'right1.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['right1.com'] },
        { id: '5', title: 'D', description: '', url: 'https://right2.com/1', sourceName: 'Right2', domain: 'right2.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['right2.com'] },
        { id: '6', title: 'E', description: '', url: 'https://unrated.com/1', sourceName: 'Unrated', domain: 'unrated.com', publishedAt: new Date().toISOString(), category: 'world', feedSource: 'test', outlet: mockRegistry['unrated.com'] },
      ];

      const breakdown = computeBiasBreakdown(articles);
      expect(breakdown.left).toBe(1);
      expect(breakdown.center).toBe(1);
      expect(breakdown.right).toBe(2);
      expect(breakdown.unrated).toBe(1);
      expect(breakdown.ratedTotal).toBe(4);
    });

    it('detects primary and emerging blindspots correctly', () => {
      const primaryBlindspot = detectBlindspot({
        left: 1, leanLeft: 0, center: 0, leanRight: 0, right: 4, unrated: 0, ratedTotal: 5,
        leftGroupPct: 10, centerPct: 0, rightGroupPct: 90,
      });
      expect(primaryBlindspot?.side).toBe('left');
      expect(primaryBlindspot?.emerging).toBe(false);

      const emergingBlindspot = detectBlindspot({
        left: 0, leanLeft: 0, center: 0, leanRight: 0, right: 2, unrated: 0, ratedTotal: 2,
        leftGroupPct: 0, centerPct: 0, rightGroupPct: 100,
      });
      expect(emergingBlindspot?.side).toBe('left');
      expect(emergingBlindspot?.emerging).toBe(true);
    });
  });

  describe('Story Clustering & AggroBias Integration', () => {
    it('normalizes headlines by stripping suffixes and punctuation', () => {
      expect(normalizeHeadline('Senate Passes New AI Bill - Reuters')).toBe('senate passes new ai bill');
      expect(normalizeHeadline('Breaking: Major Earthquake Hits Japan | BBC News')).toBe('major earthquake hits japan');
    });

    it('clusters related articles and attaches AggroBias analysis in hybrid and algo-only modes', () => {
      const registry: Record<string, OutletInfo> = {
        'reuters.com': { domain: 'reuters.com', name: 'Reuters', bias: 'center', biasScore: 0, factuality: 'very-high', ownershipType: 'independent', owner: 'R', country: 'US', paywall: false },
        'apnews.com': { domain: 'apnews.com', name: 'AP', bias: 'center', biasScore: 0, factuality: 'very-high', ownershipType: 'independent', owner: 'AP', country: 'US', paywall: false },
      };

      const articles: RawArticle[] = [
        { id: '1', title: 'Global Climate Summit Reaches Landmark Agreement in Paris', description: 'Delegates agree on new emissions targets.', url: 'https://reuters.com/1', sourceName: 'Reuters', domain: 'reuters.com', publishedAt: new Date().toISOString(), category: 'science', feedSource: 'test' },
        { id: '2', title: 'Global Climate Summit Reaches Landmark Agreement in Paris', description: 'World leaders sign emissions pact.', url: 'https://apnews.com/1', sourceName: 'AP', domain: 'apnews.com', publishedAt: new Date().toISOString(), category: 'science', feedSource: 'test' },
        { id: '3', title: 'Completely Unrelated Tech Startup Launches New Phone', description: 'Smartphone has dual cameras.', url: 'https://reuters.com/2', sourceName: 'Reuters', domain: 'reuters.com', publishedAt: new Date().toISOString(), category: 'technology', feedSource: 'test' },
      ];

      const clusters = buildStoryClusters(articles, registry);
      expect(clusters.length).toBeGreaterThanOrEqual(2);
      const climateCluster = clusters.find(c => c.headline.includes('Climate Summit'));
      expect(climateCluster).toBeDefined();
      expect(climateCluster?.articles.length).toBe(2);
      expect(climateCluster?.analysisSummary?.avgObjectivity).toBeGreaterThan(0);

      const algoRes = analyzeAndClusterCorpus(articles, registry, { mode: 'algo-only' });
      expect(algoRes.outletStats.length).toBe(2);
      expect(algoRes.clusters[0].articles[0].analysis?.method).toBe('algo-only');
    });
  });

  describe('Reading History & Profile', () => {
    beforeEach(() => {
      clearReadingHistory();
    });

    it('records article reads and computes profile stats', () => {
      const article: EnrichedArticle = {
        id: 'art-1',
        title: 'Test Article',
        description: 'Test description',
        url: 'https://left.com/art',
        sourceName: 'Left Source',
        domain: 'left.com',
        publishedAt: new Date().toISOString(),
        category: 'politics',
        feedSource: 'test',
        outlet: {
          domain: 'left.com',
          name: 'Left Source',
          bias: 'left',
          biasScore: -2,
          factuality: 'high',
          ownershipType: 'independent',
          owner: 'Owner',
          country: 'US',
          paywall: false,
        },
      };

      recordArticleRead(article, 'cluster-1');
      const profile = getReadingProfile(false);
      expect(profile.totalRead).toBe(1);
      expect(profile.recent.length).toBe(1);
      expect(profile.recent[0].title).toBe('Test Article');
    });
  });
});
