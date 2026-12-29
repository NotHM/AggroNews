import { useEffect, useState, useTransition } from 'react';
import {
  BiasAlgoConfig,
  BiasEngineMode,
  EnrichedArticle,
  OutletEmpiricalStats,
  OutletInfo,
  P2PMeshStatus,
  PurgeReport,
  RawArticle,
  SourceStatus,
  StoryCluster,
  TopicCategory,
} from './types';
import { loadOutletRegistry } from './services/outletRegistry';
import { loadSnapshotArticles, fetchLiveArticles, loadByokConfig } from './services/newsFetcher';
import { p2pVotes } from './services/p2pVotes';
import { recordSpaNavigation } from './services/privacyPurge';
import { analyzeAndClusterAsync } from './workers/clusterClient';
import {
  ALGO_VERSION,
  DEFAULT_ALGO_WEIGHTS,
  loadBiasAlgoSettings,
  saveBiasAlgoSettings,
} from './lib/biasAnalyzer';
import { recordArticleRead } from './lib/readingHistory';

import { Header } from './components/Header';
import { NewsAudioBar } from './components/NewsAudioBar';
import { StoryCard } from './components/StoryCard';
import { BlindspotFeed } from './components/BlindspotFeed';
import { BiasAlgoLab } from './components/BiasAlgoLab';
import { StoryCompareDialog } from './components/StoryCompareDialog';
import { MyBiasDashboard } from './components/MyBiasDashboard';
import { SettingsDialog } from './components/SettingsDialog';

