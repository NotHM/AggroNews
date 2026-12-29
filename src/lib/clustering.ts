import {
  BiasAlgoConfig,
  ClusterAnalysisSummary,
  EnrichedArticle,
  OutletEmpiricalStats,
  OutletInfo,
  RawArticle,
  StoryCluster,
} from '../types';
import { resolveOutlet } from '../services/outletRegistry';
import {
  computeBiasBreakdown,
  selectNeutralRepresentative,
  detectBlindspot,
  computeFramingComparison,
  summarizeFactuality,
  summarizeOwnership,
} from './biasMath';
import {
  analyzeArticleBias,
  analyzeTextSignals,
  computeClusterDivergenceScores,
  computeEmpiricalOutletStats,
  DEFAULT_ALGO_WEIGHTS,
  SparseVector,
} from './biasAnalyzer';
import { buildStorySummaryParagraphs } from './storySummarizer';

export function normalizeHeadline(title: string): string {
  if (!title) return '';
  let cleaned = title
    .replace(/\s*[-–—|]\s*[A-Za-z\s]+$/, '')
    .replace(/^(live updates|watch|opinion|exclusive|breaking|update):\s*/i, '')
    .toLowerCase();

  cleaned = cleaned.replace(/[^a-z0-9\s]/g, ' ');
  return cleaned.replace(/\s+/g, ' ').trim();
}

const CLUSTERING_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'with', 'by',
  'of', 'as', 'from', 'that', 'this', 'it', 'is', 'are', 'was', 'were', 'be', 'been',
  'has', 'have', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can',
  'could', 'may', 'might', 'must', 'not', 'no', 'so', 'if', 'about', 'into', 'than',
  'its', 'their', 'our', 'your', 'his', 'her', 'they', 'them', 'we', 'you', 'he', 'she',
  'says', 'said', 'new', 'after', 'over', 'out', 'up', 'down', 'off', 'through',
  'who', 'what', 'where', 'when', 'why', 'how', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'only', 'own', 'same', 'too', 'very', 'just',
  'news', 'update', 'updates', 'report', 'reports', 'live', 'video', 'watch', 'breaking',
  'calls', 'called', 'ahead', 'amid', 'gets', 'tells', 'shows', 'first', 'year', 'week',
  'month', 'today', 'last', 'next', 'now', 'here', 'know', 'could', 'also', 'back', 'make',
]);

function lightStem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith('ies') && word.length > 5) return word.slice(0, -3) + 'y';
  if (word.endsWith('ing') && word.length > 6) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 5) return word.slice(0, -2);
  if (word.endsWith('es') && word.length > 5 && /(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 4) return word.slice(0, -1);
  return word;
}

function tokenizeForCluster(text: string): { token: string; isSpecial: boolean }[] {
  const cleaned = text.replace(/['’]s\b/g, '').replace(/[^a-zA-Z0-9$€£%\s-]/g, ' ');
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const out: { token: string; isSpecial: boolean }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i].replace(/^[-]+|[-]+$/g, '');
    if (!raw) continue;
    const lower = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (lower.length < 2 || CLUSTERING_STOP_WORDS.has(lower)) continue;
    // Allow 2-letter acronyms/numbers (US/UK/AI/75) if numeric or uppercase
    const isAcronym = /^[A-Z]{2,}$/.test(raw);
    const isNum = /\d/.test(raw);
    if (lower.length < 3 && !isAcronym && !isNum) continue;
    const isSpecial = isNum || isAcronym || (i > 0 && /^[A-Z][a-z]+/.test(raw));
    out.push({ token: isNum ? lower : lightStem(lower), isSpecial });
  }
  return out;
}

