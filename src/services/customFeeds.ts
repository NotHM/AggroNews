import {
  ArticleCategory,
  BiasRating,
  CustomFeedTransport,
  CustomRssFeed,
  OutletInfo,
  RawArticle,
} from '../types';
import { cleanFeedSummaryText, sanitizeExternalUrl, stripHtmlToText } from './newsFetcher';
import { normalizeDomain } from './outletRegistry';
import { fnv1aHash } from '../lib/broadcastScript';

export const CUSTOM_FEEDS_KEY = 'aggronews:custom_feeds_v1';
const MAX_CUSTOM_FEEDS = 100;
const MAX_ITEMS_PER_FEED = 25;

const BIAS_TO_SCORE: Record<BiasRating, number> = {
  left: -1.5,
  'lean-left': -0.75,
  center: 0,
  'lean-right': 0.75,
  right: 1.5,
  unrated: 0,
};

const memoryFallback = new Map<string, string>();

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {}
  return memoryFallback.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {}
  memoryFallback.set(key, value);
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
  memoryFallback.delete(key);
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (h === '0.0.0.0' || h === '::1' || h === '::') return true;
  if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;

  // IPv4 private/loopback/link-local blocks
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function validateCustomFeedUrl(rawUrl: string): {
  ok: boolean;
  url?: string;
  domain?: string;
  error?: string;
} {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'Enter a valid RSS, Atom, RDF, or JSON Feed URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format. Include https:// or http://.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// feed URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Feed URLs must not contain embedded credentials.' };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return { ok: false, error: 'Private, loopback, and local network addresses are blocked.' };
  }

  return {
    ok: true,
    url: parsed.toString(),
    domain: normalizeDomain(parsed.hostname),
  };
}

export function inferArticleCategoryFromText(
  text: string,
  fallback: ArticleCategory = 'world'
): ArticleCategory {
  const s = text.toLowerCase();
  if (/\b(ai|artificial intelligence|software|chip|semiconductor|cyber|iphone|android|openai|google|apple|microsoft|nvidia|cloud|startup|tech|app)\b/.test(s)) {
    return 'technology';
  }
  if (/\b(nasa|spacex|quantum|genome|physics|asteroid|telescope|climate study|researchers|scientists|biology|mars|orbit)\b/.test(s)) {
    return 'science';
  }
  if (/\b(fda|cdc|vaccine|hospital|cancer|disease|outbreak|mental health|clinical trial|drug|medical|health|who)\b/.test(s)) {
    return 'health';
  }
  if (/\b(stock|market|fed|inflation|earnings|gdp|bank|tariff|ipo|economy|economic|wall street|oil|crypto|treasury|revenue)\b/.test(s)) {
    return 'business';
  }
  if (/\b(senate|congress|white house|election|ballot|supreme court|gop|democrat|republican|bill|legislation|trump|biden|parliament|minister)\b/.test(s)) {
    return 'politics';
  }
  if (/\b(california|texas|florida|new york|chicago|us|u\.s\.|american|fbi|pentagon|border|governor)\b/.test(s)) {
    return 'us';
  }
  return fallback;
}

