import React, { useEffect, useState } from 'react';
import { EnrichedArticle, StoryCluster, VoteTally } from '../types';
import { p2pVotes } from '../services/p2pVotes';

interface VoteButtonsProps {
  targetKey: string;
  labelContext: string;
  cluster?: StoryCluster;
  article?: EnrichedArticle;
  size?: 'sm' | 'md';
}

export const VoteButtons: React.FC<VoteButtonsProps> = ({
  targetKey,
  labelContext,
  cluster,
  article,
  size = 'md',
}) => {
  const [tally, setTally] = useState<VoteTally>(() => p2pVotes.getTally(targetKey));

  useEffect(() => {
    setTally(p2pVotes.getTally(targetKey));
    return p2pVotes.subscribeTarget(targetKey, setTally);
  }, [targetKey]);

  const handleVote = (e: React.MouseEvent<HTMLButtonElement>, dir: 1 | -1) => {
    e.stopPropagation();
    e.preventDefault();
    if (cluster) {
      void p2pVotes.voteStory(cluster, dir);
    } else if (article) {
      void p2pVotes.voteArticle(article, dir);
    }
  };

  return (
    <div
      className={`vote-group ${size === 'sm' ? 'vote-group-sm' : ''}`}
      onClick={(e) => e.stopPropagation()}
      role="group"
      aria-label={`Anonymous peer votes for ${labelContext}`}
    >
      <button
        type="button"
        className={`vote-btn vote-up ${tally.myVote === 1 ? 'is-up' : ''}`}
        aria-pressed={tally.myVote === 1}
        aria-label={`Thumbs up ${labelContext}`}
        onClick={(e) => handleVote(e, 1)}
      >
        <svg
          className="vote-icon"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill={tally.myVote === 1 ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 10v12" />
          <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
        </svg>
        <span className="tabular-nums vote-count">{tally.up}</span>
      </button>

      <button
        type="button"
        className={`vote-btn vote-down ${tally.myVote === -1 ? 'is-down' : ''}`}
        aria-pressed={tally.myVote === -1}
        aria-label={`Thumbs down ${labelContext}`}
        onClick={(e) => handleVote(e, -1)}
      >
        <svg
          className="vote-icon"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill={tally.myVote === -1 ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M17 14V2" />
          <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
        </svg>
        <span className="tabular-nums vote-count">{tally.down}</span>
      </button>
    </div>
  );
};
