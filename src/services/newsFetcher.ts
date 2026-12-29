/// <reference types="vite/client" />
import { RawArticle, SourceStatus, ByokConfig, ArticleCategory } from '../types';
import {
  ephemeralIdbDel,
  ephemeralIdbGet,
  ephemeralIdbSet,
  getPurgeEpoch,
} from '../lib/ephemeralIdb';
import { normalizeDomain, extractDomainFromIconUrl } from './outletRegistry';
import { fetchCustomFeed, loadCustomFeeds, saveCustomFeeds } from './customFeeds';

const CACHE_KEY = 'aggronews:feed_cache_v2';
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
  let text = html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  text = text.replace(/<[^>]*>/g, ' ');
  text = text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = Number(dec);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    });
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+([.,!?;:%])/g, '$1').replace(/\s+/g, ' ').trim();
}

export function cleanFeedSummaryText(htmlOrText: string): string {
  const plain = stripHtmlToText(htmlOrText);
  if (!plain) return '';
  return plain
    .replace(/The post [\s\S]*? appeared first on [\s\S]*$/i, '')
    .replace(/\b(?:Continue reading|Read more|Click here to read more|View full article)\b[\s\S]*$/i, '')
    .replace(/\[(?:…|\.\.\.|more|\+)\]\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1500);
}

