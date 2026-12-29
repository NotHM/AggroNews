import {
  EnrichedArticle,
  BiasBreakdown,
  BlindspotInfo,
  FramingComparison,
  FactualityRating,
  OwnershipType,
  BiasRating,
} from '../types';

const FACTUALITY_RANKS: Record<FactualityRating, number> = {
  'very-high': 6,
  'high': 5,
  'mostly-factual': 4,
  'mixed': 3,
  'low': 2,
  'unknown': 1,
};

function getEffectiveBias(art: EnrichedArticle): BiasRating {
  if (art.analysis) {
    return art.analysis.predictedBias;
  }
  return art.outlet?.bias || 'unrated';
}

function getEffectiveBiasScore(art: EnrichedArticle): number {
  if (art.analysis) {
    return art.analysis.finalScore;
  }
  return art.outlet?.biasScore ?? 0;
}

export function computeBiasBreakdown(articles: EnrichedArticle[]): BiasBreakdown {
  const buckets: Record<Exclude<BiasRating, 'lean-left' | 'lean-right'> | 'leanLeft' | 'leanRight', Set<string>> = {
    left: new Set(),
    leanLeft: new Set(),
    center: new Set(),
    leanRight: new Set(),
    right: new Set(),
    unrated: new Set(),
  };

  const domainBiasMap = new Map<string, BiasRating>();

  for (const art of articles) {
    const domain = art.domain || art.outlet?.domain || 'unknown';
    const bias = getEffectiveBias(art);
    domainBiasMap.set(domain, bias);
  }

  for (const [domain, bias] of domainBiasMap.entries()) {
    if (bias === 'left') buckets.left.add(domain);
    else if (bias === 'lean-left') buckets.leanLeft.add(domain);
    else if (bias === 'center') buckets.center.add(domain);
    else if (bias === 'lean-right') buckets.leanRight.add(domain);
    else if (bias === 'right') buckets.right.add(domain);
    else buckets.unrated.add(domain);
  }

  const left = buckets.left.size;
  const leanLeft = buckets.leanLeft.size;
  const center = buckets.center.size;
  const leanRight = buckets.leanRight.size;
  const right = buckets.right.size;
  const unrated = buckets.unrated.size;

  const ratedTotal = left + leanLeft + center + leanRight + right;

  let leftGroupPct = 0;
  let centerPct = 0;
  let rightGroupPct = 0;

  if (ratedTotal > 0) {
    const leftGroupCount = left + leanLeft;
    const rightGroupCount = right + leanRight;

    const rawLeft = (leftGroupCount / ratedTotal) * 100;
    const rawCenter = (center / ratedTotal) * 100;
    const rawRight = (rightGroupCount / ratedTotal) * 100;

    leftGroupPct = Math.round(rawLeft);
    centerPct = Math.round(rawCenter);
    rightGroupPct = Math.round(rawRight);

    const sum = leftGroupPct + centerPct + rightGroupPct;
    if (sum !== 100 && ratedTotal > 0) {
      const diff = 100 - sum;
      if (leftGroupPct >= centerPct && leftGroupPct >= rightGroupPct) {
        leftGroupPct += diff;
      } else if (rightGroupPct >= leftGroupPct && rightGroupPct >= centerPct) {
        rightGroupPct += diff;
      } else {
        centerPct += diff;
      }
    }
  }

  return {
    left,
    leanLeft,
    center,
    leanRight,
    right,
    unrated,
    ratedTotal,
    leftGroupPct,
    centerPct,
    rightGroupPct,
  };
}

export function selectNeutralRepresentative(articles: EnrichedArticle[]): EnrichedArticle {
  if (!articles || articles.length === 0) {
    throw new Error('Cannot select representative from empty article list');
  }

  const sorted = [...articles].sort((a, b) => {
    const scoreA = Math.abs(getEffectiveBiasScore(a));
    const scoreB = Math.abs(getEffectiveBiasScore(b));
    if (Math.abs(scoreA - scoreB) > 0.1) {
      return scoreA - scoreB;
    }

    const objA = a.analysis?.objectivityScore ?? 50;
    const objB = b.analysis?.objectivityScore ?? 50;
    if (Math.abs(objA - objB) >= 8) {
      return objB - objA;
    }

    const factA = FACTUALITY_RANKS[a.outlet?.factuality || 'unknown'];
    const factB = FACTUALITY_RANKS[b.outlet?.factuality || 'unknown'];
    if (factA !== factB) {
      return factB - factA;
    }

    const timeA = new Date(a.publishedAt).getTime() || 0;
    const timeB = new Date(b.publishedAt).getTime() || 0;
    return timeB - timeA;
  });

  return sorted[0];
}

