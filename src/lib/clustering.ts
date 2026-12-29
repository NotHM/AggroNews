import {
  RawArticle,
  EnrichedArticle,
  OutletInfo,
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
  'news', 'update', 'updates', 'report', 'reports'
]);

interface TokenVector {
  weights: Map<string, number>;
  magnitude: number;
}

function extractFeatureWeights(title: string, desc: string): Map<string, number> {
  const weights = new Map<string, number>();
  const fullText = `${title} ${desc}`.toLowerCase();
  
  const words = fullText.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !CLUSTERING_STOP_WORDS.has(w));
  
  const isSpecialToken = (token: string, rawWord: string) => {
    if (/^\d+(\.\d+)?%?$/.test(token) || /\$|€|£/.test(rawWord)) return true;
    if (token === token.toUpperCase() && token.length > 1) return true;
    return false;
  };

  const rawWords = `${title} ${desc}`.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const isSpecial = isSpecialToken(w, rawWords[i] || '');
    const wWeight = isSpecial ? 2.5 : 1.0;
    weights.set(w, (weights.get(w) || 0) + wWeight);

    if (i < words.length - 1) {
      const bigram = `${w}_${words[i + 1]}`;
      weights.set(bigram, (weights.get(bigram) || 0) + (isSpecial ? 3.0 : 1.2));
    }
  }

  return weights;
}

function computeCosineSimilarity(vecA: TokenVector, vecB: TokenVector): number {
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

export function buildStoryClusters(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>
): StoryCluster[] {
  if (!articles || articles.length === 0) return [];

  const enriched: EnrichedArticle[] = articles.map(art => {
    const outlet = resolveOutlet(registry, art.domain, art.sourceName);
    const titleLower = art.title.toLowerCase();
    const isWire =
      Boolean(art.isWireCopy) ||
      titleLower.startsWith('ap ') ||
      titleLower.startsWith('reuters:') ||
      titleLower.includes('associated press') ||
      titleLower.includes('reuters');
    return {
      ...art,
      outlet,
      isWireCopy: isWire,
    };
  });

  const vectors: TokenVector[] = enriched.map(art => {
    const weights = extractFeatureWeights(art.title, art.description);
    let sumSq = 0;
    for (const w of weights.values()) {
      sumSq += w * w;
    }
    return {
      weights,
      magnitude: Math.sqrt(sumSq),
    };
  });

  const clusters: EnrichedArticle[][] = [];
  const assigned = new Array(enriched.length).fill(false);

  for (let i = 0; i < enriched.length; i++) {
    if (assigned[i]) continue;
    const clusterArticles = [enriched[i]];
    assigned[i] = true;

    for (let j = i + 1; j < enriched.length; j++) {
      if (assigned[j]) continue;

      const sim = computeCosineSimilarity(vectors[i], vectors[j]);
      const timeI = new Date(enriched[i].publishedAt).getTime() || Date.now();
      const timeJ = new Date(enriched[j].publishedAt).getTime() || Date.now();
      const deltaHours = Math.abs(timeI - timeJ) / (1000 * 60 * 60);
      const timeDecayedSim = sim * Math.exp(-0.35 * deltaHours / 24);

      if (timeDecayedSim >= 0.26) {
        let passesGuard = true;
        for (const member of clusterArticles) {
          const memberIdx = enriched.indexOf(member);
          const memberSim = computeCosineSimilarity(vectors[j], vectors[memberIdx]);
          if (memberSim < 0.16) {
            passesGuard = false;
            break;
          }
        }

        if (passesGuard) {
          clusterArticles.push(enriched[j]);
          assigned[j] = true;
        }
      }
    }
    clusters.push(clusterArticles);
  }

  const storyClusters: StoryCluster[] = clusters.map((group, idx) => {
    group.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

    const representative = selectNeutralRepresentative(group);
    const headline = representative.title;
    const summary = representative.description || group[0].description || '';
    const imageUrl = group.find(a => a.imageUrl)?.imageUrl;
    const category = group[0].category || 'world';
    const latestPublishedAt = group[0].publishedAt;

    const uniqueOutlets = new Set(group.map(a => a.domain || a.outlet?.domain));
    const uniqueOutletCount = uniqueOutlets.size;

    const bias = computeBiasBreakdown(group);
    const blindspot = detectBlindspot(bias);
    const factualitySummary = summarizeFactuality(group);
    const ownershipSummary = summarizeOwnership(group);
    const framing = computeFramingComparison(group);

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
    const recencyScore = Math.max(0, 100 - recencyHours * 1.5);
    const diversityScore = Math.min(50, uniqueOutletCount * 10);
    const spectrumSpan = (bias.left > 0 ? 15 : 0) + (bias.right > 0 ? 15 : 0) + (bias.center > 0 ? 20 : 0);
    const rankScore = Number((recencyScore + diversityScore + spectrumSpan).toFixed(1));

    const clusterId = `cluster-${idx + 1}-${Math.random().toString(36).substring(2, 7)}`;

    return {
      id: clusterId,
      headline,
      summary,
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
    };
  });

  storyClusters.sort((a, b) => b.rankScore - a.rankScore);
  return storyClusters;
}
