import { describe, expect, it } from 'vitest';
import {
  buildClusterSearchIndex,
  searchAndRankClusters,
  splitHighlightSegments,
} from '../storySearch';
import {
  computeFilterMatchCounts,
  projectClusterForFilters,
  projectClusters,
} from '../clusterProjection';
import {
  generateOpmlXml,
  parseAnyFeedPayload,
  parseOpmlXml,
  validateCustomFeedUrl,
} from '../../services/customFeeds';
import { CustomRssFeed, EnrichedArticle, StoryCluster } from '../../types';

function makeArticle(
  id: string,
  overrides: Partial<EnrichedArticle> & {
    outletName?: string;
    domain?: string;
    bias?: EnrichedArticle['outlet']['bias'];
    biasScore?: number;
    factuality?: EnrichedArticle['outlet']['factuality'];
    paywall?: boolean;
    accessTier?: EnrichedArticle['outlet']['accessTier'];
    aliases?: string[];
  }
): EnrichedArticle {
  const domain = overrides.domain || `${id}.example.com`;
  const bias = overrides.bias ?? 'center';
  const biasScore = overrides.biasScore ?? 0;
  return {
    id,
    title: overrides.title || `Headline for ${id}`,
    description: overrides.description || `Summary text for ${id}.`,
    url: overrides.url || `https://${domain}/news/${id}`,
    sourceName: overrides.sourceName || overrides.outletName || id,
    domain,
    publishedAt: overrides.publishedAt || new Date().toISOString(),
    category: overrides.category || 'world',
    feedSource: overrides.feedSource || 'test',
    isWireCopy: overrides.isWireCopy ?? false,
    outlet: {
      domain,
      name: overrides.outletName || id,
      bias,
      biasScore,
      factuality: overrides.factuality ?? 'high',
      ownershipType: overrides.outlet?.ownershipType ?? 'independent',
      owner: overrides.outlet?.owner ?? 'Independent',
      country: overrides.outlet?.country ?? 'US',
      paywall: overrides.paywall ?? false,
      accessTier: overrides.accessTier,
      aliases: overrides.aliases,
    },
    analysis: overrides.analysis,
  };
}

function makeCluster(id: string, articles: EnrichedArticle[], overrides: Partial<StoryCluster> = {}): StoryCluster {
  return {
    id,
    headline: overrides.headline || articles[0].title,
    summary:
      overrides.summary ||
      `${overrides.summaryParagraphs?.[0] || 'Factual first paragraph about policy.'}\n\n${overrides.summaryParagraphs?.[1] || 'This story is covered by billionaire left outlets.'}`,
    summaryParagraphs: overrides.summaryParagraphs || [
      'Factual first paragraph about policy.',
      'This story is covered by billionaire left outlets.',
    ],
    category: overrides.category || 'world',
    latestPublishedAt: overrides.latestPublishedAt || new Date().toISOString(),
    articles,
    uniqueOutletCount: new Set(articles.map(a => a.domain)).size,
    bias: overrides.bias || {
      left: articles.filter(a => a.outlet.bias === 'left').length,
      leanLeft: articles.filter(a => a.outlet.bias === 'lean-left').length,
      center: articles.filter(a => a.outlet.bias === 'center').length,
      leanRight: articles.filter(a => a.outlet.bias === 'lean-right').length,
      right: articles.filter(a => a.outlet.bias === 'right').length,
      unrated: articles.filter(a => a.outlet.bias === 'unrated').length,
      ratedTotal: articles.filter(a => a.outlet.bias !== 'unrated').length,
      leftGroupPct: 33,
      centerPct: 34,
      rightGroupPct: 33,
    },
    blindspot: overrides.blindspot ?? null,
    factualitySummary: overrides.factualitySummary || {
      'very-high': articles.filter(a => a.outlet.factuality === 'very-high').length,
      high: articles.filter(a => a.outlet.factuality === 'high').length,
      'mostly-factual': articles.filter(a => a.outlet.factuality === 'mostly-factual').length,
      mixed: articles.filter(a => a.outlet.factuality === 'mixed').length,
      low: articles.filter(a => a.outlet.factuality === 'low').length,
      unknown: articles.filter(a => a.outlet.factuality === 'unknown').length,
    },
    ownershipSummary: overrides.ownershipSummary || {
      independent: articles.length,
      public: 0,
      nonprofit: 0,
      conglomerate: 0,
      billionaire: 0,
      state: 0,
      unknown: 0,
    },
    framing: overrides.framing || { leftTerms: [], centerTerms: [], rightTerms: [] },
    keywords: overrides.keywords || [],
    rankScore: overrides.rankScore ?? 50,
  };
}

