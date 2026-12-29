import { useDeferredValue, useEffect, useMemo, useState, useTransition } from 'react';
import {
  BiasAlgoConfig,
  BiasEngineMode,
  EnrichedArticle,
  FactualityFilterMode,
  MultiSourceMode,
  OutletEmpiricalStats,
  OutletInfo,
  P2PMeshStatus,
  PaywallFilterMode,
  PurgeReport,
  RawArticle,
  SourceStatus,
  StoryCluster,
  StorySortMode,
  TopicCategory,
} from './types';
import { loadOutletRegistry, mergeRegistryWithOverrides } from './services/outletRegistry';
import { loadSnapshotArticles, fetchLiveArticles, loadByokConfig } from './services/newsFetcher';
import { buildCustomOutletOverrides, loadCustomFeeds } from './services/customFeeds';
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
import {
  computeFilterMatchCounts,
  projectClusters,
} from './lib/clusterProjection';
import {
  buildClusterSearchIndex,
  searchAndRankClusters,
} from './lib/storySearch';

import { Header } from './components/Header';
import { NewsAudioBar } from './components/NewsAudioBar';
import { StoryCard } from './components/StoryCard';
import { BlindspotFeed } from './components/BlindspotFeed';
import { BiasAlgoLab } from './components/BiasAlgoLab';
import { StoryCompareDialog } from './components/StoryCompareDialog';
import { MyBiasDashboard } from './components/MyBiasDashboard';
import { SettingsDialog, SettingsTabId } from './components/SettingsDialog';

