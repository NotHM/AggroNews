import React, { useState } from 'react';
import { StoryCluster } from '../types';
import { BiasBar } from './BiasBar';

interface StoryCardProps {
  cluster: StoryCluster;
  variant?: 'hero' | 'standard' | 'compact';
  onSelectStory: (cluster: StoryCluster) => void;
}

export const StoryCard: React.FC<StoryCardProps> = ({
  cluster,
  variant = 'standard',
  onSelectStory,
}) => {
  const [imageError, setImageError] = useState(false);
  const { headline, summary, imageUrl, category, uniqueOutletCount, latestPublishedAt, bias, blindspot, articles } = cluster;

  // Format relative time
  const formatTimeAgo = (isoStr: string) => {
    try {
      const diffMs = Date.now() - new Date(isoStr).getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 60) return `${Math.max(1, diffMins)}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      return `${diffDays}d ago`;
    } catch {
      return 'Recently';
    }
  };

  // Get unique outlet names / source tags (up to 4)
  const outletTags = Array.from(new Set(articles.map(a => a.sourceName || a.outlet?.name))).slice(0, 4);

  const cardClassName = `story-card ${variant === 'hero' ? 'hero-layout' : 'standard-layout'}`;

  return (
    <div className="story-card-slot">
      <article className={cardClassName} onClick={() => onSelectStory(cluster)}>
        <div className="story-card-content">
          <div className="story-header-row">
            <span className="category-tag">{category}</span>
            {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
          </div>

          <h3 className="story-headline">{headline}</h3>

          <p className="story-summary">{summary}</p>

          <BiasBar bias={bias} blindspot={blindspot} mode="compact" showLabels={true} />

          <div className="story-footer">
            <span className="tabular-nums">
              {uniqueOutletCount} {uniqueOutletCount === 1 ? 'source' : 'sources'} · {formatTimeAgo(latestPublishedAt)}
            </span>
            <div className="outlets-preview">
              {outletTags.map((name, i) => (
                <span key={i} className="outlet-tag">{name}</span>
              ))}
            </div>
          </div>
        </div>

        {imageUrl && !imageError && (
          <img
            src={imageUrl}
            alt=""
            className="story-thumb"
            loading={variant === 'hero' ? 'eager' : 'lazy'}
            onError={() => setImageError(true)}
          />
        )}
      </article>
    </div>
  );
};
