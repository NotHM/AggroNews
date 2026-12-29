import React from 'react';
import { BiasBreakdown, BlindspotInfo } from '../types';

interface BiasBarProps {
  bias: BiasBreakdown;
  blindspot?: BlindspotInfo | null;
  mode?: 'compact' | 'detailed';
  showLabels?: boolean;
}

export const BiasBar: React.FC<BiasBarProps> = ({
  bias,
  blindspot,
  mode = 'detailed',
  showLabels = true,
}) => {
  const { left, leanLeft, center, leanRight, right, unrated, ratedTotal, leftGroupPct, centerPct, rightGroupPct } = bias;

  if (ratedTotal === 0 && unrated === 0) {
    return (
      <div className="bias-bar-wrapper">
        <div className="bias-bar-container" role="img" aria-label="No media bias data available">
          <div className="bias-segment seg-unrated" style={{ width: '100%' }} />
        </div>
        {showLabels && <div className="bias-bar-labels"><span>Unrated Sources Only</span></div>}
      </div>
    );
  }

  if (mode === 'compact') {
    // 3 segments: Left (left + leanLeft), Center (center), Right (leanRight + right)
    const total = Math.max(1, ratedTotal);
    const leftSum = left + leanLeft;
    const rightSum = leanRight + right;
    const leftPct = Math.round((leftSum / total) * 100);
    const centerPctVal = Math.round((center / total) * 100);
    const rightPctVal = Math.max(0, 100 - leftPct - centerPctVal);

    const ariaLabel = `Bias distribution: Left ${leftPct}%, Center ${centerPctVal}%, Right ${rightPctVal}%${blindspot ? `, ${blindspot.label}` : ''}`;

    return (
      <div className="bias-bar-wrapper">
        <div className="bias-bar-container" role="img" aria-label={ariaLabel}>
          {leftPct > 0 && <div className="bias-segment seg-left" style={{ width: `${leftPct}%` }} title={`Left: ${leftSum}`} />}
          {centerPctVal > 0 && <div className="bias-segment seg-center" style={{ width: `${centerPctVal}%` }} title={`Center: ${center}`} />}
          {rightPctVal > 0 && <div className="bias-segment seg-right" style={{ width: `${rightPctVal}%` }} title={`Right: ${rightSum}`} />}
        </div>
        {showLabels && (
          <div className="bias-bar-labels">
            <span>Left {leftPct}%</span>
            <span>Center {centerPctVal}%</span>
            <span>Right {rightPctVal}%</span>
            {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
          </div>
        )}
      </div>
    );
  }

  // Detailed mode: 5 segments (Left, Lean Left, Center, Lean Right, Right) + unrated note if any
  const totalDetailed = Math.max(1, ratedTotal + unrated);
  const pLeft = Math.round((left / totalDetailed) * 100);
  const pLeanLeft = Math.round((leanLeft / totalDetailed) * 100);
  const pCenter = Math.round((center / totalDetailed) * 100);
  const pLeanRight = Math.round((leanRight / totalDetailed) * 100);
  const pRight = Math.round((right / totalDetailed) * 100);
  const pUnrated = Math.max(0, 100 - (pLeft + pLeanLeft + pCenter + pLeanRight + pRight));

  const detailedAria = `Detailed bias: Left ${left}, Lean Left ${leanLeft}, Center ${center}, Lean Right ${leanRight}, Right ${right}, Unrated ${unrated}${blindspot ? `. ${blindspot.label}` : ''}`;

  return (
    <div className="bias-bar-wrapper">
      <div className="bias-bar-container" role="img" aria-label={detailedAria}>
        {pLeft > 0 && <div className="bias-segment seg-left" style={{ width: `${pLeft}%` }} title={`Left: ${left}`} />}
        {pLeanLeft > 0 && <div className="bias-segment seg-lean-left" style={{ width: `${pLeanLeft}%` }} title={`Lean Left: ${leanLeft}`} />}
        {pCenter > 0 && <div className="bias-segment seg-center" style={{ width: `${pCenter}%` }} title={`Center: ${center}`} />}
        {pLeanRight > 0 && <div className="bias-segment seg-lean-right" style={{ width: `${pLeanRight}%` }} title={`Lean Right: ${leanRight}`} />}
        {pRight > 0 && <div className="bias-segment seg-right" style={{ width: `${pRight}%` }} title={`Right: ${right}`} />}
        {pUnrated > 0 && <div className="bias-segment seg-unrated" style={{ width: `${pUnrated}%` }} title={`Unrated: ${unrated}`} />}
      </div>
      {showLabels && (
        <div className="bias-bar-labels">
          <span>L: {leftGroupPct}% (L {left}, LL {leanLeft})</span>
          <span>Center: {centerPct}% ({center})</span>
          <span>R: {rightGroupPct}% (LR {leanRight}, R {right})</span>
          {blindspot && <span className="blindspot-badge">{blindspot.label}</span>}
        </div>
      )}
    </div>
  );
};