export function App() {
  const [currentRoute, setCurrentRoute] = useState<string>(window.location.hash || '#/');
  const [baseRegistry, setBaseRegistry] = useState<Record<string, OutletInfo>>({});
  const [customFeedsRevision, setCustomFeedsRevision] = useState(0);
  const [allArticles, setAllArticles] = useState<RawArticle[]>([]);
  const [clusters, setClusters] = useState<StoryCluster[]>([]);
  const [outletStats, setOutletStats] = useState<OutletEmpiricalStats[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const registry = useMemo(() => {
    const overrides = buildCustomOutletOverrides(loadCustomFeeds());
    return mergeRegistryWithOverrides(baseRegistry, overrides);
    // customFeedsRevision intentionally triggers reload from localStorage
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseRegistry, customFeedsRevision]);

  // Open-source AggroBias v1.0 config
  const [algoConfig, setAlgoConfig] = useState<BiasAlgoConfig>(() => loadBiasAlgoSettings());

  // Precision Filters & Search Toolbar state
  const [selectedTopic, setSelectedTopic] = useState<TopicCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [multiSourceMode, setMultiSourceMode] = useState<MultiSourceMode>('any');
  const [factualityMode, setFactualityMode] = useState<FactualityFilterMode>('any');
  const [paywallMode, setPaywallMode] = useState<PaywallFilterMode>('show-all');
  const [sortBy, setSortBy] = useState<StorySortMode>('rank');

  // Dialogs state
  const [selectedClusterForModal, setSelectedClusterForModal] = useState<StoryCluster | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('sources');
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

  // Article-level filter projection (dynamic headline/summary/bias re-scoring)
  const projectedForTop = useMemo(
    () =>
      projectClusters(clusters, {
        topic: selectedTopic,
        multiSourceMode,
        factualityMode,
        paywallMode,
        independentOnly: true,
      }),
    [clusters, selectedTopic, multiSourceMode, factualityMode, paywallMode]
  );

  const projectedForBlindspot = useMemo(
    () =>
      projectClusters(clusters, {
        topic: 'all',
        multiSourceMode,
        factualityMode,
        paywallMode,
        independentOnly: true,
      }),
    [clusters, multiSourceMode, factualityMode, paywallMode]
  );

  const filterMatchCounts = useMemo(
    () =>
      computeFilterMatchCounts(clusters, {
        topic: selectedTopic,
        multiSourceMode,
        factualityMode,
        paywallMode,
        independentOnly: true,
      }),
    [clusters, selectedTopic, multiSourceMode, factualityMode, paywallMode]
  );

  const topSearchIndex = useMemo(
    () => buildClusterSearchIndex(projectedForTop),
    [projectedForTop]
  );

  const searchOutcome = useMemo(
    () => searchAndRankClusters(projectedForTop, deferredSearchQuery, topSearchIndex),
    [projectedForTop, deferredSearchQuery, topSearchIndex]
  );

  const blindspotSearchOutcome = useMemo(
    () => searchAndRankClusters(projectedForBlindspot, deferredSearchQuery),
    [projectedForBlindspot, deferredSearchQuery]
  );

  // When active filters yield 0 search hits, check global unfiltered count for recovery CTA
  const unfilteredSearchMatches = useMemo(() => {
    if (!deferredSearchQuery.trim() || searchOutcome.results.length > 0) return 0;
    return searchAndRankClusters(clusters, deferredSearchQuery).results.length;
  }, [clusters, deferredSearchQuery, searchOutcome.results.length]);

  const activeQueryTrimmed = deferredSearchQuery.trim();
  const hasActiveFilters =
    selectedTopic !== 'all' ||
    multiSourceMode !== 'any' ||
    factualityMode !== 'any' ||
    paywallMode !== 'show-all';

  const sortedClusters = useMemo(() => {
    const list = [...searchOutcome.results];
    if (sortBy === 'relevance' && activeQueryTrimmed) {
      return list; // Already sorted by relevance score descending
    }
    return list.sort((a, b) => {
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
  }, [searchOutcome.results, sortBy, activeQueryTrimmed]);

  // Keep open story modal aligned with filtered/projected clusters so filtered articles vanish cleanly
  const modalCluster = useMemo(() => {
    if (!selectedClusterForModal) return null;
    return (
      projectedForTop.find(c => c.id === selectedClusterForModal.id) ||
      projectedForBlindspot.find(c => c.id === selectedClusterForModal.id) ||
      selectedClusterForModal
    );
  }, [selectedClusterForModal, projectedForTop, projectedForBlindspot]);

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
        setBaseRegistry(regMap);
        const initialMergedReg = mergeRegistryWithOverrides(
          regMap,
          buildCustomOutletOverrides(loadCustomFeeds())
        );
        setAllArticles(snapshotResult.articles);
        setSourceStatuses([snapshotResult.status]);

        const initialAlgo = loadBiasAlgoSettings();
        const initialRes = await analyzeAndClusterAsync(
          snapshotResult.articles,
          initialMergedReg,
          initialAlgo
        );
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

        // Concurrently fetch live articles from CORS-open sources + custom RSS feeds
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
          const refreshedMergedReg = mergeRegistryWithOverrides(
            regMap,
            buildCustomOutletOverrides(loadCustomFeeds())
          );
          const updated = await analyzeAndClusterAsync(merged, refreshedMergedReg, initialAlgo);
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

  const handleSearchChange = (nextQuery: string) => {
    const wasEmpty = !searchQuery.trim();
    const isNowEmpty = !nextQuery.trim();
    setSearchQuery(nextQuery);
    if (wasEmpty && !isNowEmpty) {
      setSortBy('relevance');
    } else if (!wasEmpty && isNowEmpty && sortBy === 'relevance') {
      setSortBy('rank');
    }
    if (
      !isNowEmpty &&
      (currentRoute === '#/algorithm' || currentRoute === '#/my-bias')
    ) {
      handleNavigate('#/');
    }
  };

  const handleSearchSubmit = () => {
    if (
      searchQuery.trim() &&
      currentRoute !== '#/' &&
      currentRoute !== '#/blindspot'
    ) {
      handleNavigate('#/');
    }
  };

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
      const customFeeds = loadCustomFeeds();
      const enabledCustomIds = new Set(
        customFeeds.filter(f => f.enabled).map(f => `custom:${f.id}`)
      );
      const mergedReg = mergeRegistryWithOverrides(
        baseRegistry,
        buildCustomOutletOverrides(customFeeds)
      );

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
      const baseExisting = allArticles.filter(
        a => !a.feedSource.startsWith('custom:') || enabledCustomIds.has(a.feedSource)
      );
      if (liveResult.articles.length > 0) {
        const seenUrls = new Set<string>();
        const merged: RawArticle[] = [];
        for (const art of [...liveResult.articles, ...baseExisting]) {
          const key = art.url.toLowerCase().replace(/\/$/, '');
          if (key && !seenUrls.has(key)) {
            seenUrls.add(key);
            merged.push(art);
          }
        }
        setAllArticles(merged);
        const updated = await analyzeAndClusterAsync(merged, mergedReg, algoConfig);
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

  const handleCustomFeedsChanged = () => {
    setCustomFeedsRevision(r => r + 1);
    const customFeeds = loadCustomFeeds();
    const enabledIds = new Set(customFeeds.filter(f => f.enabled).map(f => `custom:${f.id}`));
    const mergedReg = mergeRegistryWithOverrides(
      baseRegistry,
      buildCustomOutletOverrides(customFeeds)
    );
    const kept = allArticles.filter(
      a => !a.feedSource.startsWith('custom:') || enabledIds.has(a.feedSource)
    );
    setAllArticles(kept);
    void analyzeAndClusterAsync(kept, mergedReg, algoConfig).then(updated => {
      setClusters(updated.clusters);
      setOutletStats(updated.outletStats);
    });
    if (customFeeds.some(f => f.enabled && !f.lastFetchedAt)) {
      void handleRefreshLive();
    }
  };

  const openSettings = (tab: SettingsTabId = 'sources') => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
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

  const handleResetFilters = () => {
    setSelectedTopic('all');
    setSearchQuery('');
    setMultiSourceMode('any');
    setFactualityMode('any');
    setPaywallMode('show-all');
    setSortBy('rank');
  };

  const handlePurgeComplete = (report: PurgeReport) => {
    setCurrentRoute('#/');
    setSelectedClusterForModal(null);
    setSettingsOpen(false);
    setCustomFeedsRevision(r => r + 1);
    handleResetFilters();
    const cleanAlgo = loadBiasAlgoSettings();
    setAlgoConfig(cleanAlgo);
    setMyBiasDashboardCounterVal(c => c + 1);

    // Refresh clean snapshot baseline in background so no live-merged or custom RSS state lingers
    void (async () => {
      try {
        const snap = await loadSnapshotArticles();
        setAllArticles(snap.articles);
        setSourceStatuses([snap.status]);
        if (Object.keys(baseRegistry).length > 0 && snap.articles.length > 0) {
          const updated = await analyzeAndClusterAsync(snap.articles, baseRegistry, cleanAlgo);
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

  const totalArticleCount = allArticles.length;
  const uniqueOutletCount = outletStats.length;

  const p2pLabel =
    meshStatus.connectedRelays || meshStatus.connectedPeers
      ? `PQ-P2P (ML-DSA-65): ${meshStatus.connectedRelays ?? 0}/${meshStatus.totalRelays ?? 0} relays · ${meshStatus.connectedPeers} peer${meshStatus.connectedPeers === 1 ? '' : 's'} · ${meshStatus.pqVerifiedVotes ?? meshStatus.totalAnonVotesTracked} votes`
      : meshStatus.transport === 'tab-only'
        ? `PQ-P2P (ML-DSA-65): Tab sync · ${meshStatus.totalAnonVotesTracked} votes`
        : 'PQ-P2P (ML-DSA-65): Vault Local';

  return (
    <div className="app-container">
      <Header
        currentRoute={currentRoute}
        onNavigate={handleNavigate}
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        onSearchSubmit={handleSearchSubmit}
        searchMatchCount={
          activeQueryTrimmed
            ? currentRoute === '#/blindspot'
              ? blindspotSearchOutcome.results.filter(c => c.blindspot !== null).length
              : sortedClusters.length
            : undefined
        }
        onOpenSettings={() => openSettings('sources')}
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
          <button
            type="button"
            className="p2p-status-chip p2p-status-btn tabular-nums"
            onClick={() => openSettings('pq-p2p')}
            title="Inspect Post-Quantum P2P mesh & Nostr relays"
          >
            {p2pLabel}
          </button>
          <span className="meta-chip">{ALGO_VERSION}: {algoConfig.mode}</span>
          <button
            type="button"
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
        <BlindspotFeed
          clusters={blindspotSearchOutcome.results}
          highlightTerms={blindspotSearchOutcome.highlightTerms}
          searchQuery={deferredSearchQuery}
          onSelectStory={handleSelectStory}
        />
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
                  type="button"
                  className={`topic-pill ${selectedTopic === topic ? 'active' : ''}`}
                  onClick={() => startTransition(() => setSelectedTopic(topic))}
                >
                  {topic.toUpperCase()}
                </button>
              ))}
              <button
                type="button"
                id="open-custom-rss-btn"
                className="topic-pill topic-pill-rss"
                onClick={() => openSettings('custom-rss')}
              >
                + Custom RSS
              </button>
            </div>

            <div className="toolbar-controls">
              <div className="filter-select-group">
                <label htmlFor="filter-multi-source" className="visually-hidden">Multi-source filter</label>
                <select
                  id="filter-multi-source"
                  name="filter-multi-source"
                  className="select-control"
                  value={multiSourceMode}
                  onChange={(e) => setMultiSourceMode(e.target.value as MultiSourceMode)}
                  title="Filter by surviving independent outlets after paywall & factuality pruning"
                >
                  <option value="any">Sources: Any</option>
                  <option value="2+">2+ Sources ({filterMatchCounts.twoPlus})</option>
                  <option value="3+">3+ Sources ({filterMatchCounts.threePlus})</option>
                  <option value="cross-spectrum">Cross-Spectrum ({filterMatchCounts.crossSpectrum})</option>
                </select>

                <label htmlFor="filter-factuality" className="visually-hidden">Factuality filter</label>
                <select
                  id="filter-factuality"
                  name="filter-factuality"
                  className="select-control"
                  value={factualityMode}
                  onChange={(e) => setFactualityMode(e.target.value as FactualityFilterMode)}
                  title="Strip lower-factuality articles before re-scoring story cluster"
                >
                  <option value="any">Factuality: Any</option>
                  <option value="high-only">High+ ({filterMatchCounts.highFactuality})</option>
                  <option value="very-high-only">Very High ({filterMatchCounts.veryHighFactuality})</option>
                </select>

                <label htmlFor="filter-paywall" className="visually-hidden">Paywall filter</label>
                <select
                  id="filter-paywall"
                  name="filter-paywall"
                  className="select-control"
                  value={paywallMode}
                  onChange={(e) => setPaywallMode(e.target.value as PaywallFilterMode)}
                  title="Strip paywalled or metered articles and re-pick headline/summary"
                >
                  <option value="show-all">Access: All</option>
                  <option value="hide-hard">Hide Hard Paywalls ({filterMatchCounts.hideHardPaywalls})</option>
                  <option value="hide-all">Free Only ({filterMatchCounts.freeOnly})</option>
                </select>
              </div>

              <label htmlFor="algo-mode-select" className="visually-hidden">Bias analysis mode</label>
              <select
                id="algo-mode-select"
                name="algo-mode-select"
                className="select-control"
                value={algoConfig.mode}
                onChange={(e) => handleQuickModeChange(e.target.value as BiasEngineMode)}
                title="Switch AggroBias v1.0 scoring mode"
              >
                <option value="hybrid">Algo: Hybrid</option>
                <option value="algo-only">Algo: Open Text Only</option>
                <option value="outlet-only">Algo: Outlet Prior Only</option>
              </select>

              <label htmlFor="sort-stories-select" className="visually-hidden">Sort stories by</label>
              <select
                id="sort-stories-select"
                name="sort-stories-select"
                className="select-control"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as StorySortMode)}
              >
                {activeQueryTrimmed && <option value="relevance">Best Match</option>}
                <option value="rank">Top Coverage</option>
                <option value="recent">Most Recent</option>
                <option value="objective">Most Objective</option>
                <option value="polarized">Most Polarized</option>
                <option value="blindspot">Biggest Blindspots</option>
              </select>
            </div>
          </div>

          {/* Search & Active Filter Status Bar */}
          {(activeQueryTrimmed || hasActiveFilters) && (
            <div className="search-status-bar">
              <div className="search-status-summary tabular-nums">
                <span>
                  Showing <strong>{sortedClusters.length}</strong>{' '}
                  {sortedClusters.length === 1 ? 'story' : 'stories'}
                  {activeQueryTrimmed ? ` for “${activeQueryTrimmed}”` : ''}
                </span>
                {searchOutcome.didFuzzyFallback && (
                  <span className="meta-chip search-fuzzy-chip">
                    Fuzzy match (typo fallback)
                  </span>
                )}
                {multiSourceMode !== 'any' && (
                  <span className="meta-chip">Sources: {multiSourceMode}</span>
                )}
                {factualityMode !== 'any' && (
                  <span className="meta-chip">Factuality: {factualityMode}</span>
                )}
                {paywallMode !== 'show-all' && (
                  <span className="meta-chip">
                    {paywallMode === 'hide-all' ? 'Free Only' : 'No Hard Paywalls'}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn"
                style={{ padding: '0.18rem 0.6rem', fontSize: '0.74rem' }}
                onClick={handleResetFilters}
              >
                Clear All
              </button>
            </div>
          )}

          {/* Stories Content */}
          {loading ? (
            <div className="empty-state">
              <div className="spinner" />
              <span>Clustering multi-perspective news stories...</span>
            </div>
          ) : sortedClusters.length === 0 ? (
            <div className="empty-state">
              <span>No news stories match your current filters or search query.</span>
              <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                {unfilteredSearchMatches > 0 && (
                  <button
                    type="button"
                    id="search-recover-btn"
                    className="btn btn-primary"
                    onClick={() => {
                      setSelectedTopic('all');
                      setMultiSourceMode('any');
                      setFactualityMode('any');
                      setPaywallMode('show-all');
                    }}
                  >
                    Show {unfilteredSearchMatches} match{unfilteredSearchMatches === 1 ? '' : 'es'} across all topics &amp; filters
                  </button>
                )}
                <button
                  type="button"
                  className={unfilteredSearchMatches > 0 ? 'btn' : 'btn btn-primary'}
                  onClick={handleResetFilters}
                >
                  Reset Filters
                </button>
              </div>
            </div>
          ) : (
            <div className="stories-grid">
              {sortedClusters.map((cluster, index) => (
                <div key={cluster.id} className={index === 0 && selectedTopic === 'all' && !activeQueryTrimmed ? 'hero-slot' : ''}>
                  <StoryCard
                    cluster={cluster}
                    variant={index === 0 && selectedTopic === 'all' && !activeQueryTrimmed ? 'hero' : 'standard'}
                    highlightTerms={searchOutcome.highlightTerms}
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
        cluster={modalCluster}
        onClose={handleCloseModal}
        onReadArticle={handleReadArticle}
      />

      {/* Settings Dialog */}
      <SettingsDialog
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sourceStatuses={sourceStatuses}
        onRefreshLive={handleRefreshLive}
        initialTab={settingsInitialTab}
        onCustomFeedsChanged={handleCustomFeedsChanged}
        meshStatus={meshStatus}
      />
    </div>
  );
}
