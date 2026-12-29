# AggroNews 📰⚖️

AggroNews is a multi-perspective news aggregator and media bias intelligence platform designed to cut through algorithmic filter bubbles, surface hidden story blindspots, and provide transparent political bias, factuality, and ownership breakdowns across diverse media outlets.

## Architecture & Features

- **Multi-Perspective Story Clustering**: Groups articles covering the same breaking events across Left, Center, and Right viewpoints.
- **Media Bias & Factuality Intelligence**: Outlets rated across political spectra (Left, Lean-Left, Center, Lean-Right, Right) with factuality scores, ownership transparency (conglomerate, public, nonprofit, billionaire, state), and paywall indicators.
- **Blindspot & Framing Alerts**: Detects stories heavily covered by one side of the political spectrum while being ignored or downplayed by the other.
- **Zero-Key Live & Snapshot Data**: Operates seamlessly out-of-the-box using cached static snapshots and live zero-key RSS/JSON feeds (`ok.surf`, major international wire services, and RSS feeds across the political spectrum).
- **Bring Your Own Keys (BYOK)**: Optional integration keys for The Guardian, GNews, Newsdata.io, and GDELT.
- **Reading Profile & Habit Tracker**: Client-side reading log analytics tracking political diversity, ownership exposure, and ideological balance in consumption habits.

## Local Development & Scripts

```bash
# Install dependencies
npm install

# Run development server (Vite)
npm run dev

# Generate fresh news snapshot locally
npm run snapshot

# Build production bundle
npm run build

# Type check
npm run typecheck

# Run tests
npm run test
```

## Deployment

AggroNews is automatically built and deployed to GitHub Pages via GitHub Actions (`.github/workflows/deploy.yml`) every 30 minutes and on pushes to `main`.
