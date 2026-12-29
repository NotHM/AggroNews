import fs from 'node:fs';
import path from 'node:path';

const RSS_FEEDS = [
  // Left / Lean-Left
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml', category: 'world', sourceName: 'The New York Times' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', category: 'world', sourceName: 'The New York Times' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml', category: 'us', sourceName: 'The New York Times' },
  { url: 'https://www.theguardian.com/world/rss', category: 'world', sourceName: 'The Guardian' },
  { url: 'https://www.vox.com/rss/index.xml', category: 'world', sourceName: 'Vox' },
  { url: 'https://www.motherjones.com/feed/', category: 'us', sourceName: 'Mother Jones' },
  { url: 'https://www.democracynow.org/democracynow.rss', category: 'world', sourceName: 'Democracy Now!' },
  { url: 'https://www.slate.com/feeds/all.rss', category: 'world', sourceName: 'Slate' },
  { url: 'https://abcnews.go.com/abcnews/topstories', category: 'us', sourceName: 'ABC News' },
  { url: 'https://feeds.npr.org/1001/rss.xml', category: 'us', sourceName: 'NPR' },
  
  // Center
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'world', sourceName: 'BBC News' },
  { url: 'https://feeds.a.dj.com/rss/RSSWorldNews.xml', category: 'business', sourceName: 'The Wall Street Journal' },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml', category: 'world', sourceName: 'Al Jazeera' },
  { url: 'https://www.france24.com/en/rss', category: 'world', sourceName: 'France 24' },
  { url: 'https://rss.dw.com/rdf/rss-en-all', category: 'world', sourceName: 'DW' },
  { url: 'https://thehill.com/feed/', category: 'us', sourceName: 'The Hill' },
  { url: 'https://www.cbsnews.com/latest/rss/main', category: 'us', sourceName: 'CBS News' },
  { url: 'https://feeds.nbcnews.com/nbcnews/public/news', category: 'us', sourceName: 'NBC News' },
  { url: 'https://feeds.skynews.com/feeds/rss/world.xml', category: 'world', sourceName: 'Sky News' },

  // Lean-Right / Right
  { url: 'https://moxie.foxnews.com/google-publisher/latest.xml', category: 'us', sourceName: 'Fox News' },
  { url: 'https://moxie.foxnews.com/google-publisher/politics.xml', category: 'us', sourceName: 'Fox News' },
  { url: 'https://moxie.foxnews.com/google-publisher/world.xml', category: 'world', sourceName: 'Fox News' },
  { url: 'https://nypost.com/feed/', category: 'us', sourceName: 'New York Post' },
  { url: 'https://www.nationalreview.com/feed/', category: 'us', sourceName: 'National Review' },
  { url: 'https://www.dailywire.com/feeds/rss.xml', category: 'us', sourceName: 'Daily Wire' },
  { url: 'https://www.breitbart.com/feed/', category: 'us', sourceName: 'Breitbart' },
  { url: 'https://www.washingtonexaminer.com/feed/', category: 'us', sourceName: 'Washington Examiner' },
  { url: 'https://reason.com/feed/', category: 'us', sourceName: 'Reason' }
];

function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/<[^>]*>/g, '')
    .trim();
}

function extractDomain(urlStr, sourceName) {
  try {
    const u = new URL(urlStr);
    return u.hostname.replace(/^www\./, '');
  } catch {
    const map = {
      'The New York Times': 'nytimes.com',
      'The Guardian': 'theguardian.com',
      'Fox News': 'foxnews.com',
      'The Wall Street Journal': 'wsj.com',
      'Reuters': 'reuters.com',
      'Associated Press': 'apnews.com',
      'BBC News': 'bbc.com',
      'CNN': 'cnn.com',
      'New York Post': 'nypost.com',
      'The Hill': 'thehill.com',
      'Vox': 'vox.com',
      'Mother Jones': 'motherjones.com',
      'Democracy Now!': 'democracynow.org',
      'Slate': 'slate.com',
      'ABC News': 'abcnews.go.com',
      'NPR': 'npr.org',
      'Al Jazeera': 'aljazeera.com',
      'France 24': 'france24.com',
      'DW': 'dw.com',
      'CBS News': 'cbsnews.com',
      'NBC News': 'nbcnews.com',
      'Sky News': 'skynews.com',
      'National Review': 'nationalreview.com',
      'Daily Wire': 'dailywire.com',
      'Breitbart': 'breitbart.com',
      'Washington Examiner': 'washingtonexaminer.com',
      'Reason': 'reason.com'
    };
    return map[sourceName] || 'example.com';
  }
}

