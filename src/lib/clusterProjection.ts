import {
  BiasBreakdown,
  ClusterAnalysisSummary,
  FeedFilterState,
  StoryCluster,
} from '../types';
import {
  computeBiasBreakdown,
  computeFramingComparison,
  detectBlindspot,
  selectNeutralRepresentative,
  summarizeFactuality,
  summarizeOwnership,
} from './biasMath';
import { buildStorySummaryParagraphs } from './storySummarizer';
import {
  isArticleEligibleForFactuality,
  isArticleExcludedByPaywall,
} from '../services/outletRegistry';

export const DEFAULT_FEED_FILTERS: FeedFilterState = {
  topic: 'all',
  searchQuery: '',
  multiSourceMode: 'any',
  factualityMode: 'any',
  paywallMode: 'show-all',
  independentOnly: true,
};

export function countDistinctCoverageSides(bias: BiasBreakdown): number {
  let sides = 0;
  if (bias.left + bias.leanLeft > 0) sides += 1;
  if (bias.center > 0) sides += 1;
  if (bias.leanRight + bias.right > 0) sides += 1;
  return sides;
}

export function projectClusterForFilters(
  cluster: StoryCluster,
  filters: Omit<FeedFilterState, 'searchQuery'>
): StoryCluster | null {
  if (filters.topic !== 'all' && cluster.category !== filters.topic) {
    return null;
  }

  let hiddenPaywalledCount = 0;
  let hiddenLowFactualityCount = 0;

  // 1. Article-level paywall pruning
  const afterPaywall =
    filters.paywallMode === 'show-all'
      ? cluster.articles
      : cluster.articles.filter((art) => {
          if (isArticleExcludedByPaywall(art, filters.paywallMode)) {
            hiddenPaywalledCount += 1;
            return false;
          }
          return true;
        });

  if (afterPaywall.length === 0) return null;

  // 2. Article-level factuality pruning
  const surviving =
    filters.factualityMode === 'any'
      ? afterPaywall
      : afterPaywall.filter((art) => {
          if (!isArticleEligibleForFactuality(art, filters.factualityMode)) {
            hiddenLowFactualityCount += 1;
            return false;
          }
          return true;
        });

  if (surviving.length === 0) return null;

  const wasPruned = surviving.length < cluster.articles.length;

  const allUniqueDomains = new Set(surviving.map((a) => a.domain || a.outlet?.domain)).size;
  const nonWireDomains = new Set(
    surviving.filter((a) => !a.isWireCopy).map((a) => a.domain || a.outlet?.domain)
  ).size;
  const outletCountForGate = filters.independentOnly
    ? surviving.every((a) => a.isWireCopy)
      ? 1
      : nonWireDomains
    : allUniqueDomains;

  let projected: StoryCluster = cluster;

  // 3. Dynamic cluster re-scoring whenever articles were stripped
  if (wasPruned) {
    const representative = selectNeutralRepresentative(surviving);
    const headline = representative.title;
    const imageUrl = surviving.find((a) => a.imageUrl)?.imageUrl;
    const bias = computeBiasBreakdown(surviving);
    const blindspot = detectBlindspot(bias);
    const factualitySummary = summarizeFactuality(surviving);
    const ownershipSummary = summarizeOwnership(surviving);
    const framing = computeFramingComparison(surviving);

    const objSum = surviving.reduce((s, a) => s + (a.analysis?.objectivityScore ?? 70), 0);
    const sensSum = surviving.reduce((s, a) => s + (a.analysis?.sensationalismScore ?? 10), 0);
    const scores = surviving.map((a) => a.analysis?.finalScore ?? 0);
    const spread = scores.length > 1 ? Math.max(...scores) - Math.min(...scores) : 0;
    const algoRatedOutlets = new Set(
      surviving.filter((a) => a.analysis && a.analysis.predictedBias !== 'unrated').map((a) => a.domain)
    ).size;

    const analysisSummary: ClusterAnalysisSummary = {
      avgObjectivity: Math.round(objSum / surviving.length),
      avgSensationalism: Math.round(sensSum / surviving.length),
      rhetoricalSpread: Number(spread.toFixed(2)),
      algoRatedCount: algoRatedOutlets,
    };

    const summaryParagraphs = buildStorySummaryParagraphs({
      group: surviving,
      representative,
      bias,
      blindspot,
      framing,
      analysisSummary,
    });

    projected = {
      ...cluster,
      headline,
      summary: summaryParagraphs.join('\n\n'),
      summaryParagraphs,
      imageUrl,
      articles: surviving,
      uniqueOutletCount: allUniqueDomains,
      bias,
      blindspot,
      factualitySummary,
      ownershipSummary,
      framing,
      analysisSummary,
      hiddenPaywalledCount,
      hiddenLowFactualityCount,
    };
  } else if (hiddenPaywalledCount > 0 || hiddenLowFactualityCount > 0) {
    projected = {
      ...cluster,
      hiddenPaywalledCount,
      hiddenLowFactualityCount,
    };
  }

  // 4. Post-pruning multi-source & cross-spectrum gate
  if (filters.multiSourceMode === '2+' && outletCountForGate < 2) {
    return null;
  }
  if (filters.multiSourceMode === '3+' && outletCountForGate < 3) {
    return null;
  }
  if (
    filters.multiSourceMode === 'cross-spectrum' &&
    (outletCountForGate < 2 || countDistinctCoverageSides(projected.bias) < 2)
  ) {
    return null;
  }

  return projected;
}

export function projectClusters(
  clusters: StoryCluster[],
  filters: Omit<FeedFilterState, 'searchQuery'>
): StoryCluster[] {
  const out: StoryCluster[] = [];
  for (const c of clusters) {
    const p = projectClusterForFilters(c, filters);
    if (p) out.push(p);
  }
  return out;
}

export interface FilterMatchCounts {
  twoPlus: number;
  threePlus: number;
  crossSpectrum: number;
  highFactuality: number;
  veryHighFactuality: number;
  freeOnly: number;
  hideHardPaywalls: number;
}

export function computeFilterMatchCounts(
  clusters: StoryCluster[],
  baseFilters: Omit<FeedFilterState, 'searchQuery'>
): FilterMatchCounts {
  let twoPlus = 0;
  let threePlus = 0;
  let crossSpectrum = 0;
  let highFactuality = 0;
  let veryHighFactuality = 0;
  let freeOnly = 0;
  let hideHardPaywalls = 0;

  for (const c of clusters) {
    if (projectClusterForFilters(c, { ...baseFilters, multiSourceMode: '2+' })) twoPlus += 1;
    if (projectClusterForFilters(c, { ...baseFilters, multiSourceMode: '3+' })) threePlus += 1;
    if (projectClusterForFilters(c, { ...baseFilters, multiSourceMode: 'cross-spectrum' })) crossSpectrum += 1;
    if (projectClusterForFilters(c, { ...baseFilters, factualityMode: 'high-only' })) highFactuality += 1;
    if (projectClusterForFilters(c, { ...baseFilters, factualityMode: 'very-high-only' })) veryHighFactuality += 1;
    if (projectClusterForFilters(c, { ...baseFilters, paywallMode: 'hide-all' })) freeOnly += 1;
    if (projectClusterForFilters(c, { ...baseFilters, paywallMode: 'hide-hard' })) hideHardPaywalls += 1;
  }

  return {
    twoPlus,
    threePlus,
    crossSpectrum,
    highFactuality,
    veryHighFactuality,
    freeOnly,
    hideHardPaywalls,
  };
}
