import React, { useEffect, useState } from 'react';
import { ReadingProfile } from '../types';
import { getReadingProfile, clearReadingHistory, exportReadingHistoryJson } from '../lib/readingHistory';
import { sanitizeExternalUrl } from '../services/newsFetcher';

interface MyBiasDashboardProps {
  onRefreshTrigger?: number;
}

export const MyBiasDashboard: React.FC<MyBiasDashboardProps> = ({ onRefreshTrigger }) => {
  const [profile, setProfile] = useState<ReadingProfile | null>(null);
  const [useSample, setUseSample] = useState(false);

  const loadData = () => {
    const p = getReadingProfile(useSample);
    setProfile(p);
  };

  useEffect(() => {
    loadData();
  }, [useSample, onRefreshTrigger]);

  const handleClear = () => {
    if (confirm('Are you sure you want to clear your local reading history?')) {
      clearReadingHistory();
      setUseSample(false);
      loadData();
    }
  };

  const handleExport = () => {
    exportReadingHistoryJson();
  };

  if (!profile) return null;

  const { totalRead, leftPct, centerPct, rightPct, unratedCount, factualityCounts, ownershipCounts, topOutlets, blindspotWarning, recent } = profile;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', background: 'var(--surface)', padding: '1.25rem 1.5rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
        <div>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.75rem', marginBottom: '0.25rem' }}>My Bias & Reading Profile</h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
            100% private local analytics tracking your reading diet across political bias, factuality, and ownership. Stored entirely in your browser.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={useSample}
              onChange={(e) => setUseSample(e.target.checked)}
            />
            Preview Sample Profile
          </label>
          <button className="btn" onClick={handleExport}>Export JSON</button>
          <button className="btn" onClick={handleClear} style={{ color: 'var(--c-right)' }}>Clear History</button>
        </div>
      </div>

      {blindspotWarning && (
        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', padding: '1rem 1.25rem', borderRadius: '8px', color: 'var(--c-right)', fontWeight: 500 }}>
          ⚠️ <strong>Blindspot Warning:</strong> {blindspotWarning}
        </div>
      )}

      <div className="dashboard-grid">
        {/* Personal Bias Spectrum */}
        <div className="dashboard-card">
          <h3 className="dashboard-card-title">Personal Bias Spectrum ({totalRead} articles read)</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div className="bias-bar-container" style={{ height: '16px' }}>
              {leftPct > 0 && <div className="bias-segment seg-left" style={{ width: `${leftPct}%` }} title={`Left: ${leftPct}%`} />}
              {centerPct > 0 && <div className="bias-segment seg-center" style={{ width: `${centerPct}%` }} title={`Center: ${centerPct}%`} />}
              {rightPct > 0 && <div className="bias-segment seg-right" style={{ width: `${rightPct}%` }} title={`Right: ${rightPct}%`} />}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: '0.85rem' }}>
              <span style={{ color: 'var(--c-left)' }}>Left: {leftPct}%</span>
              <span style={{ color: 'var(--c-center)' }}>Center: {centerPct}%</span>
              <span style={{ color: 'var(--c-right)' }}>Right: {rightPct}%</span>
            </div>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Balanced news diets include balanced proportions of Left, Center, and Right reporting.
          </p>
        </div>

        {/* Factuality Score Mix */}
        <div className="dashboard-card">
          <h3 className="dashboard-card-title">Factuality Score Mix</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {Object.entries(factualityCounts).map(([fact, count]) => (
              <div key={fact} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                <span style={{ textTransform: 'capitalize' }}>{fact.replace('-', ' ')}</span>
                <span className="tabular-nums" style={{ fontWeight: 600 }}>{count}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Ownership Exposure */}
        <div className="dashboard-card">
          <h3 className="dashboard-card-title">Ownership Exposure</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {Object.entries(ownershipCounts).map(([own, count]) => (
              <div key={own} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                <span style={{ textTransform: 'capitalize' }}>{own}</span>
                <span className="tabular-nums" style={{ fontWeight: 600 }}>{count}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Top Outlets */}
        <div className="dashboard-card">
          <h3 className="dashboard-card-title">Top Read Outlets</h3>
          {topOutlets.length === 0 ? (
            <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No outlets read yet. Click article links to build your reading history!</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {topOutlets.map((item, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                  <span>{item.name} <span className="outlet-tag" style={{ textTransform: 'capitalize', marginLeft: '0.4rem' }}>{item.bias.replace('-', ' ')}</span></span>
                  <span className="tabular-nums" style={{ fontWeight: 600 }}>{item.count} reads</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Reads */}
      <div className="dashboard-card" style={{ gridColumn: '1 / -1' }}>
        <h3 className="dashboard-card-title">Recent Reading Log</h3>
        {recent.length === 0 ? (
          <div style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>Your reading log is currently empty.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {recent.map((entry, idx) => (
              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '0.75rem', background: 'var(--surface-subtle)', borderRadius: '6px', gap: '1rem' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <a href={sanitizeExternalUrl(entry.url) || '#'} target="_blank" rel="noopener noreferrer" style={{ fontFamily: 'var(--font-serif)', fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)', textDecoration: 'none' }}>
                    {entry.title}
                  </a>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', gap: '1rem' }}>
                    <span>{entry.sourceName}</span>
                    <span>Bias: {entry.bias.replace('-', ' ')}</span>
                    <span>Owner: {entry.owner}</span>
                  </div>
                </div>
                <span className="tabular-nums" style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {new Date(entry.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