export function detectBlindspot(bias: BiasBreakdown): BlindspotInfo | null {
  const { ratedTotal, leftGroupPct, rightGroupPct } = bias;

  if (ratedTotal >= 4) {
    if (leftGroupPct <= 15 && rightGroupPct >= 50) {
      const strength = Number((Math.log1p(ratedTotal) * Math.abs(leftGroupPct - rightGroupPct)).toFixed(2));
      return {
        side: 'left',
        label: 'Left Blindspot',
        strength,
        emerging: false,
      };
    }
    if (rightGroupPct <= 15 && leftGroupPct >= 50) {
      const strength = Number((Math.log1p(ratedTotal) * Math.abs(leftGroupPct - rightGroupPct)).toFixed(2));
      return {
        side: 'right',
        label: 'Right Blindspot',
        strength,
        emerging: false,
      };
    }
  }

  if (ratedTotal >= 2 && ratedTotal <= 3) {
    if (leftGroupPct === 0 && rightGroupPct >= 66) {
      const strength = Number((Math.log1p(ratedTotal) * Math.abs(leftGroupPct - rightGroupPct)).toFixed(2));
      return {
        side: 'left',
        label: 'Emerging Left Blindspot',
        strength,
        emerging: true,
      };
    }
    if (rightGroupPct === 0 && leftGroupPct >= 66) {
      const strength = Number((Math.log1p(ratedTotal) * Math.abs(leftGroupPct - rightGroupPct)).toFixed(2));
      return {
        side: 'right',
        label: 'Emerging Right Blindspot',
        strength,
        emerging: true,
      };
    }
  }

  return null;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'with', 'by',
  'of', 'as', 'from', 'that', 'this', 'it', 'is', 'are', 'was', 'were', 'be', 'been',
  'has', 'have', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can',
  'could', 'may', 'might', 'must', 'not', 'no', 'so', 'if', 'about', 'into', 'than',
  'its', 'their', 'our', 'your', 'his', 'her', 'they', 'them', 'we', 'you', 'he', 'she',
  'says', 'said', 'new', 'after', 'over', 'out', 'up', 'down', 'off', 'through',
  'who', 'what', 'where', 'when', 'why', 'how', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'only', 'own', 'same', 'too', 'very', 'just',
  'tells', 'told', 'warns', 'warned', 'claims', 'claimed', 'blames', 'blamed', 'shows', 'showed', 'gets', 'calls', 'called',
]);

export function computeFramingComparison(articles: EnrichedArticle[]): FramingComparison {
  const leftTermsMap = new Map<string, number>();
  const centerTermsMap = new Map<string, number>();
  const rightTermsMap = new Map<string, number>();

  const tokenize = (title: string) => {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP_WORDS.has(w));
  };

  for (const art of articles) {
    const bias = getEffectiveBias(art);
    if (bias === 'unrated') continue;
    const tokens = tokenize(art.title);
    let targetMap = centerTermsMap;
    if (bias === 'left' || bias === 'lean-left') {
      targetMap = leftTermsMap;
    } else if (bias === 'right' || bias === 'lean-right') {
      targetMap = rightTermsMap;
    }
    for (const t of tokens) {
      targetMap.set(t, (targetMap.get(t) || 0) + 1);
    }
  }

  const getTopTerms = (map: Map<string, number>, excludeMaps: Map<string, number>[]): string[] => {
    const entries = Array.from(map.entries());
    entries.sort((a, b) => {
      let maxOtherA = 0;
      let maxOtherB = 0;
      for (const em of excludeMaps) {
        maxOtherA = Math.max(maxOtherA, em.get(a[0]) || 0);
        maxOtherB = Math.max(maxOtherB, em.get(b[0]) || 0);
      }
      const scoreA = a[1] - maxOtherA;
      const scoreB = b[1] - maxOtherB;
      if (scoreA !== scoreB) return scoreB - scoreA;
      return b[1] - a[1];
    });
    return entries.slice(0, 4).map(e => e[0]);
  };

  return {
    leftTerms: getTopTerms(leftTermsMap, [centerTermsMap, rightTermsMap]),
    centerTerms: getTopTerms(centerTermsMap, [leftTermsMap, rightTermsMap]),
    rightTerms: getTopTerms(rightTermsMap, [leftTermsMap, centerTermsMap]),
  };
}

export function summarizeFactuality(articles: EnrichedArticle[]): Record<FactualityRating, number> {
  const summary: Record<FactualityRating, number> = {
    'very-high': 0,
    'high': 0,
    'mostly-factual': 0,
    'mixed': 0,
    'low': 0,
    'unknown': 0,
  };
  const seenDomains = new Set<string>();

  for (const art of articles) {
    const domain = art.domain || art.outlet?.domain || 'unknown';
    if (!seenDomains.has(domain)) {
      seenDomains.add(domain);
      const f = art.outlet?.factuality || 'unknown';
      if (summary[f] !== undefined) {
        summary[f]++;
      } else {
        summary['unknown']++;
      }
    }
  }
  return summary;
}

export function summarizeOwnership(articles: EnrichedArticle[]): Record<OwnershipType, number> {
  const summary: Record<OwnershipType, number> = {
    'independent': 0,
    'public': 0,
    'nonprofit': 0,
    'conglomerate': 0,
    'billionaire': 0,
    'state': 0,
    'unknown': 0,
  };
  const seenDomains = new Set<string>();

  for (const art of articles) {
    const domain = art.domain || art.outlet?.domain || 'unknown';
    if (!seenDomains.has(domain)) {
      seenDomains.add(domain);
      const o = art.outlet?.ownershipType || 'unknown';
      if (summary[o] !== undefined) {
        summary[o]++;
      } else {
        summary['unknown']++;
      }
    }
  }
  return summary;
}