describe('storySearch multi-field relevance engine', () => {
  const c1 = makeCluster(
    'c-putin-finland',
    [
      makeArticle('a1', {
        title: 'Putin warns Finland over NATO border defense expansion',
        outletName: 'The New York Times',
        domain: 'nytimes.com',
        bias: 'lean-left',
        aliases: ['NYT', 'NY Times'],
      }),
      makeArticle('a2', {
        title: 'Kremlin criticizes Helsinki’s latest defense pact',
        outletName: 'Reuters',
        domain: 'reuters.com',
        bias: 'center',
        aliases: ['Reuters Wire'],
      }),
    ],
    {
      summaryParagraphs: [
        'Leaders in Moscow and Helsinki exchanged warnings over border security.',
        'Covered by billionaire left outlets and conglomerate publishers.',
      ],
      rankScore: 80,
    }
  );

  const c2 = makeCluster(
    'c-ukraine-aid',
    [
      makeArticle('b1', {
        title: 'Senate advances new Ukraine aid package',
        outletName: 'The Wall Street Journal',
        domain: 'wsj.com',
        bias: 'center',
        aliases: ['WSJ'],
      }),
      makeArticle('b2', {
        title: 'Opinion: Why the aid bill divides lawmakers',
        outletName: 'Fox News',
        domain: 'foxnews.com',
        bias: 'right',
      }),
    ],
    {
      category: 'politics',
      summaryParagraphs: [
        'Lawmakers debated oversight mechanisms in the Ukraine defense bill.',
        'Half of outlets are billionaire owned.',
      ],
      rankScore: 60,
    }
  );

  const idx = buildClusterSearchIndex([c1, c2]);

  it('matches non-adjacent multi-word terms across member articles and ignores Paragraph-2 boilerplate', () => {
    expect(searchAndRankClusters([c1, c2], 'putin finland', idx).results.map(c => c.id)).toEqual(['c-putin-finland']);
    expect(searchAndRankClusters([c1, c2], 'helsinki\'s defense', idx).results.map(c => c.id)).toEqual(['c-putin-finland']);
    expect(searchAndRankClusters([c1, c2], 'billionaire', idx).results).toHaveLength(0);
  });

  it('supports outlet aliases and structured operators (outlet:, -exclude, "exact phrase")', () => {
    expect(searchAndRankClusters([c1, c2], 'nyt', idx).results.map(c => c.id)).toEqual(['c-putin-finland']);
    expect(searchAndRankClusters([c1, c2], 'wsj', idx).results.map(c => c.id)).toEqual(['c-ukraine-aid']);
    expect(searchAndRankClusters([c1, c2], 'outlet:reuters nato', idx).results.map(c => c.id)).toEqual(['c-putin-finland']);
    expect(searchAndRankClusters([c1, c2], 'aid -opinion', idx).results).toHaveLength(0);
    expect(searchAndRankClusters([c1, c2], '"ukraine aid"', idx).results.map(c => c.id)).toEqual(['c-ukraine-aid']);
  });

  it('falls back to 1-edit Damerau-Levenshtein fuzzy match on typos and splits safe highlight segments', () => {
    const res = searchAndRankClusters([c1, c2], 'ukriane', idx);
    expect(res.didFuzzyFallback).toBe(true);
    expect(res.results.map(c => c.id)).toEqual(['c-ukraine-aid']);
    expect(res.highlightTerms).toContain('ukraine');

    const segs = splitHighlightSegments('Helsinki’s NATO pact', ["helsinki's", 'NATO']);
    expect(segs.filter(s => s.match).map(s => s.text)).toEqual(['Helsinki’s', 'NATO']);
  });
});

describe('clusterProjection article-level filters & dynamic re-scoring', () => {
  const mixedCluster = makeCluster('c-mixed', [
    makeArticle('pw1', {
      title: 'Paywalled WSJ framing of tariff move',
      outletName: 'WSJ',
      domain: 'wsj.com',
      bias: 'center',
      factuality: 'very-high',
      paywall: true,
      accessTier: 'hard-paywall',
    }),
    makeArticle('met1', {
      title: 'Metered Insider take on tariffs',
      outletName: 'Business Insider',
      domain: 'businessinsider.com',
      bias: 'lean-left',
      factuality: 'mostly-factual',
      paywall: false,
      accessTier: 'metered',
    }),
    makeArticle('free1', {
      title: 'Free AP report on tariff adjustment',
      outletName: 'AP News',
      domain: 'apnews.com',
      bias: 'center',
      factuality: 'very-high',
      paywall: false,
      accessTier: 'free',
    }),
    makeArticle('free2', {
      title: 'Free Fox critique of tariff policy',
      outletName: 'Fox News',
      domain: 'foxnews.com',
      bias: 'right',
      factuality: 'mixed',
      paywall: false,
      accessTier: 'free',
    }),
  ]);

  it('prunes paywalled and metered articles and re-scores surviving cluster headline and counts', () => {
    const freeOnly = projectClusterForFilters(mixedCluster, {
      topic: 'all',
      multiSourceMode: '2+',
      factualityMode: 'any',
      paywallMode: 'hide-all',
      independentOnly: true,
    });
    expect(freeOnly).not.toBeNull();
    expect(freeOnly!.uniqueOutletCount).toBe(2);
    expect(freeOnly!.hiddenPaywalledCount).toBe(2);
    expect(freeOnly!.articles.every(a => a.domain !== 'wsj.com' && a.domain !== 'businessinsider.com')).toBe(true);
    expect(freeOnly!.headline).not.toContain('WSJ');

    const crossSpectrumFreeHigh = projectClusterForFilters(mixedCluster, {
      topic: 'all',
      multiSourceMode: 'cross-spectrum',
      factualityMode: 'high-only',
      paywallMode: 'hide-all',
      independentOnly: true,
    });
    // Only AP (center) survives high-only + free-only, so cross-spectrum must reject it
    expect(crossSpectrumFreeHigh).toBeNull();
  });

  it('computes accurate filter match counts and drops single-source clusters on 3+', () => {
    const counts = computeFilterMatchCounts([mixedCluster], {
      topic: 'all',
      multiSourceMode: 'any',
      factualityMode: 'any',
      paywallMode: 'show-all',
      independentOnly: true,
    });
    expect(counts.twoPlus).toBe(1);
    expect(counts.threePlus).toBe(1);
    expect(counts.crossSpectrum).toBe(1);
    expect(counts.veryHighFactuality).toBe(1);

    const threePlusFree = projectClusters([mixedCluster], {
      topic: 'all',
      multiSourceMode: '3+',
      factualityMode: 'any',
      paywallMode: 'hide-all',
      independentOnly: true,
    });
    expect(threePlusFree).toHaveLength(0);
  });
});