export function parseAnyFeedPayload(
  rawText: string,
  feedMeta: {
    title?: string;
    domain: string;
    category: ArticleCategory | 'auto';
    feedId: string;
  }
): {
  feedTitle: string;
  format: 'rss' | 'atom' | 'rdf' | 'json-feed';
  articles: RawArticle[];
} {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error('Empty response received from feed.');
  }

  // 1. JSON Feed 1.1 or rss2json payload
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed) as {
      version?: string;
      status?: string;
      title?: string;
      feed?: { title?: string };
      items?: Array<{
        id?: string;
        guid?: string;
        title?: string;
        url?: string;
        link?: string;
        external_url?: string;
        content_text?: string;
        content_html?: string;
        summary?: string;
        description?: string;
        content?: string;
        date_published?: string;
        pubDate?: string;
        date_modified?: string;
        image?: string;
        thumbnail?: string;
        enclosure?: { link?: string };
      }>;
    };

    const rawItems = Array.isArray(json.items) ? json.items : null;
    if (!rawItems) {
      throw new Error('JSON response does not look like a JSON Feed.');
    }

    const detectedTitle = stripHtmlToText(json.title || json.feed?.title || feedMeta.title || feedMeta.domain);
    const articles: RawArticle[] = [];

    for (let i = 0; i < rawItems.length && articles.length < MAX_ITEMS_PER_FEED; i++) {
      const it = rawItems[i];
      const title = stripHtmlToText(it.title || '');
      const cleanUrl = sanitizeExternalUrl(it.url || it.link || it.external_url || '');
      if (!title || !cleanUrl) continue;

      const description = cleanFeedSummaryText(
        it.summary || it.content_text || it.description || it.content_html || it.content || ''
      );
      let domain = feedMeta.domain;
      try {
        domain = normalizeDomain(new URL(cleanUrl).hostname) || feedMeta.domain;
      } catch {}

      let publishedAt = new Date().toISOString();
      const rawDate = it.date_published || it.pubDate || it.date_modified;
      if (rawDate) {
        const d = new Date(rawDate);
        if (!Number.isNaN(d.getTime())) publishedAt = d.toISOString();
      }

      const category =
        feedMeta.category === 'auto'
          ? inferArticleCategoryFromText(`${title} ${description}`)
          : feedMeta.category;

      articles.push({
        id: `custom-${feedMeta.feedId}-${fnv1aHash(cleanUrl)}`,
        title,
        description,
        url: cleanUrl,
        sourceName: detectedTitle || feedMeta.domain,
        domain,
        publishedAt,
        imageUrl: sanitizeExternalUrl(it.image || it.thumbnail || it.enclosure?.link || '') || undefined,
        category,
        feedSource: `custom:${feedMeta.feedId}`,
      });
    }

    return { feedTitle: detectedTitle || feedMeta.domain, format: 'json-feed', articles };
  }

  // 2. XML: RSS 2.0, Atom 1.0, or RDF / RSS 1.0
  const looksLikeXmlFeed = /<(?:rss|feed|rdf:rdf|channel)\b/i.test(trimmed) || /<(?:item|entry)\b/i.test(trimmed);
  if (!looksLikeXmlFeed) {
    throw new Error('Response does not appear to be valid RSS, Atom, RDF, or JSON Feed.');
  }

  const format: 'rss' | 'atom' | 'rdf' = /<feed\b/i.test(trimmed)
    ? 'atom'
    : /<rdf:rdf\b/i.test(trimmed)
      ? 'rdf'
      : 'rss';

  // Extract feed-level title before first <item>/<entry>
  const firstEntryIdx = trimmed.search(/<(?:item|entry)(?:\s|>)/i);
  const headerSlice = firstEntryIdx > 0 ? trimmed.slice(0, firstEntryIdx) : trimmed.slice(0, 2000);
  const titleMatch = headerSlice.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const detectedTitle =
    stripHtmlToText(titleMatch ? titleMatch[1] : '') || feedMeta.title || feedMeta.domain;

  const itemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
  const articles: RawArticle[] = [];
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(trimmed)) !== null && articles.length < MAX_ITEMS_PER_FEED) {
    const block = match[1];
    const getTag = (tag: string): string => {
      const re = new RegExp(`<(?:${tag})(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/(?:${tag})>`, 'i');
      const m = block.match(re);
      if (m) return stripHtmlToText(m[1]);
      if (tag === 'link') {
        const altLink =
          block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*>/i) ||
          block.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i);
        if (altLink) return stripHtmlToText(altLink[1]);
      }
      return '';
    };

    const title = getTag('title');
    const description = cleanFeedSummaryText(
      getTag('description') ||
        getTag('summary') ||
        getTag('content:encoded') ||
        getTag('content')
    );
    const link = getTag('link') || getTag('id');
    const cleanUrl = sanitizeExternalUrl(link);
    if (!title || !cleanUrl) continue;

    const pubDate = getTag('pubDate') || getTag('published') || getTag('updated') || getTag('dc:date');
    let publishedAt = new Date().toISOString();
    if (pubDate) {
      const parsed = new Date(pubDate);
      if (!Number.isNaN(parsed.getTime())) {
        publishedAt = parsed.toISOString();
      }
    }

    const imgMatch =
      block.match(/<media:content[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<media:thumbnail[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<enclosure[^>]*type=["']image\/[^"']+["'][^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    const imageUrl = imgMatch ? sanitizeExternalUrl(imgMatch[1]) || undefined : undefined;

    let domain = feedMeta.domain;
    try {
      domain = normalizeDomain(new URL(cleanUrl).hostname) || feedMeta.domain;
    } catch {}

    const category =
      feedMeta.category === 'auto'
        ? inferArticleCategoryFromText(`${title} ${description}`)
        : feedMeta.category;

    articles.push({
      id: `custom-${feedMeta.feedId}-${fnv1aHash(cleanUrl)}`,
      title,
      description,
      url: cleanUrl,
      sourceName: feedMeta.title || detectedTitle || feedMeta.domain,
      domain,
      publishedAt,
      imageUrl,
      category,
      feedSource: `custom:${feedMeta.feedId}`,
    });
  }

  return { feedTitle: detectedTitle, format, articles };
}

async function fetchTextWithTimeout(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCustomFeed(
  feed: Pick<CustomRssFeed, 'id' | 'url' | 'title' | 'domain' | 'category' | 'directOnly'>,
  timeoutMs = 4500
): Promise<{
  articles: RawArticle[];
  detectedTitle: string;
  format: 'rss' | 'atom' | 'rdf' | 'json-feed';
  transport: CustomFeedTransport;
}> {
  const check = validateCustomFeedUrl(feed.url);
  if (!check.ok || !check.url || !check.domain) {
    throw new Error(check.error || 'Invalid feed URL');
  }

  const attempts: Array<{ transport: CustomFeedTransport; endpoint: string }> = [
    { transport: 'direct', endpoint: check.url },
  ];
  if (!feed.directOnly) {
    attempts.push(
      {
        transport: 'allorigins',
        endpoint: `https://api.allorigins.win/raw?url=${encodeURIComponent(check.url)}`,
      },
      {
        transport: 'corsproxy',
        endpoint: `https://corsproxy.io/?url=${encodeURIComponent(check.url)}`,
      },
      {
        transport: 'rss2json',
        endpoint: `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(check.url)}`,
      }
    );
  }

  let lastErr: Error | null = null;
  for (const attempt of attempts) {
    try {
      const text = await fetchTextWithTimeout(attempt.endpoint, timeoutMs);
      const parsed = parseAnyFeedPayload(text, {
        title: feed.title || undefined,
        domain: feed.domain || check.domain,
        category: feed.category || 'auto',
        feedId: feed.id,
      });
      if (parsed.articles.length === 0) {
        throw new Error('Feed parsed cleanly but contained 0 readable articles.');
      }
      return {
        articles: parsed.articles,
        detectedTitle: parsed.feedTitle,
        format: parsed.format,
        transport: attempt.transport,
      };
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr || new Error('Failed to fetch custom feed.');
}

export function loadCustomFeeds(): CustomRssFeed[] {
  const raw = readStorage(CUSTOM_FEEDS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((f) => f && typeof f.url === 'string' && typeof f.id === 'string')
      .slice(0, MAX_CUSTOM_FEEDS);
  } catch {
    return [];
  }
}

export function saveCustomFeeds(feeds: CustomRssFeed[]): void {
  const trimmed = feeds.slice(0, MAX_CUSTOM_FEEDS);
  if (trimmed.length === 0) {
    removeStorage(CUSTOM_FEEDS_KEY);
    return;
  }
  writeStorage(CUSTOM_FEEDS_KEY, JSON.stringify(trimmed));
}

export function addOrUpdateCustomFeed(feed: CustomRssFeed): CustomRssFeed[] {
  const existing = loadCustomFeeds();
  const normUrl = feed.url.trim().toLowerCase().replace(/\/$/, '');
  const idx = existing.findIndex(
    (f) => f.id === feed.id || f.url.trim().toLowerCase().replace(/\/$/, '') === normUrl
  );
  if (idx !== -1) {
    existing[idx] = { ...existing[idx], ...feed };
  } else {
    existing.unshift(feed);
  }
  saveCustomFeeds(existing);
  return existing;
}

export function removeCustomFeed(id: string): CustomRssFeed[] {
  const next = loadCustomFeeds().filter((f) => f.id !== id);
  saveCustomFeeds(next);
  return next;
}

export function clearCustomFeeds(): void {
  removeStorage(CUSTOM_FEEDS_KEY);
  memoryFallback.clear();
}

export function buildCustomOutletOverrides(
  feeds: CustomRssFeed[]
): Record<string, Partial<OutletInfo>> {
  const overrides: Record<string, Partial<OutletInfo>> = {};
  for (const feed of feeds) {
    if (!feed.domain) continue;
    const patch: Partial<OutletInfo> = {};
    if (feed.title) patch.name = feed.title;
    if (feed.customBias) {
      patch.bias = feed.customBias;
      patch.biasScore = BIAS_TO_SCORE[feed.customBias];
    }
    if (feed.customFactuality) {
      patch.factuality = feed.customFactuality;
    }
    if (typeof feed.customPaywall === 'boolean') {
      patch.paywall = feed.customPaywall;
      patch.accessTier = feed.customPaywall ? 'hard-paywall' : 'free';
    }
    if (Object.keys(patch).length > 0) {
      overrides[feed.domain] = patch;
    }
  }
  return overrides;
}

function escapeXmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;');
}

function unescapeXmlAttr(str: string): string {
  return stripHtmlToText(str || '');
}

const VALID_CATEGORIES = new Set<ArticleCategory>([
  'world',
  'us',
  'politics',
  'business',
  'technology',
  'science',
  'health',
]);

export function parseOpmlXml(xmlText: string): Array<{
  url: string;
  title: string;
  category: ArticleCategory | 'auto';
}> {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const results: Array<{ url: string; title: string; category: ArticleCategory | 'auto' }> = [];
  const seenUrls = new Set<string>();
  const outlineRegex = /<outline\b([^>]*?)(?:\/>|>)/gi;
  let match: RegExpExecArray | null;

  while ((match = outlineRegex.exec(xmlText)) !== null && results.length < MAX_CUSTOM_FEEDS) {
    const attrs = match[1];
    const xmlUrlMatch = attrs.match(/\bxmlUrl\s*=\s*["']([^"']+)["']/i);
    if (!xmlUrlMatch) continue;
    const rawUrl = unescapeXmlAttr(xmlUrlMatch[1]);
    const check = validateCustomFeedUrl(rawUrl);
    if (!check.ok || !check.url) continue;

    const dedupeKey = check.url.toLowerCase().replace(/\/$/, '');
    if (seenUrls.has(dedupeKey)) continue;
    seenUrls.add(dedupeKey);

    const titleMatch =
      attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i) ||
      attrs.match(/\btext\s*=\s*["']([^"']+)["']/i);
    const title = titleMatch ? unescapeXmlAttr(titleMatch[1]) : check.domain || 'Custom Feed';

    const catMatch = attrs.match(/\bcategory\s*=\s*["']([^"']+)["']/i);
    const rawCat = catMatch ? unescapeXmlAttr(catMatch[1]).toLowerCase() : '';
    const category: ArticleCategory | 'auto' = VALID_CATEGORIES.has(rawCat as ArticleCategory)
      ? (rawCat as ArticleCategory)
      : 'auto';

    results.push({ url: check.url, title, category });
  }

  return results;
}

export function generateOpmlXml(feeds: CustomRssFeed[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>AggroNews Custom RSS Feeds</title>',
    `    <dateCreated>${escapeXmlAttr(new Date().toUTCString())}</dateCreated>`,
    '  </head>',
    '  <body>',
  ];

  for (const f of feeds) {
    lines.push(
      `    <outline type="rss" text="${escapeXmlAttr(f.title)}" title="${escapeXmlAttr(f.title)}" xmlUrl="${escapeXmlAttr(f.url)}" category="${escapeXmlAttr(f.category)}" />`
    );
  }

  lines.push('  </body>', '</opml>');
  return lines.join('\n');
}
