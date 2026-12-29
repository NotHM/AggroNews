import {
  ArticleBiasAnalysis,
  BiasAlgoConfig,
  BiasAlgoWeights,
  BiasEngineMode,
  BiasRating,
  BiasSignalMatch,
  EnrichedArticle,
  OutletEmpiricalStats,
  OutletInfo,
} from '../types';

export const ALGO_VERSION = 'AggroBias-v1.0';
const ALGO_STORAGE_KEY = 'aggronews:bias_algo_v1';

export const DEFAULT_ALGO_WEIGHTS: Record<BiasEngineMode, BiasAlgoWeights> = {
  hybrid: { priorWeight: 0.50, lexicalWeight: 0.30, divergenceWeight: 0.20 },
  'algo-only': { priorWeight: 0.0, lexicalWeight: 0.60, divergenceWeight: 0.40 },
  'outlet-only': { priorWeight: 1.0, lexicalWeight: 0.0, divergenceWeight: 0.0 },
};

export interface LexiconEntry {
  term: string;
  weight: number;
  domain: string;
}

/**
 * Open-source framing & tone lexicons (MIT License).
 * Every cue is transparent, auditable, and empirically motivated by political framing research.
 */
export const LEFT_FRAMING_CUES: readonly LexiconEntry[] = [
  // Climate & Energy
  { term: 'climate crisis', weight: -0.95, domain: 'climate' },
  { term: 'climate emergency', weight: -1.05, domain: 'climate' },
  { term: 'carbon pollution', weight: -0.8, domain: 'climate' },
  { term: 'fossil fuel lobby', weight: -1.1, domain: 'climate' },
  { term: 'fossil fuels', weight: -0.45, domain: 'climate' },
  { term: 'green transition', weight: -0.7, domain: 'climate' },
  { term: 'clean energy', weight: -0.5, domain: 'climate' },
  { term: 'environmental justice', weight: -1.0, domain: 'climate' },
  { term: 'big oil', weight: -0.85, domain: 'climate' },
  // Economy & Labor
  { term: 'wealth inequality', weight: -0.9, domain: 'economy' },
  { term: 'income inequality', weight: -0.75, domain: 'economy' },
  { term: 'corporate greed', weight: -1.2, domain: 'economy' },
  { term: 'price gouging', weight: -0.85, domain: 'economy' },
  { term: 'union busting', weight: -1.1, domain: 'economy' },
  { term: 'living wage', weight: -0.8, domain: 'economy' },
  { term: 'billionaire class', weight: -1.2, domain: 'economy' },
  { term: 'oligarchs', weight: -0.85, domain: 'economy' },
  { term: 'social safety net', weight: -0.75, domain: 'economy' },
  { term: 'student debt relief', weight: -0.7, domain: 'economy' },
  { term: 'corporate profits', weight: -0.5, domain: 'economy' },
  { term: 'austerity', weight: -0.65, domain: 'economy' },
  { term: 'worker rights', weight: -0.75, domain: 'economy' },
  { term: 'workers rights', weight: -0.75, domain: 'economy' },
  { term: 'affordable housing', weight: -0.5, domain: 'economy' },
  { term: 'windfall tax', weight: -0.75, domain: 'economy' },
  { term: 'tax cuts for the rich', weight: -1.15, domain: 'economy' },
  { term: 'tax the rich', weight: -1.15, domain: 'economy' },
  { term: 'trickle-down', weight: -0.85, domain: 'economy' },
  // Social, Rights & Governance
  { term: 'reproductive rights', weight: -0.85, domain: 'rights' },
  { term: 'abortion ban', weight: -0.65, domain: 'rights' },
  { term: 'gun violence', weight: -0.65, domain: 'rights' },
  { term: 'assault weapons', weight: -0.75, domain: 'rights' },
  { term: 'gun reform', weight: -0.75, domain: 'rights' },
  { term: 'undocumented immigrants', weight: -0.65, domain: 'immigration' },
  { term: 'asylum seekers', weight: -0.45, domain: 'immigration' },
  { term: 'voting rights', weight: -0.65, domain: 'governance' },
  { term: 'voter suppression', weight: -1.0, domain: 'governance' },
  { term: 'dark money', weight: -0.9, domain: 'governance' },
  { term: 'anti-democratic', weight: -0.95, domain: 'governance' },
  { term: 'authoritarian', weight: -0.7, domain: 'governance' },
  { term: 'far-right', weight: -0.8, domain: 'ideology' },
  { term: 'far right', weight: -0.75, domain: 'ideology' },
  { term: 'extremist right', weight: -1.0, domain: 'ideology' },
  { term: 'christian nationalist', weight: -1.05, domain: 'ideology' },
  { term: 'marginalized', weight: -0.8, domain: 'social' },
  { term: 'racial justice', weight: -0.9, domain: 'social' },
  { term: 'systemic racism', weight: -1.0, domain: 'social' },
  { term: 'structural inequality', weight: -0.95, domain: 'social' },
  { term: 'book ban', weight: -0.85, domain: 'culture' },
  { term: 'disinformation', weight: -0.55, domain: 'media' },
  { term: 'healthcare access', weight: -0.6, domain: 'health' },
  { term: 'public option', weight: -0.65, domain: 'health' },
  { term: 'humanitarian crisis', weight: -0.55, domain: 'world' },
  { term: 'gender-affirming care', weight: -0.8, domain: 'social' },
  { term: 'maga extremists', weight: -1.25, domain: 'ideology' },
  { term: 'genocidal war', weight: -1.25, domain: 'world' },
  { term: 'genocide', weight: -0.75, domain: 'world' },
  { term: 'collective punishment', weight: -0.95, domain: 'world' },
  { term: 'settler violence', weight: -0.85, domain: 'world' },
  { term: 'gun lobby', weight: -0.9, domain: 'rights' },
  { term: 'climate denial', weight: -0.95, domain: 'climate' },
  { term: 'imperialist', weight: -1.1, domain: 'world' },
  { term: 'war crimes', weight: -0.6, domain: 'world' },
  { term: 'civil liberties', weight: -0.5, domain: 'rights' },
  { term: 'undercuts', weight: -0.45, domain: 'media' },
  { term: 'corporate power', weight: -0.85, domain: 'economy' },
  { term: 'oligarchy', weight: -0.95, domain: 'economy' },
  { term: 'unionize', weight: -0.6, domain: 'economy' },
  { term: 'trans rights', weight: -0.8, domain: 'social' },
  { term: 'climate of fear', weight: -0.75, domain: 'social' },
];

