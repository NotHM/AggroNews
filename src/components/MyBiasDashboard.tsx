import React, { useEffect, useState } from 'react';
import { PersonalBiasInference, PurgeReport, ReadingProfile } from '../types';
import {
  exportReadingHistoryJson,
  getReadingHistoryEntries,
  getReadingProfile,
} from '../lib/readingHistory';
import {
  AFFINITY_ALGO_VERSION,
  formatBiasLabel,
  getSampleLocalVotes,
  inferPersonalBiasProfile,
} from '../lib/personalBiasAlgo';
import { p2pVotes } from '../services/p2pVotes';
import { sanitizeExternalUrl } from '../services/newsFetcher';
import { PrivacyPillButton } from './PrivacyPillButton';

interface MyBiasDashboardProps {
  onRefreshTrigger?: number;
  onPurgeComplete: (report: PurgeReport) => void;
}

export const MyBiasDashboard: React.FC<MyBiasDashboardProps> = ({
  onRefreshTrigger,
  onPurgeComplete,
}) => {
  const [profile, setProfile] = useState<ReadingProfile | null>(null);
  const [affinity, setAffinity] = useState<PersonalBiasInference | null>(null);
  const [useSample, setUseSample] = useState(false);

  const loadData = () => {
    const readProfile = getReadingProfile(useSample);
    setProfile(readProfile);
    if (useSample) {
      setAffinity(inferPersonalBiasProfile(getSampleLocalVotes(), []));
    } else {
      setAffinity(
        inferPersonalBiasProfile(
          p2pVotes.getLocalVotes(),
          getReadingHistoryEntries()
        )
      );
    }
  };

  useEffect(() => {
    loadData();
    return p2pVotes.subscribeGlobal(loadData);
  }, [useSample, onRefreshTrigger]);

  const handleExport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      readingHistory: JSON.parse(exportReadingHistoryJson() || '[]'),
      localVotes: p2pVotes.getLocalVotes(),
      inferredProfile: affinity,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aggronews-my-bias-export.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!profile || !affinity) return null;

  const {
    totalRead,
    leftPct,
    centerPct,
    rightPct,
    factualityCounts,
    ownershipCounts,
    topOutlets,
    blindspotWarning,
    recent,
  } = profile;

  const markerLeftPct = Math.max(0, Math.min(100, ((affinity.inferredScore + 2) / 4) * 100));
  const biasClass =
    affinity.inferredBias === 'left' || affinity.inferredBias === 'lean-left'
      ? 'bias-pill chip-left-border'
      : affinity.inferredBias === 'right' || affinity.inferredBias === 'lean-right'
        ? 'bias-pill chip-right-border'
        : 'bias-pill chip-center-border';

  const scoreFormatted =
    affinity.inferredScore > 0
      ? `+${affinity.inferredScore.toFixed(2)}`
      : affinity.inferredScore.toFixed(2);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div className="dashboard-header-bar">
        <div>
          <h1 className="algo-page-title">My Bias &amp; Reading Profile</h1>
          <p className="algo-subtitle">
            Private on-device inference powered by your anonymous thumbs up/down votes and reading diet. Votes propagate as unlinkable SHA-256 tokens — no peer can trace your profile.
          </p>
        </div>
        <div className="dashboard-header-actions">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={useSample}
              onChange={(e) => setUseSample(e.target.checked)}
            />
            Preview Sample Profile
          </label>
          <button type="button" className="btn" onClick={handleExport}>Export JSON</button>
          <PrivacyPillButton
            id="dashboard-privacy-pill-btn"
            onPurgeComplete={(report) => {
              setUseSample(false);
              onPurgeComplete(report);
            }}
          />
        </div>
      </div>

      {/* AggroAffinity-v1.0 Personal Bias Inference Hero Panel */}
      <section className="affinity-hero-card" aria-label="Personal bias inference">
        <div className="affinity-hero-top">
          <div>
            <div className="summary-label">{AFFINITY_ALGO_VERSION} · ON-DEVICE VOTE INFERENCE</div>
            <div className="tester-score-row" style={{ marginTop: '0.35rem' }}>
              <span className={biasClass}>
                {affinity.hasSignals ? formatBiasLabel(affinity.inferredBias) : 'Needs Votes'}
              </span>
              {affinity.hasSignals && (
                <>
                  <span className="meta-chip tabular-nums">Score {scoreFormatted}</span>
                  <span className="meta-chip tabular-nums">Confidence {affinity.confidence}%</span>
                  <span className="meta-chip">{affinity.editorialArchetype}</span>
                </>
              )}
            </div>
          </div>
          <div className="affinity-kpis">
            <div className="affinity-kpi">
              <span className="summary-label" style={{ marginBottom: 0 }}>OBJECTIVITY</span>
              <span className="affinity-kpi-val tabular-nums">
                {affinity.hasSignals ? `${affinity.objectivityAffinity}/100` : '—'}
              </span>
            </div>
            <div className="affinity-kpi">
              <span className="summary-label" style={{ marginBottom: 0 }}>SPIN TOLERANCE</span>
              <span className="affinity-kpi-val" style={{ textTransform: 'capitalize' }}>
                {affinity.hasSignals ? affinity.spinTolerance : '—'}
              </span>
            </div>
            <div className="affinity-kpi">
              <span className="summary-label" style={{ marginBottom: 0 }}>SIGNALS</span>
              <span className="affinity-kpi-val tabular-nums">
                +{affinity.upvotesCount} / -{affinity.downvotesCount}
              </span>
            </div>
          </div>
        </div>

        <div className="spectrum-meter">
          <div className="spectrum-track">
            <div
              className="spectrum-marker"
              style={{ left: `${markerLeftPct}%` }}
              aria-hidden="true"
            />
          </div>
          <div className="spectrum-scale">
            <span>Left (-2.00)</span>
            <span>Lean Left</span>
            <span>Center (0.00)</span>
            <span>Lean Right</span>
            <span>Right (+2.00)</span>
          </div>
        </div>

        <p className="affinity-explanation">{affinity.explanation}</p>

        {affinity.hasSignals && (
          <div className="affinity-split-block">
            <div className="bias-bar-container" style={{ height: '12px' }}>
              {affinity.affinityLeftPct > 0 && (
                <div className="bias-segment seg-left" style={{ width: `${affinity.affinityLeftPct}%` }} />
              )}
              {affinity.affinityCenterPct > 0 && (
                <div className="bias-segment seg-center" style={{ width: `${affinity.affinityCenterPct}%` }} />
              )}
              {affinity.affinityRightPct > 0 && (
                <div className="bias-segment seg-right" style={{ width: `${affinity.affinityRightPct}%` }} />
              )}
            </div>
            <div className="bias-bar-labels">
              <span style={{ color: 'var(--c-left)' }}>Left Affinity: {affinity.affinityLeftPct}%</span>
              <span style={{ color: 'var(--c-center)' }}>Center Affinity: {affinity.affinityCenterPct}%</span>
              <span style={{ color: 'var(--c-right)' }}>Right Affinity: {affinity.affinityRightPct}%</span>
            </div>
          </div>
        )}

        {affinity.topicAffinities.length > 0 && (
          <div className="topic-affinity-row">
            <span className="summary-label" style={{ marginBottom: 0 }}>BY TOPIC:</span>
            {affinity.topicAffinities.map((t) => (
              <span key={t.category} className="meta-chip tabular-nums" style={{ textTransform: 'capitalize' }}>
                {t.category}: {formatBiasLabel(t.inferredBias)} ({t.inferredScore > 0 ? `+${t.inferredScore.toFixed(2)}` : t.inferredScore.toFixed(2)}, {t.voteCount})
              </span>
            ))}
          </div>
        )}
      </section>

      {blindspotWarning && (
        <div className="blindspot-warning-banner">
          <strong>Blindspot Warning:</strong> {blindspotWarning}
        </div>
      )}

      {/* Recent Thumbs Up / Down Signals */}
      <div className="dashboard-card">
        <h2 className="dashboard-card-title">Recent Thumbs Up &amp; Down Signals ({affinity.recentVotes.length})</h2>
        {affinity.recentVotes.length === 0 ? (
          <div className="algo-muted" style={{ fontStyle: 'italic' }}>
            No votes recorded yet. Click thumbs up or thumbs down on any story card or article comparison column.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            {affinity.recentVotes.slice(0, 20).map((v) => (
              <div key={v.targetKey} className="recent-vote-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', minWidth: 0 }}>
                  <div className="recent-vote-headline">
                    <span className={`meta-chip ${v.vote === 1 ? 'sig-fact-anchor' : 'sig-right-framing'}`}>
                      {v.vote === 1 ? 'Thumbs Up' : 'Thumbs Down'}
                    </span>
                    <span style={{ fontFamily: 'var(--font-serif)', fontWeight: 600 }}>{v.headline}</span>
                  </div>
                  <div className="recent-vote-meta tabular-nums">
                    <span style={{ textTransform: 'capitalize' }}>{v.kind}</span>
                    {v.sourceName && <span>{v.sourceName}</span>}
                    <span>Item Bias: {formatBiasLabel(v.predictedBias)} ({v.itemBiasScore > 0 ? `+${v.itemBiasScore.toFixed(2)}` : v.itemBiasScore.toFixed(2)})</span>
                    <span>Obj {v.objectivityScore} · Spin {v.sensationalismScore}</span>
                  </div>
                </div>
                {!useSample && (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '0.25rem 0.65rem', fontSize: '0.78rem', flexShrink: 0 }}
                    onClick={() => void p2pVotes.removeLocalVote(v.targetKey)}
                  >
                    Undo
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dashboard-grid">
        {/* Reading Diet Bias Spectrum */}
        <div className="dashboard-card">
          <h2 className="dashboard-card-title">Reading Diet Spectrum ({totalRead} articles read)</h2>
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
            Passive article clicks are weighted at 0.22× relative to your explicit thumbs up/down votes.
          </p>
        </div>

        {/* Factuality Score Mix */}
        <div className="dashboard-card">
          <h2 className="dashboard-card-title">Factuality Score Mix</h2>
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
          <h2 className="dashboard-card-title">Ownership Exposure</h2>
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
          <h2 className="dashboard-card-title">Top Read Outlets</h2>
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
        <h2 className="dashboard-card-title">Recent Reading Log</h2>
        {recent.length === 0 ? (
          <div style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>Your reading log is currently empty.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {recent.map((entry, idx) => (
              <div key={idx} className="recent-vote-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <a href={sanitizeExternalUrl(entry.url) || '#'} target="_blank" rel="noopener noreferrer" style={{ fontFamily: 'var(--font-serif)', fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)', textDecoration: 'none' }}>
                    {entry.title}
                  </a>
                  <div className="recent-vote-meta">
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
