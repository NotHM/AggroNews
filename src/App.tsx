import React, { useEffect, useState, useTransition } from 'react';
import { StoryCluster, RawArticle, OutletInfo, SourceStatus, EnrichedArticle, TopicCategory } from './types';
import { loadOutletRegistry } from './services/outletRegistry';
import { loadSnapshotArticles, fetchLiveArticles, loadByokConfig } from './services/newsFetcher';
import { clusterArticlesAsync } from './workers/clusterClient';
import { recordArticleRead } from './lib/readingHistory';

import { Header } from './components/Header';
import { StoryCard } from './components/StoryCard';
import { BlindspotFeed } from './components/BlindspotFeed';
import { StoryCompareDialog } from './components/StoryCompareDialog';
import { MyBiasDashboard } from './components/MyBiasDashboard';
import { SettingsDialog } from './components/SettingsDialog';

export function App() {
  const [currentRoute, setCurrentRoute] = useState<string>(window.location.hash || '#/');
  const [registry, setRegistry] = useState<Record<string, OutletInfo>>({});
  const [allArticles, setAllArticles] = useState<RawArticle[]>([]);
  const [clusters, setClusters] = useState<StoryCluster[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();

  // Filters & Toolbar state
  const [selectedTopic, setSelectedTopic] = useState<TopicCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [multiSourceOnly, setMultiSourceOnly] = useState(false);
  const [highFactualityOnly, setHighFactualityOnly] = useState(false);
  const [hidePaywalled, setHidePaywalled] = useState(false);
  const [sortBy, setSortBy] = useState<'rank' | 'recent' | 'polarized' | 'blindspot'>('rank');

  // Dialogs state
  const [selectedClusterForModal, setSelectedClusterForModal] = useState<StoryCluster | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [myBiasRefreshCounter, setMyBiasRefreshCounter] = useState(0);

  // Hash routing listener
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash || '#/';
      setCurrentRoute(hash);

      // Check if route is #/story/:id
      if (hash.startsWith('#/story/')) {
        const clusterId = hash.replace('#/story/', '');
        const found = clusters.find(c => c.id === clusterId);
        if (found) {
          setSelectedClusterForModal(found);
        }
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
        // 1. Parallel load registry + snapshot
        const [regMap, snapshotResult] = await Promise.all([
          loadOutletRegistry(),
          loadSnapshotArticles(),
        ]);

        if (!isMounted) return;
        setRegistry(regMap);
        setAllArticles(snapshotResult.articles);
        setSourceStatuses([snapshotResult.status]);

        // 2. Cluster snapshot immediately for instant <200ms render
        const initialClusters = await clusterArticlesAsync(snapshotResult.articles, regMap);
        if (!isMounted) return;
        setClusters(initialClusters);
        setLoading(false);

        // Check if route is #/story/:id initially
        const hash = window.location.hash || '#/';
        if (hash.startsWith('#/story/')) {
          const clusterId = hash.replace('#/story/', '');
          const found = initialClusters.find(c => c.id === clusterId);
          if (found) setSelectedClusterForModal(found);
        }

        // 3. Concurrently fetch live articles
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
          // Merge and deduplicate
          const seenUrls = new Set<string>();
          const merged: RawArticle[] = [];
          for (const art of [...liveResult.articles, ...snapshotResult.articles]) {
            if (art.url && !seenUrls.has(art.url)) {
              seenUrls.add(art.url);
              merged.push(art);
            }
          }
          setAllArticles(merged);
          const updatedClusters = await clusterArticlesAsync(merged, regMap);
          if (!isMounted) return;
          setClusters(updatedClusters);
        }
      } catch (err) {
        console.error('Error in initPipeline:', err);
        if (isMounted) setLoading(false);
      }
    }

    initPipeline();
    return () => { isMounted = false; };
  }, []);

  const handleRefreshLive = async () => {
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
          if (art.url && !seenUrls.has(art.url)) {
            seenUrls.add(art.url);
            merged.push(art);
          }
        }
        setAllArticles(merged);
        const updatedClusters = await clusterArticlesAsync(merged, registry);
        setClusters(updatedClusters);
        alert(`Refreshed live! Loaded ${liveResult.articles.length} articles.`);
      }
    } catch (err) {
      console.error(err);
      alert('Failed to refresh live articles.');
    }
  };

  const handleNavigate = (route: string) => {
    window.location.hash = route;
    setCurrentRoute(route);
  };

  const handleSelectStory = (cluster: StoryCluster) => {
    setSelectedClusterForModal(cluster);
    window.location.hash = `#/story/${cluster.id}`;
  };

  const handleCloseModal = () => {
    setSelectedClusterForModal(null);
    if (window.location.hash.startsWith('#/story/')) {
      window.location.hash = '#/';
    }
  };

  const handleReadArticle = (article: EnrichedArticle, clusterId: string) => {
    recordArticleRead(article, clusterId);
    setMyBiasDashboardCounter();
  };

  const setMyBiasDashboardCounter = () => {
    setMyBiasDashboardCounterVal(c => c + 1);
  };
  const [myBiasDashboardCounterVal, setMyBiasDashboardCounterVal] = useState(0);

  // Filtering & Sorting clusters
  const filteredClusters = clusters.filter(cluster => {
    // Topic filter
    if (selectedTopic !== 'all' && cluster.category !== selectedTopic) {
      return false;
    }
    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchHeadline = cluster.headline.toLowerCase().includes(q);
      const matchSummary = cluster.summary.toLowerCase().includes(q);
      const matchKeywords = cluster.keywords.some(kw => kw.toLowerCase().includes(q));
      const matchOutlet = cluster.articles.some(a => (a.sourceName || '').toLowerCase().includes(q) || (a.outlet?.name || '').toLowerCase().includes(q));
      if (!matchHeadline && !matchSummary && !matchKeywords && !matchOutlet) return false;
    }
    // Multi-source (2+)
    if (multiSourceOnly && cluster.uniqueOutletCount < 2) {
      return false;
    }
    // High Factuality
    if (highFactualityOnly) {
      const highCount = (cluster.factualitySummary['very-high'] || 0) + (cluster.factualitySummary['high'] || 0);
      if (highCount === 0) return false;
    }
    // Hide Paywalled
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
    // Default rankScore
    return b.rankScore - a.rankScore;
  });

  const totalArticleCount = allArticles.length;
  const activeSourcesCount = sourceStatuses.reduce((acc, s) => acc + s.count, 0) || totalArticleCount;

  return (
    <div className="app-container">
      <Header
        currentRoute={currentRoute}
        onNavigate={handleNavigate}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenSettings={() => setSettingsOpen(true)}
        clusters={clusters}
      />

      {/* Status Bar */}
      <div className="status-bar">
        <span>Aggregating {totalArticleCount} articles across {clusters.length} story clusters</span>
        <span>Sources: {activeSourcesCount} active · Zero backend tracking</span>
        <button className="btn" style={{ padding: '0.15rem 0.5rem', fontSize: '0.75rem' }} onClick={handleRefreshLive}>
          Refresh Feed
        </button>
      </div>

      {/* Main View Router */}
      {currentRoute === '#/blindspot' ? (
        <BlindspotFeed clusters={clusters} onSelectStory={handleSelectStory} />
      ) : currentRoute === '#/my-bias' ? (
        <MyBiasDashboard onRefreshTrigger={myBiasDashboardCounterVal} />
      ) : (
        <>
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
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                aria-label="Sort stories by"
              >
                <option value="rank">Top Coverage</option>
                <option value="recent">Most Recent</option>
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
              <button className="btn btn-primary" onClick={() => { setSelectedTopic('all'); setSearchQuery(''); setMultiSourceOnly(false); }}>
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
