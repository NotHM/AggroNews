import {
  BiasBreakdown,
  BlindspotInfo,
  ClusterAnalysisSummary,
  EnrichedArticle,
  FactualityRating,
  FramingComparison,
} from '../types';

const FACTUALITY_RANK: Record<FactualityRating, number> = {
  'very-high': 5,
  'high': 4,
  'mostly-factual': 3,
  'mixed': 2,
  'low': 1,
  'unknown': 1.5,
};

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'with', 'by',
  'of', 'as', 'from', 'that', 'this', 'it', 'is', 'are', 'was', 'were', 'be', 'been',
  'has', 'have', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can',
  'could', 'may', 'might', 'must', 'not', 'no', 'so', 'if', 'about', 'into', 'than',
  'its', 'their', 'our', 'your', 'his', 'her', 'they', 'them', 'we', 'you', 'he', 'she',
  'says', 'said', 'new', 'after', 'over', 'out', 'up', 'down', 'off', 'through',
  'who', 'what', 'where', 'when', 'why', 'how', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'only', 'own', 'same', 'too', 'very', 'just',
  'also', 'more', 'news', 'read', 'story', 'full', 'article', 'click', 'here',
]);

const BOILERPLATE_PATTERNS = [
  /the post .+ appeared first on .+/i,
  /continue reading\b/i,
  /read more (at|on|here)\b/i,
  /subscribe to\b/i,
  /sign up for\b/i,
  /click here\b/i,
  /watch (the )?full video\b/i,
  /listen to (the )?full episode\b/i,
  /hacker news discussion with \d+ points/i,
  /global news monitor \(\d{8}/i,
  /^https?:\/\//i,
];

function cleanSentence(raw: string): string {
  let s = raw
    .replace(/\s+/g, ' ')
    .replace(/\[(?:…|\.\.\.|more|\+)\]/gi, '')
    .replace(/\((?:AP|Reuters|AFP|Bloomberg)\)\s*[-–—]?\s*/g, '')
    .replace(/^(?:LIVE UPDATES|BREAKING|WATCH|OPINION|EXCLUSIVE|UPDATE):\s*/i, '')
    .replace(/\s+[-–—|]\s+[A-Z][A-Za-z0-9\s.&'-]{2,36}$/, '')
    .trim();
  if (s && !/[.!?]$/.test(s)) {
    s = `${s}.`;
  }
  return s;
}

function lightStemSimple(w: string): string {
  if (w.length <= 4) return w;
  if (w.endsWith('ing') && w.length > 6) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) return w.slice(0, -1);
  return w;
}

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w))
    .map(lightStemSimple);
  return new Set(words);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const tok of a) {
    if (b.has(tok)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function splitIntoSentences(text: string): string[] {
  if (!text) return [];
  const cleaned = text
    .replace(/\r?\n+/g, ' ')
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sen|Rep|Gov|Gen|Col|St|U\.S|U\.K|E\.U|vs|etc)\./gi, '$1\u0000')
    .replace(/\s+/g, ' ')
    .trim();

  const parts = cleaned
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“‘(])/)
    .map(p => p.replace(/\u0000/g, '.').trim());

  return parts.filter(p => {
    if (p.length < 32) return false;
    if (BOILERPLATE_PATTERNS.some(re => re.test(p))) return false;
    return true;
  });
}

