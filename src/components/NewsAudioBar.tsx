import React, { useEffect, useState } from 'react';
import { CatchUpPlayerSnapshot, StoryCluster } from '../types';
import { newsAudioPlayer } from '../services/newsAudioPlayer';

interface NewsAudioBarProps {
  clusters: StoryCluster[];
  onSelectStoryById: (clusterId: string) => void;
}

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function formatEta(etaSec: number | null): string {
  if (etaSec === null || etaSec <= 0) return 'ready';
  if (etaSec < 60) return `~${etaSec}s left`;
  const mins = Math.round(etaSec / 60);
  return `~${mins}m left`;
}

export const NewsAudioBar: React.FC<NewsAudioBarProps> = ({
  clusters,
  onSelectStoryById,
}) => {
  const [snap, setSnap] = useState<CatchUpPlayerSnapshot>(() => newsAudioPlayer.getSnapshot());

  useEffect(() => {
    return newsAudioPlayer.subscribe(setSnap);
  }, []);

  const target = Math.max(1, snap.targetSeconds);
  const generatedPct = Math.min(100, (snap.generatedSeconds / target) * 100);
  const playedPct = Math.min(100, (snap.playedSeconds / target) * 100);

  const buttonLabel =
    snap.status === 'loading-model'
      ? `Loading Voice (${snap.modelLoadPct}%)`
      : snap.status === 'playing'
        ? 'Pause News'
        : snap.status === 'buffering'
          ? 'Buffering Voice...'
          : snap.status === 'paused' && snap.chunksGenerated > 0
            ? 'Resume News'
            : 'Play 1h News';

  const isActive = snap.status === 'playing';
  const isBusy = snap.status === 'loading-model' || snap.status === 'buffering';

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (snap.generatedSeconds <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    newsAudioPlayer.seekToRatio(ratio);
  };

  return (
    <section className="news-audio-bar" aria-label="One-hour ONNX news audio catch-up player">
      <button
        id="play-pause-news-btn"
        type="button"
        className={`audio-play-btn ${isActive ? 'is-playing' : ''}`}
        onClick={() => void newsAudioPlayer.togglePlayPause(clusters)}
        disabled={clusters.length === 0}
        aria-pressed={isActive}
      >
        <span aria-hidden="true" className="audio-play-glyph">
          {isActive ? '❚❚' : isBusy ? '◌' : '▶'}
        </span>
        <span>{buttonLabel}</span>
      </button>

      <div className="catchup-panel">
        <div className="catchup-meta-row">
          <span className="tabular-nums catchup-title">
            {snap.status === 'error' ? (
              <span className="audio-error-text">{snap.errorMessage || 'Voice engine error — click to retry'}</span>
            ) : snap.status === 'idle' ? (
              'Bundled Kokoro-82M ONNX · Ready to generate 60m 00s catch-up locally'
            ) : (
              <>
                Generated <strong>{formatDuration(snap.generatedSeconds)}</strong> / 60m 00s ({generatedPct.toFixed(1)}%)
                {snap.realTimeFactor > 0 && (
                  <>
                    {' '}· Rate <strong>{snap.realTimeFactor.toFixed(2)}× RT</strong> (+{snap.audioSecPerMin}s/min · {formatEta(snap.etaSecondsToFullHour)})
                  </>
                )}
                {snap.isGeneratingBackground && snap.status === 'paused' && ' · Generating while paused'}
              </>
            )}
          </span>
          {snap.playedSeconds > 0 && (
            <span className="tabular-nums catchup-played-label">
              Heard {formatDuration(snap.playedSeconds)}
            </span>
          )}
        </div>

        <div
          className="catchup-progress-track"
          role="progressbar"
          aria-label="1-hour news audio generation progress"
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={Math.round(Math.min(target, snap.generatedSeconds))}
          onClick={handleTrackClick}
          title={snap.generatedSeconds > 0 ? 'Click generated region to jump playback' : 'Click Play to start synthesizing 1 hour of news'}
        >
          <div
            className="catchup-progress-generated"
            style={{ width: `${generatedPct}%` }}
          />
          <div
            className="catchup-progress-played"
            style={{ width: `${playedPct}%` }}
          />
        </div>

        {snap.currentStoryHeadline && snap.status !== 'idle' && (
          <div className="catchup-story-line">
            <span className="catchup-story-tag">NOW</span>
            <button
              type="button"
              className="catchup-story-link"
              onClick={() => {
                if (snap.currentStoryId) onSelectStoryById(snap.currentStoryId);
              }}
            >
              {snap.currentStoryHeadline}
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