function extractWeightedFeatures(title: string, desc: string): {
  counts: Map<string, number>;
  headlineTokens: Set<string>;
} {
  const counts = new Map<string, number>();
  const headlineTokens = new Set<string>();

  const titleToks = tokenizeForCluster(title);
  for (let i = 0; i < titleToks.length; i++) {
    const { token, isSpecial } = titleToks[i];
    headlineTokens.add(token);
    const w = isSpecial ? 3.2 : 2.2;
    counts.set(token, (counts.get(token) || 0) + w);
    if (i < titleToks.length - 1) {
      const bg = `${token}_${titleToks[i + 1].token}`;
      counts.set(bg, (counts.get(bg) || 0) + (isSpecial || titleToks[i + 1].isSpecial ? 2.4 : 1.5));
    }
  }

  // Descriptions receive modest weight so long RSS blurbs don't drown out short headlines
  const descTrim = (desc || '').slice(0, 220);
  const descToks = tokenizeForCluster(descTrim);
  for (const { token, isSpecial } of descToks) {
    const w = isSpecial ? 0.55 : 0.35;
    counts.set(token, (counts.get(token) || 0) + w);
  }

  return { counts, headlineTokens };
}

function buildTfIdfVectors(articles: EnrichedArticle[]): {
  vectors: SparseVector[];
  headlineTokenSets: Set<string>[];
  idfMap: Map<string, number>;
} {
  const extracted = articles.map(art => extractWeightedFeatures(art.title, art.description));
  const df = new Map<string, number>();
  for (const ex of extracted) {
    for (const term of ex.counts.keys()) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }
  const docTotal = Math.max(1, articles.length);
  const idfMap = new Map<string, number>();
  for (const [term, freq] of df.entries()) {
    idfMap.set(term, docTotal > 4 ? Math.log(1 + docTotal / (1 + freq)) : 1);
  }

  const vectors = extracted.map(ex => {
    const weights = new Map<string, number>();
    let sumSq = 0;
    for (const [term, tf] of ex.counts.entries()) {
      const idf = idfMap.get(term) ?? 1;
      const w = tf * idf;
      weights.set(term, w);
      sumSq += w * w;
    }
    return { weights, magnitude: Math.sqrt(sumSq) };
  });

  return {
    vectors,
    headlineTokenSets: extracted.map(e => e.headlineTokens),
    idfMap,
  };
}

function computeCosineSimilarity(vecA: SparseVector, vecB: SparseVector): number {
  if (vecA.magnitude === 0 || vecB.magnitude === 0) return 0;
  let dotProduct = 0;
  for (const [term, weightA] of vecA.weights.entries()) {
    const weightB = vecB.weights.get(term);
    if (weightB) {
      dotProduct += weightA * weightB;
    }
  }
  return dotProduct / (vecA.magnitude * vecB.magnitude);
}