export const RIGHT_FRAMING_CUES: readonly LexiconEntry[] = [
  // Border & Immigration
  { term: 'illegal aliens', weight: 1.15, domain: 'immigration' },
  { term: 'criminal aliens', weight: 1.2, domain: 'immigration' },
  { term: 'illegal immigrants', weight: 0.75, domain: 'immigration' },
  { term: 'illegal crossing', weight: 0.75, domain: 'immigration' },
  { term: 'illegal crossings', weight: 0.75, domain: 'immigration' },
  { term: 'border crisis', weight: 0.85, domain: 'immigration' },
  { term: 'open borders', weight: 1.05, domain: 'immigration' },
  { term: 'migrant surge', weight: 0.85, domain: 'immigration' },
  { term: 'sanctuary cities', weight: 0.85, domain: 'immigration' },
  { term: 'sanctuary city', weight: 0.85, domain: 'immigration' },
  { term: 'border security', weight: 0.5, domain: 'immigration' },
  // Fiscal & Energy
  { term: 'government overreach', weight: 0.95, domain: 'economy' },
  { term: 'big government', weight: 0.95, domain: 'economy' },
  { term: 'taxpayer-funded', weight: 0.8, domain: 'economy' },
  { term: 'taxpayer funded', weight: 0.8, domain: 'economy' },
  { term: 'job-killing', weight: 1.05, domain: 'economy' },
  { term: 'spending spree', weight: 0.95, domain: 'economy' },
  { term: 'entitlement spending', weight: 0.75, domain: 'economy' },
  { term: 'fiscal responsibility', weight: 0.65, domain: 'economy' },
  { term: 'red tape', weight: 0.75, domain: 'economy' },
  { term: 'regulatory burden', weight: 0.75, domain: 'economy' },
  { term: 'deregulation', weight: 0.55, domain: 'economy' },
  { term: 'free market', weight: 0.55, domain: 'economy' },
  { term: 'energy independence', weight: 0.8, domain: 'energy' },
  { term: 'unleashing energy', weight: 1.0, domain: 'energy' },
  { term: 'green agenda', weight: 1.0, domain: 'energy' },
  { term: 'climate zealots', weight: 1.3, domain: 'energy' },
  // Culture, Rights & Governance
  { term: 'radical left', weight: 1.2, domain: 'ideology' },
  { term: 'far-left', weight: 0.85, domain: 'ideology' },
  { term: 'far left', weight: 0.8, domain: 'ideology' },
  { term: 'leftist', weight: 0.95, domain: 'ideology' },
  { term: 'marxist', weight: 1.2, domain: 'ideology' },
  { term: 'socialist agenda', weight: 1.15, domain: 'ideology' },
  { term: 'woke agenda', weight: 1.25, domain: 'culture' },
  { term: 'woke', weight: 0.9, domain: 'culture' },
  { term: 'cancel culture', weight: 0.85, domain: 'culture' },
  { term: 'dei', weight: 0.6, domain: 'culture' },
  { term: 'school choice', weight: 0.75, domain: 'culture' },
  { term: 'deep state', weight: 1.15, domain: 'governance' },
  { term: 'weaponized', weight: 0.85, domain: 'governance' },
  { term: 'weaponization', weight: 0.9, domain: 'governance' },
  { term: 'bureaucrats', weight: 0.65, domain: 'governance' },
  { term: 'unelected bureaucrats', weight: 1.0, domain: 'governance' },
  { term: 'mainstream media', weight: 0.8, domain: 'media' },
  { term: 'legacy media', weight: 0.9, domain: 'media' },
  { term: 'liberal media', weight: 1.05, domain: 'media' },
  { term: 'big tech censorship', weight: 1.1, domain: 'media' },
  { term: 'second amendment', weight: 0.75, domain: 'rights' },
  { term: 'constitutional rights', weight: 0.6, domain: 'rights' },
  { term: 'pro-life', weight: 0.75, domain: 'social' },
  { term: 'unborn', weight: 0.8, domain: 'social' },
  { term: 'soft on crime', weight: 0.95, domain: 'crime' },
  { term: 'law and order', weight: 0.6, domain: 'crime' },
  { term: 'rino', weight: 1.15, domain: 'ideology' },
  { term: 'closed the border', weight: 0.75, domain: 'immigration' },
  { term: 'border czar', weight: 0.95, domain: 'immigration' },
  { term: 'national sovereignty', weight: 0.7, domain: 'world' },
  { term: 'peace through strength', weight: 0.85, domain: 'world' },
  { term: 'monroe doctrine', weight: 0.45, domain: 'world' },
  { term: 'america first', weight: 0.8, domain: 'ideology' },
  { term: 'globalist', weight: 1.1, domain: 'ideology' },
  { term: 'anti-american', weight: 1.05, domain: 'ideology' },
  { term: 'pro-hamas', weight: 1.0, domain: 'world' },
  { term: 'islamic regime', weight: 0.65, domain: 'world' },
  { term: 'rogue regime', weight: 0.7, domain: 'world' },
  { term: 'terrorist regime', weight: 0.85, domain: 'world' },
  { term: 'put on notice', weight: 0.55, domain: 'world' },
  { term: 'big spending', weight: 0.85, domain: 'economy' },
  { term: 'tax hike', weight: 0.7, domain: 'economy' },
  { term: 'tax hikes', weight: 0.7, domain: 'economy' },
  { term: 'government waste', weight: 0.8, domain: 'economy' },
  { term: 'parental rights', weight: 0.8, domain: 'culture' },
  { term: 'traditional values', weight: 0.75, domain: 'culture' },
  { term: 'free enterprise', weight: 0.6, domain: 'economy' },
  { term: 'job creators', weight: 0.75, domain: 'economy' },
];

