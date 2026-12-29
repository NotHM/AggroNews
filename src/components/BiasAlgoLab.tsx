import React, { useMemo, useState } from 'react';
import { BiasAlgoConfig, BiasEngineMode, OutletEmpiricalStats } from '../types';
import {
  ALGO_VERSION,
  analyzeArticleBias,
  DEFAULT_ALGO_WEIGHTS,
  exportAlgorithmSpecJson,
  FACT_ANCHOR_CUES,
  LEFT_FRAMING_CUES,
  LOADED_LANGUAGE_CUES,
  OPINION_MARKERS,
  RIGHT_FRAMING_CUES,
} from '../lib/biasAnalyzer';

interface BiasAlgoLabProps {
  config: BiasAlgoConfig;
  onConfigChange: (next: BiasAlgoConfig) => void;
  outletStats: OutletEmpiricalStats[];
}

const PRESET_SAMPLES = [
  {
    label: 'Neutral Wire',
    title: 'Federal Reserve holds benchmark rate steady at 4.25%, officials said data shows slower inflation',
    description: 'According to a quarterly statement released Wednesday, central bank policymakers voted unanimously to keep borrowing costs unchanged while reviewing federal data.',
  },
  {
    label: 'Left-Framed',
    title: 'Fossil fuel lobby blocks green transition as climate crisis deepens wealth inequality',
    description: 'Lawmakers warn corporate greed and dark money are undermining voting rights and the social safety net for marginalized communities.',
  },
  {
    label: 'Right-Framed',
    title: 'Border crisis escalates as critics blast open borders and taxpayer-funded sanctuary cities',
    description: 'Conservatives warn government overreach and the green agenda hurt energy independence while demanding law and order against the migrant surge.',
  },
  {
    label: 'High-Spin Tabloid',
    title: 'BOMBSHELL: Lawmaker EVISCERATES rival in SHOCKING meltdown over reckless scheme!',
    description: 'Outrage erupts after an explosive, humiliating confrontation sparks massive backlash across Capitol Hill.',
  },
];

function scoreToPercent(score: number): number {
  return Math.max(0, Math.min(100, ((score + 2) / 4) * 100));
}

function formatSigned(val: number): string {
  return val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2);
}

function biasColorVar(bias: string): string {
  if (bias === 'left') return 'var(--c-left)';
  if (bias === 'lean-left') return 'var(--c-lean-left)';
  if (bias === 'right') return 'var(--c-right)';
  if (bias === 'lean-right') return 'var(--c-lean-right)';
  if (bias === 'center') return 'var(--c-center)';
  return 'var(--c-unrated)';
}

