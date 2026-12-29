export type BiasRating = 'left' | 'lean-left' | 'center' | 'lean-right' | 'right' | 'unrated';
export type FactualityRating = 'very-high' | 'high' | 'mostly-factual' | 'mixed' | 'low' | 'unknown';
export type OwnershipType = 'independent' | 'public' | 'nonprofit' | 'conglomerate' | 'billionaire' | 'state' | 'unknown';
export type TopicCategory = 'all' | 'world' | 'us' | 'politics' | 'business' | 'technology' | 'science' | 'health';
export type ArticleCategory = Exclude<TopicCategory, 'all'>;

export type BiasEngineMode = 'hybrid' | 'algo-only' | 'outlet-only';

export interface BiasAlgoWeights {
  priorWeight: number;      // default 0.50 (0 in algo-only, 1 in outlet-only)
  lexicalWeight: number;    // default 0.30
  divergenceWeight: number; // default 0.20
}

export interface BiasAlgoConfig {
  mode: BiasEngineMode;
  weights: BiasAlgoWeights;
}

export interface BiasSignalMatch {
  term: string;
  category: 'left-framing' | 'right-framing' | 'loaded-language' | 'fact-anchor' | 'opinion-marker';
  weight: number;
  count: number;
}

export interface ArticleBiasAnalysis {
  algoVersion: string;
  method: BiasEngineMode;
  priorScore: number | null;
  lexicalScore: number;
  clusterDivergenceScore: number;
  empiricalOutletScore: number;
  finalScore: number;
  predictedBias: BiasRating;
  confidence: number;
  objectivityScore: number;
  sensationalismScore: number;
  sensationalismLevel: 'low' | 'moderate' | 'high';
  isOpinion: boolean;
  matchedSignals: BiasSignalMatch[];
}

export interface OutletEmpiricalStats {
  domain: string;
  name: string;
  articleCount: number;
  priorBias: BiasRating;
  priorScore: number | null;
  measuredScore: number;
  measuredBias: BiasRating;
  avgObjectivity: number;
  avgSensationalism: number;
  driftFromPrior: number | null;
}

export interface ClusterAnalysisSummary {
  avgObjectivity: number;
  avgSensationalism: number;
  rhetoricalSpread: number;
  algoRatedCount: number;
}

export interface OutletInfo {
  domain: string;
  name: string;
  bias: BiasRating;
  biasScore: number; // -2 (left) to +2 (right), 0 for center/unrated
  factuality: FactualityRating;
  ownershipType: OwnershipType;
  owner: string;
  country: string;
  paywall: boolean;
  accessTier?: 'free' | 'metered' | 'hard-paywall';
  aliases?: string[];
}

export interface RawArticle {
  id: string;
  title: string;
  description: string;
  url: string;
  sourceName: string;
  domain: string;
  publishedAt: string; // ISO 8601
  imageUrl?: string;
  category: ArticleCategory;
  feedSource: string;
  isWireCopy?: boolean;
}

export interface EnrichedArticle extends RawArticle {
  outlet: OutletInfo;
  analysis?: ArticleBiasAnalysis;
}

export interface BiasBreakdown {
  left: number;
  leanLeft: number;
  center: number;
  leanRight: number;
  right: number;
  unrated: number;
  ratedTotal: number;
  leftGroupPct: number;
  centerPct: number;
  rightGroupPct: number;
}

export interface BlindspotInfo {
  side: 'left' | 'right';
  label: string;
  strength: number;
  emerging: boolean;
}

export interface FramingComparison {
  leftTerms: string[];
  centerTerms: string[];
  rightTerms: string[];
}

export interface StoryCluster {
  id: string;
  headline: string;
  summary: string;
  summaryParagraphs?: string[];
  imageUrl?: string;
  category: ArticleCategory;
  latestPublishedAt: string;
  articles: EnrichedArticle[];
  uniqueOutletCount: number;
  bias: BiasBreakdown;
  blindspot: BlindspotInfo | null;
  factualitySummary: Record<FactualityRating, number>;
  ownershipSummary: Record<OwnershipType, number>;
  framing: FramingComparison;
  keywords: string[];
  rankScore: number;
  analysisSummary?: ClusterAnalysisSummary;
  hiddenPaywalledCount?: number;
  hiddenLowFactualityCount?: number;
}

export type MultiSourceMode = 'any' | '2+' | '3+' | 'cross-spectrum';
export type FactualityFilterMode = 'any' | 'high-only' | 'very-high-only';
export type PaywallFilterMode = 'show-all' | 'hide-hard' | 'hide-all';
export type StorySortMode = 'relevance' | 'rank' | 'recent' | 'objective' | 'polarized' | 'blindspot';

export interface FeedFilterState {
  topic: TopicCategory;
  searchQuery: string;
  multiSourceMode: MultiSourceMode;
  factualityMode: FactualityFilterMode;
  paywallMode: PaywallFilterMode;
  independentOnly: boolean;
}

export type CustomFeedTransport = 'direct' | 'allorigins' | 'corsproxy' | 'rss2json';