function parseRssXml(xmlText, defaultCategory, feedSourceName, defaultSourceDomain) {
  const articles = [];
  // Simple regex parsing for RSS <item> or Atom <entry>
  const itemRegex = /<(?:item|entry)>([\s\S]*?)<\/(?:item|entry)>/g;
  let match;
  while ((match = itemRegex.exec(xmlText)) !== null) {
    const block = match[1];

    const getTag = (tag) => {
      const re = new RegExp(`<(?:${tag})(?:\\s+[^>]*)?>([\\s\\S]*?)<\/(?:${tag})>`, 'i');
      const m = block.match(re);
      if (m) return decodeEntities(m[1]);
      // check self-closing or attribute link
      if (tag === 'link') {
        const attrRe = /<link[^>]*href=["']([^"']+)["'][^>]*>/i;
        const am = block.match(attrRe);
        if (am) return decodeEntities(am[1]);
      }
      return '';
    };

    let title = getTag('title');
    let description = getTag('description') || getTag('summary') || getTag('content:encoded');
    let link = getTag('link');
    let pubDate = getTag('pubDate') || getTag('published') || getTag('updated') || getTag('dc:date');
    let imageUrl = '';

    // Extract enclosure or media:content image
    const encMatch = block.match(/<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i) || block.match(/<media:content[^>]*url=["']([^"']+)["'][^>]*>/i) || block.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    if (encMatch) {
      imageUrl = encMatch[1];
    }

    if (!link && block.match(/<link[^>]*>([^<]+)<\/link>/i)) {
      link = block.match(/<link[^>]*>([^<]+)<\/link>/i)[1].trim();
    }

    if (title && link && (link.startsWith('http://') || link.startsWith('https://'))) {
      const domain = extractDomain(link, feedSourceName);
      let publishedAt = new Date().toISOString();
      if (pubDate) {
        const d = new Date(pubDate);
        if (!isNaN(d.getTime())) {
          publishedAt = d.toISOString();
        }
      }

      articles.push({
        id: Buffer.from(link).toString('base64url').slice(0, 32),
        title,
        description: description ? description.slice(0, 300) : title,
        url: link,
        sourceName: feedSourceName,
        domain,
        publishedAt,
        imageUrl: imageUrl || undefined,
        category: defaultCategory,
        feedSource: feedSourceName
      });
    }
  }
  return articles;
}

async function main() {
  console.log('Fetching AggroNews snapshot...');
  let allArticles = [];
  let sourceCount = 0;

  // 1. Fetch ok.surf API
  try {
    console.log('Fetching ok.surf news-feed...');
    const res = await fetch('https://ok.surf/api/v1/cors/news-feed', {
      headers: { 'User-Agent': 'AggroNews/1.0 (Bot)' }
    });
    if (res.ok) {
      const json = await res.json();
      // ok.surf returns category keys like "World", "US", "Technology", etc.
      const categoriesMap = {
        'World': 'world',
        'US': 'us',
        'Business': 'business',
        'Technology': 'technology',
        'Science': 'science',
        'Health': 'health',
        'Politics': 'us'
      };

      for (const [rawCat, items] of Object.entries(json)) {
        if (Array.isArray(items)) {
          const cat = categoriesMap[rawCat] || 'world';
          for (const item of items) {
            if (item.title && item.url) {
              let domain = 'example.com';
              let imageUrl = item.og || item.image || '';
              if (item.source_icon) {
                try {
                  const u = new URL(item.source_icon);
                  const q = u.searchParams.get('url') || u.searchParams.get('domain');
                  if (q) {
                    domain = new URL(q.startsWith('http') ? q : `https://${q}`).hostname.replace(/^www\./, '');
                  }
                } catch {}
              }
              if (domain === 'example.com' && item.source) {
                domain = extractDomain('', item.source);
              }

              let publishedAt = new Date().toISOString();
              if (item.time) {
                // ok.surf often has strings like "2h ago" or ISO
                const parsed = Date.parse(item.time);
                if (!isNaN(parsed)) {
                  publishedAt = new Date(parsed).toISOString();
                }
              }

              allArticles.push({
                id: Buffer.from(item.url).toString('base64url').slice(0, 32),
                title: decodeEntities(item.title),
                description: decodeEntities(item.snippet || item.title),
                url: item.url,
                sourceName: item.source || 'OK.Surf News',
                domain,
                publishedAt,
                imageUrl: imageUrl || undefined,
                category: cat,
                feedSource: 'ok.surf'
              });
            }
          }
        }
      }
      sourceCount++;
      console.log(`Fetched ${allArticles.length} articles from ok.surf`);
    }
  } catch (err) {
    console.warn('Failed to fetch ok.surf feed:', err.message);
  }

  // 2. Fetch RSS feeds
  for (const feed of RSS_FEEDS) {
    try {
      console.log(`Fetching RSS: ${feed.sourceName} (${feed.url})`);
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'AggroNews/1.0 (Bot)' },
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        const text = await res.text();
        const parsed = parseRssXml(text, feed.category, feed.sourceName, feed.domain);
        if (parsed.length > 0) {
          allArticles.push(...parsed);
          sourceCount++;
          console.log(`-> Got ${parsed.length} articles from ${feed.sourceName}`);
        }
      }
    } catch (err) {
      console.warn(`Warning: failed to fetch feed ${feed.url}:`, err.message);
    }
  }

  // Deduplicate by url and normalized title
  const seenUrls = new Set();
  const seenTitles = new Set();
  const uniqueArticles = [];

  // Sort newest first
  allArticles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  for (const art of allArticles) {
    const normUrl = art.url.split('?')[0].toLowerCase();
    const normTitle = art.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 50);
    if (!seenUrls.has(normUrl) && !seenTitles.has(normTitle)) {
      seenUrls.add(normUrl);
      seenTitles.add(normTitle);
      uniqueArticles.push(art);
    }
  }

  // Cap at 500 articles
  const finalArticles = uniqueArticles.slice(0, 500);

  const snapshot = {
    generatedAt: new Date().toISOString(),
    sourceCount: Math.max(sourceCount, 1),
    articles: finalArticles
  };

  const outDir = path.resolve('public/data');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'snapshot.json');
  fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');

  console.log(`Successfully generated snapshot.json with ${finalArticles.length} articles across ${snapshot.sourceCount} sources at ${outPath}`);
}

main().catch(err => {
  console.error('Error generating snapshot:', err);
  process.exit(1);
});