function countSharedHighIdfHeadlineTokens(
  a: Set<string>,
  b: Set<string>,
  idfMap: Map<string, number>,
  minIdf: number
): number {
  let shared = 0;
  for (const tok of a) {
    if (b.has(tok) && (idfMap.get(tok) ?? 0) >= minIdf) {
      shared++;
    }
  }
  return shared;
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function analyzeAndClusterCorpus(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>,
  algoConfig?: Partial<BiasAlgoConfig>
): { clusters: StoryCluster[]; outletStats: OutletEmpiricalStats[] } {
  if (!articles || articles.length === 0) {
    return { clusters: [], outletStats: [] };
  }

  const mode = algoConfig?.mode || 'hybrid';
  const weights = algoConfig?.weights || DEFAULT_ALGO_WEIGHTS[mode];

  // 1. Enrich outlets + mark wire reprints
  const enriched: EnrichedArticle[] = articles.map(art => {
    const outlet = resolveOutlet(registry, art.domain, art.sourceName);
    const titleLower = art.title.toLowerCase();
    const isWire =
      Boolean(art.isWireCopy) ||
      titleLower.startsWith('ap ') ||
      titleLower.startsWith('reuters:') ||
      titleLower.includes('associated press') ||
      titleLower.includes('reuters');
    return { ...art, outlet, isWireCopy: isWire };
  });

  // 2. Precompute AggroBias lexical/tone signals & headline-weighted IDF sparse vectors
  const textSignals = enriched.map(art => analyzeTextSignals(art.title, art.description));
  const { vectors, headlineTokenSets, idfMap } = buildTfIdfVectors(enriched);
  const rareIdfThreshold = enriched.length >= 40 ? 2.4 : 0.8;

  // 3. Time-decayed cosine agglomerative clustering with anti-chaining diameter guard
  const clusterIndexGroups: number[][] = [];
  const assigned = new Array<boolean>(enriched.length).fill(false);
  const timestamps = enriched.map(a => new Date(a.publishedAt).getTime() || Date.now());

  for (let i = 0; i < enriched.length; i++) {
    if (assigned[i]) continue;
    const memberIndices = [i];
    assigned[i] = true;

    for (let j = i + 1; j < enriched.length; j++) {
      if (assigned[j]) continue;

      const sim = computeCosineSimilarity(vectors[i], vectors[j]);
      const deltaHours = Math.abs(timestamps[i] - timestamps[j]) / (1000 * 60 * 60);
      if (deltaHours > 96) continue;
      const timeDecayedSim = sim * Math.exp((-0.30 * deltaHours) / 24);
      const sharedRare = countSharedHighIdfHeadlineTokens(
        headlineTokenSets[i],
        headlineTokenSets[j],
        idfMap,
        rareIdfThreshold
      );

      if (timeDecayedSim >= 0.20 || (timeDecayedSim >= 0.14 && sharedRare >= 3)) {
        let passesGuard = true;
        for (const mIdx of memberIndices) {
          const memberSim = computeCosineSimilarity(vectors[j], vectors[mIdx]);
          const memberShared = countSharedHighIdfHeadlineTokens(
            headlineTokenSets[j],
            headlineTokenSets[mIdx],
            idfMap,
            rareIdfThreshold
          );
          if (memberSim < 0.12 && memberShared < 2) {
            passesGuard = false;
            break;
          }
        }
        if (passesGuard) {
          memberIndices.push(j);
          assigned[j] = true;
        }
      }
    }
    clusterIndexGroups.push(memberIndices);
  }

  // 4. Compute leave-one-out cluster rhetorical divergence for every article
  const divergenceByArticle = new Array<number>(enriched.length).fill(0);
  for (const idxGroup of clusterIndexGroups) {
    if (idxGroup.length < 3) continue;
    const subVectors = idxGroup.map(i => vectors[i]);
    const subArticles = idxGroup.map(i => enriched[i]);
    const subLex = idxGroup.map(i => textSignals[i].lexicalScore);
    const divs = computeClusterDivergenceScores(subVectors, subArticles, subLex);
    idxGroup.forEach((articleIdx, localIdx) => {
      divergenceByArticle[articleIdx] = divs[localIdx];
    });
  }

  // 5. Compute corpus-wide empirical outlet stats (Bayesian shrinkage)
  const rawOutletStats = computeEmpiricalOutletStats(
    enriched.map((art, i) => ({
      domain: art.domain || art.outlet.domain,
      name: art.outlet.name || art.sourceName,
      priorBias: art.outlet.bias,
      priorScore: art.outlet.bias !== 'unrated' ? art.outlet.biasScore : null,
      rawAlgoScore: textSignals[i].lexicalScore * 0.7 + divergenceByArticle[i] * 0.5,
      objectivityScore: textSignals[i].objectivityScore,
      sensationalismScore: textSignals[i].sensationalismScore,
    }))
  );

  // 6. Final per-article AggroBias v1.0 analysis
  for (let i = 0; i < enriched.length; i++) {
    const dom = enriched[i].domain || enriched[i].outlet.domain;
    const emp = rawOutletStats[dom];
    enriched[i].analysis = analyzeArticleBias({
      title: enriched[i].title,
      description: enriched[i].description,
      outlet: enriched[i].outlet,
      clusterDivergenceScore: divergenceByArticle[i],
      empiricalOutletScore: emp?.measuredScore ?? 0,
      empiricalSampleCount: emp?.articleCount ?? 0,
      mode,
      weights,
      precomputedSignals: textSignals[i],
    });
  }

  // 7. Assemble StoryCluster objects
  const storyClusters: StoryCluster[] = clusterIndexGroups.map(idxGroup => {
    const group = idxGroup.map(i => enriched[i]);
    group.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

    const representative = selectNeutralRepresentative(group);
    const headline = representative.title;
    const imageUrl = group.find(a => a.imageUrl)?.imageUrl;

    const catCounts = new Map<string, number>();
    for (const a of group) {
      catCounts.set(a.category, (catCounts.get(a.category) || 0) + 1);
    }
    const category = (Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || group[0].category || 'world') as StoryCluster['category'];

    const latestPublishedAt = group[0].publishedAt;
    const uniqueOutlets = new Set(group.map(a => a.domain || a.outlet?.domain));
    const uniqueOutletCount = uniqueOutlets.size;

    const bias = computeBiasBreakdown(group);
    const blindspot = detectBlindspot(bias);
    const factualitySummary = summarizeFactuality(group);
    const ownershipSummary = summarizeOwnership(group);
    const framing = computeFramingComparison(group);

    const objSum = group.reduce((s, a) => s + (a.analysis?.objectivityScore ?? 70), 0);
    const sensSum = group.reduce((s, a) => s + (a.analysis?.sensationalismScore ?? 10), 0);
    const scores = group.map(a => a.analysis?.finalScore ?? 0);
    const spread = scores.length > 1 ? Math.max(...scores) - Math.min(...scores) : 0;
    const algoRatedOutlets = new Set(
      group.filter(a => a.analysis && a.analysis.predictedBias !== 'unrated').map(a => a.domain)
    ).size;

    const analysisSummary: ClusterAnalysisSummary = {
      avgObjectivity: Math.round(objSum / group.length),
      avgSensationalism: Math.round(sensSum / group.length),
      rhetoricalSpread: Number(spread.toFixed(2)),
      algoRatedCount: algoRatedOutlets,
    };

    const summaryParagraphs = buildStorySummaryParagraphs({
      group,
      representative,
      bias,
      blindspot,
      framing,
      analysisSummary,
    });
    const summary = summaryParagraphs.join('\n\n');

    const keywordCounts = new Map<string, number>();
    for (const art of group) {
      const tokens = `${art.title} ${art.description}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
      for (const t of tokens) {
        if (t.length > 3 && !CLUSTERING_STOP_WORDS.has(t)) {
          keywordCounts.set(t, (keywordCounts.get(t) || 0) + 1);
        }
      }
    }
    const keywords = Array.from(keywordCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(e => e[0]);

    const recencyHours = Math.max(0, (Date.now() - new Date(latestPublishedAt).getTime()) / (1000 * 60 * 60));
    const recencyScore = Math.max(0, 100 - recencyHours * 1.4);
    const diversityScore = Math.min(80, uniqueOutletCount * 14);
    const spectrumSpan = (bias.left + bias.leanLeft > 0 ? 15 : 0) + (bias.right + bias.leanRight > 0 ? 15 : 0) + (bias.center > 0 ? 20 : 0);
    const rankScore = Number((recencyScore + diversityScore + spectrumSpan).toFixed(1));

    const clusterId = `story-${stableHash(normalizeHeadline(headline) || headline)}`;

    return {
      id: clusterId,
      headline,
      summary,
      summaryParagraphs,
      imageUrl,
      category,
      latestPublishedAt,
      articles: group,
      uniqueOutletCount,
      bias,
      blindspot,
      factualitySummary,
      ownershipSummary,
      framing,
      keywords,
      rankScore,
      analysisSummary,
    };
  });

  storyClusters.sort((a, b) => b.rankScore - a.rankScore);
  const outletStats = Object.values(rawOutletStats).sort((a, b) => b.articleCount - a.articleCount);

  return { clusters: storyClusters, outletStats };
}

export function buildStoryClusters(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>,
  algoConfig?: Partial<BiasAlgoConfig>
): StoryCluster[] {
  return analyzeAndClusterCorpus(articles, registry, algoConfig).clusters;
}
