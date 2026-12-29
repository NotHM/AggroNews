import React, { useEffect, useRef, useState } from 'react';
import { StoryCluster, EnrichedArticle } from '../types';
import { BiasBar } from './BiasBar';
import { sanitizeExternalUrl } from '../services/newsFetcher';
import { ALGO_VERSION } from '../lib/biasAnalyzer';
import { getArticleVoteKey } from '../lib/personalBiasAlgo';
import { VoteButtons } from './VoteButtons';
import { getArticleAccessTier } from '../services/outletRegistry';

interface StoryCompareDialogProps {
  cluster: StoryCluster | null;
  onClose: () => void;
  onReadArticle: (article: EnrichedArticle, clusterId: string) => void;
}

function getEffectiveBias(article: EnrichedArticle): string {
  return article.analysis?.predictedBias || article.outlet?.bias || 'unrated';
}

function formatSigned(val: number): string {
  return val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2);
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

  const {
    headline,
    summary,
    summaryParagraphs,
    category,
    uniqueOutletCount,
    bias,
    blindspot,
    factualitySummary,
    ownershipSummary,
    framing,
    articles,
    analysisSummary,
    hiddenPaywalledCount = 0,
    hiddenLowFactualityCount = 0,
  } = cluster;

  const briefingParagraphs =
    summaryParagraphs && summaryParagraphs.length > 0
      ? summaryParagraphs
      : summary
        ? summary.split(/\n{2,}/).filter(Boolean)
        : [];

  const leftArticles = articles.filter(a => {
    const b = getEffectiveBias(a);
    return b === 'left' || b === 'lean-left';
  });
  const centerArticles = articles.filter(a => getEffectiveBias(a) === 'center');
  const rightArticles = articles.filter(a => {
    const b = getEffectiveBias(a);
    return b === 'lean-right' || b === 'right';
  });
  const unratedArticles = articles.filter(a => getEffectiveBias(a) === 'unrated');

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
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="category-tag">{category}</span>
              <span className="meta-chip">{ALGO_VERSION}</span>
              {hiddenPaywalledCount > 0 && (
                <span className="meta-chip filter-hidden-chip tabular-nums">
                  {hiddenPaywalledCount} paywalled hidden by filter
                </span>
              )}
              {hiddenLowFactualityCount > 0 && (
                <span className="meta-chip filter-hidden-chip tabular-nums">
                  {hiddenLowFactualityCount} lower-fact hidden by filter
                </span>
              )}
            </div>
            {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
          </div>
          <h2 className="dialog-title">{headline}</h2>
        </div>
        <button className="dialog-close" onClick={onClose} aria-label="Close dialog">
          ×
        </button>
      </div>

      <div className="dialog-body">
        {briefingParagraphs.length > 0 && (
          <div className="briefing-box">
            <div className="briefing-box-header">
              <div className="summary-label" style={{ marginBottom: 0 }}>STORY BRIEFING</div>
              <div className="briefing-vote-row">
                <span className="summary-label" style={{ marginBottom: 0 }}>ANON P2P STORY RATING</span>
                <VoteButtons targetKey={cluster.id} labelContext={headline} cluster={cluster} />
              </div>
            </div>
            <div className="story-summary-block">
              {briefingParagraphs.map((para, idx) => (
                <p key={idx} className="story-summary-para">
                  {para}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* Bias, Tone, Factuality & Ownership Summary */}
        <div className="compare-summary-grid">
          <div>
            <div className="summary-label">
              POLITICAL SPECTRUM ({uniqueOutletCount} sources)
            </div>
            <BiasBar bias={bias} blindspot={blindspot} mode="detailed" showLabels={true} />
          </div>

          {analysisSummary && (
            <div>
              <div className="summary-label">AGGROBIAS STORY TONE</div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
                <span className="outlet-tag tabular-nums">
                  Avg Objectivity: {analysisSummary.avgObjectivity}/100
                </span>
                <span className={`outlet-tag tabular-nums ${analysisSummary.avgSensationalism >= 32 ? 'spin-high' : ''}`}>
                  Avg Spin: {analysisSummary.avgSensationalism}
                </span>
                <span className="outlet-tag tabular-nums">
                  Spread: {analysisSummary.rhetoricalSpread.toFixed(2)}
                </span>
              </div>
            </div>
          )}

          <div>
            <div className="summary-label">FACTUALITY BREAKDOWN</div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
              {Object.entries(factualitySummary).map(([fact, count]) => count > 0 && (
                <span key={fact} className="outlet-tag" style={{ textTransform: 'capitalize' }}>
                  {fact.replace('-', ' ')}: {count}
                </span>
              ))}
            </div>
          </div>

          <div>
            <div className="summary-label">OWNERSHIP EXPOSURE</div>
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
            <div className="summary-label" style={{ marginBottom: '0.5rem' }}>
              DISTINCTIVE FRAMING KEYWORDS BY SIDE
            </div>
            <div className="framing-grid">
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
            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-left)' }}>
                Left &amp; Lean Left ({leftArticles.length})
              </div>
              {leftArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No left coverage in this cluster.</div>
              ) : (
                leftArticles.map((art) => (
                  <ArticleItem key={art.id} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>

            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-center)' }}>
                Center ({centerArticles.length})
              </div>
              {centerArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No center coverage in this cluster.</div>
              ) : (
                centerArticles.map((art) => (
                  <ArticleItem key={art.id} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>

            <div className="compare-column">
              <div className="compare-column-header" style={{ color: 'var(--c-right)' }}>
                Lean Right &amp; Right ({rightArticles.length})
              </div>
              {rightArticles.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>No right coverage in this cluster.</div>
              ) : (
                rightArticles.map((art) => (
                  <ArticleItem key={art.id} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
                ))
              )}
            </div>
          </div>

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
                      {unratedArticles.map((art) => (
                        <ArticleItem key={art.id} article={art} clusterId={cluster.id} onReadArticle={onReadArticle} />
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
  const biasLabel = getEffectiveBias(article);
  const factLabel = article.outlet?.factuality || 'unknown';
  const ownerLabel = article.outlet?.owner || 'Unknown Owner';
  const accessTier = getArticleAccessTier(article);
  const accessLabel =
    accessTier === 'hard-paywall'
      ? 'Paywall'
      : accessTier === 'metered'
        ? 'Metered'
        : 'Free';
  const analysis = article.analysis;

  return (
    <div className="article-item">
      <div className="article-item-meta">
        <span><strong>{outletName}</strong></span>
        <span className="outlet-tag" style={{ textTransform: 'capitalize' }}>
          {biasLabel.replace('-', ' ')}
        </span>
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
      {article.description && (
        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {article.description}
        </p>
      )}
      {analysis && (
        <div className="article-algo-row">
          <span className="tabular-nums">
            Algo: {formatSigned(analysis.finalScore)} · Obj {analysis.objectivityScore} · Spin {analysis.sensationalismScore}
          </span>
          {analysis.matchedSignals.length > 0 && (
            <div className="signal-list">
              {analysis.matchedSignals.slice(0, 3).map((sig, i) => (
                <span key={`${sig.term}-${i}`} className={`signal-chip sig-${sig.category}`}>
                  {sig.term}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="article-footer-row">
        <div className="article-item-meta">
          <span>Fact: {factLabel}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
            <span className={`access-badge access-${accessTier}`}>{accessLabel}</span>
            <span>{ownerLabel}</span>
          </span>
        </div>
        <div className="article-item-meta">
          <span style={{ fontSize: '0.68rem' }}>Rate framing:</span>
          <VoteButtons
            targetKey={getArticleVoteKey(article)}
            labelContext={`${outletName}: ${article.title}`}
            article={article}
            size="sm"
          />
        </div>
      </div>
    </div>
  );
};