describe('customFeeds validation, multi-format parsing & OPML round-trip', () => {
  it('blocks SSRF/private/loopback/credentials/file URLs and allows public https feeds', () => {
    expect(validateCustomFeedUrl('http://127.0.0.1:8080/feed.xml').ok).toBe(false);
    expect(validateCustomFeedUrl('http://localhost/rss').ok).toBe(false);
    expect(validateCustomFeedUrl('http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateCustomFeedUrl('http://192.168.1.5/feed').ok).toBe(false);
    expect(validateCustomFeedUrl('https://user:pass@example.com/feed.xml').ok).toBe(false);
    expect(validateCustomFeedUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateCustomFeedUrl('https://feeds.bbci.co.uk/news/world/rss.xml').ok).toBe(true);
  });

  it('parses RSS 2.0, Atom 1.0, RDF 1.0, and JSON Feed 1.1 cleanly', () => {
    const rss = `<rss version="2.0"><channel><title>Sample RSS</title><item><title>AI chip breakthrough</title><link>https://example.org/ai</link><description>New semiconductor launch.</description></item></channel></rss>`;
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Sample Atom</title><entry><title>NASA lunar orbit update</title><link rel="alternate" href="https://example.org/nasa"/><summary>Spacecraft reached orbit.</summary></entry></feed>`;
    const rdf = `<rdf:RDF><channel><title>Sample RDF</title></channel><item><title>Inflation drops slightly</title><link>https://example.org/econ</link><description>CPI data released.</description></item></rdf:RDF>`;
    const jsonFeed = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Sample JSON Feed',
      items: [{ title: 'Hospital vaccine trial succeeds', url: 'https://example.org/med', summary: 'Clinical trial results.' }],
    });

    const pRss = parseAnyFeedPayload(rss, { domain: 'example.org', category: 'auto', feedId: '1' });
    expect(pRss.format).toBe('rss');
    expect(pRss.articles[0].category).toBe('technology');

    const pAtom = parseAnyFeedPayload(atom, { domain: 'example.org', category: 'auto', feedId: '2' });
    expect(pAtom.format).toBe('atom');
    expect(pAtom.articles[0].category).toBe('science');

    const pRdf = parseAnyFeedPayload(rdf, { domain: 'example.org', category: 'auto', feedId: '3' });
    expect(pRdf.format).toBe('rdf');
    expect(pRdf.articles[0].category).toBe('business');

    const pJson = parseAnyFeedPayload(jsonFeed, { domain: 'example.org', category: 'auto', feedId: '4' });
    expect(pJson.format).toBe('json-feed');
    expect(pJson.articles[0].category).toBe('health');
  });

  it('round-trips OPML 2.0 export & import while stripping blocked URLs', () => {
    const feeds: CustomRssFeed[] = [
      {
        id: 'f1',
        url: 'https://www.theverge.com/rss/index.xml',
        title: 'The Verge',
        domain: 'theverge.com',
        category: 'technology',
        enabled: true,
        directOnly: false,
        addedAt: new Date().toISOString(),
      },
    ];
    const opml = generateOpmlXml(feeds);
    const dirtyOpml = opml.replace(
      '</body>',
      '    <outline type="rss" text="Local" xmlUrl="http://127.0.0.1/secret.xml" />\n  </body>'
    );
    const parsed = parseOpmlXml(dirtyOpml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].url).toBe('https://www.theverge.com/rss/index.xml');
    expect(parsed[0].category).toBe('technology');
  });
});