export function parseRssXmlBrowser(
  xmlText: string,
  category: ArticleCategory,
  sourceName: string,
  defaultDomain: string,
  feedSource: string
): RawArticle[] {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const results: RawArticle[] = [];

  // Pure regex extraction handles RSS 2.0 <item>, Atom <entry>, and RDF <item rdf:about="...">
  // identically in browser, Web Workers, and Node/Vitest without DOMParser namespace quirks.
  const itemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = itemRegex.exec(xmlText)) !== null && idx < 20) {
    const block = match[1];
    const getTag = (tag: string): string => {
      const re = new RegExp(`<(?:${tag})(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/(?:${tag})>`, 'i');
      const m = block.match(re);
      if (m) return stripHtmlToText(m[1]);
      if (tag === 'link') {
        const attrRe = /<link[^>]*href=["']([^"']+)["'][^>]*>/i;
        const am = block.match(attrRe);
        if (am) return stripHtmlToText(am[1]);
      }
      return '';
    };

    const title = getTag('title');
    const description = cleanFeedSummaryText(getTag('description') || getTag('summary') || getTag('content:encoded') || getTag('content'));
    const link = getTag('link');
    const pubDate = getTag('pubDate') || getTag('published') || getTag('updated') || getTag('dc:date');

    const imgMatch =
      block.match(/<media:content[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<media:thumbnail[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    const imageUrl = imgMatch ? sanitizeExternalUrl(imgMatch[1]) || undefined : undefined;

    const cleanUrl = sanitizeExternalUrl(link);
    if (!title || !cleanUrl) continue;

    let domain = defaultDomain ? normalizeDomain(defaultDomain) : '';
    if (!domain) {
      try {
        domain = normalizeDomain(new URL(cleanUrl).hostname);
      } catch {
        domain = 'unknown';
      }
    }

    let publishedAt = new Date().toISOString();
    if (pubDate) {
      const parsed = new Date(pubDate);
      if (!Number.isNaN(parsed.getTime())) {
        publishedAt = parsed.toISOString();
      }
    }

    results.push({
      id: `${feedSource}-${domain}-${idx}-${cleanUrl.slice(-16).replace(/[^a-zA-Z0-9]/g, '')}`,
      title,
      description,
      url: cleanUrl,
      sourceName,
      domain,
      publishedAt,
      imageUrl,
      category,
      feedSource,
    });
    idx++;
  }

  return results;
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
    await ephemeralIdbDel(CACHE_KEY);
    await ephemeralIdbDel('aggronews:feed_cache_v1');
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

    const articles: RawArticle[] = rawList
      .map((item: any, idx: number) => {
        const cleanUrl = sanitizeExternalUrl(item.url);
        if (!cleanUrl) return null;
        let domain = item.domain ? normalizeDomain(item.domain) : '';
        if (!domain) {
          try {
            domain = normalizeDomain(new URL(cleanUrl).hostname);
          } catch {
            domain = 'unknown';
          }
        }
        return {
          id: item.id || `snap-${idx}-${domain}`,
          title: stripHtmlToText(item.title || 'Untitled'),
          description: stripHtmlToText(item.description || ''),
          url: cleanUrl,
          sourceName: item.sourceName || domain,
          domain,
          publishedAt: item.publishedAt || new Date().toISOString(),
          imageUrl: sanitizeExternalUrl(item.imageUrl || '') || undefined,
          category: (item.category || 'world') as ArticleCategory,
          feedSource: item.feedSource || 'snapshot',
          isWireCopy: Boolean(item.isWireCopy),
        };
      })
      .filter((a: RawArticle | null): a is RawArticle => a !== null && a.title.length >= 3);

    return {
      articles,
      generatedAt,
      status: {
        id: 'snapshot',
        label: 'Snapshot Archive (75+ feeds)',
        tier: 'snapshot',
        status: 'ok',
        count: articles.length,
        message: `${new Set(articles.map(a => a.domain)).size} unique outlets`,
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

const DIRECT_CORS_RSS_FEEDS: { name: string; domain: string; url: string; category: ArticleCategory }[] = [
  // Left / Lean-Left (CORS *)
  { name: 'The New York Times', domain: 'nytimes.com', url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml', category: 'us' },
  { name: 'The New York Times', domain: 'nytimes.com', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', category: 'world' },
  { name: 'The New York Times', domain: 'nytimes.com', url: 'https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml', category: 'politics' },
  { name: 'The New York Times', domain: 'nytimes.com', url: 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', category: 'business' },
  { name: 'The New York Times', domain: 'nytimes.com', url: 'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml', category: 'technology' },
  { name: 'ABC News', domain: 'abcnews.go.com', url: 'https://abcnews.go.com/abcnews/topstories', category: 'us' },
  { name: 'ABC News', domain: 'abcnews.go.com', url: 'https://abcnews.go.com/abcnews/politicsheadlines', category: 'politics' },
  { name: 'WIRED', domain: 'wired.com', url: 'https://www.wired.com/feed/rss', category: 'technology' },
  // Center / Business / Intl (CORS *)
  { name: 'CNBC', domain: 'cnbc.com', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', category: 'business' },
  { name: 'CNBC', domain: 'cnbc.com', url: 'https://www.cnbc.com/id/100727362/device/rss/rss.html', category: 'world' },
  { name: 'MarketWatch', domain: 'marketwatch.com', url: 'https://feeds.marketwatch.com/marketwatch/topstories/', category: 'business' },
  { name: 'DW', domain: 'dw.com', url: 'https://rss.dw.com/rdf/rss-en-all', category: 'world' },
  // Lean-Right / Right (CORS *)
  { name: 'Fox News', domain: 'foxnews.com', url: 'https://moxie.foxnews.com/google-publisher/latest.xml', category: 'us' },
  { name: 'Fox News', domain: 'foxnews.com', url: 'https://moxie.foxnews.com/google-publisher/politics.xml', category: 'politics' },
  { name: 'Fox News', domain: 'foxnews.com', url: 'https://moxie.foxnews.com/google-publisher/world.xml', category: 'world' },
  { name: 'Daily Caller', domain: 'dailycaller.com', url: 'https://dailycaller.com/feed/', category: 'politics' },
];

const RSS2JSON_BRIDGE_FEEDS: { name: string; domain: string; url: string; category: ArticleCategory }[] = [
  { name: 'BBC News', domain: 'bbc.co.uk', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'world' },
  { name: 'BBC News', domain: 'bbc.co.uk', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', category: 'business' },
  { name: 'The Guardian', domain: 'theguardian.com', url: 'https://www.theguardian.com/world/rss', category: 'world' },
  { name: 'The Wall Street Journal', domain: 'wsj.com', url: 'https://feeds.a.dj.com/rss/RSSWorldNews.xml', category: 'world' },
  { name: 'New York Post', domain: 'nypost.com', url: 'https://nypost.com/feed/', category: 'us' },
  { name: 'National Review', domain: 'nationalreview.com', url: 'https://www.nationalreview.com/feed/', category: 'politics' },
  { name: 'Vox', domain: 'vox.com', url: 'https://www.vox.com/rss/index.xml', category: 'politics' },
  { name: 'Al Jazeera', domain: 'aljazeera.com', url: 'https://www.aljazeera.com/xml/rss/all.xml', category: 'world' },
  { name: 'France 24', domain: 'france24.com', url: 'https://www.france24.com/en/rss', category: 'world' },
  { name: 'CBC News', domain: 'cbc.ca', url: 'https://www.cbc.ca/webfeed/rss/rss-world', category: 'world' },
  { name: 'Washington Examiner', domain: 'washingtonexaminer.com', url: 'https://www.washingtonexaminer.com/feed/', category: 'politics' },
  { name: 'Reason', domain: 'reason.com', url: 'https://reason.com/feed/', category: 'politics' },
];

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
  const startEpoch = getPurgeEpoch();

  if (!force) {
    try {
      const cached = await ephemeralIdbGet<{ articles: RawArticle[]; statuses: SourceStatus[]; timestamp: number }>(CACHE_KEY);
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

  // Launch all Tier 1 live CORS sources concurrently
  const oksurfTask = (async () => {
    notify({ id: 'oksurf', label: 'OK.surf Multi-Source Feed', tier: 'live', status: 'loading', count: 0 });
    try {
      const res = await fetchWithTimeout('https://ok.surf/api/v1/cors/news-feed', 8000);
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
        const lower = key.toLowerCase();
        if (lower === 'sports' || lower === 'entertainment') continue;
        if (Array.isArray(items)) {
          const mappedCat = catMap[lower] || 'world';
          for (const it of items) {
            const cleanUrl = sanitizeExternalUrl(it.link || it.url);
            if (!cleanUrl) continue;
            const domain = extractDomainFromIconUrl(it.source_icon) || normalizeDomain(new URL(cleanUrl).hostname);
            const sourceName = it.source || domain;
            allArticles.push({
              id: `oksurf-${domain}-${oksurfCount}`,
              title: stripHtmlToText(it.title || ''),
              description: stripHtmlToText(it.snippet || it.description || ''),
              url: cleanUrl,
              sourceName,
              domain,
              publishedAt: it.time && !Number.isNaN(Date.parse(it.time)) ? new Date(it.time).toISOString() : new Date().toISOString(),
              imageUrl: sanitizeExternalUrl(it.og || it.og_image || it.image || '') || undefined,
              category: mappedCat,
              feedSource: 'oksurf',
            });
            oksurfCount++;
          }
        }
      }
      notify({ id: 'oksurf', label: 'OK.surf Multi-Source Feed', tier: 'live', status: 'ok', count: oksurfCount, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      notify({ id: 'oksurf', label: 'OK.surf Multi-Source Feed', tier: 'live', status: 'degraded', count: 0, message: err.message });
    }
  })();

  const directCorsTask = (async () => {
    notify({ id: 'direct-cors-rss', label: 'Direct CORS RSS (16 feeds)', tier: 'live', status: 'loading', count: 0 });
    let directCount = 0;
    let okFeeds = 0;
    await Promise.allSettled(
      DIRECT_CORS_RSS_FEEDS.map(async feed => {
        const res = await fetchWithTimeout(feed.url, 6500);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = await res.text();
        const parsed = parseRssXmlBrowser(xml, feed.category, feed.name, feed.domain, 'direct-cors-rss');
        if (parsed.length > 0) {
          allArticles.push(...parsed);
          directCount += parsed.length;
          okFeeds++;
        }
      })
    );
    notify({
      id: 'direct-cors-rss',
      label: 'Direct CORS RSS (16 feeds)',
      tier: 'live',
      status: directCount > 0 ? 'ok' : 'degraded',
      count: directCount,
      message: `${okFeeds}/${DIRECT_CORS_RSS_FEEDS.length} feeds reachable`,
      updatedAt: new Date().toISOString(),
    });
  })();

  const rss2jsonTask = (async () => {
    notify({ id: 'rss2json', label: 'Balanced RSS Bridge (12 feeds)', tier: 'live', status: 'loading', count: 0 });
    let rssCount = 0;
    let okFeeds = 0;
    await Promise.allSettled(
      RSS2JSON_BRIDGE_FEEDS.map(async feed => {
        const apiUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
        const res = await fetchWithTimeout(apiUrl, 6500);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.status === 'ok' && Array.isArray(data.items)) {
          for (const item of data.items) {
            const cleanUrl = sanitizeExternalUrl(item.link);
            if (!cleanUrl) continue;
            const domain = feed.domain ? normalizeDomain(feed.domain) : normalizeDomain(new URL(cleanUrl).hostname);
            allArticles.push({
              id: `rss-${domain}-${rssCount}`,
              title: stripHtmlToText(item.title || ''),
              description: cleanFeedSummaryText(item.description || item.content || ''),
              url: cleanUrl,
              sourceName: feed.name,
              domain,
              publishedAt: item.pubDate && !Number.isNaN(Date.parse(item.pubDate)) ? new Date(item.pubDate).toISOString() : new Date().toISOString(),
              imageUrl: sanitizeExternalUrl(item.thumbnail || item.enclosure?.link || '') || undefined,
              category: feed.category,
              feedSource: 'rss2json',
            });
            rssCount++;
          }
          okFeeds++;
        }
      })
    );
    notify({
      id: 'rss2json',
      label: 'Balanced RSS Bridge (12 feeds)',
      tier: 'live',
      status: rssCount > 0 ? 'ok' : 'degraded',
      count: rssCount,
      message: `${okFeeds}/${RSS2JSON_BRIDGE_FEEDS.length} feeds reachable`,
      updatedAt: new Date().toISOString(),
    });
  })();

  const spaceflightTask = (async () => {
    notify({ id: 'spaceflight', label: 'Spaceflight & Science API', tier: 'live', status: 'loading', count: 0 });
    try {
      const res = await fetchWithTimeout('https://api.spaceflightnewsapi.net/v4/articles/?limit=15', 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      let count = 0;
      if (Array.isArray(data.results)) {
        for (const item of data.results) {
          const cleanUrl = sanitizeExternalUrl(item.url);
          if (!cleanUrl) continue;
          const domain = normalizeDomain(new URL(cleanUrl).hostname);
          allArticles.push({
            id: `snapi-${item.id}`,
            title: stripHtmlToText(item.title || ''),
            description: cleanFeedSummaryText(item.summary || ''),
            url: cleanUrl,
            sourceName: item.news_site || domain,
            domain,
            publishedAt: item.published_at || new Date().toISOString(),
            imageUrl: sanitizeExternalUrl(item.image_url || '') || undefined,
            category: 'science',
            feedSource: 'spaceflight',
          });
          count++;
        }
      }
      notify({ id: 'spaceflight', label: 'Spaceflight & Science API', tier: 'live', status: 'ok', count, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      notify({ id: 'spaceflight', label: 'Spaceflight & Science API', tier: 'live', status: 'degraded', count: 0, message: err.message });
    }
  })();

  const hnTask = (async () => {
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
            id: `hn-${hit.objectID || hnCount}`,
            title: stripHtmlToText(hit.title || 'Untitled'),
            description: `Hacker News discussion with ${hit.points || 0} points and ${hit.num_comments || 0} comments.`,
            url: cleanUrl,
            sourceName: domain,
            domain,
            publishedAt: hit.created_at || new Date().toISOString(),
            category: 'technology',
            feedSource: 'hn',
          });
          hnCount++;
        }
      }
      notify({ id: 'hn', label: 'Hacker News Tech', tier: 'live', status: 'ok', count: hnCount, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      notify({ id: 'hn', label: 'Hacker News Tech', tier: 'live', status: 'degraded', count: 0, message: err.message });
    }
  })();

  const extraTasks: Promise<void>[] = [];

  if (byok.enableGdelt) {
    extraTasks.push((async () => {
      notify({ id: 'gdelt', label: 'GDELT Global News', tier: 'byok', status: 'loading', count: 0 });
      try {
        const gdeltUrl = 'https://api.gdeltproject.org/api/v2/doc/doc?query=world%20news&mode=artlist&maxrecords=30&format=json';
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
              id: `gdelt-${domain}-${gdeltCount}`,
              title: stripHtmlToText(item.title || ''),
              description: stripHtmlToText(item.seendate ? `Global news monitor (${item.seendate})` : ''),
              url: cleanUrl,
              sourceName: item.source || domain,
              domain,
              publishedAt: item.seendate
                ? new Date(item.seendate.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z')).toISOString()
                : new Date().toISOString(),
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
    })());
  }

  if (byok.guardianKey && byok.guardianKey.trim() !== '') {
    extraTasks.push((async () => {
      notify({ id: 'guardian', label: 'Guardian API', tier: 'byok', status: 'loading', count: 0 });
      try {
        const url = `https://content.guardianapis.com/search?show-fields=headline,trailText,thumbnail,byline&page-size=20&api-key=${encodeURIComponent(byok.guardianKey!)}`;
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
    })());
  }

  if (byok.gnewsKey && byok.gnewsKey.trim() !== '') {
    extraTasks.push((async () => {
      notify({ id: 'gnews', label: 'GNews API', tier: 'byok', status: 'loading', count: 0 });
      try {
        const url = `https://gnews.io/api/v4/top-headlines?category=general&lang=en&apikey=${encodeURIComponent(byok.gnewsKey!)}`;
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
              id: `gnews-${domain}-${count}`,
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
    })());
  }

  if (byok.newsdataKey && byok.newsdataKey.trim() !== '') {
    extraTasks.push((async () => {
      notify({ id: 'newsdata', label: 'NewsData.io API', tier: 'byok', status: 'loading', count: 0 });
      try {
        const url = `https://newsdata.io/api/1/news?apikey=${encodeURIComponent(byok.newsdataKey!)}&language=en`;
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
              id: `newsdata-${item.article_id || count}`,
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
    })());
  }

  const customFeedsTask = (async () => {
    const customFeeds = loadCustomFeeds().filter((f) => f.enabled);
    if (customFeeds.length === 0) return;

    notify({
      id: 'custom-rss',
      label: `Custom RSS (${customFeeds.length} feeds)`,
      tier: 'custom',
      status: 'loading',
      count: 0,
    });

    const updatedFeeds = loadCustomFeeds();
    let customCount = 0;
    let okFeeds = 0;

    await Promise.allSettled(
      customFeeds.map(async (feed) => {
        const targetIdx = updatedFeeds.findIndex((f) => f.id === feed.id);
        try {
          const result = await fetchCustomFeed(feed);
          allArticles.push(...result.articles);
          customCount += result.articles.length;
          okFeeds += 1;
          if (targetIdx !== -1) {
            updatedFeeds[targetIdx] = {
              ...updatedFeeds[targetIdx],
              title: updatedFeeds[targetIdx].title || result.detectedTitle,
              lastFetchedAt: new Date().toISOString(),
              lastItemCount: result.articles.length,
              lastTransport: result.transport,
              lastError: undefined,
            };
          }
          notify({
            id: `custom:${feed.id}`,
            label: feed.title || result.detectedTitle || feed.domain,
            tier: 'custom',
            status: 'ok',
            count: result.articles.length,
            message: `${result.transport} · ${result.format}`,
            updatedAt: new Date().toISOString(),
          });
        } catch (err: any) {
          const message = err?.message || 'Fetch failed';
          if (targetIdx !== -1) {
            updatedFeeds[targetIdx] = {
              ...updatedFeeds[targetIdx],
              lastFetchedAt: new Date().toISOString(),
              lastItemCount: 0,
              lastError: message,
            };
          }
          notify({
            id: `custom:${feed.id}`,
            label: feed.title || feed.domain,
            tier: 'custom',
            status: 'degraded',
            count: 0,
            message,
            updatedAt: new Date().toISOString(),
          });
        }
      })
    );

    if (getPurgeEpoch() === startEpoch) {
      saveCustomFeeds(updatedFeeds);
    }

    notify({
      id: 'custom-rss',
      label: `Custom RSS (${customFeeds.length} feeds)`,
      tier: 'custom',
      status: customCount > 0 ? 'ok' : 'degraded',
      count: customCount,
      message: `${okFeeds}/${customFeeds.length} custom feeds reachable`,
      updatedAt: new Date().toISOString(),
    });
  })();

  await Promise.allSettled([oksurfTask, directCorsTask, rss2jsonTask, spaceflightTask, hnTask, customFeedsTask, ...extraTasks]);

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

  if (getPurgeEpoch() === startEpoch) {
    try {
      await ephemeralIdbSet(CACHE_KEY, {
        articles: uniqueArticles,
        statuses,
        timestamp: Date.now(),
      });
    } catch {}
  }

  return {
    articles: uniqueArticles,
    statuses,
    fromCache: false,
  };
}