export function App() {
  const [currentRoute, setCurrentRoute] = useState<string>(window.location.hash || '#/');
  const [registry, setRegistry] = useState<Record<string, OutletInfo>>({});
  const [allArticles, setAllArticles] = useState<RawArticle[]>([]);
  const [clusters, setClusters] = useState<StoryCluster[]>([]);
  const [outletStats, setOutletStats] = useState<OutletEmpiricalStats[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Open-source AggroBias v1.0 config
  const [algoConfig, setAlgoConfig] = useState<BiasAlgoConfig>(() => loadBiasAlgoSettings());

  // Filters & Toolbar state
  const [selectedTopic, setSelectedTopic] = useState<TopicCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [multiSourceOnly, setMultiSourceOnly] = useState(false);
  const [highFactualityOnly, setHighFactualityOnly] = useState(false);
  const [hidePaywalled, setHidePaywalled] = useState(false);
  const [sortBy, setSortBy] = useState<'rank' | 'recent' | 'polarized' | 'blindspot' | 'objective'>('rank');

  // Dialogs state
  const [selectedClusterForModal, setSelectedClusterForModal] = useState<StoryCluster | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [myBiasDashboardCounterVal, setMyBiasDashboardCounterVal] = useState(0);
  const [meshStatus, setMeshStatus] = useState<P2PMeshStatus>(() => p2pVotes.getMeshStatus());

  useEffect(() => {
    const syncMesh = () => setMeshStatus(p2pVotes.getMeshStatus());
    syncMesh();
    return p2pVotes.subscribeGlobal(syncMesh);
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(prev => (prev === msg ? null : prev));
    }, 4500);
  };

  // Hash routing listener
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash || '#/';
      setCurrentRoute(hash);

      if (hash.startsWith('#/story/')) {
        const clusterId = hash.replace('#/story/', '');
        const found = clusters.find(c => c.id === clusterId);
        if (found) setSelectedClusterForModal(found);
      } else {
        setSelectedClusterForModal(null);
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [clusters]);

  // Initial Data Pipeline (Instant Snapshot + Background Live Fetch)
  useEffect(() => {
    let isMounted = true;

    async function initPipeline() {
      try {
        setLoading(true);
        const [regMap, snapshotResult] = await Promise.all([
          loadOutletRegistry(),
          loadSnapshotArticles(),
        ]);

        if (!isMounted) return;
        setRegistry(regMap);
        setAllArticles(snapshotResult.articles);
        setSourceStatuses([snapshotResult.status]);

        const initialAlgo = loadBiasAlgoSettings();
        const initialRes = await analyzeAndClusterAsync(snapshotResult.articles, regMap, initialAlgo);
        if (!isMounted) return;
        setClusters(initialRes.clusters);
        setOutletStats(initialRes.outletStats);
        setLoading(false);

        const hash = window.location.hash || '#/';
        if (hash.startsWith('#/story/')) {
          const clusterId = hash.replace('#/story/', '');
          const found = initialRes.clusters.find(c => c.id === clusterId);
          if (found) setSelectedClusterForModal(found);
        }

        // Concurrently fetch live articles from CORS-open sources
        const byok = loadByokConfig();
        const liveResult = await fetchLiveArticles({
          byok,
          onSourceUpdate: (st) => {
            if (!isMounted) return;
            setSourceStatuses(prev => {
              const existing = prev.filter(p => p.id !== st.id);
              return [...existing, st];
            });
          },
        });

        if (!isMounted) return;
        if (liveResult.articles.length > 0) {
          const seenUrls = new Set<string>();
          const merged: RawArticle[] = [];
          for (const art of [...liveResult.articles, ...snapshotResult.articles]) {
            const key = art.url.toLowerCase().replace(/\/$/, '');
            if (key && !seenUrls.has(key)) {
              seenUrls.add(key);
              merged.push(art);
            }
          }
          setAllArticles(merged);
          const updated = await analyzeAndClusterAsync(merged, regMap, initialAlgo);
          if (!isMounted) return;
          setClusters(updated.clusters);
          setOutletStats(updated.outletStats);
        }
      } catch (err) {
        console.error('Error in initPipeline:', err);
        if (isMounted) setLoading(false);
      }
    }

    initPipeline();
    return () => {
      isMounted = false;
    };
  }, []);

  // Re-run AggroBias clustering instantaneously when user adjusts mode or weights
  const handleAlgoConfigChange = async (next: BiasAlgoConfig) => {
    setAlgoConfig(next);
    saveBiasAlgoSettings(next);
    if (allArticles.length === 0) return;
    const updated = await analyzeAndClusterAsync(allArticles, registry, next);
    setClusters(updated.clusters);
    setOutletStats(updated.outletStats);
    if (selectedClusterForModal) {
      const match = updated.clusters.find(c => c.id === selectedClusterForModal.id);
      if (match) setSelectedClusterForModal(match);
    }
  };

  const handleQuickModeChange = (mode: BiasEngineMode) => {
    handleAlgoConfigChange({
      mode,
      weights: { ...DEFAULT_ALGO_WEIGHTS[mode] },
    });
    showToast(`Switched ${ALGO_VERSION} to ${mode === 'algo-only' ? 'Pure Open Algo (0% Prior)' : mode === 'outlet-only' ? 'Outlet Prior Only' : 'Hybrid Mode'}`);
  };

  const handleRefreshLive = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const byok = loadByokConfig();
      const liveResult = await fetchLiveArticles({
        forceRefresh: true,
        byok,
        onSourceUpdate: (st) => {
          setSourceStatuses(prev => {
            const existing = prev.filter(p => p.id !== st.id);
            return [...existing, st];
          });
        },
      });
      if (liveResult.articles.length > 0) {
        const seenUrls = new Set<string>();
        const merged: RawArticle[] = [];
        for (const art of [...liveResult.articles, ...allArticles]) {
          const key = art.url.toLowerCase().replace(/\/$/, '');
          if (key && !seenUrls.has(key)) {
            seenUrls.add(key);
            merged.push(art);
          }
        }
        setAllArticles(merged);
        const updated = await analyzeAndClusterAsync(merged, registry, algoConfig);
        setClusters(updated.clusters);
        setOutletStats(updated.outletStats);
        showToast(`Refreshed live feed: ${liveResult.articles.length} live articles merged.`);
      } else {
        showToast('No new live articles returned right now; keeping cached snapshot.');
      }
    } catch (err) {
      console.error(err);
      showToast('Failed to refresh live feeds. Check Sources & Settings for details.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleNavigate = (route: string) => {
    if (window.location.hash !== route) {
      recordSpaNavigation();
    }
    window.location.hash = route;
    setCurrentRoute(route);
  };

  const handleSelectStory = (cluster: StoryCluster) => {
    const nextHash = `#/story/${cluster.id}`;
    if (window.location.hash !== nextHash) {
      recordSpaNavigation();
    }
    setSelectedClusterForModal(cluster);
    window.location.hash = nextHash;
  };

  const handleCloseModal = () => {
    setSelectedClusterForModal(null);
    if (window.location.hash.startsWith('#/story/')) {
      window.location.hash = '#/';
    }
  };

  const handleReadArticle = (article: EnrichedArticle, clusterId: string) => {
    recordArticleRead(article, clusterId);
    setMyBiasDashboardCounterVal(c => c + 1);
  };

  const handlePurgeComplete = (report: PurgeReport) => {
    setCurrentRoute('#/');
    setSelectedClusterForModal(null);
    setSettingsOpen(false);
    setSearchQuery('');
    setSelectedTopic('all');
    setMultiSourceOnly(false);
    setHighFactualityOnly(false);
    setHidePaywalled(false);
    setSortBy('rank');
    const cleanAlgo = loadBiasAlgoSettings();
    setAlgoConfig(cleanAlgo);
    setMyBiasDashboardCounterVal(c => c + 1);

    // Refresh clean snapshot baseline in background so no live-merged state lingers
    void (async () => {
      try {
        const snap = await loadSnapshotArticles();
        setAllArticles(snap.articles);
        setSourceStatuses([snap.status]);
        if (Object.keys(registry).length > 0 && snap.articles.length > 0) {
          const updated = await analyzeAndClusterAsync(snap.articles, registry, cleanAlgo);
          setClusters(updated.clusters);
          setOutletStats(updated.outletStats);
        }
      } catch {}
    })();

    const parts = [
      `${report.votesRetracted} vote${report.votesRetracted === 1 ? '' : 's'}`,
      `${report.localStorageKeysCleared + report.sessionStorageKeysCleared} storage keys`,
      `${report.cookiesCleared} cookies`,
      `${report.indexedDbsDeleted} DBs`,
      `${report.cachesDeleted} caches`,
    ];
    if (report.historyEntriesRewound > 0) {
      parts.push(`${report.historyEntriesRewound} history steps`);
    }
    showToast(`Purged clean: ${parts.join(', ')} cleared.`);
  };

  // Filtering & Sorting clusters
  const filteredClusters = clusters.filter(cluster => {
    if (selectedTopic !== 'all' && cluster.category !== selectedTopic) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchHeadline = cluster.headline.toLowerCase().includes(q);
      const matchSummary = cluster.summary.toLowerCase().includes(q);
      const matchKeywords = cluster.keywords.some(kw => kw.toLowerCase().includes(q));
      const matchOutlet = cluster.articles.some(
        a =>
          (a.sourceName || '').toLowerCase().includes(q) ||
          (a.outlet?.name || '').toLowerCase().includes(q) ||
          (a.domain || '').toLowerCase().includes(q)
      );
      if (!matchHeadline && !matchSummary && !matchKeywords && !matchOutlet) return false;
    }
    if (multiSourceOnly && cluster.uniqueOutletCount < 2) {
      return false;
    }
    if (highFactualityOnly) {
      const highCount = (cluster.factualitySummary['very-high'] || 0) + (cluster.factualitySummary['high'] || 0);
      if (highCount === 0) return false;
    }
    if (hidePaywalled) {
      const hasFree = cluster.articles.some(a => !a.outlet?.paywall);
      if (!hasFree) return false;
    }
    return true;
  });

  const sortedClusters = [...filteredClusters].sort((a, b) => {
    if (sortBy === 'recent') {
      return new Date(b.latestPublishedAt).getTime() - new Date(a.latestPublishedAt).getTime();
    }
    if (sortBy === 'polarized') {
      const polA = Math.abs(a.bias.leftGroupPct - a.bias.rightGroupPct);
      const polB = Math.abs(b.bias.leftGroupPct - b.bias.rightGroupPct);
      return polB - polA;
    }
    if (sortBy === 'blindspot') {
      const strA = a.blindspot?.strength || 0;
      const strB = b.blindspot?.strength || 0;
      return strB - strA;
    }
    if (sortBy === 'objective') {
      const objA = a.analysisSummary?.avgObjectivity ?? 50;
      const objB = b.analysisSummary?.avgObjectivity ?? 50;
      return objB - objA;
    }
    return b.rankScore - a.rankScore;
  });

  const totalArticleCount = allArticles.length;
  const uniqueOutletCount = outletStats.length;

  const p2pLabel =
    meshStatus.transport === 'webrtc+tab'
      ? `Anon P2P: ${meshStatus.connectedPeers} peer${meshStatus.connectedPeers === 1 ? '' : 's'} · ${meshStatus.totalAnonVotesTracked} votes`
      : meshStatus.transport === 'tab-only'
        ? `Anon P2P: Tab sync · ${meshStatus.totalAnonVotesTracked} votes`
        : 'Anon P2P: Local';

  return (
    <div className="app-container">
      <Header
        currentRoute={currentRoute}
        onNavigate={handleNavigate}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenSettings={() => setSettingsOpen(true)}
        onPurgeComplete={handlePurgeComplete}
        myBiasTrigger={myBiasDashboardCounterVal}
        clusters={clusters}
      />

      <NewsAudioBar
        clusters={sortedClusters.length > 0 ? sortedClusters : clusters}
        onSelectStoryById={(clusterId) => {
          const found = clusters.find(c => c.id === clusterId);
          if (found) handleSelectStory(found);
        }}
      />

      {/* Status Bar */}
      <div className="status-bar">
        <span className="tabular-nums">
          {totalArticleCount} articles · {uniqueOutletCount} unique outlets · {clusters.length} clusters
        </span>
        <div className="status-bar-right">
          <span className="p2p-status-chip tabular-nums">{p2pLabel}</span>
          <span className="meta-chip">{ALGO_VERSION}: {algoConfig.mode}</span>
          <button
            className="btn"
            style={{ padding: '0.15rem 0.55rem', fontSize: '0.75rem' }}
            onClick={handleRefreshLive}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing...' : 'Refresh Feed'}
          </button>
        </div>
      </div>

      {toastMessage && (
        <div className="status-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}

      {/* Main View Router */}
      {currentRoute === '#/blindspot' ? (
        <BlindspotFeed clusters={clusters} onSelectStory={handleSelectStory} />
      ) : currentRoute === '#/algorithm' ? (
        <BiasAlgoLab
          config={algoConfig}
          onConfigChange={handleAlgoConfigChange}
          outletStats={outletStats}
        />
      ) : currentRoute === '#/my-bias' ? (
        <MyBiasDashboard
          onRefreshTrigger={myBiasDashboardCounterVal}
          onPurgeComplete={handlePurgeComplete}
        />
      ) : (
        <>
          <h1 className="visually-hidden">AggroNews Top Stories</h1>
          {/* Filters & Toolbar */}
          <div className="filters-bar">
            <div className="topic-pills">
              {(['all', 'world', 'us', 'politics', 'business', 'technology', 'science', 'health'] as const).map((topic) => (
                <button
                  key={topic}
                  className={`topic-pill ${selectedTopic === topic ? 'active' : ''}`}
                  onClick={() => startTransition(() => setSelectedTopic(topic))}
                >
                  {topic.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="toolbar-controls">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={multiSourceOnly}
                  onChange={(e) => setMultiSourceOnly(e.target.checked)}
                />
                Multi-Source (2+)
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={highFactualityOnly}
                  onChange={(e) => setHighFactualityOnly(e.target.checked)}
                />
                High Factuality
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={hidePaywalled}
                  onChange={(e) => setHidePaywalled(e.target.checked)}
                />
                Hide Paywalled
              </label>

              <select
                className="select-control"
                value={algoConfig.mode}
                onChange={(e) => handleQuickModeChange(e.target.value as BiasEngineMode)}
                aria-label="Bias analysis mode"
                title="Switch AggroBias v1.0 scoring mode"
              >
                <option value="hybrid">Algo: Hybrid</option>
                <option value="algo-only">Algo: Open Text Only</option>
                <option value="outlet-only">Algo: Outlet Prior Only</option>
              </select>

              <select
                className="select-control"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                aria-label="Sort stories by"
              >
                <option value="rank">Top Coverage</option>
                <option value="recent">Most Recent</option>
                <option value="objective">Most Objective</option>
                <option value="polarized">Most Polarized</option>
                <option value="blindspot">Biggest Blindspots</option>
              </select>
            </div>
          </div>

          {/* Stories Content */}
          {loading ? (
            <div className="empty-state">
              <div className="spinner" />
              <span>Clustering multi-perspective news stories...</span>
            </div>
          ) : sortedClusters.length === 0 ? (
            <div className="empty-state">
              <span>No news stories match your current filters or search query.</span>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setSelectedTopic('all');
                  setSearchQuery('');
                  setMultiSourceOnly(false);
                  setHighFactualityOnly(false);
                  setHidePaywalled(false);
                }}
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="stories-grid">
              {sortedClusters.map((cluster, index) => (
                <div key={cluster.id} className={index === 0 && selectedTopic === 'all' && !searchQuery ? 'hero-slot' : ''}>
                  <StoryCard
                    cluster={cluster}
                    variant={index === 0 && selectedTopic === 'all' && !searchQuery ? 'hero' : 'standard'}
                    onSelectStory={handleSelectStory}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Compare Dialog */}
      <StoryCompareDialog
        cluster={selectedClusterForModal}
        onClose={handleCloseModal}
        onReadArticle={handleReadArticle}
      />

      {/* Settings Dialog */}
      <SettingsDialog
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sourceStatuses={sourceStatuses}
        onRefreshLive={handleRefreshLive}
      />
    </div>
  );
}
