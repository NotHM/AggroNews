/// <reference types="vite/client" />
import { RawArticle, SourceStatus, ByokConfig, ArticleCategory } from '../types';
import { get, set, del } from 'idb-keyval';
import { normalizeDomain, extractDomainFromIconUrl } from './outletRegistry';

const CACHE_KEY = 'aggronews:feed_cache_v1';
const BYOK_KEY = 'aggronews:byok';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export function sanitizeExternalUrl(url: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid url
  }
  return null;
}

export function stripHtmlToText(html: string): string {
  if (!html || typeof html !== 'string') return '';
  let text = html.replace(/<[^>]*>/g, ' ');
  text = text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/');
  return text.replace(/\s+([.,!?;:%])/g, '$1').replace(/\s+/g, ' ').trim();
}

export function loadByokConfig(): ByokConfig {
  try {
    const raw = localStorage.getItem(BYOK_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return {};
}

export function saveByokConfig(cfg: ByokConfig): void {
  try {
    localStorage.setItem(BYOK_KEY, JSON.stringify(cfg));
  } catch {}
}

export async function clearFeedCache(): Promise<void> {
  try {
    await del(CACHE_KEY);
  } catch {}
}

export async function loadSnapshotArticles(): Promise<{
  articles: RawArticle[];
  generatedAt: string | null;
  status: SourceStatus;
}> {
  try {
    const baseUrl = (import.meta as any).env?.BASE_URL || '/';
    const url = `${baseUrl.endsWith('/') ? baseUrl : baseUrl + '/'}data/snapshot.json`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Snapshot fetch failed: ${res.status}`);
    }
    const data = await res.json();
    const rawList = Array.isArray(data) ? data : data.articles || [];
    const generatedAt = data.generatedAt || null;

    const articles: RawArticle[] = rawList.map((item: any, idx: number) => {
      const cleanUrl = sanitizeExternalUrl(item.url) || `https://example.com/article-${idx}`;
      const domain = normalizeDomain(item.domain || new URL(cleanUrl).hostname);
      return {
        id: item.id || `snap-${idx}-${Math.random().toString(36).substring(2, 7)}`,
        title: stripHtmlToText(item.title || 'Untitled'),
        description: stripHtmlToText(item.description || ''),
        url: cleanUrl,
        sourceName: item.sourceName || domain,
        domain,
        publishedAt: item.publishedAt || new Date().toISOString(),
        imageUrl: sanitizeExternalUrl(item.imageUrl || '') || undefined,
        category: (item.category || 'world') as ArticleCategory,
        feedSource: 'snapshot',
        isWireCopy: Boolean(item.isWireCopy),
      };
    });

    return {
      articles,
      generatedAt,
      status: {
        id: 'snapshot',
        label: 'Snapshot Archive',
        tier: 'snapshot',
        status: 'ok',
        count: articles.length,
        updatedAt: generatedAt || new Date().toISOString(),
      },
    };
  } catch (err: any) {
    return {
      articles: [],
      generatedAt: null,
      status: {
        id: 'snapshot',
        label: 'Snapshot Archive',
        tier: 'snapshot',
        status: 'error',
        count: 0,
        message: err.message || 'Failed to load snapshot',
      },
    };
  }
}

