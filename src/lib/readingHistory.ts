import { ReadingLogEntry, ReadingProfile, EnrichedArticle, BiasRating } from '../types';

const STORAGE_KEY = 'aggronews:reading-history';
const MAX_HISTORY = 500;
const DEDUP_WINDOW_MS = 60 * 60 * 1000; // 1 hour

let memoryStorage = new Map<string, string>();

function safeGetItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {}
  return memoryStorage.get(key) || null;
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {}
  memoryStorage.set(key, value);
}

function safeRemoveItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
  memoryStorage.delete(key);
}

export function recordArticleRead(article: EnrichedArticle, clusterId: string): void {
  const raw = safeGetItem(STORAGE_KEY);
  const history: ReadingLogEntry[] = raw ? JSON.parse(raw) : [];

  const now = new Date().toISOString();
  const nowMs = Date.now();

  const recentDuplicateIndex = history.findIndex(
    entry => entry.articleId === article.id && nowMs - new Date(entry.readAt).getTime() < DEDUP_WINDOW_MS
  );

  if (recentDuplicateIndex !== -1) {
    history[recentDuplicateIndex].readAt = now;
  } else {
    const entry: ReadingLogEntry = {
      articleId: article.id,
      clusterId,
      title: article.title,
      url: article.url,
      domain: article.domain || article.outlet?.domain || 'unknown',
      sourceName: article.sourceName || article.outlet?.name || 'Unknown',
      bias: article.outlet?.bias || 'unrated',
      factuality: article.outlet?.factuality || 'unknown',
      ownershipType: article.outlet?.ownershipType || 'unknown',
      owner: article.outlet?.owner || 'Unknown',
      readAt: now,
    };
    history.unshift(entry);
  }

  if (history.length > MAX_HISTORY) {
    history.length = MAX_HISTORY;
  }

  safeSetItem(STORAGE_KEY, JSON.stringify(history));
}

export function clearReadingHistory(): void {
  safeRemoveItem(STORAGE_KEY);
  memoryStorage.clear();
}

export function getReadingHistoryEntries(): ReadingLogEntry[] {
  const raw = safeGetItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function exportReadingHistoryJson(): string {
  const raw = safeGetItem(STORAGE_KEY);
  return raw || '[]';
}

export function getReadingProfile(sampleMode = false): ReadingProfile {
  let history: ReadingLogEntry[] = [];
  if (!sampleMode) {
    const raw = safeGetItem(STORAGE_KEY);
    if (raw) {
      try {
        history = JSON.parse(raw);
      } catch {}
    }
  } else {
    return {
      totalRead: 12,
      leftPct: 45,
      centerPct: 35,
      rightPct: 20,
      unratedCount: 2,
      factualityCounts: {
        'very-high': 4,
        'high': 5,
        'mostly-factual': 2,
        'mixed': 1,
        'low': 0,
        'unknown': 0,
      },
      ownershipCounts: {
        independent: 6,
        public: 3,
        conglomerate: 2,
        billionaire: 1,
        nonprofit: 0,
        state: 0,
        unknown: 0,
      },
      topOutlets: [
        { name: 'Reuters', domain: 'reuters.com', count: 4, bias: 'center' },
        { name: 'Associated Press', domain: 'apnews.com', count: 3, bias: 'center' },
        { name: 'BBC News', domain: 'bbc.co.uk', count: 3, bias: 'center' },
      ],
      blindspotWarning: null,
      recent: [],
    };
  }

  const totalRead = history.length;
  let leftCount = 0;
  let centerCount = 0;
  let rightCount = 0;
  let unratedCount = 0;

  const factualityCounts: Record<string, number> = {
    'very-high': 0,
    'high': 0,
    'mostly-factual': 0,
    'mixed': 0,
    'low': 0,
    'unknown': 0,
  };

  const ownershipCounts: Record<string, number> = {
    independent: 0,
    public: 0,
    nonprofit: 0,
    conglomerate: 0,
    billionaire: 0,
    state: 0,
    unknown: 0,
  };

  const outletMap = new Map<string, { name: string; domain: string; count: number; bias: BiasRating }>();

  for (const entry of history) {
    if (entry.bias === 'left' || entry.bias === 'lean-left') leftCount++;
    else if (entry.bias === 'right' || entry.bias === 'lean-right') rightCount++;
    else if (entry.bias === 'center') centerCount++;
    else unratedCount++;

    const f = entry.factuality || 'unknown';
    factualityCounts[f] = (factualityCounts[f] || 0) + 1;

    const o = entry.ownershipType || 'unknown';
    ownershipCounts[o] = (ownershipCounts[o] || 0) + 1;

    const existing = outletMap.get(entry.domain);
    if (existing) {
      existing.count++;
    } else {
      outletMap.set(entry.domain, {
        name: entry.sourceName,
        domain: entry.domain,
        count: 1,
        bias: entry.bias,
      });
    }
  }

  const ratedTotal = leftCount + centerCount + rightCount;
  let leftPct = 0;
  let centerPct = 0;
  let rightPct = 0;

  if (ratedTotal > 0) {
    leftPct = Math.round((leftCount / ratedTotal) * 100);
    centerPct = Math.round((centerCount / ratedTotal) * 100);
    rightPct = Math.round((rightCount / ratedTotal) * 100);
  }

  let blindspotWarning: string | null = null;
  if (totalRead >= 5) {
    if (leftPct >= 65) {
      blindspotWarning = 'Your reading history is heavily skewed toward left-leaning sources (>=65%). Consider exploring center or right perspectives to reduce echo chambers.';
    } else if (rightPct >= 65) {
      blindspotWarning = 'Your reading history is heavily skewed toward right-leaning sources (>=65%). Consider exploring center or left perspectives to reduce echo chambers.';
    }
  }

  const topOutlets = Array.from(outletMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    totalRead,
    leftPct,
    centerPct,
    rightPct,
    unratedCount,
    factualityCounts: factualityCounts as any,
    ownershipCounts: ownershipCounts as any,
    topOutlets,
    blindspotWarning,
    recent: history.slice(0, 20),
  };
}
