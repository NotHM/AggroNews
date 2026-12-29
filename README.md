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
  - **Bayesian Empirical Outlet Calibration**: Measures outlet drift against static priors (`public/data/outlets.json`, 165 curated outlets) and scores unrated outlets automatically (`sum / (n + 4) * 1.8`).
  - **3 Live Scoring Modes**: Switch live between **Hybrid (Default)**, **Pure Open Algo (0% Prior)**, and **Outlet Prior Only**, or tune weights directly in the interactive **`#/algorithm` Bias Algo Lab**.
- **1–2 Paragraph Story Briefings (`src/lib/storySummarizer.ts`)**: Extractive + cross-spectrum framing synthesizer producing full 1–2 paragraph editorial summaries directly on every feed card, in the comparison dialog, and inside the spoken broadcast queue (backed by 1,500-char RSS/Atom/RDF leads and Google News multi-publisher context).
- **Bundled Client-Side Kokoro-82M ONNX Voice Engine (`src/workers/tts.worker.ts`)**: Sharded `q8` quantized Kokoro-82M v1.0 ONNX (`4 × <=23 MB` in `public/models/kokoro/`) + same-origin `ort-wasm` runtime (`public/ort-wasm/`), loaded lazily on first **Play** click and persisted in browser `CacheStorage` (`aggronews-kokoro-model-v1`) with zero external HuggingFace/CDN requests at runtime. Single Play/Pause button + dual-layer **1-hour (`60:00`) catch-up generation rate progress bar** (`× RT`, `+s/min`, ETA).
- **Anonymous P2P Thumbs Up/Down (`src/services/p2pVotes.ts`) & `AggroAffinity-v1.0` (`src/lib/personalBiasAlgo.ts`)**: Serverless WebRTC voting (`trystero` with `identity: 'none'` + `scale()`) plus instant multi-tab `BroadcastChannel` sync using per-target unlinkable SHA-256 voter tokens (`SHA-256("aggronews-v1:" + deviceSalt + ":" + targetKey)`). Your votes stay local in rich form to infer your personal political lean, objectivity preference, spin tolerance, editorial archetype, and per-topic affinities inside **`#/my-bias`**, with zero correlation exposed to peers.
- **Nuclear "Purge All" Capsule Pill (`src/services/privacyPurge.ts`)**: One-click medicinal capsule button in the header and My Bias view that retracts active P2P votes with tombstones, disconnects WebRTC/`BroadcastChannel`, terminates Web Workers, clears reading history, `localStorage`, `sessionStorage`, JS-accessible cookies (`cookieStore` + `document.cookie`), `IndexedDB` databases, `CacheStorage`, OPFS entries, Service Workers, and intra-session SPA history/URL hash state.
- **Blindspot Detection & Side-by-Side Comparison**: Two-column Blindspot Feed (primary + emerging asymmetric coverage), 3-column Left/Center/Right comparison modal with framing keywords, per-article signal chips, and per-article anonymous P2P framing ratings.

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