function normalizeHeadlineDisplay(headline: string): string {
  return headline
    .replace(/\s*[-–—|]\s*[A-Za-z0-9\s.&'-]{2,32}$/, '')
    .replace(/^(?:LIVE UPDATES|BREAKING|WATCH|OPINION|EXCLUSIVE):\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
}

function formatCategoryLabel(category: string): string {
  if (category === 'us') return 'U.S. news';
  return `${category} coverage`;
}

function describeOutletBias(bias: string): string {
  if (bias === 'left') return 'left-leaning';
  if (bias === 'lean-left') return 'lean-left';
  if (bias === 'center') return 'centrist';
  if (bias === 'lean-right') return 'lean-right';
  if (bias === 'right') return 'right-leaning';
  return 'independently unrated';
}

function describeFactuality(fact: FactualityRating): string {
  if (fact === 'very-high') return 'very high factual reporting';
  if (fact === 'high') return 'high factual reporting';
  if (fact === 'mostly-factual') return 'mostly factual reporting';
  if (fact === 'mixed') return 'mixed factual reporting';
  if (fact === 'low') return 'low factual reliability';
  return 'an unrated factual profile';
}

function describeRelativeWindow(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'recently';
  const hours = Math.max(0, Math.round((Date.now() - ts) / 3600000));
  if (hours <= 1) return 'within the past hour';
  if (hours < 24) return `over the past ${hours} hours`;
  const days = Math.max(1, Math.round(hours / 24));
  return days === 1 ? 'over the past day' : `over the past ${days} days`;
}

function pickTopOwnershipSummary(group: EnrichedArticle[]): string {
  const seen = new Set<string>();
  const owners = new Map<string, number>();
  for (const art of group) {
    const dom = art.domain || art.outlet?.domain || 'unknown';
    if (seen.has(dom)) continue;
    seen.add(dom);
    const type = art.outlet?.ownershipType || 'unknown';
    if (type !== 'unknown') {
      owners.set(type, (owners.get(type) || 0) + 1);
    }
  }
  const top = Array.from(owners.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([type, count]) => `${count} ${type}`);
  return top.join(' and ');
}

export interface SummarizeClusterParams {
  group: EnrichedArticle[];
  representative: EnrichedArticle;
  bias: BiasBreakdown;
  blindspot: BlindspotInfo | null;
  framing: FramingComparison;
  analysisSummary: ClusterAnalysisSummary;
}

export function buildStorySummaryParagraphs(params: SummarizeClusterParams): string[] {
  const { group, representative, bias, blindspot, framing, analysisSummary } = params;
  const repTitleNorm = normalizeHeadlineDisplay(representative.title);
  const titleTokens = tokenize(repTitleNorm);

  // Build centroid token set from all headlines + descriptions in cluster
  const centroidFreq = new Map<string, number>();
  for (const art of group) {
    const toks = tokenize(`${art.title} ${art.description || ''}`);
    for (const t of toks) {
      centroidFreq.set(t, (centroidFreq.get(t) || 0) + 1);
    }
  }
  const maxFreq = Math.max(1, ...centroidFreq.values());

  interface CandidateSentence {
    text: string;
    tokens: Set<string>;
    score: number;
    isRepLead: boolean;
    order: number;
  }

  const candidates: CandidateSentence[] = [];
  let orderCounter = 0;

  const pushArticleSentences = (art: EnrichedArticle, isRep: boolean) => {
    const sentences = splitIntoSentences(art.description || '');
    const factBonus = (FACTUALITY_RANK[art.outlet?.factuality || 'unknown'] || 1.5) * 0.35;
    const sensPenalty = ((art.analysis?.sensationalismScore ?? 10) / 100) * 1.4;

    sentences.forEach((rawS, idx) => {
      const text = cleanSentence(rawS);
      if (text.length < 34 || text.length > 360) return;
      const tokens = tokenize(text);
      if (tokens.size < 4) return;
      // Skip sentences that merely parrot the headline
      if (jaccard(tokens, titleTokens) >= 0.72) return;

      let salience = 0;
      for (const tok of tokens) {
        const f = centroidFreq.get(tok) || 0;
        if (f > 0) salience += f / maxFreq;
      }
      salience = (salience / Math.max(4, tokens.size)) * 3.0;

      const hasNumbersOrAttrib =
        /\b\d+(?:\.\d+)?%|\$\d+|\b(according to|officials|said|confirmed|reported|study|survey|announced|court)\b/i.test(
          text
        )
          ? 0.55
          : 0;

      candidates.push({
        text,
        tokens,
        score: salience + factBonus + hasNumbersOrAttrib - sensPenalty + (isRep && idx === 0 ? 1.0 : 0),
        isRepLead: isRep && idx === 0,
        order: orderCounter++,
      });
    });
  };

  pushArticleSentences(representative, true);
  for (const art of group) {
    if (art.id !== representative.id) {
      pushArticleSentences(art, false);
    }
  }

  // Pick representative lead first (if present), then top-ranked complementary non-duplicate sentences
  const selected: CandidateSentence[] = [];
  const repLead = candidates.find(c => c.isRepLead);
  if (repLead) {
    selected.push(repLead);
  }

  const remaining = candidates
    .filter(c => c !== repLead)
    .sort((a, b) => b.score - a.score || a.order - b.order);

  for (const cand of remaining) {
    if (selected.length >= 4) break;
    const isDup = selected.some(sel => jaccard(sel.tokens, cand.tokens) >= 0.34);
    if (!isDup) {
      selected.push(cand);
    }
  }

  // Compose Paragraph 1: Core factual narrative (always 3+ grounded sentences)
  const p1Sentences = selected.map(s => s.text);
  const repOutletName = representative.outlet?.name || representative.sourceName || representative.domain;
  const uniqueOutlets = Array.from(
    new Map(group.map(a => [a.domain || a.outlet?.domain || a.sourceName, a.outlet?.name || a.sourceName || a.domain])).values()
  );
  const windowLabel = describeRelativeWindow(group[0]?.publishedAt || representative.publishedAt);
  const categoryLabel = formatCategoryLabel(representative.category || 'world');

  if (p1Sentences.length === 0) {
    p1Sentences.push(
      `${repOutletName} reports in ${categoryLabel} ${windowLabel} that ${repTitleNorm.charAt(0).toLowerCase() + repTitleNorm.slice(1)}.`
    );
  }

  if (p1Sentences.length === 1) {
    if (uniqueOutlets.length >= 2) {
      const others = uniqueOutlets.filter(n => n !== repOutletName).slice(0, 3);
      p1Sentences.push(
        `The story has been picked up across ${uniqueOutlets.length} distinct outlets including ${others.join(', ')}, reflecting sustained newsroom attention ${windowLabel}.`
      );
    } else {
      p1Sentences.push(
        `This report was published by ${repOutletName} (${representative.domain}) within AggroNews's ${categoryLabel} feed ${windowLabel}.`
      );
    }
  }

  if (p1Sentences.length === 2) {
    const distinctAlt = group.find(
      a =>
        (a.domain || a.outlet?.domain) !== (representative.domain || representative.outlet?.domain) &&
        jaccard(tokenize(a.title), titleTokens) < 0.78
    );
    if (distinctAlt) {
      const altName = distinctAlt.outlet?.name || distinctAlt.sourceName || distinctAlt.domain;
      p1Sentences.push(
        `In related reporting, ${altName} highlights: "${normalizeHeadlineDisplay(distinctAlt.title)}."`
      );
    } else {
      p1Sentences.push(
        `No syndicated full-text body was supplied by the upstream RSS feed, so details are distilled directly from the verified reporting available at publication time.`
      );
    }
  }

  const paragraph1 = p1Sentences.join(' ').replace(/\s+/g, ' ').trim();

  // Compose Paragraph 2: Cross-spectrum framing, blindspot & media-intelligence briefing
  const p2Sentences: string[] = [];
  const outletCount = uniqueOutlets.length;

  if (outletCount >= 2) {
    const rated = bias.ratedTotal;
    if (rated > 0) {
      p2Sentences.push(
        `Across ${outletCount} reporting outlets (${rated} rated), coverage currently breaks down to ${bias.leftGroupPct}% Left/Lean-Left, ${bias.centerPct}% Center, and ${bias.rightGroupPct}% Lean-Right/Right.`
      );
    } else {
      p2Sentences.push(
        `This story is currently covered by ${outletCount} outlets without static political ratings in the registry, scored purely through AggroBias open-source text signals.`
      );
    }

    if (blindspot) {
      const underSide = blindspot.side === 'left' ? 'Left and Lean-Left' : 'Right and Lean-Right';
      p2Sentences.push(
        `AggroNews flags this as a ${blindspot.label}, indicating notably lighter coverage from ${underSide} newsrooms relative to the rest of the spectrum.`
      );
    }

    // Contrast up to 2 distinct outlet angles when available
    const leftArt = group.find(a => {
      const b = a.analysis?.predictedBias || a.outlet?.bias;
      return b === 'left' || b === 'lean-left';
    });
    const rightArt = group.find(a => {
      const b = a.analysis?.predictedBias || a.outlet?.bias;
      return b === 'right' || b === 'lean-right';
    });
    if (leftArt && rightArt && (leftArt.domain || leftArt.sourceName) !== (rightArt.domain || rightArt.sourceName)) {
      const lName = leftArt.outlet?.name || leftArt.sourceName;
      const rName = rightArt.outlet?.name || rightArt.sourceName;
      p2Sentences.push(
        `${lName} frames the development as "${normalizeHeadlineDisplay(leftArt.title)}," whereas ${rName} focuses on "${normalizeHeadlineDisplay(rightArt.title)}."`
      );
    } else if (framing.leftTerms.length > 0 || framing.rightTerms.length > 0 || framing.centerTerms.length > 0) {
      const bits: string[] = [];
      if (framing.leftTerms.length > 0) bits.push(`Left-leaning headlines emphasize ${framing.leftTerms.slice(0, 2).join(' and ')}`);
      if (framing.centerTerms.length > 0) bits.push(`centrist outlets focus on ${framing.centerTerms.slice(0, 2).join(' and ')}`);
      if (framing.rightTerms.length > 0) bits.push(`Right-leaning coverage highlights ${framing.rightTerms.slice(0, 2).join(' and ')}`);
      if (bits.length > 0) {
        p2Sentences.push(`Framing comparison: ${bits.join('; ')}.`);
      }
    }

    const ownerSummary = pickTopOwnershipSummary(group);
    const spinNote =
      analysisSummary.avgSensationalism >= 32
        ? 'elevated sensationalist language'
        : analysisSummary.avgSensationalism >= 18
          ? 'moderate rhetorical spin'
          : 'low sensationalism';
    p2Sentences.push(
      `AggroBias scores this cluster at ${analysisSummary.avgObjectivity}/100 objectivity with ${spinNote} and rhetorical spread ${analysisSummary.rhetoricalSpread.toFixed(2)}${ownerSummary ? ` across ${ownerSummary} outlets` : ''}.`
    );
  } else {
    const out = representative.outlet;
    const biasDesc = describeOutletBias(representative.analysis?.predictedBias || out?.bias || 'unrated');
    const factDesc = describeFactuality(out?.factuality || 'unknown');
    const ownerInfo =
      out?.owner && out.owner !== 'Unknown'
        ? `owned by ${out.owner} (${out.ownershipType})`
        : 'with unlisted ownership metadata';

    p2Sentences.push(
      `Currently tracked from a single source, ${repOutletName} is classified as ${biasDesc} with ${factDesc}, ${ownerInfo}.`
    );

    const spinLabel =
      analysisSummary.avgSensationalism >= 32
        ? 'elevated loaded language'
        : analysisSummary.avgSensationalism >= 18
          ? 'moderate framing cues'
          : 'restrained wire-style phrasing';
    const topSignals = (representative.analysis?.matchedSignals || [])
      .filter(s => s.category === 'left-framing' || s.category === 'right-framing' || s.category === 'loaded-language')
      .slice(0, 3)
      .map(s => `"${s.term}"`);

    if (topSignals.length > 0) {
      p2Sentences.push(
        `AggroBias rates this headline at ${analysisSummary.avgObjectivity}/100 objectivity with ${spinLabel}, detecting lexical signals including ${topSignals.join(', ')}.`
      );
    } else {
      p2Sentences.push(
        `AggroBias rates this item at ${analysisSummary.avgObjectivity}/100 objectivity with ${spinLabel} and no strong partisan phrasing cues detected.`
      );
    }
  }

  const paragraph2 = p2Sentences.join(' ').replace(/\s+/g, ' ').trim();
  return [paragraph1, paragraph2];
}
