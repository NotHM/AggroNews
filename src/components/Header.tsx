import React, { useEffect, useState } from 'react';
import { BiasRating, PurgeReport, StoryCluster } from '../types';
import { p2pVotes } from '../services/p2pVotes';
import { getReadingHistoryEntries } from '../lib/readingHistory';
import { formatBiasLabel, inferPersonalBiasProfile } from '../lib/personalBiasAlgo';
import { PrivacyPillButton } from './PrivacyPillButton';

interface HeaderProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenSettings: () => void;
  onPurgeComplete: (report: PurgeReport) => void;
  myBiasTrigger?: number;
  clusters: StoryCluster[];
}

export const Header: React.FC<HeaderProps> = ({
  currentRoute,
  onNavigate,
  searchQuery,
  onSearchChange,
  onOpenSettings,
  onPurgeComplete,
  myBiasTrigger = 0,
  clusters,
}) => {
  const [inferredBias, setInferredBias] = useState<BiasRating>('unrated');
  const [hasSignals, setHasSignals] = useState(false);

  useEffect(() => {
    const syncBias = () => {
      const profile = inferPersonalBiasProfile(
        p2pVotes.getLocalVotes(),
        getReadingHistoryEntries()
      );
      setHasSignals(profile.hasSignals);
      setInferredBias(profile.inferredBias);
    };
    syncBias();
    return p2pVotes.subscribeGlobal(syncBias);
  }, [myBiasTrigger]);

  const blindspotCount = clusters.filter(c => c.blindspot !== null).length;
  const formattedDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const biasBadgeClass =
    inferredBias === 'left' || inferredBias === 'lean-left'
      ? 'nav-bias-chip chip-left'
      : inferredBias === 'right' || inferredBias === 'lean-right'
        ? 'nav-bias-chip chip-right'
        : 'nav-bias-chip chip-center';

  return (
    <header className="masthead">
      <div className="masthead-top">
        <div>
          <a href="#/" className="masthead-brand" onClick={(e) => { e.preventDefault(); onNavigate('#/'); }}>
            AggroNews
          </a>
          <div className="masthead-tagline">Every side. Open-source bias engine. Zero backend.</div>
        </div>
        <div className="masthead-meta">
          <span>{formattedDate}</span>
        </div>
      </div>

      <div className="masthead-nav">
        <ul className="nav-links">
          <li>
            <a
              href="#/"
              className={`nav-link ${currentRoute === '#/' || currentRoute.startsWith('#/story') ? 'active' : ''}`}
              onClick={(e) => { e.preventDefault(); onNavigate('#/'); }}
            >
              Top Stories
            </a>
          </li>
          <li>
            <a
              href="#/blindspot"
              className={`nav-link ${currentRoute === '#/blindspot' ? 'active' : ''}`}
              onClick={(e) => { e.preventDefault(); onNavigate('#/blindspot'); }}
            >
              Blindspot
              {blindspotCount > 0 && <span className="badge-live-count">{blindspotCount}</span>}
            </a>
          </li>
          <li>
            <a
              href="#/algorithm"
              className={`nav-link ${currentRoute === '#/algorithm' ? 'active' : ''}`}
              onClick={(e) => { e.preventDefault(); onNavigate('#/algorithm'); }}
            >
              Bias Algo
            </a>
          </li>
          <li>
            <a
              href="#/my-bias"
              className={`nav-link ${currentRoute === '#/my-bias' ? 'active' : ''}`}
              onClick={(e) => { e.preventDefault(); onNavigate('#/my-bias'); }}
            >
              My Bias
              {hasSignals && (
                <span className={biasBadgeClass}>{formatBiasLabel(inferredBias)}</span>
              )}
            </a>
          </li>
        </ul>

        <div className="masthead-actions">
          <input
            id="search-stories"
            type="text"
            className="search-input"
            placeholder="Search stories & outlets..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search stories and outlets"
          />
          <PrivacyPillButton
            id="privacy-pill-purge-btn"
            onPurgeComplete={onPurgeComplete}
          />
          <button
            id="open-settings-btn"
            className="btn"
            onClick={onOpenSettings}
            title="Sources, API Keys & Directory"
          >
            Sources &amp; Settings
          </button>
        </div>
      </div>
    </header>
  );
};