export const BiasAlgoLab: React.FC<BiasAlgoLabProps> = ({
  config,
  onConfigChange,
  outletStats,
}) => {
  const [sampleTitle, setSampleTitle] = useState(PRESET_SAMPLES[1].title);
  const [sampleDesc, setSampleDesc] = useState(PRESET_SAMPLES[1].description);
  const [lexiconTab, setLexiconTab] = useState<'left' | 'right' | 'loaded' | 'fact' | 'opinion'>('left');
  const [tableQuery, setTableQuery] = useState('');
  const [showUnratedOnly, setShowUnratedOnly] = useState(false);

  const liveResult = useMemo(
    () =>
      analyzeArticleBias({
        title: sampleTitle,
        description: sampleDesc,
        mode: 'algo-only',
        weights: config.weights,
      }),
    [sampleTitle, sampleDesc, config.weights]
  );

  const setMode = (mode: BiasEngineMode) => {
    onConfigChange({
      mode,
      weights: { ...DEFAULT_ALGO_WEIGHTS[mode] },
    });
  };

  const updateWeight = (key: keyof BiasAlgoConfig['weights'], value: number) => {
    onConfigChange({
      ...config,
      weights: {
        ...config.weights,
        [key]: Number(value.toFixed(2)),
      },
    });
  };

  const handleExportSpec = () => {
    const json = exportAlgorithmSpecJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aggrobias-${ALGO_VERSION.toLowerCase()}-spec.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredStats = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    return outletStats.filter(st => {
      if (st.articleCount < 2 && !showUnratedOnly) return false;
      if (showUnratedOnly && st.priorBias !== 'unrated') return false;
      if (!q) return true;
      return st.name.toLowerCase().includes(q) || st.domain.toLowerCase().includes(q);
    }).slice(0, 60);
  }, [outletStats, tableQuery, showUnratedOnly]);

  const activeLexicon = useMemo(() => {
    if (lexiconTab === 'left') return LEFT_FRAMING_CUES;
    if (lexiconTab === 'right') return RIGHT_FRAMING_CUES;
    if (lexiconTab === 'loaded') return LOADED_LANGUAGE_CUES;
    if (lexiconTab === 'opinion') return OPINION_MARKERS;
    return FACT_ANCHOR_CUES;
  }, [lexiconTab]);

  return (
    <div className="algo-lab">
      {/* Intro & Live Mode Header */}
      <section className="algo-panel">
        <div className="algo-panel-header">
          <div>
            <h1 className="algo-page-title">
              {ALGO_VERSION} — Open-Source Bias Engine
            </h1>
            <p className="algo-subtitle">
              100% transparent, MIT-licensed, client-side scoring pipeline. No black-box AI APIs or secret weights — inspect every framing cue, tune the blending formula live, and measure empirical drift across today&apos;s {outletStats.length} active outlets.
            </p>
          </div>
          <button className="btn" onClick={handleExportSpec}>
            Export Spec &amp; Lexicon (JSON)
          </button>
        </div>

        <div className="formula-box">
          <div className="formula-label">ACTIVE SCORING FORMULA</div>
          <code className="formula-code">
            finalScore = clamp(-2, +2, ({config.weights.priorWeight.toFixed(2)} * outletPrior) + ({config.weights.lexicalWeight.toFixed(2)} * lexicalFraming) + ({config.weights.divergenceWeight.toFixed(2)} * clusterDivergence))
          </code>
          <div className="formula-notes">
            <span>Mode: <strong>{config.mode}</strong></span>
            <span>· Lexical: <code>2 * tanh(sum(cueWeights * negationDamp) / 2.2)</code></span>
            <span>· Divergence: leave-one-out cosine delta vs. L/R cluster centroids</span>
            <span>· Unrated fallback: Bayesian shrinkage <code>sum / (n + 4) * 1.8</code></span>
          </div>
        </div>

        <div className="algo-controls-grid">
          <div className="algo-mode-group">
            <div className="algo-mini-heading">Scoring Mode (applies live across feed)</div>
            <div className="algo-mode-buttons">
              <button
                className={`btn ${config.mode === 'hybrid' ? 'btn-primary' : ''}`}
                onClick={() => setMode('hybrid')}
              >
                Hybrid (Default)
              </button>
              <button
                className={`btn ${config.mode === 'algo-only' ? 'btn-primary' : ''}`}
                onClick={() => setMode('algo-only')}
              >
                Pure Open Algo (0% Prior)
              </button>
              <button
                className={`btn ${config.mode === 'outlet-only' ? 'btn-primary' : ''}`}
                onClick={() => setMode('outlet-only')}
              >
                Outlet Prior Only
              </button>
            </div>
          </div>

          <div className="algo-sliders">
            <label className="slider-row" htmlFor="algo-weight-prior">
              <span>Outlet Prior Weight</span>
              <input
                id="algo-weight-prior"
                name="algo-weight-prior"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={config.weights.priorWeight}
                onChange={(e) => updateWeight('priorWeight', parseFloat(e.target.value))}
              />
              <span className="tabular-nums">{config.weights.priorWeight.toFixed(2)}</span>
            </label>
            <label className="slider-row" htmlFor="algo-weight-lexical">
              <span>Lexical Framing Weight</span>
              <input
                id="algo-weight-lexical"
                name="algo-weight-lexical"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={config.weights.lexicalWeight}
                onChange={(e) => updateWeight('lexicalWeight', parseFloat(e.target.value))}
              />
              <span className="tabular-nums">{config.weights.lexicalWeight.toFixed(2)}</span>
            </label>
            <label className="slider-row" htmlFor="algo-weight-divergence">
              <span>Cluster Divergence Weight</span>
              <input
                id="algo-weight-divergence"
                name="algo-weight-divergence"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={config.weights.divergenceWeight}
                onChange={(e) => updateWeight('divergenceWeight', parseFloat(e.target.value))}
              />
              <span className="tabular-nums">{config.weights.divergenceWeight.toFixed(2)}</span>
            </label>
          </div>
        </div>
      </section>

      {/* Live Headline Tester */}
      <section className="algo-panel">
        <div className="algo-panel-header">
          <div>
            <h2 className="algo-section-title">Live Headline &amp; Snippet Analyzer</h2>
            <p className="algo-subtitle">Test any headline purely with open-source lexical, negation, sensationalism, and fact-anchor rules (zero outlet prior).</p>
          </div>
          <div className="preset-row">
            {PRESET_SAMPLES.map(p => (
              <button
                key={p.label}
                className="topic-pill"
                onClick={() => {
                  setSampleTitle(p.title);
                  setSampleDesc(p.description);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="tester-grid">
          <div className="tester-inputs">
            <label className="form-group">
              <span className="form-label">Headline</span>
              <input
                id="algo-test-headline"
                type="text"
                className="form-input"
                value={sampleTitle}
                onChange={(e) => setSampleTitle(e.target.value)}
                placeholder="Paste any news headline..."
              />
            </label>
            <label className="form-group">
              <span className="form-label">Snippet / Lead Paragraph (optional)</span>
              <textarea
                id="algo-test-desc"
                className="form-input form-textarea"
                rows={3}
                value={sampleDesc}
                onChange={(e) => setSampleDesc(e.target.value)}
                placeholder="Optional article summary or lead..."
              />
            </label>
          </div>

          <div className="tester-output">
            <div className="tester-score-row">
              <span
                className="bias-pill"
                style={{ borderColor: biasColorVar(liveResult.predictedBias), color: biasColorVar(liveResult.predictedBias) }}
              >
                {liveResult.predictedBias.replace('-', ' ')} ({formatSigned(liveResult.finalScore)})
              </span>
              <span className="tabular-nums meta-chip">Obj {liveResult.objectivityScore}/100</span>
              <span className={`meta-chip ${liveResult.sensationalismLevel === 'high' ? 'spin-high' : ''}`}>
                Spin: {liveResult.sensationalismLevel} ({liveResult.sensationalismScore})
              </span>
              {liveResult.isOpinion && <span className="meta-chip">Opinion Marker</span>}
            </div>

            <div className="spectrum-meter">
              <div className="spectrum-track">
                <div
                  className="spectrum-marker"
                  style={{ left: `${scoreToPercent(liveResult.finalScore)}%` }}
                  aria-label={`Score position ${formatSigned(liveResult.finalScore)}`}
                />
              </div>
              <div className="spectrum-scale">
                <span>-2.0 Left</span>
                <span>0.0 Center</span>
                <span>+2.0 Right</span>
              </div>
            </div>

            <div>
              <div className="algo-mini-heading" style={{ marginBottom: '0.4rem' }}>
                Detected Signals ({liveResult.matchedSignals.length})
              </div>
              {liveResult.matchedSignals.length === 0 ? (
                <div className="algo-muted">No partisan framing or sensationalism cues triggered — reads like neutral wire copy.</div>
              ) : (
                <div className="signal-list">
                  {liveResult.matchedSignals.map((sig, i) => (
                    <span key={`${sig.term}-${i}`} className={`signal-chip sig-${sig.category}`}>
                      {sig.term} ({sig.weight > 0 ? `+${sig.weight}` : sig.weight})
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Live Corpus Empirical Outlet Calibration */}
      <section className="algo-panel">
        <div className="algo-panel-header">
          <div>
            <h2 className="algo-section-title">Live Corpus Outlet Calibration</h2>
            <p className="algo-subtitle">
              Real-time empirical scores measured across the currently loaded articles using Bayesian shrinkage (<code>n ≥ 2</code> shown by default).
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <label htmlFor="algo-table-query" className="visually-hidden">Filter outlets</label>
            <input
              id="algo-table-query"
              name="algo-table-query"
              type="text"
              className="search-input"
              placeholder="Filter outlets..."
              value={tableQuery}
              onChange={(e) => setTableQuery(e.target.value)}
            />
            <label className="checkbox-label" htmlFor="algo-unrated-only">
              <input
                id="algo-unrated-only"
                name="algo-unrated-only"
                type="checkbox"
                checked={showUnratedOnly}
                onChange={(e) => setShowUnratedOnly(e.target.checked)}
              />
              Unrated only
            </label>
          </div>
        </div>

        <div className="calibration-table-wrap">
          <table className="calibration-table">
            <thead>
              <tr>
                <th>Outlet</th>
                <th>Articles</th>
                <th>Static Prior</th>
                <th>AggroBias Measured</th>
                <th>Drift (Δ)</th>
                <th>Avg Objectivity</th>
                <th>Avg Spin</th>
              </tr>
            </thead>
            <tbody>
              {filteredStats.length === 0 ? (
                <tr>
                  <td colSpan={7} className="algo-muted" style={{ textAlign: 'center', padding: '1.5rem' }}>
                    No outlets match this filter yet.
                  </td>
                </tr>
              ) : (
                filteredStats.map(st => (
                  <tr key={st.domain}>
                    <td>
                      <strong>{st.name}</strong>
                      <div className="table-domain">{st.domain}</div>
                    </td>
                    <td className="tabular-nums">{st.articleCount}</td>
                    <td>
                      <span className="outlet-tag" style={{ textTransform: 'capitalize' }}>
                        {st.priorBias.replace('-', ' ')}{st.priorScore !== null ? ` (${formatSigned(st.priorScore)})` : ''}
                      </span>
                    </td>
                    <td>
                      <span
                        className="tabular-nums"
                        style={{ color: biasColorVar(st.measuredBias), fontWeight: 600 }}
                      >
                        {st.measuredBias.replace('-', ' ')} ({formatSigned(st.measuredScore)})
                      </span>
                    </td>
                    <td className="tabular-nums">
                      {st.driftFromPrior !== null ? formatSigned(st.driftFromPrior) : 'New'}
                    </td>
                    <td className="tabular-nums">{st.avgObjectivity}/100</td>
                    <td className="tabular-nums">{st.avgSensationalism}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Auditable Lexicon Explorer */}
      <section className="algo-panel">
        <div className="algo-panel-header">
          <div>
            <h2 className="algo-section-title">Auditable Open-Source Lexicon</h2>
            <p className="algo-subtitle">
              Exact weighted phrases compiled into <code>src/lib/biasAnalyzer.ts</code> (longest-match masking + 2-word negation dampening).
            </p>
          </div>
          <div className="preset-row">
            <button className={`topic-pill ${lexiconTab === 'left' ? 'active' : ''}`} onClick={() => setLexiconTab('left')}>
              Left ({LEFT_FRAMING_CUES.length})
            </button>
            <button className={`topic-pill ${lexiconTab === 'right' ? 'active' : ''}`} onClick={() => setLexiconTab('right')}>
              Right ({RIGHT_FRAMING_CUES.length})
            </button>
            <button className={`topic-pill ${lexiconTab === 'loaded' ? 'active' : ''}`} onClick={() => setLexiconTab('loaded')}>
              Loaded ({LOADED_LANGUAGE_CUES.length})
            </button>
            <button className={`topic-pill ${lexiconTab === 'fact' ? 'active' : ''}`} onClick={() => setLexiconTab('fact')}>
              Fact Anchors ({FACT_ANCHOR_CUES.length})
            </button>
            <button className={`topic-pill ${lexiconTab === 'opinion' ? 'active' : ''}`} onClick={() => setLexiconTab('opinion')}>
              Opinion ({OPINION_MARKERS.length})
            </button>
          </div>
        </div>

        <div className="lexicon-grid">
          {activeLexicon.map(entry => (
            <div key={entry.term} className="lexicon-item">
              <span className="lexicon-term">{entry.term}</span>
              <span className="tabular-nums lexicon-meta">
                {entry.domain} · {entry.weight > 0 ? `+${entry.weight}` : entry.weight}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
