import React, { useEffect, useRef, useState } from 'react';
import { StoryCluster, EnrichedArticle } from '../types';
import { BiasBar } from './BiasBar';
import { sanitizeExternalUrl } from '../services/newsFetcher';

interface StoryCompareDialogProps {
  cluster: StoryCluster | null;
  onClose: () => void;
  onReadArticle: (article: EnrichedArticle, clusterId: string) => void;
}

export const StoryCompareDialog: React.FC<StoryCompareDialogProps> = ({
  cluster,
  onClose,
  onReadArticle,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [showUnrated, setShowUnrated] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (cluster) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [cluster]);

  if (!cluster) return null;

  const { headline, category, uniqueOutletCount, latestPublishedAt, bias, blindspot, factualitySummary, ownershipSummary, framing, articles } = cluster;

  // Group articles into 3 columns + unrated
  const leftArticles = articles.filter(a => a.outlet?.bias === 'left' || a.outlet?.bias === 'lean-left');
  const centerArticles = articles.filter(a => a.outlet?.bias === 'center');
  const rightArticles = articles.filter(a => a.outlet?.bias === 'lean-right' || a.outlet?.bias === 'right');
  const unratedArticles = articles.filter(a => !a.outlet || a.outlet.bias === 'unrated');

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
        <div>
          <div className="story-header-row" style={{ marginBottom: '0.5rem' }}>
            <span className="category-tag">{category}</span>
            {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
          </div>
          <h2 className="dialog-title">{headline}</h2>
        </div>
        <button className="dialog-close" onClick={onClose} aria-label="Close dialog">
          ×
        </button>
      </div>

      <div className="dialog-body">
        {/* Bias & Factuality Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem', background: 'var(--surface-subtle)', padding: '1rem', borderRadius: '8px' }}>
          <div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
              POLITICAL SPECTRUM ({uniqueOutletCount} sources)
            </div>
            <BiasBar bias={bias} blindspot={blindspot} mode="detailed" showLabels={true} />
          </div>

          <div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
              FACTUALITY BREAKDOWN
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
              {Object.entries(factualitySummary).map(([fact, count]) => count > 0 && (
                <span key={fact} className="outlet-tag" style={{ textTransform: 'capitalize' }}>
                  {fact.replace('-', ' ')}: {count}
                </span>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
              OWNERSHIP EXPOSURE
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
              {Object.entries(ownershipSummary).map(([own, count]) => count > 0 && (
                <span key={own} className="outlet-tag" style={{ textTransform: 'capitalize' }}>
                  {own}: {count}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Framing Differences */}
        {framing && (framing.leftTerms.length > 0 || framing.centerTerms.length > 0 || framing.rightTerms.length > 0) && (
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '1rem' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
              DISTINCTIVE FRAMING KEYWORDS BY SIDE
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem', fontSize: '0.85rem' }}>
              <div>
                <strong style={{ color: 'var(--c-left)' }}>Left / Lean Left:</strong>
                <div style={{ marginTop: '0.2rem', color: 'var(--text-muted)' }}>
                  {framing.leftTerms.length > 0 ? framing.leftTerms.join(', ') : 'None distinctive'}
                </div>
              </div>
              <div>
                <strong style={{ color: 'var(--c-center)' }}>Center:</strong>
                <div style={{ marginTop: '0.2rem', color: 'var(--text-muted)' }}>
                  {framing.centerTerms.length > 0 ? framing.centerTerms.join(', ') : 'None distinctive'}
                </div>
              </div>
              <div>
                <strong style={{ color: 'var(--c-right)' }}>Lean Right / Right:</strong>
                <div style={{ marginTop: '0.2rem', color: 'var(--text-muted)' }}>
                  {framing.rightTerms.length > 0 ? framing.rightTerms.join(', ') : 'None distinctive'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3-Column Coverage Breakdown */}
        <div>
          <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.25rem', marginBottom: '1rem' }}>Coverage Comparison</h3>
          <div className="compare-columns">
            {/* Left Column */}
            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-left)' }}>
                Left & Lean Left ({leftArticles.length})
              </div>
              {leftArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No left coverage in this cluster.</div>
              ) : (
                leftArticles.map((art, idx) => (
                  <ArticleItem key={idx} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>

            {/* Center Column */}
            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-center)' }}>
                Center ({centerArticles.length})
              </div>
              {centerArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No center coverage in this cluster.</div>
              ) : (
                centerArticles.map((art, idx) => (
                  <ArticleItem key={idx} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>

            {/* Right Column */}
            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-right)' }}>
                Lean Right & Right ({rightArticles.length})
              </div>
              {rightArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No right coverage in this cluster.</div>
              ) : (
                rightArticles.map((art, idx) => (
                  <ArticleItem key={idx} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>
          </div>

          {/* Unrated Sources Collapsible */}
          {unratedArticles.length > 0 && (
            <div style={{ marginTop: '1.5rem' }}>
              <button
                className="btn"
                onClick={() => setShowUnrated(!showUnrated)}
                style={{ fontSize: '0.85rem' }}
              >
                {showUnrated ? 'Hide' : 'Show'} Unrated / Wire Sources ({unratedArticles.length})
              </button>
              {showUnrated && (
                <div className="compare-columns" style={{ marginTop: '1rem' }}>
                  <div className="compare-column" style={{ gridColumn: '1 / -1' }}>
                    <div className="compare-column-header" style={{ color: 'var(--c-unrated)' }}>
                      Unrated / Wire Sources ({unratedArticles.length})
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.75rem' }}>
                      {unratedArticles.map((art, idx) => (
                        <ArticleItem key={idx} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};

interface ArticleItemProps {
  article: EnrichedArticle;
  clusterId: string;
  onReadArticle: (article: EnrichedArticle, clusterId: string) => void;
}

const ArticleItem: React.FC<ArticleItemProps> = ({ article, clusterId, onReadArticle }) => {
  const safeUrl = sanitizeExternalUrl(article.url) || '#';
  const outletName = article.outlet?.name || article.sourceName || 'Unknown Source';
  const biasLabel = article.outlet?.bias || 'unrated';
  const factLabel = article.outlet?.factuality || 'unknown';
  const ownerLabel = article.outlet?.owner || 'Unknown Owner';
  const paywall = article.outlet?.paywall;

  return (
    <div className="article-item">
      <div className="article-item-meta">
        <span><strong>{outletName}</strong></span>
        <span className="outlet-tag" style={{ textTransform: 'capitalize' }}>{biasLabel.replace('-', ' ')}</span>
      </div>
      <a
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="article-item-title"
        onClick={() => onReadArticle(article, clusterId)}
      >
        {article.title}
      </a>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {article.description}
      </p>
      <div className="article-item-meta" style={{ marginTop: 'auto', paddingTop: '0.4rem', borderTop: '1px solid var(--border-subtle)' }}>
        <span>Fact: {factLabel}</span>
        <span>{paywall ? 'Paywall' : 'Free'} · {ownerLabel}</span>
      </div>
    </div>
  );
};
