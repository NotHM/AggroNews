import {
  ArticleCategory,
  BiasRating,
  EnrichedArticle,
  LocalVoteSignalRecord,
  PersonalBiasInference,
  ReadingLogEntry,
  StoryCluster,
  TopicAffinityEntry,
} from '../types';
import { analyzeTextSignals } from './biasAnalyzer';
import { fnv1aHash } from './broadcastScript';

export const AFFINITY_ALGO_VERSION = 'AggroAffinity-v1.0';

const PRIOR_BIAS_SCORE: Record<BiasRating, number> = {
  left: -1.35,
  'lean-left': -0.65,
  center: 0,
  'lean-right': 0.65,
  right: 1.35,
  unrated: 0,
};

function clamp(min: number, max: number, val: number): number {
  return Math.max(min, Math.min(max, val));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function scoreToAffinityRating(score: number): BiasRating {
  if (score <= -0.85) return 'left';
  if (score <= -0.25) return 'lean-left';
  if (score < 0.25) return 'center';
  if (score < 0.85) return 'lean-right';
  return 'right';
}

export function formatBiasLabel(bias: BiasRating): string {
  switch (bias) {
    case 'left':
      return 'Left';
    case 'lean-left':
      return 'Lean Left';
    case 'center':
      return 'Center';
    case 'lean-right':
      return 'Lean Right';
    case 'right':
      return 'Right';
    default:
      return 'Unrated';
  }
}

export function getArticleVoteKey(article: Pick<EnrichedArticle, 'id' | 'url'>): string {
  const canonical = (article.url || article.id).trim().toLowerCase().replace(/\/$/, '');
  return `art-${fnv1aHash(canonical)}`;
}

export function buildStoryVoteSignal(
  cluster: StoryCluster,
  vote: 1 | -1,
  seq: number
): LocalVoteSignalRecord {
  const rated = cluster.articles.filter(
    a => (a.analysis?.predictedBias || a.outlet?.bias || 'unrated') !== 'unrated'
  );
  const meanArticleScore =
    rated.length > 0
      ? mean(rated.map(a => a.analysis?.finalScore ?? a.outlet?.biasScore ?? 0))
      : mean(cluster.articles.map(a => a.analysis?.lexicalScore ?? 0));

  const coverageLeanScore =
    cluster.bias.ratedTotal > 0
      ? ((cluster.bias.rightGroupPct - cluster.bias.leftGroupPct) / 100) * 1.65
      : 0;

  const headlineLex = analyzeTextSignals(
    cluster.headline,
    cluster.summaryParagraphs?.[0] || ''
  ).lexicalScore;

  const itemBiasScore = clamp(
    -2,
    2,
    Number((0.5 * meanArticleScore + 0.35 * coverageLeanScore + 0.15 * headlineLex).toFixed(3))
  );
  const predictedBias = scoreToAffinityRating(itemBiasScore);

  const termCounts = new Map<string, number>();
  for (const art of cluster.articles) {
    for (const sig of art.analysis?.matchedSignals || []) {
      termCounts.set(sig.term, (termCounts.get(sig.term) || 0) + Math.max(1, sig.count));
    }
  }
  let matchedTerms = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(e => e[0]);

  if (matchedTerms.length === 0 && cluster.framing) {
    matchedTerms = [
      ...cluster.framing.leftTerms.slice(0, 2),
      ...cluster.framing.rightTerms.slice(0, 2),
    ].slice(0, 4);
  }

  const totalPct =
    cluster.bias.leftGroupPct + cluster.bias.centerPct + cluster.bias.rightGroupPct;
  const leftShare = totalPct > 0 ? cluster.bias.leftGroupPct / totalPct : 0;
  const centerShare = totalPct > 0 ? cluster.bias.centerPct / totalPct : 1;
  const rightShare = totalPct > 0 ? cluster.bias.rightGroupPct / totalPct : 0;

  return {
    targetKey: cluster.id,
    kind: 'story',
    vote,
    seq,
    votedAt: new Date().toISOString(),
    headline: cluster.headline,
    category: cluster.category,
    itemBiasScore,
    predictedBias,
    leftShare,
    centerShare,
    rightShare,
    objectivityScore: cluster.analysisSummary?.avgObjectivity ?? 70,
    sensationalismScore: cluster.analysisSummary?.avgSensationalism ?? 12,
    blindspotSide: cluster.blindspot?.side ?? null,
    matchedTerms,
  };
}

export function buildArticleVoteSignal(
  article: EnrichedArticle,
  vote: 1 | -1,
  seq: number
): LocalVoteSignalRecord {
  const rawScore = article.analysis?.finalScore ?? article.outlet?.biasScore ?? 0;
  const itemBiasScore = clamp(-2, 2, Number(rawScore.toFixed(3)));

  const predictedBias: BiasRating =
    article.analysis?.predictedBias && article.analysis.predictedBias !== 'unrated'
      ? article.analysis.predictedBias
      : article.outlet?.bias && article.outlet.bias !== 'unrated'
        ? article.outlet.bias
        : scoreToAffinityRating(itemBiasScore);

  const isLeft = predictedBias === 'left' || predictedBias === 'lean-left';
  const isRight = predictedBias === 'lean-right' || predictedBias === 'right';

  const matchedTerms = (article.analysis?.matchedSignals || [])
    .slice(0, 4)
    .map(s => s.term);

  return {
    targetKey: getArticleVoteKey(article),
    kind: 'article',
    vote,
    seq,
    votedAt: new Date().toISOString(),
    headline: article.title,
    sourceName: article.outlet?.name || article.sourceName,
    domain: article.domain || article.outlet?.domain,
    category: article.category || 'world',
    itemBiasScore,
    predictedBias,
    leftShare: isLeft ? 1 : 0,
    centerShare: !isLeft && !isRight ? 1 : 0,
    rightShare: isRight ? 1 : 0,
    objectivityScore: article.analysis?.objectivityScore ?? 70,
    sensationalismScore: article.analysis?.sensationalismScore ?? 12,
    blindspotSide: null,
    matchedTerms,
  };
}

function recencyWeight(isoStr: string, nowMs: number): number {
  const ts = new Date(isoStr).getTime();
  if (!Number.isFinite(ts)) return 0.75;
  const ageDays = Math.max(0, (nowMs - ts) / (1000 * 60 * 60 * 24));
  // 21-day half-life keeps recent votes influential without discarding older signal
  return Math.max(0.25, Math.exp((-Math.LN2 * ageDays) / 21));
}

function computeEditorialArchetype(
  inferredBias: BiasRating,
  inferredScore: number,
  objectivityAffinity: number,
  spinTolerance: 'low' | 'moderate' | 'high',
  hasSignals: boolean
): string {
  if (!hasSignals) return 'Undetermined';
  if (objectivityAffinity >= 78 && Math.abs(inferredScore) < 0.3) {
    return 'High-Objectivity Centrist';
  }
  if (objectivityAffinity >= 74 && spinTolerance === 'low') {
    if (inferredBias === 'left' || inferredBias === 'lean-left') return 'Fact-First Progressive Reader';
    if (inferredBias === 'right' || inferredBias === 'lean-right') return 'Fact-First Conservative Reader';
    return 'Anti-Spin Pragmatist';
  }
  if (spinTolerance === 'high') {
    if (inferredBias === 'left' || inferredBias === 'lean-left') return 'High-Intensity Left Framing';
    if (inferredBias === 'right' || inferredBias === 'lean-right') return 'High-Intensity Right Framing';
    return 'Polarization-Tolerant Reader';
  }
  switch (inferredBias) {
    case 'left':
      return 'Strongly Left-Aligned';
    case 'lean-left':
      return 'Moderate Left-Leaning';
    case 'center':
      return 'Cross-Spectrum Balancer';
    case 'lean-right':
      return 'Moderate Right-Leaning';
    case 'right':
      return 'Strongly Right-Aligned';
    default:
      return 'Undetermined';
  }
}

export function inferPersonalBiasProfile(
  votes: LocalVoteSignalRecord[],
  readingHistory: ReadingLogEntry[] = []
): PersonalBiasInference {
  const nowMs = Date.now();
  const upvotes = votes.filter(v => v.vote === 1);
  const downvotes = votes.filter(v => v.vote === -1);
  const ratedReads = readingHistory.filter(r => r.bias && r.bias !== 'unrated');

  const signalCount = votes.length + ratedReads.length * 0.25;
  const hasSignals = votes.length > 0 || ratedReads.length > 0;

  let numerator = 0;
  let evidenceMass = 0;
  let leftAffinityMass = 0;
  let centerAffinityMass = 0;
  let rightAffinityMass = 0;

  let upObjWeight = 0;
  let upObjSum = 0;
  let upSpinSum = 0;
  let downSpinWeight = 0;
  let downSpinSum = 0;

  const topicMap = new Map<
    ArticleCategory,
    { voteCount: number; num: number; mass: number }
  >();

  for (const v of votes) {
    const baseW = v.kind === 'article' ? 1.2 : 1.0;
    const w = baseW * recencyWeight(v.votedAt, nowMs);
    const s = v.itemBiasScore;

    let topicBucket = topicMap.get(v.category);
    if (!topicBucket) {
      topicBucket = { voteCount: 0, num: 0, mass: 0 };
      topicMap.set(v.category, topicBucket);
    }
    topicBucket.voteCount += 1;

    if (v.vote === 1) {
      const m = w * Math.max(0.55, Math.abs(s));
      numerator += w * s;
      evidenceMass += m;
      topicBucket.num += w * s;
      topicBucket.mass += m;

      leftAffinityMass += w * v.leftShare;
      centerAffinityMass += w * v.centerShare;
      rightAffinityMass += w * v.rightShare;

      upObjWeight += w;
      upObjSum += w * v.objectivityScore;
      upSpinSum += w * v.sensationalismScore;
    } else {
      // Counter-affinity pulls away from polarized spin while avoiding distortion on neutral tragedies (s ~ 0)
      const m = 0.85 * w * Math.abs(s);
      numerator += -0.85 * w * s;
      evidenceMass += m;
      topicBucket.num += -0.85 * w * s;
      topicBucket.mass += m;

      // Downvoting one side modestly increases inferred counterweight affinity
      const polarity = Math.min(1, Math.abs(s) / 1.1);
      if (s < -0.25) {
        rightAffinityMass += w * 0.65 * polarity;
        centerAffinityMass += w * 0.35 * polarity;
      } else if (s > 0.25) {
        leftAffinityMass += w * 0.65 * polarity;
        centerAffinityMass += w * 0.35 * polarity;
      } else {
        centerAffinityMass += w * 0.15;
      }

      downSpinWeight += w;
      downSpinSum += w * v.sensationalismScore;
    }
  }

  for (const r of ratedReads) {
    const wRead = 0.22 * recencyWeight(r.readAt, nowMs);
    const sRead = PRIOR_BIAS_SCORE[r.bias] ?? 0;
    const m = wRead * Math.max(0.55, Math.abs(sRead));
    numerator += wRead * sRead;
    evidenceMass += m;

    if (r.bias === 'left' || r.bias === 'lean-left') leftAffinityMass += wRead;
    else if (r.bias === 'right' || r.bias === 'lean-right') rightAffinityMass += wRead;
    else centerAffinityMass += wRead;
  }

  const rawInferred =
    hasSignals ? (numerator / (evidenceMass + 0.55)) * 1.55 : 0;
  const inferredScore = hasSignals
    ? clamp(-2, 2, Number(rawInferred.toFixed(2)))
    : 0;
  const inferredBias: BiasRating = hasSignals
    ? scoreToAffinityRating(inferredScore)
    : 'unrated';

  const confidence = hasSignals
    ? Math.min(98, Math.max(12, Math.round(100 * (1 - Math.exp(-signalCount / 4.5)))))
    : 0;

  // Normalize Left/Center/Right affinity percentages to sum to 100
  const affTotal = leftAffinityMass + centerAffinityMass + rightAffinityMass;
  let affinityLeftPct = 0;
  let affinityCenterPct = 0;
  let affinityRightPct = 0;
  if (hasSignals && affTotal > 0) {
    const lRaw = (leftAffinityMass / affTotal) * 100;
    const cRaw = (centerAffinityMass / affTotal) * 100;
    const rRaw = (rightAffinityMass / affTotal) * 100;
    affinityLeftPct = Math.round(lRaw);
    affinityCenterPct = Math.round(cRaw);
    affinityRightPct = Math.max(0, 100 - affinityLeftPct - affinityCenterPct);
    if (rRaw > 0 && affinityRightPct === 0 && affinityCenterPct > 1) {
      affinityCenterPct -= 1;
      affinityRightPct = 1;
    }
  }

  const avgUpObj = upObjWeight > 0 ? upObjSum / upObjWeight : 70;
  const avgUpSpin = upObjWeight > 0 ? upSpinSum / upObjWeight : 15;
  const avgDownSpin = downSpinWeight > 0 ? downSpinSum / downSpinWeight : 15;
  const spinPenalty = Math.max(0, avgUpSpin - avgDownSpin) * 0.45;
  const objectivityAffinity = hasSignals
    ? clamp(0, 100, Math.round(avgUpObj - spinPenalty))
    : 0;

  const spinTolerance: 'low' | 'moderate' | 'high' =
    !hasSignals || avgUpSpin < 19
      ? 'low'
      : avgUpSpin < 33
        ? 'moderate'
        : 'high';

  const editorialArchetype = computeEditorialArchetype(
    inferredBias,
    inferredScore,
    objectivityAffinity,
    spinTolerance,
    hasSignals
  );

  const topicAffinities: TopicAffinityEntry[] = Array.from(topicMap.entries())
    .map(([category, stats]) => {
      const score = clamp(-2, 2, Number(((stats.num / (stats.mass + 0.55)) * 1.55).toFixed(2)));
      return {
        category,
        voteCount: stats.voteCount,
        inferredScore: score,
        inferredBias: scoreToAffinityRating(score),
      };
    })
    .sort((a, b) => b.voteCount - a.voteCount);

  const recentVotes = [...votes].sort(
    (a, b) => new Date(b.votedAt).getTime() - new Date(a.votedAt).getTime()
  );

  let explanation: string;
  if (!hasSignals) {
    explanation =
      'Give thumbs up or thumbs down on stories and individual outlet headlines to infer your political lean, objectivity preference, and spin tolerance entirely on-device.';
  } else {
    const scoreStr = inferredScore > 0 ? `+${inferredScore.toFixed(2)}` : inferredScore.toFixed(2);
    const direction = formatBiasLabel(inferredBias);
    const voteSummary = `${upvotes.length} upvote${upvotes.length === 1 ? '' : 's'} and ${downvotes.length} downvote${downvotes.length === 1 ? '' : 's'}`;
    const readNote = ratedReads.length > 0 ? `, blended with ${ratedReads.length} low-weight reading log entr${ratedReads.length === 1 ? 'y' : 'ies'}` : '';
    const toneNote =
      spinTolerance === 'low'
        ? 'You tend to favor low-sensationalism, fact-anchored coverage.'
        : spinTolerance === 'moderate'
          ? 'Your preferences show moderate tolerance for strong editorial framing.'
          : 'Your signals lean toward high-intensity, sharply framed headlines.';
    explanation = `${AFFINITY_ALGO_VERSION} places your inferred lean at ${direction} (${scoreStr}, ${confidence}% confidence) from ${voteSummary}${readNote}. ${toneNote}`;
  }

  return {
    algoVersion: AFFINITY_ALGO_VERSION,
    hasSignals,
    inferredScore,
    inferredBias,
    confidence,
    upvotesCount: upvotes.length,
    downvotesCount: downvotes.length,
    readsIncludedCount: ratedReads.length,
    affinityLeftPct,
    affinityCenterPct,
    affinityRightPct,
    objectivityAffinity,
    spinTolerance,
    editorialArchetype,
    explanation,
    topicAffinities,
    recentVotes,
  };
}

export function getSampleLocalVotes(): LocalVoteSignalRecord[] {
  const now = Date.now();
  const isoAgo = (hours: number) => new Date(now - hours * 3600_000).toISOString();
  return [
    {
      targetKey: 'sample-1',
      kind: 'story',
      vote: 1,
      seq: 1,
      votedAt: isoAgo(2),
      headline: 'Bipartisan Senate panel advances semiconductor export oversight bill',
      category: 'politics',
      itemBiasScore: -0.1,
      predictedBias: 'center',
      leftShare: 0.3,
      centerShare: 0.45,
      rightShare: 0.25,
      objectivityScore: 91,
      sensationalismScore: 8,
      blindspotSide: null,
      matchedTerms: ['oversight', 'bipartisan'],
    },
    {
      targetKey: 'sample-2',
      kind: 'article',
      vote: 1,
      seq: 1,
      votedAt: isoAgo(6),
      headline: 'Clean energy investments accelerate grid modernization across Midwest',
      sourceName: 'NPR',
      domain: 'npr.org',
      category: 'business',
      itemBiasScore: -0.75,
      predictedBias: 'lean-left',
      leftShare: 1,
      centerShare: 0,
      rightShare: 0,
      objectivityScore: 82,
      sensationalismScore: 14,
      blindspotSide: null,
      matchedTerms: ['clean energy'],
    },
    {
      targetKey: 'sample-3',
      kind: 'article',
      vote: -1,
      seq: 1,
      votedAt: isoAgo(11),
      headline: 'Outrage erupts over radical green agenda mandates hurting families',
      sourceName: 'Sample Op-Ed',
      domain: 'example.com',
      category: 'politics',
      itemBiasScore: 1.45,
      predictedBias: 'right',
      leftShare: 0,
      centerShare: 0,
      rightShare: 1,
      objectivityScore: 42,
      sensationalismScore: 54,
      blindspotSide: null,
      matchedTerms: ['green agenda', 'radical'],
    },
    {
      targetKey: 'sample-4',
      kind: 'story',
      vote: 1,
      seq: 1,
      votedAt: isoAgo(20),
      headline: 'Central bank holds benchmark rate steady amid cooling inflation data',
      category: 'business',
      itemBiasScore: 0.15,
      predictedBias: 'center',
      leftShare: 0.25,
      centerShare: 0.5,
      rightShare: 0.25,
      objectivityScore: 94,
      sensationalismScore: 6,
      blindspotSide: null,
      matchedTerms: ['inflation'],
    },
  ];
}