export const LOADED_LANGUAGE_CUES: readonly LexiconEntry[] = [
  { term: 'slams', weight: 11, domain: 'combat' },
  { term: 'blasts', weight: 11, domain: 'combat' },
  { term: 'destroys', weight: 13, domain: 'combat' },
  { term: 'rips', weight: 10, domain: 'combat' },
  { term: 'eviscerates', weight: 14, domain: 'combat' },
  { term: 'torches', weight: 12, domain: 'combat' },
  { term: 'shreds', weight: 12, domain: 'combat' },
  { term: 'melts down', weight: 13, domain: 'combat' },
  { term: 'meltdown', weight: 11, domain: 'combat' },
  { term: 'explosive', weight: 11, domain: 'hyperbole' },
  { term: 'shocking', weight: 12, domain: 'hyperbole' },
  { term: 'bombshell', weight: 12, domain: 'hyperbole' },
  { term: 'outrage', weight: 10, domain: 'emotion' },
  { term: 'fury', weight: 10, domain: 'emotion' },
  { term: 'chaos', weight: 9, domain: 'emotion' },
  { term: 'catastrophic', weight: 10, domain: 'hyperbole' },
  { term: 'nightmare', weight: 10, domain: 'emotion' },
  { term: 'unhinged', weight: 13, domain: 'hyperbole' },
  { term: 'brazen', weight: 10, domain: 'judgment' },
  { term: 'disgraceful', weight: 12, domain: 'judgment' },
  { term: 'humiliating', weight: 11, domain: 'emotion' },
  { term: 'crushing', weight: 9, domain: 'combat' },
  { term: 'terrifying', weight: 11, domain: 'emotion' },
  { term: 'horrifying', weight: 11, domain: 'emotion' },
  { term: 'jaw-dropping', weight: 12, domain: 'clickbait' },
  { term: 'brutal', weight: 9, domain: 'combat' },
  { term: 'savage', weight: 10, domain: 'combat' },
  { term: 'disaster', weight: 9, domain: 'judgment' },
  { term: 'fiasco', weight: 11, domain: 'judgment' },
  { term: 'trainwreck', weight: 12, domain: 'judgment' },
  { term: 'backlash', weight: 7, domain: 'emotion' },
  { term: 'panics', weight: 11, domain: 'emotion' },
  { term: 'panicking', weight: 11, domain: 'emotion' },
  { term: 'crushed', weight: 8, domain: 'combat' },
  { term: 'exposed', weight: 9, domain: 'clickbait' },
  { term: 'stunning', weight: 8, domain: 'clickbait' },
  { term: 'alarming', weight: 8, domain: 'emotion' },
  { term: 'reckless', weight: 9, domain: 'judgment' },
  { term: 'corrupt', weight: 10, domain: 'judgment' },
  { term: 'scheme', weight: 8, domain: 'judgment' },
  { term: 'scandal', weight: 7, domain: 'judgment' },
  { term: 'insane', weight: 11, domain: 'hyperbole' },
  { term: 'absurd', weight: 10, domain: 'judgment' },
  { term: 'pathetic', weight: 12, domain: 'judgment' },
  { term: 'deranged', weight: 13, domain: 'hyperbole' },
  { term: 'you won\'t believe', weight: 15, domain: 'clickbait' },
  { term: 'here\'s why', weight: 7, domain: 'clickbait' },
];

