# AggroNews

**AggroNews** is a free, zero-backend, client-side news aggregator and open-source media bias analyzer hosted on GitHub Pages at **https://nothm.github.io/AggroNews/**.

## Features

- **75+ News Feeds & 139+ Unique Publisher Domains**:
  - **Build-time Snapshot (`scripts/fetch-snapshot.mjs`)**: Runs every 30 minutes via GitHub Actions to aggregate `ok.surf`, Google News topic RSS (`<source url>` extraction), Spaceflight News API v4, HN Algolia, and 70+ balanced Left / Center / Right / International / Business / Science / Tech RSS, Atom, and RDF feeds into `public/data/snapshot.json` (up to 950 round-robin balanced articles).
  - **Live Client-Side CORS Ingestion (`src/services/newsFetcher.ts`)**: Concurrently pulls `ok.surf`, 16 direct `Access-Control-Allow-Origin: *` RSS/RDF feeds (NYT, Fox News, ABC News, WIRED, CNBC, MarketWatch, DW, Daily Caller), 12 balanced `rss2json` bridge feeds, Spaceflight News API, HN Algolia, plus optional `localStorage` BYOK adapters (The Guardian, GNews, NewsData.io) and opt-in GDELT DOC 2.0.
- **AggroBias v1.0 — Open-Source Client-Side Bias Engine (`src/lib/biasAnalyzer.ts`, MIT)**:
  - **Auditable Weighted Framing Lexicons**: 100+ partisan framing phrases across climate, economy, immigration, governance, culture, and media, with longest-phrase masking and 2-word negation dampening.
  - **Loaded Language, Sensationalism & Fact-Anchor Scoring**: Produces `0–100` Objectivity, Sensationalism (`low` / `moderate` / `high`), and Opinion Marker detection for every article.
  - **Leave-One-Out Cluster Centroid Divergence**: Compares each headline's IDF-weighted vector against Left vs. Right coverage centroids inside every multi-outlet story cluster.
  - **Bayesian Empirical Outlet Calibration**: Measures outlet drift against static priors (`public/data/outlets.json`, 173 curated outlets with `accessTier` paywall metadata and short search aliases) and scores unrated outlets automatically (`sum / (n + 4) * 1.8`).
  - **3 Live Scoring Modes**: Switch live between **Hybrid (Default)**, **Pure Open Algo (0% Prior)**, and **Outlet Prior Only**, or tune weights directly in the interactive **`#/algorithm` Bias Algo Lab**.
- **Multi-Field Relevance Search (`src/lib/storySearch.ts`)**: Tokenized AND search across headlines, member article titles, descriptions, outlet aliases (`NYT`, `WSJ`, `AP`, `BBC`), Paragraph-1 leads (excluding Paragraph-2 boilerplate), with phrase quotes, `-exclude`, structured operators (`outlet:`, `bias:`, `topic:`, `owner:`), 1-edit Damerau-Levenshtein typo fallback, safe `<mark>` highlights, route-aware switching, and cross-filter recovery across Top Stories and Blindspot views.
- **Precision Article-Level Filters (`src/lib/clusterProjection.ts`)**: `Sources: Any / 2+ / 3+ / Cross-Spectrum`, `Factuality: Any / High+ / Very High`, and `Access: All / Hide Hard Paywalls / Free Only` prune individual articles first and dynamically re-score each surviving cluster's representative headline, summary, bias breakdown, and blindspot status.
- **Custom User RSS / Atom / RDF / JSON Feeds & OPML (`src/services/customFeeds.ts`)**: Add any public RSS 2.0, Atom 1.0, RDF 1.0, or JSON Feed 1.1 with live **Test & Preview**, direct-fetch-first privacy (plus optional **Direct-Only (No CORS Proxy)** toggle), OPML 2.0 import/export, SSRF host blocking, and manual bias/factuality/paywall overrides.
- **1–2 Paragraph Story Briefings (`src/lib/storySummarizer.ts`)**: Extractive + cross-spectrum framing synthesizer producing full 1–2 paragraph editorial summaries directly on every feed card, in the comparison dialog, and inside the spoken broadcast queue (backed by 1,500-char RSS/Atom/RDF leads and Google News multi-publisher context).
- **Bundled Client-Side Kokoro-82M ONNX Voice Engine (`src/workers/tts.worker.ts`)**: Sharded `q8` quantized Kokoro-82M v1.0 ONNX (`4 × <=23 MB` in `public/models/kokoro/`) + same-origin `ort-wasm` runtime (`public/ort-wasm/`), loaded lazily on first **Play** click and persisted in browser `CacheStorage` (`aggronews-kokoro-model-v1`) with zero external HuggingFace/CDN requests at runtime. Single Play/Pause button + dual-layer **1-hour (`60:00`) catch-up generation rate progress bar** (`× RT`, `+s/min`, ETA).
- **Persistent Post-Quantum Anonymous P2P Voting (`src/lib/pqCrypto.ts`, `src/services/nostrRelayPool.ts`, `src/services/p2pVotes.ts`) & `AggroAffinity-v1.0`**: Combines decentralized **Nostr NIP-78 (`kind: 30078`)** store-and-forward WebSocket relays, live **WebRTC (`trystero`)** peer tunnels, and an encrypted closeable IndexedDB vault. Uses **NIST FIPS 204 `ML-DSA-65`** per-target unlinkable signatures, **NIST FIPS 203 `ML-KEM-768` + `X25519` (X-Wing hybrid KEM)** + **`AES-256-GCM`** peer tunnels, blinded `SHA3-256` `#t` tags, and `AES-256-GCM` relay envelope encryption. Your votes stay local in rich form to infer your personal bias inside **`#/my-bias`**.
- **Nuclear "Purge All" Capsule Pill (`src/services/privacyPurge.ts`)**: One-click medicinal capsule button that broadcasts signed `ML-DSA-65` retraction tombstones + NIP-09 `kind: 5` deletions, disconnects relays & WebRTC/`BroadcastChannel`, zeroizes in-memory keys, terminates Web Workers, and clears custom RSS feeds, relay config, reading history, `localStorage`, `sessionStorage`, JS-accessible cookies, `IndexedDB` databases, `CacheStorage`, OPFS entries, Service Workers, and intra-session SPA history/URL hash state.
- **Blindspot Detection & Side-by-Side Comparison**: Two-column Blindspot Feed (primary + emerging asymmetric coverage), 3-column Left/Center/Right comparison modal with access-tier micro-badges (`Free` / `Metered` / `Paywall`), framing keywords, per-article signal chips, and per-article anonymous P2P framing ratings.

## Local Development

```bash
npm install
npm run bundle:model # Populate public/models/kokoro/ shards & public/ort-wasm/
npm run snapshot     # Refresh public/data/snapshot.json from 75+ live feeds
npm run dev          # Start Vite dev server
npm run typecheck    # TypeScript check
npm test             # Run Vitest unit suite
npm run build        # Build production bundle into dist/
```

## License

MIT