export interface CustomRssFeed {
  id: string;
  url: string;
  title: string;
  domain: string;
  category: ArticleCategory | 'auto';
  enabled: boolean;
  directOnly: boolean;
  customBias?: BiasRating;
  customFactuality?: FactualityRating;
  customPaywall?: boolean;
  lastFetchedAt?: string;
  lastItemCount?: number;
  lastTransport?: CustomFeedTransport;
  lastError?: string;
  addedAt?: string;
}

export type TtsPlayerStatus =
  | 'idle'
  | 'loading-model'
  | 'generating'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'error';

export interface BroadcastSegment {
  id: string;
  clusterId: string;
  storyHeadline: string;
  storyIndex: number;
  chunkIndex: number;
  text: string;
  estimatedDurationSec: number;
}

export interface CatchUpPlayerSnapshot {
  status: TtsPlayerStatus;
  modelLoadPct: number;
  targetSeconds: number;
  generatedSeconds: number;
  playedSeconds: number;
  realTimeFactor: number;
  audioSecPerMin: number;
  etaSecondsToFullHour: number | null;
  chunksGenerated: number;
  chunksTotal: number;
  isGeneratingBackground: boolean;
  currentStoryId: string | null;
  currentStoryHeadline: string | null;
  errorMessage?: string;
}

export interface SourceStatus {
  id: string;
  label: string;
  tier: 'snapshot' | 'live' | 'byok' | 'custom';
  status: 'idle' | 'loading' | 'ok' | 'degraded' | 'error';
  count: number;
  message?: string;
  updatedAt?: string;
}

export interface ByokConfig {
  guardianKey?: string;
  gnewsKey?: string;
  newsdataKey?: string;
  enableGdelt?: boolean;
}

export interface ReadingLogEntry {
  articleId: string;
  clusterId: string;
  title: string;
  url: string;
  domain: string;
  sourceName: string;
  bias: BiasRating;
  factuality: FactualityRating;
  ownershipType: OwnershipType;
  owner: string;
  readAt: string;
}

export interface ReadingProfile {
  totalRead: number;
  leftPct: number;
  centerPct: number;
  rightPct: number;
  unratedCount: number;
  factualityCounts: Record<FactualityRating, number>;
  ownershipCounts: Record<OwnershipType, number>;
  topOutlets: { name: string; domain: string; count: number; bias: BiasRating }[];
  blindspotWarning: string | null;
  recent: ReadingLogEntry[];
}

export type VoteValue = 1 | -1 | 0;
export type VoteTargetKind = 'story' | 'article';

export interface P2PVoteDelta {
  targetKey: string;
  voterToken: string;
  vote: VoteValue;
  seq: number;
  tsBucket: number;
  pqAlg?: 'ML-DSA-65';
  pqPubKey?: string;
  pqSig?: string;
}

export interface P2PRelayConfig {
  enabled: boolean;
  relays: string[];
  roomKey: string;
}

export interface VoteTally {
  up: number;
  down: number;
  score: number;
  myVote: VoteValue;
}

export interface LocalVoteSignalRecord {
  targetKey: string;
  kind: VoteTargetKind;
  vote: 1 | -1;
  seq: number;
  votedAt: string;
  headline: string;
  sourceName?: string;
  domain?: string;
  category: ArticleCategory;
  itemBiasScore: number;
  predictedBias: BiasRating;
  leftShare: number;
  centerShare: number;
  rightShare: number;
  objectivityScore: number;
  sensationalismScore: number;
  blindspotSide: 'left' | 'right' | null;
  matchedTerms: string[];
}

export interface P2PMeshStatus {
  transport: 'webrtc+tab' | 'tab-only' | 'offline';
  connectedPeers: number;
  totalAnonVotesTracked: number;
  myVoteCount: number;
  connectedRelays?: number;
  totalRelays?: number;
  pqVerifiedVotes?: number;
  cipherSuite?: string;
}

export interface TopicAffinityEntry {
  category: ArticleCategory;
  voteCount: number;
  inferredScore: number;
  inferredBias: BiasRating;
}

export interface PersonalBiasInference {
  algoVersion: string;
  hasSignals: boolean;
  inferredScore: number;
  inferredBias: BiasRating;
  confidence: number;
  upvotesCount: number;
  downvotesCount: number;
  readsIncludedCount: number;
  affinityLeftPct: number;
  affinityCenterPct: number;
  affinityRightPct: number;
  objectivityAffinity: number;
  spinTolerance: 'low' | 'moderate' | 'high';
  editorialArchetype: string;
  explanation: string;
  topicAffinities: TopicAffinityEntry[];
  recentVotes: LocalVoteSignalRecord[];
}

export interface PurgeReport {
  votesRetracted: number;
  localStorageKeysCleared: number;
  sessionStorageKeysCleared: number;
  cookiesCleared: number;
  indexedDbsDeleted: number;
  cachesDeleted: number;
  opfsEntriesRemoved: number;
  serviceWorkersUnregistered: number;
  historyEntriesRewound: number;
  workersTerminated: number;
  completedAt: string;
}