export const OPINION_MARKERS: readonly LexiconEntry[] = [
  { term: 'opinion', weight: 12, domain: 'opinion' },
  { term: 'editorial', weight: 12, domain: 'opinion' },
  { term: 'commentary', weight: 11, domain: 'opinion' },
  { term: 'op-ed', weight: 12, domain: 'opinion' },
  { term: 'column', weight: 8, domain: 'opinion' },
  { term: 'perspective', weight: 6, domain: 'opinion' },
  { term: 'why we must', weight: 12, domain: 'opinion' },
  { term: 'it\'s time to', weight: 12, domain: 'opinion' },
  { term: 'we need to', weight: 10, domain: 'opinion' },
  { term: 'analysis:', weight: 8, domain: 'opinion' },
];

export const FACT_ANCHOR_CUES: readonly LexiconEntry[] = [
  { term: 'according to', weight: -7, domain: 'attribution' },
  { term: 'officials said', weight: -6, domain: 'attribution' },
  { term: 'data shows', weight: -7, domain: 'evidence' },
  { term: 'study finds', weight: -8, domain: 'evidence' },
  { term: 'report says', weight: -6, domain: 'attribution' },
  { term: 'court filing', weight: -7, domain: 'evidence' },
  { term: 'federal data', weight: -7, domain: 'evidence' },
  { term: 'statistics', weight: -6, domain: 'evidence' },
  { term: 'percent', weight: -5, domain: 'quantitative' },
  { term: 'billion', weight: -4, domain: 'quantitative' },
  { term: 'million', weight: -4, domain: 'quantitative' },
  { term: 'confirmed', weight: -5, domain: 'attribution' },
  { term: 'announced', weight: -5, domain: 'attribution' },
  { term: 'voted', weight: -5, domain: 'process' },
  { term: 'legislation', weight: -5, domain: 'process' },
  { term: 'budget', weight: -4, domain: 'process' },
  { term: 'quarterly', weight: -5, domain: 'quantitative' },
  { term: 'survey', weight: -5, domain: 'evidence' },
  { term: 'researchers', weight: -6, domain: 'evidence' },
  { term: 'spokesperson', weight: -6, domain: 'attribution' },
  { term: 'statement', weight: -4, domain: 'attribution' },
];

const STANDARD_ACRONYMS = new Set([
  'US', 'USA', 'UK', 'EU', 'UN', 'NATO', 'AI', 'CEO', 'CFO', 'CTO', 'COO',
  'FBI', 'CIA', 'NSA', 'DHS', 'EPA', 'FDA', 'CDC', 'WHO', 'IMF', 'WTO',
  'SEC', 'FTC', 'FCC', 'DOJ', 'DOD', 'DOT', 'ICE', 'IRS', 'CPI', 'GDP',
  'FED', 'GOP', 'DNC', 'RNC', 'NASA', 'NOAA', 'CERN', 'OPEC', 'BRICS',
  'WSJ', 'BBC', 'CNN', 'NPR', 'NYT', 'ABC', 'CBS', 'NBC', 'PBS', 'DW',
  'SCMP', 'CBC', 'AP', 'AFP', 'IPO', 'ETF', 'ESG', 'EV', 'EVs', 'LNG',
  'LLM', 'GPU', 'CPU', 'RAM', 'USB', 'HTML', 'API', 'SQL', 'HTTP', 'HTTPS',
  'TV', 'NFL', 'NBA', 'MLB', 'NHL', 'FIFA', 'USD', 'EUR', 'GBP', 'JPY',
  'DEI', 'LGBT', 'LGBTQ', 'ICE', 'CBP', 'HHS', 'VA', 'HUD', 'OMB', 'CBO',
]);

const NEGATION_WORDS = new Set(['not', 'never', 'no', 'denies', 'denied', 'rejects', 'rejected', 'without', 'debunks']);

