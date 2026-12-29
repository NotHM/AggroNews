export type BiasRating = 'left' | 'lean-left' | 'center' | 'lean-right' | 'right' | 'unrated';
export type FactualityRating = 'very-high' | 'high' | 'mostly-factual' | 'mixed' | 'low' | 'unknown';
export type OwnershipType = 'independent' | 'public' | 'nonprofit' | 'conglomerate' | 'billionaire' | 'state' | 'unknown';
export type TopicCategory = 'all' | 'world' | 'us' | 'politics' | 'business' | 'technology' | 'science' | 'health';
export type ArticleCategory = Exclude<TopicCategory, 'all'>;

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
}

export interface SourceStatus {
  id: string;
  label: string;
  tier: 'snapshot' | 'live' | 'byok';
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
