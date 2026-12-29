import fs from 'node:fs';
import path from 'node:path';

const RSS_FEEDS = [
  // Multi-outlet Google News topic feeds (extracts real <source url="..."> publisher domain!)
  { url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en', category: 'us', sourceName: 'Google News Top', isGoogleNews: true },
  { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en', category: 'world', sourceName: 'Google News World', isGoogleNews: true },
  { url: 'https://news.google.com/rss/headlines/section/topic/POLITICS?hl=en-US&gl=US&ceid=US:en', category: 'politics', sourceName: 'Google News Politics', isGoogleNews: true },
  { url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en', category: 'business', sourceName: 'Google News Business', isGoogleNews: true },
  { url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en', category: 'technology', sourceName: 'Google News Tech', isGoogleNews: true },

  // Left / Lean-Left RSS
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml', category: 'us', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', category: 'world', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml', category: 'politics', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', category: 'business', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml', category: 'technology', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Science.xml', category: 'science', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Health.xml', category: 'health', sourceName: 'The New York Times', domain: 'nytimes.com' },
  { url: 'https://www.theguardian.com/world/rss', category: 'world', sourceName: 'The Guardian', domain: 'theguardian.com' },
  { url: 'https://www.vox.com/rss/index.xml', category: 'politics', sourceName: 'Vox', domain: 'vox.com' },
  { url: 'https://www.motherjones.com/feed/', category: 'politics', sourceName: 'Mother Jones', domain: 'motherjones.com' },
  { url: 'https://www.democracynow.org/democracynow.rss', category: 'world', sourceName: 'Democracy Now!', domain: 'democracynow.org' },
  { url: 'https://www.slate.com/feeds/all.rss', category: 'politics', sourceName: 'Slate', domain: 'slate.com' },
  { url: 'https://abcnews.go.com/abcnews/topstories', category: 'us', sourceName: 'ABC News', domain: 'abcnews.go.com' },
  { url: 'https://abcnews.go.com/abcnews/internationalheadlines', category: 'world', sourceName: 'ABC News', domain: 'abcnews.go.com' },
  { url: 'https://abcnews.go.com/abcnews/politicsheadlines', category: 'politics', sourceName: 'ABC News', domain: 'abcnews.go.com' },
  { url: 'https://abcnews.go.com/abcnews/moneyheadlines', category: 'business', sourceName: 'ABC News', domain: 'abcnews.go.com' },
  { url: 'https://abcnews.go.com/abcnews/technologyheadlines', category: 'technology', sourceName: 'ABC News', domain: 'abcnews.go.com' },
  { url: 'https://feeds.npr.org/1001/rss.xml', category: 'us', sourceName: 'NPR', domain: 'npr.org' },
  { url: 'https://www.propublica.org/feeds/propublica/main', category: 'us', sourceName: 'ProPublica', domain: 'propublica.org' },
  { url: 'https://www.theatlantic.com/feed/all/', category: 'politics', sourceName: 'The Atlantic', domain: 'theatlantic.com' },
  { url: 'https://theintercept.com/feed/?rss', category: 'politics', sourceName: 'The Intercept', domain: 'theintercept.com' },
  { url: 'https://www.commondreams.org/feeds/news.rss', category: 'politics', sourceName: 'Common Dreams', domain: 'commondreams.org' },
  { url: 'https://www.salon.com/feed/', category: 'politics', sourceName: 'Salon', domain: 'salon.com' },
  { url: 'https://www.jacobin.com/feed', category: 'politics', sourceName: 'Jacobin', domain: 'jacobin.com' },
  { url: 'https://www.latimes.com/world-nation/rss2.0.xml', category: 'world', sourceName: 'Los Angeles Times', domain: 'latimes.com' },
  { url: 'https://www.wired.com/feed/rss', category: 'technology', sourceName: 'WIRED', domain: 'wired.com' },
  { url: 'https://www.pbs.org/newshour/feeds/rss/headlines', category: 'us', sourceName: 'PBS NewsHour', domain: 'pbs.org' },

  // Center / Wire / Intl / Business / Tech / Science RSS
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'world', sourceName: 'BBC News', domain: 'bbc.co.uk' },
  { url: 'https://feeds.bbci.co.uk/news/business/rss.xml', category: 'business', sourceName: 'BBC News', domain: 'bbc.co.uk' },
  { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', category: 'technology', sourceName: 'BBC News', domain: 'bbc.co.uk' },
  { url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', category: 'science', sourceName: 'BBC News', domain: 'bbc.co.uk' },
  { url: 'https://feeds.a.dj.com/rss/RSSWorldNews.xml', category: 'world', sourceName: 'The Wall Street Journal', domain: 'wsj.com' },
  { url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', category: 'business', sourceName: 'CNBC', domain: 'cnbc.com' },
  { url: 'https://www.cnbc.com/id/100727362/device/rss/rss.html', category: 'world', sourceName: 'CNBC', domain: 'cnbc.com' },
  { url: 'https://feeds.marketwatch.com/marketwatch/topstories/', category: 'business', sourceName: 'MarketWatch', domain: 'marketwatch.com' },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml', category: 'world', sourceName: 'Al Jazeera', domain: 'aljazeera.com' },
  { url: 'https://www.france24.com/en/rss', category: 'world', sourceName: 'France 24', domain: 'france24.com' },
  { url: 'https://rss.dw.com/rdf/rss-en-all', category: 'world', sourceName: 'DW', domain: 'dw.com' },
  { url: 'https://thehill.com/feed/', category: 'politics', sourceName: 'The Hill', domain: 'thehill.com' },
  { url: 'https://www.cbsnews.com/latest/rss/main', category: 'us', sourceName: 'CBS News', domain: 'cbsnews.com' },
  { url: 'https://feeds.nbcnews.com/nbcnews/public/news', category: 'us', sourceName: 'NBC News', domain: 'nbcnews.com' },
  { url: 'https://feeds.skynews.com/feeds/rss/world.xml', category: 'world', sourceName: 'Sky News', domain: 'sky.com' },
  { url: 'https://www.ft.com/rss/home', category: 'business', sourceName: 'Financial Times', domain: 'ft.com' },
  { url: 'https://feeds.bloomberg.com/markets/news.rss', category: 'business', sourceName: 'Bloomberg', domain: 'bloomberg.com' },
  { url: 'https://feeds.bloomberg.com/politics/news.rss', category: 'politics', sourceName: 'Bloomberg', domain: 'bloomberg.com' },
  { url: 'https://www.economist.com/international/rss.xml', category: 'world', sourceName: 'The Economist', domain: 'economist.com' },
  { url: 'https://www.scmp.com/rss/91/feed', category: 'world', sourceName: 'South China Morning Post', domain: 'scmp.com' },
  { url: 'https://www.cbc.ca/webfeed/rss/rss-world', category: 'world', sourceName: 'CBC News', domain: 'cbc.ca' },
  { url: 'https://globalnews.ca/feed/', category: 'world', sourceName: 'Global News', domain: 'globalnews.ca' },
  { url: 'https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/', category: 'world', sourceName: 'The Globe and Mail', domain: 'theglobeandmail.com' },
  { url: 'https://www.japantimes.co.jp/feed/', category: 'world', sourceName: 'The Japan Times', domain: 'japantimes.co.jp' },
  { url: 'https://feeds.arstechnica.com/arstechnica/index', category: 'technology', sourceName: 'Ars Technica', domain: 'arstechnica.com' },
  { url: 'https://www.theverge.com/rss/index.xml', category: 'technology', sourceName: 'The Verge', domain: 'theverge.com' },
  { url: 'https://feeds.feedburner.com/TechCrunch/', category: 'technology', sourceName: 'TechCrunch', domain: 'techcrunch.com' },
  { url: 'https://www.statnews.com/feed/', category: 'health', sourceName: 'STAT News', domain: 'statnews.com' },
  { url: 'https://www.sciencedaily.com/rss/top/science.xml', category: 'science', sourceName: 'ScienceDaily', domain: 'sciencedaily.com' },

  // Lean-Right / Right RSS
  { url: 'https://moxie.foxnews.com/google-publisher/latest.xml', category: 'us', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://moxie.foxnews.com/google-publisher/politics.xml', category: 'politics', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://moxie.foxnews.com/google-publisher/world.xml', category: 'world', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://moxie.foxnews.com/google-publisher/science.xml', category: 'science', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://moxie.foxnews.com/google-publisher/tech.xml', category: 'technology', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://moxie.foxnews.com/google-publisher/health.xml', category: 'health', sourceName: 'Fox News', domain: 'foxnews.com' },
  { url: 'https://nypost.com/feed/', category: 'us', sourceName: 'New York Post', domain: 'nypost.com' },
  { url: 'https://www.nationalreview.com/feed/', category: 'politics', sourceName: 'National Review', domain: 'nationalreview.com' },
  { url: 'https://www.dailywire.com/feeds/rss.xml', category: 'politics', sourceName: 'Daily Wire', domain: 'dailywire.com' },
  { url: 'https://www.breitbart.com/feed/', category: 'politics', sourceName: 'Breitbart News', domain: 'breitbart.com' },
  { url: 'https://www.washingtonexaminer.com/feed/', category: 'politics', sourceName: 'Washington Examiner', domain: 'washingtonexaminer.com' },
  { url: 'https://reason.com/feed/', category: 'politics', sourceName: 'Reason', domain: 'reason.com' },
  { url: 'https://dailycaller.com/feed/', category: 'politics', sourceName: 'Daily Caller', domain: 'dailycaller.com' },
  { url: 'https://freebeacon.com/feed/', category: 'politics', sourceName: 'Washington Free Beacon', domain: 'freebeacon.com' },
  { url: 'https://feeds.feedburner.com/realclearpolitics/qlMj', category: 'politics', sourceName: 'RealClearPolitics', domain: 'realclearpolitics.com' },
];

const MAX_PER_FEED = 20;
const MAX_TOTAL_ARTICLES = 950;
const BATCH_SIZE = 10;

function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = Number(dec);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDomain(urlOrHost) {
  if (!urlOrHost) return '';
  let host = urlOrHost.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      host = host.replace(/^[a-z]+:\/\//, '');
    }
  }
  host = host.split('/')[0].split(':')[0];
  for (const p of ['www.', 'm.', 'mobile.', 'amp.', 'edition.', 'feeds.', 'rss.', 'moxie.']) {
    if (host.startsWith(p)) host = host.slice(p.length);
  }
  return host;
}

function extractDomain(urlStr, sourceName, fallbackDomain) {
  if (fallbackDomain) return normalizeDomain(fallbackDomain);
  try {
    return normalizeDomain(new URL(urlStr).hostname);
  } catch {
    const slug = (sourceName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return slug ? `${slug}.com` : 'unknown';
  }
}

function cleanFeedSummaryText(text) {
  if (!text) return '';
  return text
    .replace(/The post [\s\S]*? appeared first on [\s\S]*$/i, '')
    .replace(/\b(?:Continue reading|Read more|Click here to read more|View full article)\b[\s\S]*$/i, '')
    .replace(/\[(?:…|\.\.\.|more|\+)\]\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1500);
}

function parseGoogleNewsDescription(rawDesc) {
  if (!rawDesc) return '';
  const items = [];
  const liRe = /<li[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>(?:[\s\S]*?<font[^>]*>([\s\S]*?)<\/font>)?/gi;
  let m;
  while ((m = liRe.exec(rawDesc)) !== null && items.length < 4) {
    const h = decodeEntities(m[1]).replace(/\s+[-–—]\s+[^-–—]{2,40}$/, '').trim();
    const src = m[2] ? decodeEntities(m[2]).trim() : '';
    if (h && h.length > 12) {
      items.push(src ? `${h} (${src})` : h);
    }
  }
  if (items.length >= 2) {
    return `Related reporting includes: ${items.join('; ')}.`.slice(0, 1500);
  }
  return '';
}

function parseRssXml(xmlText, feed) {
  const articles = [];
  // Matches <item>, <item rdf:about="...">, <entry>, <entry ...>
  const itemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match;
  while ((match = itemRegex.exec(xmlText)) !== null) {
    const block = match[1];

    const getRawTag = (tag) => {
      const re = new RegExp(`<(?:${tag})(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/(?:${tag})>`, 'i');
      const m = block.match(re);
      return m ? m[1] : '';
    };

    const getTag = (tag) => {
      const raw = getRawTag(tag);
      if (raw) return decodeEntities(raw);
      if (tag === 'link') {
        const attrRe = /<link[^>]*href=["']([^"']+)["'][^>]*>/i;
        const am = block.match(attrRe);
        if (am) return decodeEntities(am[1]);
      }
      return '';
    };

    let title = getTag('title');
    const rawDesc = getRawTag('description') || getRawTag('summary') || getRawTag('content:encoded') || getRawTag('content');
    let description = cleanFeedSummaryText(decodeEntities(rawDesc));
    let link = getTag('link');
    const pubDate = getTag('pubDate') || getTag('published') || getTag('updated') || getTag('dc:date');

    let sourceName = feed.sourceName;
    let domain = feed.domain || '';

    // Google News RSS includes <source url="https://www.reuters.com">Reuters</source>
    if (feed.isGoogleNews) {
      const srcMatch = block.match(/<source[^>]*url=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);
      if (srcMatch) {
        domain = normalizeDomain(srcMatch[1]);
        sourceName = decodeEntities(srcMatch[2]) || domain;
      }
      // Strip trailing " - Publisher Name" suffix added by Google News
      if (sourceName) {
        const suffix = ` - ${sourceName}`;
        if (title.endsWith(suffix)) {
          title = title.slice(0, -suffix.length).trim();
        } else {
          const dashIdx = title.lastIndexOf(' - ');
          if (dashIdx > 24 && title.length - dashIdx < 48) {
            if (!domain) sourceName = title.slice(dashIdx + 3).trim();
            title = title.slice(0, dashIdx).trim();
          }
        }
      }
      const gnewsContext = parseGoogleNewsDescription(rawDesc.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
      if (gnewsContext) {
        description = gnewsContext;
      } else if (/^https?:\/\//i.test(description) || description.length < 25 || description.includes(title)) {
        description = '';
      }
    }

    let imageUrl = '';
    const encMatch =
      block.match(/<media:content[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<media:thumbnail[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i) ||
      block.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    if (encMatch && /^https?:\/\//i.test(encMatch[1])) {
      imageUrl = encMatch[1];
    }

    if (!title || !link || !/^https?:\/\//i.test(link)) continue;
    if (feed.isGoogleNews && !domain) continue;

    const finalDomain = extractDomain(link, sourceName, domain || (feed.isGoogleNews ? undefined : feed.domain));
    let publishedAt = new Date().toISOString();
    if (pubDate) {
      const d = new Date(pubDate);
      if (!Number.isNaN(d.getTime())) {
        publishedAt = d.toISOString();
      }
    }

    articles.push({
      id: Buffer.from(`${finalDomain}:${link}`).toString('base64url').slice(0, 32),
      title,
      description,
      url: link,
      sourceName,
      domain: finalDomain,
      publishedAt,
      imageUrl: imageUrl || undefined,
      category: feed.category,
      feedSource: feed.isGoogleNews ? 'google-news-rss' : feed.sourceName,
    });
  }
  return articles;
}

function roundRobinBalance(buckets, maxTotal) {
  // Sort each bucket newest-first
  for (const list of buckets) {
    list.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  }
  const result = [];
  let idx = 0;
  let added = true;
  while (result.length < maxTotal && added) {
    added = false;
    for (const list of buckets) {
      if (idx < list.length && result.length < maxTotal) {
        result.push(list[idx]);
        added = true;
      }
    }
    idx++;
  }
  return result;
}

async function main() {
  console.log('Fetching expanded AggroNews snapshot...');
  const buckets = [];
  let feedSuccessCount = 0;

  // 1. Fetch ok.surf multi-outlet CORS feed (~200+ sources)
  try {
    const res = await fetch('https://ok.surf/api/v1/cors/news-feed', {
      headers: { 'User-Agent': 'AggroNews/2.0 (OpenNewsAggregator)' },
      signal: AbortSignal.timeout(9000),
    });
    if (res.ok) {
      const json = await res.json();
      const categoriesMap = {
        World: 'world',
        US: 'us',
        Business: 'business',
        Technology: 'technology',
        Science: 'science',
        Health: 'health',
        Politics: 'politics',
      };
      const okItems = [];
      for (const [rawCat, items] of Object.entries(json)) {
        if (!Array.isArray(items)) continue;
        // Skip Sports & Entertainment to keep focus on news & bias analysis
        if (rawCat === 'Sports' || rawCat === 'Entertainment') continue;
        const cat = categoriesMap[rawCat] || 'world';
        for (const item of items) {
          const link = item.link || item.url;
          if (!item.title || !link || !/^https?:\/\//i.test(link)) continue;
          let domain = '';
          if (item.source_icon) {
            try {
              const u = new URL(item.source_icon);
              const q = u.searchParams.get('url') || u.searchParams.get('domain');
              if (q) domain = normalizeDomain(q);
            } catch {}
          }
          if (!domain && item.source) {
            domain = normalizeDomain(item.source.replace(/\s+/g, '') + '.com');
          }
          const imageUrl = item.og || item.og_image || item.image || '';
          let publishedAt = new Date().toISOString();
          if (item.time) {
            const parsed = Date.parse(item.time);
            if (!Number.isNaN(parsed)) publishedAt = new Date(parsed).toISOString();
          }
          okItems.push({
            id: Buffer.from(`oksurf:${link}`).toString('base64url').slice(0, 32),
            title: decodeEntities(item.title),
            description: decodeEntities(item.snippet || ''),
            url: link,
            sourceName: item.source || domain || 'News',
            domain: domain || 'unknown',
            publishedAt,
            imageUrl: /^https?:\/\//i.test(imageUrl) ? imageUrl : undefined,
            category: cat,
            feedSource: 'ok.surf',
          });
        }
      }
      if (okItems.length > 0) {
        // Group ok.surf items by category bucket so round-robin keeps diversity high
        const byCat = new Map();
        for (const it of okItems) {
          if (!byCat.has(it.category)) byCat.set(it.category, []);
          byCat.get(it.category).push(it);
        }
        for (const arr of byCat.values()) buckets.push(arr.slice(0, 45));
        feedSuccessCount++;
        console.log(`-> ok.surf: ${okItems.length} news articles across ${new Set(okItems.map(i => i.domain)).size} domains`);
      }
    }
  } catch (err) {
    console.warn('Warning: ok.surf failed:', err.message);
  }

  // 2. Fetch Spaceflight News API v4 (Science, keyless CORS JSON)
  try {
    const res = await fetch('https://api.spaceflightnewsapi.net/v4/articles/?limit=20', {
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = await res.json();
      const sciItems = (json.results || []).map(it => ({
        id: `snapi-${it.id}`,
        title: decodeEntities(it.title || ''),
        description: cleanFeedSummaryText(decodeEntities(it.summary || '')),
        url: it.url,
        sourceName: it.news_site || 'Spaceflight News',
        domain: normalizeDomain(it.url),
        publishedAt: it.published_at || new Date().toISOString(),
        imageUrl: it.image_url && /^https?:\/\//i.test(it.image_url) ? it.image_url : undefined,
        category: 'science',
        feedSource: 'spaceflight-api',
      })).filter(it => it.title && /^https?:\/\//i.test(it.url || ''));
      if (sciItems.length > 0) {
        buckets.push(sciItems);
        feedSuccessCount++;
        console.log(`-> Spaceflight News API: ${sciItems.length} articles`);
      }
    }
  } catch (err) {
    console.warn('Warning: Spaceflight API failed:', err.message);
  }

  // 3. Fetch HN Algolia front page (Tech, keyless CORS JSON)
  try {
    const res = await fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=15', {
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = await res.json();
      const hnItems = (json.hits || []).filter(h => h.title && h.url && /^https?:\/\//i.test(h.url)).map(h => {
        const domain = normalizeDomain(h.url);
        return {
          id: `hn-${h.objectID}`,
          title: decodeEntities(h.title),
          description: `Trending on Hacker News (${h.points || 0} points, ${h.num_comments || 0} comments).`,
          url: h.url,
          sourceName: domain,
          domain,
          publishedAt: h.created_at || new Date().toISOString(),
          category: 'technology',
          feedSource: 'hn-algolia',
        };
      });
      if (hnItems.length > 0) {
        buckets.push(hnItems);
        feedSuccessCount++;
        console.log(`-> HN Algolia: ${hnItems.length} articles`);
      }
    }
  } catch (err) {
    console.warn('Warning: HN Algolia failed:', err.message);
  }

  // 4. Fetch all RSS/Atom/RDF feeds in parallel batches
  for (let i = 0; i < RSS_FEEDS.length; i += BATCH_SIZE) {
    const batch = RSS_FEEDS.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map(async (feed) => {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AggroNews/2.0)' },
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const parsed = parseRssXml(text, feed);
        if (parsed.length === 0) throw new Error('0 parsed items');
        const cap = feed.isGoogleNews ? 35 : MAX_PER_FEED;
        return { feed, items: parsed.slice(0, cap) };
      })
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        buckets.push(s.value.items);
        feedSuccessCount++;
        console.log(`-> ${s.value.feed.sourceName} (${s.value.feed.category}): ${s.value.items.length} items`);
      } else {
        console.warn('Warning: feed skipped:', s.reason?.message || s.reason);
      }
    }
  }

  // 5. Deduplicate by canonical URL and (normalized title + domain) so different outlets stay distinct!
  const balanced = roundRobinBalance(buckets, MAX_TOTAL_ARTICLES * 2);
  const seenUrls = new Set();
  const seenTitleDomain = new Set();
  const uniqueArticles = [];
  const uniqueDomains = new Set();

  for (const art of balanced) {
    const normUrl = art.url.split('?')[0].toLowerCase().replace(/\/$/, '');
    const normTitle = art.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
    const tdKey = `${normTitle}:${art.domain}`;
    if (!seenUrls.has(normUrl) && !seenTitleDomain.has(tdKey)) {
      seenUrls.add(normUrl);
      seenTitleDomain.add(tdKey);
      uniqueArticles.push(art);
      uniqueDomains.add(art.domain);
    }
    if (uniqueArticles.length >= MAX_TOTAL_ARTICLES) break;
  }

  // Sort final output newest first
  uniqueArticles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const snapshot = {
    generatedAt: new Date().toISOString(),
    sourceCount: feedSuccessCount,
    outletCount: uniqueDomains.size,
    articles: uniqueArticles,
  };

  const outDir = path.resolve('public/data');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'snapshot.json');
  fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');

  console.log(`Successfully generated snapshot.json: ${uniqueArticles.length} articles from ${feedSuccessCount} feeds covering ${uniqueDomains.size} unique publisher domains.`);
}

main().catch(err => {
  console.error('Error generating snapshot:', err);
  process.exit(1);
});