function clamp(min: number, max: number, value: number): number {
  return Math.max(min, Math.min(max, value));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countPhraseMatches(
  textLower: string,
  term: string
): { count: number; effectiveFactor: number } {
  const escaped = escapeRegExp(term.toLowerCase());
  const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'g');
  let count = 0;
  let effectiveSum = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(textLower)) !== null) {
    count++;
    const prefix = textLower.slice(Math.max(0, m.index - 28), m.index).trim();
    const prevTokens = prefix.split(/\s+/).filter(Boolean).slice(-2);
    const negated = prevTokens.some(tok => NEGATION_WORDS.has(tok.replace(/[^a-z]/g, '')));
    // Dampen/slightly invert partisan framing when explicitly negated or rejected
    effectiveSum += negated ? -0.5 : 1.0;
  }
  return { count, effectiveFactor: count > 0 ? effectiveSum / count : 0 };
}

export function scoreToBiasRating(score: number, confidence: number): BiasRating {
  if (confidence < 0.12) return 'unrated';
  if (score <= -1.15) return 'left';
  if (score <= -0.35) return 'lean-left';
  if (score < 0.35) return 'center';
  if (score < 1.15) return 'lean-right';
  return 'right';
}

export function loadBiasAlgoSettings(): BiasAlgoConfig {
  try {
    const raw = localStorage.getItem(ALGO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BiasAlgoConfig>;
      const mode: BiasEngineMode =
        parsed.mode === 'algo-only' || parsed.mode === 'outlet-only' || parsed.mode === 'hybrid'
          ? parsed.mode
          : 'hybrid';
      const baseW = DEFAULT_ALGO_WEIGHTS[mode];
      const w = parsed.weights;
      return {
        mode,
        weights: {
          priorWeight: typeof w?.priorWeight === 'number' ? clamp(0, 1, w.priorWeight) : baseW.priorWeight,
          lexicalWeight: typeof w?.lexicalWeight === 'number' ? clamp(0, 1, w.lexicalWeight) : baseW.lexicalWeight,
          divergenceWeight: typeof w?.divergenceWeight === 'number' ? clamp(0, 1, w.divergenceWeight) : baseW.divergenceWeight,
        },
      };
    }
  } catch {}
  return { mode: 'hybrid', weights: { ...DEFAULT_ALGO_WEIGHTS.hybrid } };
}

