import React, { useEffect, useRef, useState } from 'react';
import { OutletInfo, SourceStatus, ByokConfig } from '../types';
import { loadByokConfig, saveByokConfig, clearFeedCache } from '../services/newsFetcher';
import { loadOutletRegistry } from '../services/outletRegistry';

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  sourceStatuses: SourceStatus[];
  onRefreshLive: () => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  isOpen,
  onClose,
  sourceStatuses,
  onRefreshLive,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [activeTab, setActiveTab] = useState<'appearance' | 'sources' | 'byok' | 'directory'>('sources');

  // Appearance state
  const [themeMode, setThemeMode] = useState<'system' | 'light' | 'dark'>(() => {
    try {
      const stored = localStorage.getItem('color-scheme');
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {}
    return 'system';
  });
  const [systemIsDark, setSystemIsDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  // BYOK state
  const [byok, setByok] = useState<ByokConfig>(loadByokConfig());
  const [savedByokMsg, setSavedByokMsg] = useState(false);
  const [cacheClearedMsg, setCacheClearedMsg] = useState(false);

  // Directory state
  const [outlets, setOutlets] = useState<Record<string, OutletInfo>>({});
  const [directorySearch, setDirectorySearch] = useState('');
  const [biasFilter, setBiasFilter] = useState<string>('all');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) dialog.showModal();
    } else {
      if (dialog.open) dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    loadOutletRegistry().then(map => setOutlets(map));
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

  const filteredOutlets = Object.values(outlets).filter(outlet => {
    const q = directorySearch.toLowerCase();
    const matchesSearch =
      outlet.name.toLowerCase().includes(q) ||
      outlet.domain.toLowerCase().includes(q) ||
      outlet.owner.toLowerCase().includes(q);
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
        <button className="dialog-close" onClick={onClose} aria-label="Close dialog">
          ×
        </button>
      </div>

      <div className="dialog-body">
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', borderBottom: '1px solid var(--border)', paddingBottom: '0.75rem' }}>
          <button className={`btn ${activeTab === 'sources' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('sources')}>
            Live Data Sources
          </button>
          <button className={`btn ${activeTab === 'directory' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('directory')}>
            Outlet Directory ({Object.keys(outlets).length})
          </button>
          <button className={`btn ${activeTab === 'byok' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('byok')}>
            API Keys (BYOK)
          </button>
          <button className={`btn ${activeTab === 'appearance' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('appearance')}>
            Appearance
          </button>
        </div>

        {activeTab === 'appearance' && (
          <div className="settings-section">
            <h3 className="settings-heading">Theme Appearance</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              Choose your preferred color theme or match your operating system settings.
            </p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
              <label className="checkbox-label">
                <input type="radio" name="theme" checked={themeMode === 'system'} onChange={() => handleThemeChange('system')} />
                System (currently {systemIsDark ? 'Dark' : 'Light'})
              </label>
              <label className="checkbox-label">
                <input type="radio" name="theme" checked={themeMode === 'light'} onChange={() => handleThemeChange('light')} />
                Light
              </label>
              <label className="checkbox-label">
                <input type="radio" name="theme" checked={themeMode === 'dark'} onChange={() => handleThemeChange('dark')} />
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
                <button className="btn btn-primary" onClick={onRefreshLive}>Refresh Live Now</button>
                <button className="btn" onClick={handleClearCache}>Clear Local Cache</button>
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
              <label className="form-label">The Guardian Open Platform Key</label>
              <input
                type="password"
                className="form-input"
                placeholder="Your Guardian Open Platform API key"
                value={byok.guardianKey || ''}
                onChange={(e) => setByok({ ...byok, guardianKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">GNews API Key</label>
              <input
                type="password"
                className="form-input"
                placeholder="Your GNews API key"
                value={byok.gnewsKey || ''}
                onChange={(e) => setByok({ ...byok, gnewsKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">NewsData.io API Key</label>
              <input
                type="password"
                className="form-input"
                placeholder="Your NewsData.io API key"
                value={byok.newsdataKey || ''}
                onChange={(e) => setByok({ ...byok, newsdataKey: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="checkbox-label" style={{ marginTop: '0.5rem' }}>
                <input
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
              <input
                type="text"
                className="search-input"
                placeholder="Filter by name, domain, owner..."
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                style={{ flex: 1 }}
              />
              <select className="select-control" value={biasFilter} onChange={(e) => setBiasFilter(e.target.value)}>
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
                        Owner: {outlet.owner} ({outlet.ownershipType}) · Factuality: {outlet.factuality}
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
