import React, { useState } from 'react';
import { StoryCluster } from '../types';
import { StoryCard } from './StoryCard';

interface BlindspotFeedProps {
  clusters: StoryCluster[];
  highlightTerms?: string[];
  searchQuery?: string;
  onSelectStory: (cluster: StoryCluster) => void;
}

export const BlindspotFeed: React.FC<BlindspotFeedProps> = ({
  clusters,
  highlightTerms,
  searchQuery,
  onSelectStory,
}) => {
  const [includeEmerging, setIncludeEmerging] = useState(true);

  // Filter clusters with blindspots
  const blindspotClusters = clusters.filter(c => c.blindspot !== null);

  const leftBlindspots = blindspotClusters.filter(c => {
    if (!c.blindspot) return false;
    if (c.blindspot.side !== 'left') return false;
    if (!includeEmerging && c.blindspot.emerging) return false;
    return true;
  });

  const rightBlindspots = blindspotClusters.filter(c => {
    if (!c.blindspot) return false;
    if (c.blindspot.side !== 'right') return false;
    if (!includeEmerging && c.blindspot.emerging) return false;
    return true;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', background: 'var(--surface)', padding: '1rem 1.25rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
        <div>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', marginBottom: '0.25rem' }}>Media Blindspot Analysis</h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Stories heavily covered by one side of the political spectrum while being largely ignored or underreported by the opposite side.
          </p>
          {searchQuery && searchQuery.trim() && (
            <div style={{ marginTop: '0.45rem', fontSize: '0.78rem', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
              Filtered by search: &ldquo;{searchQuery.trim()}&rdquo; ({leftBlindspots.length + rightBlindspots.length} blindspot stories)
            </div>
          )}
        </div>
        <label className="checkbox-label" htmlFor="blindspot-include-emerging">
          <input
            id="blindspot-include-emerging"
            name="blindspot-include-emerging"
            type="checkbox"
            checked={includeEmerging}
            onChange={(e) => setIncludeEmerging(e.target.checked)}
          />
          Include Emerging (2–3 sources)
        </label>
      </div>

      <div className="blindspot-layout">
        <div className="blindspot-column">
          <div className="blindspot-column-header">
            <h3 className="blindspot-column-title">Blindspot for the Left</h3>
            <div className="blindspot-column-desc">Stories covered significantly by Right &amp; Lean-Right media, underreported by Left media.</div>
          </div>
          {leftBlindspots.length === 0 ? (
            <div className="empty-state" style={{ padding: '2rem 1rem' }}>
              No active left blindspot stories found with current filters.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {leftBlindspots.map(cluster => (
                <StoryCard
                  key={cluster.id}
                  cluster={cluster}
                  variant="compact"
                  highlightTerms={highlightTerms}
                  onSelectStory={onSelectStory}
                />
              ))}
            </div>
          )}
        </div>

        <div className="blindspot-column">
          <div className="blindspot-column-header">
            <h3 className="blindspot-column-title">Blindspot for the Right</h3>
            <div className="blindspot-column-desc">Stories covered significantly by Left &amp; Lean-Left media, underreported by Right media.</div>
          </div>
          {rightBlindspots.length === 0 ? (
            <div className="empty-state" style={{ padding: '2rem 1rem' }}>
              No active right blindspot stories found with current filters.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {rightBlindspots.map(cluster => (
                <StoryCard
                  key={cluster.id}
                  cluster={cluster}
                  variant="compact"
                  highlightTerms={highlightTerms}
                  onSelectStory={onSelectStory}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