export function saveBiasAlgoSettings(config: BiasAlgoConfig): void {
  try {
    localStorage.setItem(ALGO_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

export interface TextSignalResult {
  lexicalScore: number;
  sensationalismScore: number;
  sensationalismLevel: 'low' | 'moderate' | 'high';
  objectivityScore: number;
  isOpinion: boolean;
  factAnchorCount: number;
  matchedSignals: BiasSignalMatch[];
}

export function analyzeTextSignals(title: string, description = ''): TextSignalResult {
  const combined = `${title} ${description}`.trim();
  const titleLower = title.toLowerCase();
  const textLower = combined.toLowerCase();
  const matchedSignals: BiasSignalMatch[] = [];

  // Track already-matched spans inside partisan cues so longer phrases prevent sub-phrase double counting
  let maskedPartisanText = textLower;
  let rawLexicalSum = 0;

  const partisanEntries = [
    ...LEFT_FRAMING_CUES.map(e => ({ ...e, category: 'left-framing' as const })),
    ...RIGHT_FRAMING_CUES.map(e => ({ ...e, category: 'right-framing' as const })),
  ].sort((a, b) => b.term.length - a.term.length);

  for (const entry of partisanEntries) {
    const { count, effectiveFactor } = countPhraseMatches(maskedPartisanText, entry.term);
    if (count > 0) {
      const titleBoost = countPhraseMatches(titleLower, entry.term).count > 0 ? 1.25 : 1.0;
      const contrib = entry.weight * count * effectiveFactor * titleBoost;
      rawLexicalSum += contrib;
      matchedSignals.push({
        term: entry.term,
        category: entry.category,
        weight: Number(contrib.toFixed(2)),
        count,
      });
      // Mask out matched phrase so shorter overlapping phrases don't double-count
      const maskRe = new RegExp(`(?<![a-z0-9])${escapeRegExp(entry.term.toLowerCase())}(?![a-z0-9])`, 'g');
      maskedPartisanText = maskedPartisanText.replace(maskRe, match => ' '.repeat(match.length));
    }
  }

  // Loaded / sensational language cues
  let loadedPoints = 0;
  for (const entry of LOADED_LANGUAGE_CUES) {
    const { count } = countPhraseMatches(textLower, entry.term);
    if (count > 0) {
      const titleBoost = countPhraseMatches(titleLower, entry.term).count > 0 ? 1.35 : 0.85;
      const pts = Math.min(24, entry.weight * count * titleBoost);
      loadedPoints += pts;
      matchedSignals.push({
        term: entry.term,
        category: 'loaded-language',
        weight: Number(pts.toFixed(1)),
        count,
      });
    }
  }

  // Opinion markers
  let opinionPoints = 0;
  let isOpinion = false;
  for (const entry of OPINION_MARKERS) {
    const { count } = countPhraseMatches(textLower, entry.term);
    if (count > 0) {
      isOpinion = true;
      const pts = Math.min(18, entry.weight);
      opinionPoints += pts;
      matchedSignals.push({
        term: entry.term,
        category: 'opinion-marker',
        weight: Number(pts.toFixed(1)),
        count,
      });
    }
  }

  // Fact anchors (reduce sensationalism & boost objectivity)
  let factAnchorCredit = 0;
  let factAnchorCount = 0;
  for (const entry of FACT_ANCHOR_CUES) {
    const { count } = countPhraseMatches(textLower, entry.term);
    if (count > 0) {
      factAnchorCount += count;
      const credit = Math.min(12, Math.abs(entry.weight) * count);
      factAnchorCredit += credit;
      matchedSignals.push({
        term: entry.term,
        category: 'fact-anchor',
        weight: -Number(credit.toFixed(1)),
        count,
      });
    }
  }

  // Numeric figures bonus (e.g. "4.2%", "$1.8B", "2026")
  const numericHits = (combined.match(/\b\d+(?:\.\d+)?%|\$\d+(?:\.\d+)?[BMK]?|\b\d{2,}\b/g) || []).length;
  const numericCredit = Math.min(10, numericHits * 2.5);

  // ALL-CAPS emphasis words (excluding standard acronyms)
  const capsWords = (title.match(/\b[A-Z]{3,}\b/g) || []).filter(w => !STANDARD_ACRONYMS.has(w));
  const capsPenalty = Math.min(24, capsWords.length * 9);
  if (capsWords.length > 0) {
    matchedSignals.push({
      term: capsWords.slice(0, 2).join(' '),
      category: 'loaded-language',
      weight: capsPenalty,
      count: capsWords.length,
    });
  }

  // Exclamation / clickbait punctuation penalty
  const punctHits = (title.match(/!+|\?{2,}/g) || []).length;
  const punctPenalty = Math.min(16, punctHits * 8);

  const lexicalScore = Number((2 * Math.tanh(rawLexicalSum / 2.2)).toFixed(3));
  const rawSensational = loadedPoints + capsPenalty + punctPenalty + Math.min(18, opinionPoints * 0.65) - factAnchorCredit * 0.45 - numericCredit * 0.4;
  const sensationalismScore = Math.round(clamp(0, 100, rawSensational));
  const sensationalismLevel: 'low' | 'moderate' | 'high' =
    sensationalismScore >= 40 ? 'high' : sensationalismScore >= 18 ? 'moderate' : 'low';

  const objectivityScore = Math.round(
    clamp(0, 100, 92 - sensationalismScore * 0.78 - Math.abs(lexicalScore) * 12 + Math.min(14, factAnchorCredit * 0.55 + numericCredit * 0.45) - (isOpinion ? 10 : 0))
  );

  // Sort matched signals by strongest impact first
  matchedSignals.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));

  return {
    lexicalScore,
    sensationalismScore,
    sensationalismLevel,
    objectivityScore,
    isOpinion,
    factAnchorCount,
    matchedSignals: matchedSignals.slice(0, 12),
  };
}

export interface SparseVector {
  weights: Map<string, number>;
  magnitude: number;
}

/**
 * Computes leave-one-out cluster rhetorical divergence scores in [-2, +2].
 * Compares each article's headline/snippet TF-IDF vector against the cluster's
 * Left centroid and Right centroid (seeded by outlet priors or strong lexical cues).
 */
export function computeClusterDivergenceScores(
  vectors: SparseVector[],
  articles: EnrichedArticle[],
  initialLexicalScores: number[]
): number[] {
  const n = articles.length;
  if (n < 3) return new Array(n).fill(0);

  // Determine seed sides: prioritize rated priors, fallback to lexical cues
  const side: ('L' | 'R' | 'N')[] = articles.map((art, i) => {
    const b = art.outlet?.bias;
    if (b === 'left' || b === 'lean-left') return 'L';
    if (b === 'right' || b === 'lean-right') return 'R';
    if (initialLexicalScores[i] <= -0.35) return 'L';
    if (initialLexicalScores[i] >= 0.35) return 'R';
    return 'N';
  });

  const leftCount = side.filter(s => s === 'L').length;
  const rightCount = side.filter(s => s === 'R').length;
  if (leftCount === 0 || rightCount === 0) {
    return new Array(n).fill(0);
  }

  const buildCentroid = (target: 'L' | 'R', excludeIdx: number): SparseVector | null => {
    const sum = new Map<string, number>();
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (i === excludeIdx || side[i] !== target) continue;
      count++;
      for (const [term, w] of vectors[i].weights.entries()) {
        sum.set(term, (sum.get(term) || 0) + w);
      }
    }
    if (count === 0) return null;
    let magSq = 0;
    for (const [term, w] of sum.entries()) {
      const avg = w / count;
      sum.set(term, avg);
      magSq += avg * avg;
    }
    return { weights: sum, magnitude: Math.sqrt(magSq) };
  };

  const cosine = (a: SparseVector, b: SparseVector): number => {
    if (a.magnitude === 0 || b.magnitude === 0) return 0;
    let dot = 0;
    for (const [term, wA] of a.weights.entries()) {
      const wB = b.weights.get(term);
      if (wB) dot += wA * wB;
    }
    return dot / (a.magnitude * b.magnitude);
  };

  return articles.map((_, i) => {
    const cL = buildCentroid('L', i);
    const cR = buildCentroid('R', i);
    if (!cL || !cR) return 0;
    const simL = cosine(vectors[i], cL);
    const simR = cosine(vectors[i], cR);
    return Number(clamp(-2, 2, (simR - simL) * 2.8).toFixed(3));
  });
}

