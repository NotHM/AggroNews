import React, { useEffect, useRef, useState } from 'react';
import {
  ArticleCategory,
  BiasRating,
  ByokConfig,
  CustomRssFeed,
  FactualityRating,
  OutletInfo,
  P2PMeshStatus,
  P2PRelayConfig,
  SourceStatus,
} from '../types';
import { loadByokConfig, saveByokConfig, clearFeedCache } from '../services/newsFetcher';
import { loadOutletRegistry, mergeRegistryWithOverrides } from '../services/outletRegistry';
import {
  addOrUpdateCustomFeed,
  buildCustomOutletOverrides,
  fetchCustomFeed,
  generateOpmlXml,
  loadCustomFeeds,
  parseOpmlXml,
  removeCustomFeed,
  saveCustomFeeds,
  validateCustomFeedUrl,
} from '../services/customFeeds';
import {
  DEFAULT_NOSTR_RELAYS,
  loadRelayConfig,
} from '../services/nostrRelayPool';
import { DEFAULT_ROOM_KEY, PQ_CIPHER_SUITE } from '../lib/pqCrypto';
import { p2pVotes } from '../services/p2pVotes';

export type SettingsTabId =
  | 'sources'
  | 'custom-rss'
  | 'pq-p2p'
  | 'directory'
  | 'byok'
  | 'appearance';

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  sourceStatuses: SourceStatus[];
  onRefreshLive: () => void;
  initialTab?: SettingsTabId;
  onCustomFeedsChanged?: () => void;
  meshStatus?: P2PMeshStatus;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  isOpen,
  onClose,
  sourceStatuses,
  onRefreshLive,
  initialTab = 'sources',
  onCustomFeedsChanged,
  meshStatus,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

  // Appearance state
  const [themeMode, setThemeMode] = useState<'system' | 'light' | 'dark'>(() => {
    try {
      const stored = localStorage.getItem('color-scheme');
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {}
    return 'system';
  });
  const [systemIsDark, setSystemIsDark] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : false
  );

  // BYOK state
  const [byok, setByok] = useState<ByokConfig>(loadByokConfig());
  const [savedByokMsg, setSavedByokMsg] = useState(false);
  const [cacheClearedMsg, setCacheClearedMsg] = useState(false);

  // Directory state
  const [outlets, setOutlets] = useState<Record<string, OutletInfo>>({});
  const [directorySearch, setDirectorySearch] = useState('');
  const [biasFilter, setBiasFilter] = useState<string>('all');

  // Custom RSS state
  const [customFeeds, setCustomFeeds] = useState<CustomRssFeed[]>(() => loadCustomFeeds());
  const [rssUrl, setRssUrl] = useState('');
  const [rssTitle, setRssTitle] = useState('');
  const [rssCategory, setRssCategory] = useState<ArticleCategory | 'auto'>('auto');
  const [rssBias, setRssBias] = useState<BiasRating | ''>('');
  const [rssFactuality, setRssFactuality] = useState<FactualityRating | ''>('');
  const [rssPaywallMode, setRssPaywallMode] = useState<'auto' | 'free' | 'paywall'>('auto');
  const [rssDirectOnly, setRssDirectOnly] = useState(false);
  const [rssTesting, setRssTesting] = useState(false);
  const [rssError, setRssError] = useState<string | null>(null);
  const [rssPreview, setRssPreview] = useState<{
    detectedTitle: string;
    format: string;
    transport: string;
    sampleTitles: string[];
    count: number;
  } | null>(null);
  const [opmlNotice, setOpmlNotice] = useState<string | null>(null);

  // Post-Quantum P2P Relay state
  const [relayCfg, setRelayCfg] = useState<P2PRelayConfig>(() => loadRelayConfig());
  const [relayUrlsText, setRelayUrlsText] = useState(() => loadRelayConfig().relays.join('\n'));
  const [relaySavedMsg, setRelaySavedMsg] = useState<string | null>(null);

  const reloadMergedDirectory = async (feedsList?: CustomRssFeed[]) => {
    const base = await loadOutletRegistry();
    const overrides = buildCustomOutletOverrides(feedsList ?? loadCustomFeeds());
    setOutlets(mergeRegistryWithOverrides(base, overrides));
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      setActiveTab(initialTab);
      const currentFeeds = loadCustomFeeds();
      setCustomFeeds(currentFeeds);
      const currentRelay = loadRelayConfig();
      setRelayCfg(currentRelay);
      setRelayUrlsText(currentRelay.relays.join('\n'));
      void reloadMergedDirectory(currentFeeds);
      if (!dialog.open) dialog.showModal();
    } else {
      if (dialog.open) dialog.close();
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    void reloadMergedDirectory();
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemIsDark(e.matches);
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const val = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system';
        setThemeMode(val);
        const metaTag = document.querySelector('meta[name="color-scheme"]');
        if (metaTag) metaTag.setAttribute('content', val === 'system' ? 'light dark' : val);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleThemeChange = (mode: 'system' | 'light' | 'dark') => {
    setThemeMode(mode);
    const metaTag = document.querySelector('meta[name="color-scheme"]');
    try {
      if (mode === 'system') {
        localStorage.removeItem('color-scheme');
        if (metaTag) metaTag.setAttribute('content', 'light dark');
      } else {
        localStorage.setItem('color-scheme', mode);
        if (metaTag) metaTag.setAttribute('content', mode);
      }
    } catch {}
  };

  const handleSaveByok = (e: React.FormEvent) => {
    e.preventDefault();
    saveByokConfig(byok);
    setSavedByokMsg(true);
    setTimeout(() => setSavedByokMsg(false), 2500);
  };

  const handleClearCache = async () => {
    await clearFeedCache();
    setCacheClearedMsg(true);
    setTimeout(() => setCacheClearedMsg(false), 2500);
  };

  const handleTestCustomFeed = async () => {
    setRssError(null);
    setRssPreview(null);
    const check = validateCustomFeedUrl(rssUrl);
    if (!check.ok || !check.url || !check.domain) {
      setRssError(check.error || 'Enter a valid RSS/Atom/JSON Feed URL.');
      return;
    }
    setRssTesting(true);
    try {
      const result = await fetchCustomFeed({
        id: 'preview',
        url: check.url,
        title: rssTitle.trim(),
        domain: check.domain,
        category: rssCategory,
        directOnly: rssDirectOnly,
      });
      setRssPreview({
        detectedTitle: result.detectedTitle,
        format: result.format,
        transport: result.transport,
        sampleTitles: result.articles.slice(0, 3).map(a => a.title),
        count: result.articles.length,
      });
      if (!rssTitle.trim() && result.detectedTitle) {
        setRssTitle(result.detectedTitle);
      }
    } catch (err: any) {
      setRssError(err?.message || 'Unable to reach or parse this feed.');
    } finally {
      setRssTesting(false);
    }
  };

  const handleAddCustomFeed = (e: React.FormEvent) => {
    e.preventDefault();
    setRssError(null);
    const check = validateCustomFeedUrl(rssUrl);
    if (!check.ok || !check.url || !check.domain) {
      setRssError(check.error || 'Enter a valid RSS/Atom/JSON Feed URL.');
      return;
    }
    const newFeed: CustomRssFeed = {
      id: `feed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      url: check.url,
      title: rssTitle.trim() || rssPreview?.detectedTitle || check.domain,
      domain: check.domain,
      category: rssCategory,
      enabled: true,
      directOnly: rssDirectOnly,
      customBias: rssBias || undefined,
      customFactuality: rssFactuality || undefined,
      customPaywall:
        rssPaywallMode === 'free'
          ? false
          : rssPaywallMode === 'paywall'
            ? true
            : undefined,
      addedAt: new Date().toISOString(),
    };
    const next = addOrUpdateCustomFeed(newFeed);
    setCustomFeeds(next);
    void reloadMergedDirectory(next);
    setRssUrl('');
    setRssTitle('');
    setRssBias('');
    setRssFactuality('');
    setRssPaywallMode('auto');
    setRssPreview(null);
    onCustomFeedsChanged?.();
  };

  const handleToggleCustomFeed = (id: string) => {
    const next = customFeeds.map(f => (f.id === id ? { ...f, enabled: !f.enabled } : f));
    saveCustomFeeds(next);
    setCustomFeeds(next);
    onCustomFeedsChanged?.();
  };

  const handleDeleteCustomFeed = (id: string) => {
    const next = removeCustomFeed(id);
    setCustomFeeds(next);
    void reloadMergedDirectory(next);
    onCustomFeedsChanged?.();
  };

  const handleImportOpml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setOpmlNotice(null);
    try {
      const text = await file.text();
      const entries = parseOpmlXml(text);
      if (entries.length === 0) {
        setOpmlNotice('No valid public RSS/Atom URLs found in OPML file.');
        return;
      }
      let next = loadCustomFeeds();
      for (const entry of entries) {
        const check = validateCustomFeedUrl(entry.url);
        if (!check.ok || !check.url || !check.domain) continue;
        next = addOrUpdateCustomFeed({
          id: `opml-${Math.random().toString(36).slice(2, 8)}`,
          url: check.url,
          title: entry.title || check.domain,
          domain: check.domain,
          category: entry.category,
          enabled: true,
          directOnly: rssDirectOnly,
          addedAt: new Date().toISOString(),
        });
      }
      setCustomFeeds(next);
      void reloadMergedDirectory(next);
      setOpmlNotice(`Imported ${entries.length} feed${entries.length === 1 ? '' : 's'} from OPML.`);
      onCustomFeedsChanged?.();
    } catch (err: any) {
      setOpmlNotice(err?.message || 'Failed to parse OPML file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExportOpml = () => {
    const xml = generateOpmlXml(customFeeds);
    const blob = new Blob([xml], { type: 'text/x-opml+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aggronews-feeds.opml';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveRelays = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = relayUrlsText
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(s => s.startsWith('wss://'));
    const nextCfg: P2PRelayConfig = {
      enabled: relayCfg.enabled,
      relays: lines.length > 0 ? lines : [...DEFAULT_NOSTR_RELAYS],
      roomKey: relayCfg.roomKey.trim() || DEFAULT_ROOM_KEY,
    };
    setRelayCfg(nextCfg);
    setRelayUrlsText(nextCfg.relays.join('\n'));
    p2pVotes.reconfigureRelays(nextCfg);
    setRelaySavedMsg(
      nextCfg.enabled
        ? `Saved & reconnecting to ${nextCfg.relays.length} relay${nextCfg.relays.length === 1 ? '' : 's'}.`
        : 'Relays disabled (local/tab-only mode).'
    );
    setTimeout(() => setRelaySavedMsg(null), 3000);
  };

  const handleResetRelays = () => {
    const def: P2PRelayConfig = {
      enabled: true,
      relays: [...DEFAULT_NOSTR_RELAYS],
      roomKey: DEFAULT_ROOM_KEY,
    };
    setRelayCfg(def);
    setRelayUrlsText(def.relays.join('\n'));
    p2pVotes.reconfigureRelays(def);
    setRelaySavedMsg('Restored default relays and public room key.');
    setTimeout(() => setRelaySavedMsg(null), 3000);
  };

  const filteredOutlets = Object.values(outlets).filter(outlet => {
    const q = directorySearch.toLowerCase();
    const matchesSearch =
      outlet.name.toLowerCase().includes(q) ||
      outlet.domain.toLowerCase().includes(q) ||
      outlet.owner.toLowerCase().includes(q) ||
      (outlet.aliases || []).some(a => a.toLowerCase().includes(q));
    const matchesBias = biasFilter === 'all' || outlet.bias === biasFilter;
    return matchesSearch && matchesBias;
  });

  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClick={handleBackdropClick}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 className="dialog-title">Sources &amp; Settings</h2>
        <button type="button" className="dialog-close" onClick={onClose} aria-label="Close dialog">
          ×
        </button>
      </div>

      <div className="dialog-body">
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', borderBottom: '1px solid var(--border)', paddingBottom: '0.75rem' }}>
          <button type="button" className={`btn ${activeTab === 'sources' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('sources')}>
            Live Sources
          </button>
          <button type="button" id="settings-tab-custom-rss" className={`btn ${activeTab === 'custom-rss' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('custom-rss')}>
            Custom RSS ({customFeeds.length})
          </button>
          <button type="button" id="settings-tab-pq-p2p" className={`btn ${activeTab === 'pq-p2p' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('pq-p2p')}>
            Post-Quantum P2P
          </button>
          <button type="button" className={`btn ${activeTab === 'directory' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('directory')}>
            Directory ({Object.keys(outlets).length})
          </button>
          <button type="button" className={`btn ${activeTab === 'byok' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('byok')}>
            API Keys
          </button>
          <button type="button" className={`btn ${activeTab === 'appearance' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('appearance')}>
            Appearance
          </button>
        </div>

        {activeTab === 'custom-rss' && (
          <div className="settings-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h3 className="settings-heading">Custom RSS, Atom, RDF &amp; JSON Feeds</h3>
                <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  Stored locally in your browser (cleared by <strong>Purge All</strong>). Direct fetch is tried first with no cookies or referrer.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <label htmlFor="opml-import-input" className="btn" style={{ cursor: 'pointer' }}>
                  Import OPML
                  <input
                    id="opml-import-input"
                    name="opml-import-input"
                    type="file"
                    accept=".opml,.xml,text/xml"
                    onChange={handleImportOpml}
                    style={{ display: 'none' }}
                  />
                </label>
                <button
                  type="button"
                  className="btn"
                  onClick={handleExportOpml}
                  disabled={customFeeds.length === 0}
                >
                  Export OPML
                </button>
              </div>
            </div>

            {opmlNotice && <div className="status-toast" style={{ marginBottom: 0 }}>{opmlNotice}</div>}

            <form onSubmit={handleAddCustomFeed} className="custom-feed-form">
              <div className="custom-feed-grid">
                <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="custom-rss-url" className="form-label">Feed URL (RSS 2.0, Atom 1.0, RDF, or JSON Feed)</label>
                  <input
                    id="custom-rss-url"
                    name="custom-rss-url"
                    type="url"
                    className="form-input"
                    placeholder="https://example.com/feed.xml"
                    value={rssUrl}
                    onChange={(e) => setRssUrl(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="custom-rss-title" className="form-label">Display Name (optional)</label>
                  <input
                    id="custom-rss-title"
                    name="custom-rss-title"
                    type="text"
                    className="form-input"
                    placeholder="Auto-detected on test"
                    value={rssTitle}
                    onChange={(e) => setRssTitle(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="custom-rss-category" className="form-label">Topic Category</label>
                  <select
                    id="custom-rss-category"
                    name="custom-rss-category"
                    className="form-input"
                    value={rssCategory}
                    onChange={(e) => setRssCategory(e.target.value as ArticleCategory | 'auto')}
                  >
                    <option value="auto">Auto-detect from headline</option>
                    <option value="world">World</option>
                    <option value="us">US</option>
                    <option value="politics">Politics</option>
                    <option value="business">Business</option>
                    <option value="technology">Technology</option>
                    <option value="science">Science</option>
                    <option value="health">Health</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="custom-rss-bias" className="form-label">Bias Override (optional)</label>
                  <select
                    id="custom-rss-bias"
                    name="custom-rss-bias"
                    className="form-input"
                    value={rssBias}
                    onChange={(e) => setRssBias(e.target.value as BiasRating | '')}
                  >
                    <option value="">Auto (AggroBias Algo)</option>
                    <option value="left">Left</option>
                    <option value="lean-left">Lean Left</option>
                    <option value="center">Center</option>
                    <option value="lean-right">Lean Right</option>
                    <option value="right">Right</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="custom-rss-factuality" className="form-label">Factuality Override (optional)</label>
                  <select
                    id="custom-rss-factuality"
                    name="custom-rss-factuality"
                    className="form-input"
                    value={rssFactuality}
                    onChange={(e) => setRssFactuality(e.target.value as FactualityRating | '')}
                  >
                    <option value="">Auto / Unrated</option>
                    <option value="very-high">Very High</option>
                    <option value="high">High</option>
                    <option value="mostly-factual">Mostly Factual</option>
                    <option value="mixed">Mixed</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="custom-rss-paywall" className="form-label">Access Tier Override</label>
                  <select
                    id="custom-rss-paywall"
                    name="custom-rss-paywall"
                    className="form-input"
                    value={rssPaywallMode}
                    onChange={(e) => setRssPaywallMode(e.target.value as 'auto' | 'free' | 'paywall')}
                  >
                    <option value="auto">Auto / Directory Default</option>
                    <option value="free">Free (Open Access)</option>
                    <option value="paywall">Paywalled</option>
                  </select>
                </div>
              </div>

              <label htmlFor="custom-rss-direct-only" className="checkbox-label">
                <input
                  id="custom-rss-direct-only"
                  name="custom-rss-direct-only"
                  type="checkbox"
                  checked={rssDirectOnly}
                  onChange={(e) => setRssDirectOnly(e.target.checked)}
                />
                Direct-Only (No CORS Proxy) — maximizes privacy; only works on feeds with CORS headers
              </label>

              {rssError && <div className="inline-error">{rssError}</div>}

              {rssPreview && (
                <div className="custom-feed-preview">
                  <div className="summary-label" style={{ marginBottom: '0.25rem' }}>
                    PREVIEW OK · {rssPreview.detectedTitle} · {rssPreview.format.toUpperCase()} via {rssPreview.transport} ({rssPreview.count} items)
                  </div>
                  <ul>
                    {rssPreview.sampleTitles.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  id="custom-rss-test-btn"
                  className="btn"
                  onClick={handleTestCustomFeed}
                  disabled={rssTesting}
                >
                  {rssTesting ? 'Testing...' : 'Test & Preview'}
                </button>
                <button type="submit" id="custom-rss-add-btn" className="btn btn-primary">
                  Add Feed
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
              <div className="summary-label" style={{ marginBottom: 0 }}>
                SAVED CUSTOM FEEDS ({customFeeds.length})
              </div>
              {customFeeds.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  No custom feeds added yet. Add an RSS, Atom, RDF, or JSON Feed URL above, or import an OPML file.
                </div>
              ) : (
                customFeeds.map(feed => (
                  <div key={feed.id} className="custom-feed-row">
                    <div className="custom-feed-main">
                      <label htmlFor={`custom-feed-toggle-${feed.id}`} className="checkbox-label" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        <input
                          id={`custom-feed-toggle-${feed.id}`}
                          name={`custom-feed-toggle-${feed.id}`}
                          type="checkbox"
                          checked={feed.enabled}
                          onChange={() => handleToggleCustomFeed(feed.id)}
                        />
                        {feed.title || feed.domain}
                      </label>
                      <div className="custom-feed-meta">
                        <span>{feed.url}</span>
                        <span>
                          · {feed.category}
                          {feed.directOnly ? ' · Direct-Only' : ''}
                          {feed.customBias ? ` · ${feed.customBias}` : ''}
                          {feed.lastTransport ? ` · ${feed.lastTransport}` : ''}
                          {typeof feed.lastItemCount === 'number' ? ` · ${feed.lastItemCount} items` : ''}
                        </span>
                      </div>
                      {feed.lastError && (
                        <div className="inline-error" style={{ fontSize: '0.75rem' }}>
                          Last error: {feed.lastError}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => handleDeleteCustomFeed(feed.id)}
                      aria-label={`Remove ${feed.title || feed.domain}`}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'pq-p2p' && (
          <div className="settings-section">
            <h3 className="settings-heading">Post-Quantum Anonymous P2P Mesh</h3>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>
              Zero-server persistent vote synchronization combining decentralized Nostr NIP-78 store-and-forward relays with live X-Wing-encrypted WebRTC peer tunnels and an encrypted local IndexedDB vault.
            </p>

            <div className="pq-cipher-box">
              <div className="summary-label" style={{ marginBottom: '0.25rem' }}>ACTIVE POST-QUANTUM CIPHER SUITE</div>
              <code className="formula-code">{meshStatus?.cipherSuite || PQ_CIPHER_SUITE}</code>
              <div className="pq-stats-grid">
                <div>
                  <span className="summary-label">NOSTR RELAYS</span>
                  <div className="tabular-nums"><strong>{meshStatus?.connectedRelays ?? 0}</strong> / {meshStatus?.totalRelays ?? relayCfg.relays.length}</div>
                </div>
                <div>
                  <span className="summary-label">WEBRTC PEERS</span>
                  <div className="tabular-nums"><strong>{meshStatus?.connectedPeers ?? 0}</strong></div>
                </div>
                <div>
                  <span className="summary-label">PQ-VERIFIED VOTES</span>
                  <div className="tabular-nums"><strong>{meshStatus?.pqVerifiedVotes ?? 0}</strong></div>
                </div>
                <div>
                  <span className="summary-label">MY LOCAL VOTES</span>
                  <div className="tabular-nums"><strong>{meshStatus?.myVoteCount ?? 0}</strong></div>
                </div>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                Every vote derives a distinct unlinkable <strong>ML-DSA-65 (FIPS 204)</strong> signing key and ephemeral Nostr identity per story, hides story IDs behind salted <strong>SHA3-256</strong> tags, encrypts relay payloads with <strong>AES-256-GCM</strong>, and negotiates <strong>X-Wing (ML-KEM-768+X25519)</strong> tunnels with live peers. Clicking <strong>Purge All</strong> broadcasts signed retractions + NIP-09 deletions and zeroizes keys.
              </p>
            </div>

            <form onSubmit={handleSaveRelays} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <label htmlFor="pq-relays-enabled" className="checkbox-label">
                <input
                  id="pq-relays-enabled"
                  name="pq-relays-enabled"
                  type="checkbox"
                  checked={relayCfg.enabled}
                  onChange={(e) => setRelayCfg({ ...relayCfg, enabled: e.target.checked })}
                />
                Enable persistent Nostr store-and-forward relays
              </label>

              <div className="form-group">
                <label htmlFor="pq-room-key" className="form-label">Room Passphrase (blinds #t tags &amp; derives AES-256-GCM relay key)</label>
                <input
                  id="pq-room-key"
                  name="pq-room-key"
                  type="text"
                  className="form-input"
                  value={relayCfg.roomKey}
                  onChange={(e) => setRelayCfg({ ...relayCfg, roomKey: e.target.value })}
                  placeholder={DEFAULT_ROOM_KEY}
                />
              </div>

              <div className="form-group">
                <label htmlFor="pq-relay-urls" className="form-label">WebSocket Relays (one wss:// URL per line)</label>
                <textarea
                  id="pq-relay-urls"
                  name="pq-relay-urls"
                  className="form-input form-textarea"
                  rows={5}
                  value={relayUrlsText}
                  onChange={(e) => setRelayUrlsText(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="submit" className="btn btn-primary">Save &amp; Reconnect</button>
                <button type="button" className="btn" onClick={handleResetRelays}>Reset Defaults</button>
                {relaySavedMsg && <span className="inline-ok">{relaySavedMsg}</span>}
              </div>
            </form>
          </div>
        )}

        {activeTab === 'appearance' && (
          <div className="settings-section">
            <h3 className="settings-heading">Theme Appearance</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              Choose your preferred color theme or match your operating system settings.
            </p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
              <label htmlFor="theme-system" className="checkbox-label">
                <input id="theme-system" type="radio" name="theme" checked={themeMode === 'system'} onChange={() => handleThemeChange('system')} />
                System (currently {systemIsDark ? 'Dark' : 'Light'})
              </label>
              <label htmlFor="theme-light" className="checkbox-label">
                <input id="theme-light" type="radio" name="theme" checked={themeMode === 'light'} onChange={() => handleThemeChange('light')} />
                Light
              </label>
              <label htmlFor="theme-dark" className="checkbox-label">
                <input id="theme-dark" type="radio" name="theme" checked={themeMode === 'dark'} onChange={() => handleThemeChange('dark')} />
                Dark
              </label>
            </div>
          </div>
        )}

        {activeTab === 'sources' && (
          <div className="settings-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h3 className="settings-heading">Live Data Feed Status</h3>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  To inspect or tune the open-source bias scoring formula, open the <strong>Bias Algo</strong> tab in the top navigation.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" onClick={onRefreshLive}>Refresh Live Now</button>
                <button type="button" className="btn" onClick={handleClearCache}>Clear Local Cache</button>
                {cacheClearedMsg && <span className="inline-ok">Cache cleared</span>}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.5rem' }}>
              {sourceStatuses.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Initializing source statuses...</div>
              ) : (
                sourceStatuses.map((s) => (
                  <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem', background: 'var(--surface-subtle)', borderRadius: '6px', fontSize: '0.9rem', gap: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <strong>{s.label}</strong>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Tier: {s.tier} {s.message ? `· ${s.message}` : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                      <span>{s.count} articles</span>
                      <span
                        style={{
                          padding: '0.15rem 0.5rem',
                          borderRadius: '4px',
                          textTransform: 'uppercase',
                          fontSize: '0.7rem',
                          fontWeight: 600,
                          backgroundColor:
                            s.status === 'ok'
                              ? 'rgba(34, 197, 94, 0.15)'
                              : s.status === 'degraded'
                              ? 'rgba(234, 179, 8, 0.15)'
                              : s.status === 'loading'
                              ? 'rgba(100, 116, 139, 0.18)'
                              : 'rgba(239, 68, 68, 0.15)',
                          color:
                            s.status === 'ok'
                              ? '#16a34a'
                              : s.status === 'degraded'
                              ? '#ca8a04'
                              : s.status === 'loading'
                              ? 'var(--c-center)'
                              : '#dc2626',
                        }}
                      >
                        {s.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'byok' && (
          <form onSubmit={handleSaveByok} className="settings-section">
            <h3 className="settings-heading">Bring Your Own Key (BYOK)</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              Optional API keys are saved exclusively in your browser localStorage and never sent anywhere except the respective APIs.
            </p>
            <div className="form-group" style={{ marginTop: '0.5rem' }}>
              <label htmlFor="byok-guardian" className="form-label">The Guardian Open Platform Key</label>
              <input
                id="byok-guardian"
                name="byok-guardian"
                type="password"
                className="form-input"
                placeholder="Your Guardian Open Platform API key"
                value={byok.guardianKey || ''}
                onChange={(e) => setByok({ ...byok, guardianKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label htmlFor="byok-gnews" className="form-label">GNews API Key</label>
              <input
                id="byok-gnews"
                name="byok-gnews"
                type="password"
                className="form-input"
                placeholder="Your GNews API key"
                value={byok.gnewsKey || ''}
                onChange={(e) => setByok({ ...byok, gnewsKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label htmlFor="byok-newsdata" className="form-label">NewsData.io API Key</label>
              <input
                id="byok-newsdata"
                name="byok-newsdata"
                type="password"
                className="form-input"
                placeholder="Your NewsData.io API key"
                value={byok.newsdataKey || ''}
                onChange={(e) => setByok({ ...byok, newsdataKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label htmlFor="byok-gdelt" className="checkbox-label" style={{ marginTop: '0.5rem' }}>
                <input
                  id="byok-gdelt"
                  name="byok-gdelt"
                  type="checkbox"
                  checked={byok.enableGdelt || false}
                  onChange={(e) => setByok({ ...byok, enableGdelt: e.target.checked })}
                />
                Enable Experimental GDELT DOC 2.0 Query
              </label>
            </div>
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginTop: '0.5rem' }}>
              <button type="submit" className="btn btn-primary">Save API Keys</button>
              {savedByokMsg && <span className="inline-ok">Saved locally</span>}
            </div>
          </form>
        )}

        {activeTab === 'directory' && (
          <div className="settings-section">
            <h3 className="settings-heading">Outlet Ratings &amp; Ownership Directory</h3>
            <div style={{ display: 'flex', gap: '1rem', margin: '0.5rem 0', flexWrap: 'wrap' }}>
              <label htmlFor="directory-search" className="visually-hidden">Filter outlets by name, domain, or owner</label>
              <input
                id="directory-search"
                name="directory-search"
                type="text"
                className="search-input"
                placeholder="Filter by name, domain, alias..."
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                style={{ flex: 1 }}
              />
              <label htmlFor="directory-bias-filter" className="visually-hidden">Filter outlets by bias</label>
              <select
                id="directory-bias-filter"
                name="directory-bias-filter"
                className="select-control"
                value={biasFilter}
                onChange={(e) => setBiasFilter(e.target.value)}
              >
                <option value="all">All Biases</option>
                <option value="left">Left</option>
                <option value="lean-left">Lean Left</option>
                <option value="center">Center</option>
                <option value="lean-right">Lean Right</option>
                <option value="right">Right</option>
                <option value="unrated">Unrated</option>
              </select>
            </div>
            <div style={{ maxHeight: '350px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {filteredOutlets.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No outlets found matching filter.</div>
              ) : (
                filteredOutlets.map((outlet) => (
                  <div key={outlet.domain} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: 'var(--surface-subtle)', borderRadius: '6px', fontSize: '0.85rem', gap: '0.75rem' }}>
                    <div>
                      <strong>{outlet.name}</strong> <span style={{ color: 'var(--text-muted)' }}>({outlet.domain})</span>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Owner: {outlet.owner} ({outlet.ownershipType}) · Factuality: {outlet.factuality} · Access: {outlet.accessTier || (outlet.paywall ? 'hard-paywall' : 'free')}
                      </div>
                    </div>
                    <span className="outlet-tag" style={{ textTransform: 'capitalize', whiteSpace: 'nowrap' }}>
                      {outlet.bias.replace('-', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
};
