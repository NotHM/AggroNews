import React, { useState } from 'react';
import { PurgeReport } from '../types';
import { purgeAllClientData } from '../services/privacyPurge';

interface PrivacyPillButtonProps {
  onPurgeComplete: (report: PurgeReport) => void;
  id?: string;
}

export const PrivacyPillButton: React.FC<PrivacyPillButtonProps> = ({
  onPurgeComplete,
  id = 'privacy-pill-purge-btn',
}) => {
  const [busy, setBusy] = useState(false);
  const [justWiped, setJustWiped] = useState(false);

  const handlePurge = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const report = await purgeAllClientData();
      setJustWiped(true);
      onPurgeComplete(report);
      setTimeout(() => setJustWiped(false), 2600);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      id={id}
      type="button"
      className={`privacy-pill-btn ${busy ? 'is-wiping' : ''} ${justWiped ? 'is-wiped' : ''}`}
      onClick={handlePurge}
      disabled={busy}
      aria-label="Purge All — remove all likes, reading history, cookies, local databases, caches, and browser history state"
      title="Removes all P2P likes, reading history, cookies, localStorage, sessionStorage, IndexedDB, Cache Storage, OPFS, workers, and session history state"
    >
      <span className="capsule-pill-graphic" aria-hidden="true">
        <span className="pill-half-left" />
        <span className="pill-half-right" />
      </span>
      <span className="privacy-pill-label">
        {justWiped ? 'Wiped Clean' : busy ? 'Wiping...' : 'Purge All'}
      </span>
    </button>
  );
};
