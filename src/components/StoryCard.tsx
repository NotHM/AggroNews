import React, { useState } from 'react';
import { StoryCluster } from '../types';
import { BiasBar } from './BiasBar';
import { VoteButtons } from './VoteButtons';
import { splitHighlightSegments } from '../lib/storySearch';
import { getArticleAccessTier } from '../services/outletRegistry';

interface StoryCardProps {
  cluster: StoryCluster;
  variant?: 'hero' | 'standard' | 'compact';
  highlightTerms?: string[];
  onSelectStory: (cluster: StoryCluster) => void;
}

function renderHighlightedText(text: string, terms?: string[]): React.ReactNode {
  if (!terms || terms.length === 0) return text;
  const segments = splitHighlightSegments(text, terms);
  if (segments.length === 1 && !segments[0].match) return text;
  return segments.map((seg, i) =>
    seg.match ? (
      <mark key={i} className="search-hit">
        {seg.text}
      </mark>
    ) : (
      <React.Fragment key={i}>{seg.text}</React.Fragment>
    )
  );
}

export const StoryCard: React.FC<StoryCardProps> = ({
  cluster,
  variant = 'standard',
  highlightTerms,
  onSelectStory,
}) => {
  const [imageError, setImageError] = useState(false);
  const {
    headline,
    summary,
    summaryParagraphs,
    imageUrl,
    category,
    uniqueOutletCount,
    latestPublishedAt,
    bias,
    blindspot,
    articles,
    analysisSummary,
    hiddenPaywalledCount = 0,
    hiddenLowFactualityCount = 0,
  } = cluster;

  const paragraphs =
    summaryParagraphs && summaryParagraphs.length > 0
      ? summaryParagraphs
      : summary
        ? summary.split(/\n{2,}/).filter(Boolean)
        : [];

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

  const outletTags = Array.from(new Set(articles.map(a => a.outlet?.name || a.sourceName))).slice(0, 4);
  const cardClassName = `story-card ${variant === 'hero' ? 'hero-layout' : 'standard-layout'}`;
  const singleAccessTier =
    articles.length === 1 ? getArticleAccessTier(articles[0]) : null;

  return (
    <div className="story-card-slot">
      <article className={cardClassName} onClick={() => onSelectStory(cluster)}>
        <div className="story-card-content">
          <div className="story-header-row">
            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="category-tag">{category}</span>
              {analysisSummary && (
                <span className="meta-chip" title="AggroBias v1.0 average headline objectivity (0–100)">
                  Obj {analysisSummary.avgObjectivity}
                </span>
              )}
              {analysisSummary && analysisSummary.avgSensationalism >= 32 && (
                <span className="meta-chip spin-high" title="Elevated loaded or hyperbolic phrasing detected">
                  High Spin
                </span>
              )}
              {singleAccessTier && (
                <span className={`access-badge access-${singleAccessTier}`}>
                  {singleAccessTier === 'hard-paywall'
                    ? 'Paywall'
                    : singleAccessTier === 'metered'
                      ? 'Metered'
                      : 'Free'}
                </span>
              )}
              {hiddenPaywalledCount > 0 && (
                <span
                  className="meta-chip filter-hidden-chip tabular-nums"
                  title="Paywalled or metered articles excluded by active filter"
                >
                  {hiddenPaywalledCount} paywalled hidden
                </span>
              )}
              {hiddenLowFactualityCount > 0 && (
                <span
                  className="meta-chip filter-hidden-chip tabular-nums"
                  title="Lower-factuality articles excluded by active filter"
                >
                  {hiddenLowFactualityCount} lower-fact hidden
                </span>
              )}
            </div>
            {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
          </div>

          <h3 className="story-headline">
            {renderHighlightedText(headline, highlightTerms)}
          </h3>

          {paragraphs.length > 0 && (
            <div className="story-summary-block">
              {paragraphs.map((para, idx) => (
                <p key={idx} className="story-summary-para">
                  {idx === 0 ? renderHighlightedText(para, highlightTerms) : para}
                </p>
              ))}
            </div>
          )}

          <BiasBar bias={bias} blindspot={blindspot} mode="compact" showLabels={true} />

          <div className="story-footer">
            <div className="story-footer-left">
              <span className="tabular-nums">
                {uniqueOutletCount} {uniqueOutletCount === 1 ? 'source' : 'sources'} · {formatTimeAgo(latestPublishedAt)}
              </span>
              <VoteButtons targetKey={cluster.id} labelContext={headline} cluster={cluster} />
            </div>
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