export function analyzeArticleBias(input: {
  title: string;
  description?: string;
  outlet?: OutletInfo;
  clusterDivergenceScore?: number;
  empiricalOutletScore?: number;
  empiricalSampleCount?: number;
  mode?: BiasEngineMode;
  weights?: BiasAlgoWeights;
  precomputedSignals?: TextSignalResult;
}): ArticleBiasAnalysis {
  const mode: BiasEngineMode = input.mode || 'hybrid';
  const weights = input.weights || DEFAULT_ALGO_WEIGHTS[mode];
  const signals = input.precomputedSignals || analyzeTextSignals(input.title, input.description || '');

  const hasPrior = Boolean(input.outlet && input.outlet.bias !== 'unrated');
  const priorScore = hasPrior ? input.outlet!.biasScore : null;
  const lexicalScore = signals.lexicalScore;
  const clusterDivergenceScore = clamp(-2, 2, input.clusterDivergenceScore ?? 0);
  const empiricalOutletScore = clamp(-2, 2, input.empiricalOutletScore ?? 0);
  const empiricalCount = input.empiricalSampleCount ?? 0;

  let finalScore = 0;
  let confidence = 0;

  if (mode === 'outlet-only') {
    if (hasPrior && priorScore !== null) {
      finalScore = clamp(-2, 2, priorScore);
      confidence = 0.85;
    } else {
      finalScore = 0;
      confidence = 0;
    }
  } else if (mode === 'algo-only') {
    const lexW = Math.max(0.05, weights.lexicalWeight);
    const divW = Math.abs(clusterDivergenceScore) > 0.02 ? weights.divergenceWeight : 0;
    const empW = empiricalCount >= 2 ? 0.20 : 0;
    const totalW = lexW + divW + empW;
    finalScore = clamp(-2, 2, (lexW * lexicalScore + divW * clusterDivergenceScore + empW * empiricalOutletScore) / totalW);

    const hasLexical = signals.matchedSignals.some(s => s.category === 'left-framing' || s.category === 'right-framing');
    const hasDiv = Math.abs(clusterDivergenceScore) >= 0.08;
    const isNeutralWire = !hasLexical && signals.objectivityScore >= 72;

    if (hasLexical || hasDiv || empiricalCount >= 3) {
      confidence = clamp(0.25, 0.92, (hasLexical ? 0.55 : 0.2) + (hasDiv ? 0.22 : 0) + Math.min(0.18, signals.factAnchorCount * 0.06));
    } else if (isNeutralWire) {
      // Pure algo confidently recognizes neutral factual wire headlines as Center
      confidence = 0.45;
      finalScore = clamp(-0.25, 0.25, finalScore);
    } else {
      confidence = 0.30;
    }
  } else {
    // Hybrid mode: combine static outlet prior (when rated) with live lexical & divergence signals
    if (hasPrior && priorScore !== null) {
      const pW = weights.priorWeight;
      const lW = weights.lexicalWeight;
      const dW = Math.abs(clusterDivergenceScore) > 0.02 ? weights.divergenceWeight : 0;
      const totalW = pW + lW + dW || 1;
      finalScore = clamp(-2, 2, (pW * priorScore + lW * lexicalScore + dW * clusterDivergenceScore) / totalW);
      const hasLexical = signals.matchedSignals.some(s => s.category === 'left-framing' || s.category === 'right-framing');
      confidence = clamp(0.4, 0.96, 0.62 + (hasLexical ? 0.18 : 0) + (Math.abs(clusterDivergenceScore) > 0.08 ? 0.12 : 0));
    } else {
      // Unrated outlet in hybrid mode smoothly falls back to AggroBias open algorithmic scoring
      const lW = Math.max(0.05, weights.lexicalWeight);
      const dW = Math.abs(clusterDivergenceScore) > 0.02 ? weights.divergenceWeight : 0;
      const empW = empiricalCount >= 2 ? 0.25 : 0;
      const totalW = lW + dW + empW;
      finalScore = clamp(-2, 2, (lW * lexicalScore + dW * clusterDivergenceScore + empW * empiricalOutletScore) / totalW);
      const hasLexical = signals.matchedSignals.some(s => s.category === 'left-framing' || s.category === 'right-framing');
      const hasDiv = Math.abs(clusterDivergenceScore) >= 0.08;
      if (hasLexical || hasDiv) {
        confidence = clamp(0.28, 0.85, (hasLexical ? 0.5 : 0.2) + (hasDiv ? 0.22 : 0));
      } else if (signals.objectivityScore >= 74) {
        confidence = 0.42;
      } else {
        confidence = 0.22;
      }
    }
  }

  const roundedFinal = Number(finalScore.toFixed(3));
  const predictedBias = scoreToBiasRating(roundedFinal, confidence);

  return {
    algoVersion: ALGO_VERSION,
    method: mode,
    priorScore,
    lexicalScore: Number(lexicalScore.toFixed(3)),
    clusterDivergenceScore: Number(clusterDivergenceScore.toFixed(3)),
    empiricalOutletScore: Number(empiricalOutletScore.toFixed(3)),
    finalScore: roundedFinal,
    predictedBias,
    confidence: Number(confidence.toFixed(2)),
    objectivityScore: signals.objectivityScore,
    sensationalismScore: signals.sensationalismScore,
    sensationalismLevel: signals.sensationalismLevel,
    isOpinion: signals.isOpinion,
    matchedSignals: signals.matchedSignals,
  };
}