export async function fetchLiveArticles(options?: {
  forceRefresh?: boolean;
  byok?: ByokConfig;
  onSourceUpdate?: (status: SourceStatus) => void;
}): Promise<{
  articles: RawArticle[];
  statuses: SourceStatus[];
  fromCache: boolean;
}> {
  const force = options?.forceRefresh || false;
  const byok = options?.byok || loadByokConfig();
  const updateStatus = options?.onSourceUpdate;

  if (!force) {
    try {
      const cached = await get<{ articles: RawArticle[]; statuses: SourceStatus[]; timestamp: number }>(CACHE_KEY);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return { articles: cached.articles, statuses: cached.statuses, fromCache: true };
      }
    } catch {}
  }

  const statuses: SourceStatus[] = [];
  const allArticles: RawArticle[] = [];

  const notify = (st: SourceStatus) => {
    const existingIdx = statuses.findIndex(s => s.id === st.id);
    if (existingIdx !== -1) {
      statuses[existingIdx] = st;
    } else {
      statuses.push(st);
    }
    if (updateStatus) updateStatus(st);
  };

  async function fetchWithTimeout(url: string, timeoutMs = 7000, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timeoutId);
      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      throw err;
    }
  }

  notify({ id: 'oksurf', label: 'OK.surf News Feed', tier: 'live', status: 'loading', count: 0 });
  try {
    const res = await fetchWithTimeout('https://ok.surf/api/v1/cors/news-feed', 7000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    let oksurfCount = 0;
    const catMap: Record<string, ArticleCategory> = {
      world: 'world',
      us: 'us',
      business: 'business',
      technology: 'technology',
      science: 'science',
      health: 'health',
      politics: 'politics',
    };

    for (const [key, items] of Object.entries(data)) {
      if (Array.isArray(items)) {
        const mappedCat = catMap[key.toLowerCase()] || 'world';
        for (const it of items) {
          const cleanUrl = sanitizeExternalUrl(it.link || it.url);
          if (!cleanUrl) continue;
          const domain = extractDomainFromIconUrl(it.source_icon) || normalizeDomain(new URL(cleanUrl).hostname);
          const sourceName = it.source || domain;
          allArticles.push({
            id: `oksurf-${Math.random().toString(36).substring(2, 9)}`,
            title: stripHtmlToText(it.title || ''),
            description: stripHtmlToText(it.snippet || it.description || ''),
            url: cleanUrl,
            sourceName,
            domain,
            publishedAt: it.time ? new Date(it.time).toISOString() : new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(it.og_image || it.image || '') || undefined,
            category: mappedCat,
            feedSource: 'oksurf',
          });
          oksurfCount++;
        }
      }
    }
    notify({ id: 'oksurf', label: 'OK.surf News Feed', tier: 'live', status: 'ok', count: oksurfCount });
  } catch (err: any) {
    notify({ id: 'oksurf', label: 'OK.surf News Feed', tier: 'live', status: 'degraded', count: 0, message: err.message });
  }

  const rssFeeds = [
    { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'world' as ArticleCategory },
    { name: 'The Guardian', url: 'https://www.theguardian.com/world/rss', category: 'world' as ArticleCategory },
    { name: 'WSJ World', url: 'https://feeds.a.dj.com/rss/RSSWorldNews.xml', category: 'world' as ArticleCategory },
    { name: 'NY Post', url: 'https://nypost.com/feed/', category: 'us' as ArticleCategory },
    { name: 'National Review', url: 'https://www.nationalreview.com/feed/', category: 'politics' as ArticleCategory },
    { name: 'Vox', url: 'https://www.vox.com/rss/index.xml', category: 'politics' as ArticleCategory },
  ];

  notify({ id: 'rss2json', label: 'Balanced RSS Feeds', tier: 'live', status: 'loading', count: 0 });
  let rssCount = 0;
  await Promise.allSettled(
    rssFeeds.map(async feed => {
      try {
        const apiUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
        const res = await fetchWithTimeout(apiUrl, 6000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.status === 'ok' && Array.isArray(data.items)) {
          for (const item of data.items) {
            const cleanUrl = sanitizeExternalUrl(item.link);
            if (!cleanUrl) continue;
            const domain = normalizeDomain(new URL(cleanUrl).hostname);
            allArticles.push({
              id: `rss-${Math.random().toString(36).substring(2, 9)}`,
              title: stripHtmlToText(item.title || ''),
              description: stripHtmlToText(item.description || item.content || ''),
              url: cleanUrl,
              sourceName: feed.name,
              domain,
              publishedAt: item.pubDate ? new Date(item.pubDate).toISOString() : new Date().toISOString(),
              imageUrl: sanitizeExternalUrl(item.thumbnail || item.enclosure?.link || '') || undefined,
              category: feed.category,
              feedSource: 'rss2json',
            });
            rssCount++;
          }
        }
      } catch {}
    })
  );
  notify({ id: 'rss2json', label: 'Balanced RSS Feeds', tier: 'live', status: rssCount > 0 ? 'ok' : 'degraded', count: rssCount });

  notify({ id: 'hn', label: 'Hacker News Tech', tier: 'live', status: 'loading', count: 0 });
  try {
    const res = await fetchWithTimeout('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20', 6000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    let hnCount = 0;
    if (Array.isArray(data.hits)) {
      for (const hit of data.hits) {
        const cleanUrl = sanitizeExternalUrl(hit.url);
        if (!cleanUrl) continue;
        const domain = normalizeDomain(new URL(cleanUrl).hostname);
        allArticles.push({
          id: `hn-${hit.objectID || Math.random().toString(36).substring(2, 9)}`,
          title: stripHtmlToText(hit.title || 'Untitled'),
          description: `Hacker News discussion with ${hit.points || 0} points and ${hit.num_comments || 0} comments.`,
          url: cleanUrl,
          sourceName: 'Hacker News',
          domain,
          publishedAt: hit.created_at || new Date().toISOString(),
          category: 'technology',
          feedSource: 'hn',
        });
        hnCount++;
      }
    }
    notify({ id: 'hn', label: 'Hacker News Tech', tier: 'live', status: 'ok', count: hnCount });
  } catch (err: any) {
    notify({ id: 'hn', label: 'Hacker News Tech', tier: 'live', status: 'degraded', count: 0, message: err.message });
  }

  if (byok.enableGdelt) {
    notify({ id: 'gdelt', label: 'GDELT Global News', tier: 'byok', status: 'loading', count: 0 });
    try {
      const gdeltUrl = 'https://api.gdeltproject.org/api/v2/doc/doc?query=world%20news&mode=artlist&maxrecords=25&format=json';
      const res = await fetchWithTimeout(gdeltUrl, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let gdeltCount = 0;
      if (Array.isArray(data.articles)) {
        for (const item of data.articles) {
          const cleanUrl = sanitizeExternalUrl(item.url);
          if (!cleanUrl) continue;
          const domain = normalizeDomain(new URL(cleanUrl).hostname);
          allArticles.push({
            id: `gdelt-${Math.random().toString(36).substring(2, 9)}`,
            title: stripHtmlToText(item.title || ''),
            description: stripHtmlToText(item.seendate ? `Published: ${item.seendate}` : ''),
            url: cleanUrl,
            sourceName: item.source || domain,
            domain,
            publishedAt: item.seendate ? new Date(item.seendate.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z')).toISOString() : new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(item.socialimage || '') || undefined,
            category: 'world',
            feedSource: 'gdelt',
          });
          gdeltCount++;
        }
      }
      notify({ id: 'gdelt', label: 'GDELT Global News', tier: 'byok', status: 'ok', count: gdeltCount });
    } catch (err: any) {
      notify({ id: 'gdelt', label: 'GDELT Global News', tier: 'byok', status: 'degraded', count: 0, message: err.message });
    }
  }

  if (byok.guardianKey && byok.guardianKey.trim() !== '') {
    notify({ id: 'guardian', label: 'Guardian API', tier: 'byok', status: 'loading', count: 0 });
    try {
      const url = `https://content.guardianapis.com/search?show-fields=headline,trailText,thumbnail,byline&api-key=${encodeURIComponent(byok.guardianKey)}`;
      const res = await fetchWithTimeout(url, 7000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let count = 0;
      if (data.response?.results) {
        for (const item of data.response.results) {
          const cleanUrl = sanitizeExternalUrl(item.webUrl);
          if (!cleanUrl) continue;
          allArticles.push({
            id: `guardian-${item.id}`,
            title: stripHtmlToText(item.fields?.headline || item.webTitle || ''),
            description: stripHtmlToText(item.fields?.trailText || ''),
            url: cleanUrl,
            sourceName: 'The Guardian',
            domain: 'theguardian.com',
            publishedAt: item.webPublicationDate || new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(item.fields?.thumbnail || '') || undefined,
            category: 'world',
            feedSource: 'guardian',
          });
          count++;
        }
      }
      notify({ id: 'guardian', label: 'Guardian API', tier: 'byok', status: 'ok', count });
    } catch (err: any) {
      notify({ id: 'guardian', label: 'Guardian API', tier: 'byok', status: 'error', count: 0, message: err.message });
    }
  }

  if (byok.gnewsKey && byok.gnewsKey.trim() !== '') {
    notify({ id: 'gnews', label: 'GNews API', tier: 'byok', status: 'loading', count: 0 });
    try {
      const url = `https://gnews.io/api/v4/top-headlines?category=general&lang=en&apikey=${encodeURIComponent(byok.gnewsKey)}`;
      const res = await fetchWithTimeout(url, 7000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let count = 0;
      if (Array.isArray(data.articles)) {
        for (const item of data.articles) {
          const cleanUrl = sanitizeExternalUrl(item.url);
          if (!cleanUrl) continue;
          const domain = normalizeDomain(new URL(cleanUrl).hostname);
          allArticles.push({
            id: `gnews-${Math.random().toString(36).substring(2, 9)}`,
            title: stripHtmlToText(item.title || ''),
            description: stripHtmlToText(item.description || ''),
            url: cleanUrl,
            sourceName: item.source?.name || domain,
            domain,
            publishedAt: item.publishedAt || new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(item.image || '') || undefined,
            category: 'world',
            feedSource: 'gnews',
          });
          count++;
        }
      }
      notify({ id: 'gnews', label: 'GNews API', tier: 'byok', status: 'ok', count });
    } catch (err: any) {
      notify({ id: 'gnews', label: 'GNews API', tier: 'byok', status: 'error', count: 0, message: err.message });
    }
  }

  if (byok.newsdataKey && byok.newsdataKey.trim() !== '') {
    notify({ id: 'newsdata', label: 'NewsData.io API', tier: 'byok', status: 'loading', count: 0 });
    try {
      const url = `https://newsdata.io/api/1/news?apikey=${encodeURIComponent(byok.newsdataKey)}&language=en`;
      const res = await fetchWithTimeout(url, 7000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let count = 0;
      if (Array.isArray(data.results)) {
        for (const item of data.results) {
          const cleanUrl = sanitizeExternalUrl(item.link);
          if (!cleanUrl) continue;
          const domain = normalizeDomain(new URL(cleanUrl).hostname);
          allArticles.push({
            id: `newsdata-${item.article_id || Math.random().toString(36).substring(2, 9)}`,
            title: stripHtmlToText(item.title || ''),
            description: stripHtmlToText(item.description || item.content || ''),
            url: cleanUrl,
            sourceName: item.source_id || domain,
            domain,
            publishedAt: item.pubDate || new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(item.image_url || '') || undefined,
            category: 'world',
            feedSource: 'newsdata',
          });
          count++;
        }
      }
      notify({ id: 'newsdata', label: 'NewsData.io API', tier: 'byok', status: 'ok', count });
    } catch (err: any) {
      notify({ id: 'newsdata', label: 'NewsData.io API', tier: 'byok', status: 'error', count: 0, message: err.message });
    }
  }

  const seenUrls = new Set<string>();
  const seenTitleDomain = new Set<string>();
  const uniqueArticles: RawArticle[] = [];

  for (const art of allArticles) {
    if (!art.title || art.title.length < 3) continue;
    const cleanUrl = art.url.toLowerCase().replace(/\/$/, '');
    const cleanTitle = art.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const titleDomainKey = `${cleanTitle}:${art.domain}`;

    if (seenUrls.has(cleanUrl) || seenTitleDomain.has(titleDomainKey)) {
      continue;
    }
    seenUrls.add(cleanUrl);
    seenTitleDomain.add(titleDomainKey);
    uniqueArticles.push(art);
  }

  try {
    await set(CACHE_KEY, {
      articles: uniqueArticles,
      statuses,
      timestamp: Date.now(),
    });
  } catch {}

  return {
    articles: uniqueArticles,
    statuses,
    fromCache: false,
  };
}