/**
 * Computes corpus-wide empirical outlet lean using Bayesian shrinkage toward 0:
 *   shrunkScore = sum(rawAlgoScore) / (n + priorStrength)
 */
export function computeEmpiricalOutletStats(
  items: {
    domain: string;
    name: string;
    priorBias: BiasRating;
    priorScore: number | null;
    rawAlgoScore: number;
    objectivityScore: number;
    sensationalismScore: number;
  }[],
  shrinkageK = 4
): Record<string, OutletEmpiricalStats> {
  const groups = new Map<
    string,
    {
      name: string;
      priorBias: BiasRating;
      priorScore: number | null;
      scores: number[];
      obj: number[];
      sens: number[];
    }
  >();

  for (const it of items) {
    const dom = it.domain || 'unknown';
    if (!groups.has(dom)) {
      groups.set(dom, {
        name: it.name || dom,
        priorBias: it.priorBias,
        priorScore: it.priorScore,
        scores: [],
        obj: [],
        sens: [],
      });
    }
    const g = groups.get(dom)!;
    g.scores.push(it.rawAlgoScore);
    g.obj.push(it.objectivityScore);
    g.sens.push(it.sensationalismScore);
  }

  const out: Record<string, OutletEmpiricalStats> = {};
  for (const [domain, g] of groups.entries()) {
    const n = g.scores.length;
    const sum = g.scores.reduce((a, b) => a + b, 0);
    // Shrink toward 0 so 1-article samples stay conservative while larger samples converge
    const measuredScore = Number(clamp(-2, 2, sum / (n + shrinkageK) * 1.8).toFixed(3));
    const avgObjectivity = Math.round(g.obj.reduce((a, b) => a + b, 0) / n);
    const avgSensationalism = Math.round(g.sens.reduce((a, b) => a + b, 0) / n);
    const conf = clamp(0.25, 0.9, n / (n + 3) + (Math.abs(measuredScore) >= 0.25 ? 0.2 : 0.1));
    const measuredBias = scoreToBiasRating(measuredScore, conf);
    const driftFromPrior =
      g.priorScore !== null ? Number((measuredScore - g.priorScore).toFixed(2)) : null;

    out[domain] = {
      domain,
      name: g.name,
      articleCount: n,
      priorBias: g.priorBias,
      priorScore: g.priorScore,
      measuredScore,
      measuredBias,
      avgObjectivity,
      avgSensationalism,
      driftFromPrior,
    };
  }
  return out;
}

export function exportAlgorithmSpecJson(): string {
  return JSON.stringify(
    {
      name: 'AggroBias',
      version: ALGO_VERSION,
      license: 'MIT',
      description: 'Transparent client-side media bias, framing, sensationalism, and objectivity analyzer combining static outlet priors (optional), weighted partisan framing lexicons with negation dampening, leave-one-out cluster centroid divergence, and Bayesian empirical outlet shrinkage.',
      defaultWeights: DEFAULT_ALGO_WEIGHTS,
      thresholds: {
        left: '<= -1.15',
        leanLeft: '-1.15 to -0.35',
        center: '-0.35 to +0.35',
        leanRight: '+0.35 to +1.15',
        right: '>= +1.15',
        minConfidence: 0.12,
      },
      lexicons: {
        leftFraming: LEFT_FRAMING_CUES,
        rightFraming: RIGHT_FRAMING_CUES,
        loadedLanguage: LOADED_LANGUAGE_CUES,
        opinionMarkers: OPINION_MARKERS,
        factAnchors: FACT_ANCHOR_CUES,
      },
    },
    null,
    2
  );
}
