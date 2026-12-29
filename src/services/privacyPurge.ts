import { bumpPurgeEpoch, ephemeralIdbClear } from '../lib/ephemeralIdb';
import { PurgeReport } from '../types';
import { p2pVotes } from './p2pVotes';
import { newsAudioPlayer } from './newsAudioPlayer';
import { terminateClusterWorker } from '../workers/clusterClient';
import { clearReadingHistory } from '../lib/readingHistory';
import { clearCustomFeeds } from './customFeeds';
import { clearRelayConfig, nostrRelayPool } from './nostrRelayPool';

const DEFAULT_TITLE = 'AggroNews — Multi-Perspective News & Media Bias Intelligence';
const FALLBACK_IDB_NAMES = [
  'aggronews-cache-v1',
  'keyval-store',
  'trystero_identity_v1',
  'transformers-cache',
  'onnxruntime',
];

let spaNavDepth = 0;

export function recordSpaNavigation(): void {
  spaNavDepth += 1;
}

export function getSpaNavigationDepth(): number {
  return spaNavDepth;
}

export function resetSpaNavigationDepth(): void {
  spaNavDepth = 0;
}

function deleteIndexedDbWithTimeout(name: string, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => finish(true);
      req.onerror = () => finish(false);
      req.onblocked = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

async function clearAllAccessibleCookies(): Promise<number> {
  const clearedNames = new Set<string>();

  // 1. Modern Cookie Store API (handles path/domain metadata precisely when available)
  try {
    const cookieStore = (window as unknown as {
      cookieStore?: {
        getAll?: () => Promise<Array<{ name: string; domain?: string; path?: string }>>;
        delete?: (opts: { name: string; domain?: string; path?: string } | string) => Promise<void>;
      };
    }).cookieStore;
    if (cookieStore?.getAll && cookieStore?.delete) {
      const cookies = await cookieStore.getAll();
      for (const c of cookies) {
        if (!c?.name) continue;
        clearedNames.add(c.name);
        try {
          await cookieStore.delete({
            name: c.name,
            path: c.path || '/',
            ...(c.domain ? { domain: c.domain } : {}),
          });
        } catch {
          try {
            await cookieStore.delete(c.name);
          } catch {}
        }
      }
    }
  } catch {}

  // 2. Classic document.cookie expiration matrix across path & domain prefixes
  try {
    if (typeof document !== 'undefined' && document.cookie) {
      const pairs = document.cookie.split(';');
      const host = window.location.hostname;
      const paths = Array.from(
        new Set(['/', '/AggroNews', '/AggroNews/', window.location.pathname || '/'])
      );
      const domains = Array.from(new Set(['', host, host ? `.${host}` : ''])).filter(
        (d, i, arr) => arr.indexOf(d) === i
      );

      for (const rawPair of pairs) {
        const eqIdx = rawPair.indexOf('=');
        const name = (eqIdx >= 0 ? rawPair.slice(0, eqIdx) : rawPair).trim();
        if (!name) continue;
        clearedNames.add(name);
        for (const p of paths) {
          for (const d of domains) {
            const domainAttr = d ? `; domain=${d}` : '';
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=${p}${domainAttr}; SameSite=Lax`;
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=${p}${domainAttr}`;
          }
        }
      }
    }
  } catch {}

  return clearedNames.size;
}

async function clearAllIndexedDbs(): Promise<number> {
  try {
    await ephemeralIdbClear();
  } catch {}

  if (typeof indexedDB === 'undefined') return 0;

  const names = new Set<string>(FALLBACK_IDB_NAMES);
  try {
    const idbWithList = indexedDB as unknown as {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof idbWithList.databases === 'function') {
      const list = await idbWithList.databases();
      for (const entry of list) {
        if (entry?.name) names.add(entry.name);
      }
    }
  } catch {}

  let deletedCount = 0;
  for (const name of names) {
    const ok = await deleteIndexedDbWithTimeout(name, 350);
    if (ok) deletedCount += 1;
  }
  return deletedCount;
}

async function clearAllCaches(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const keys = await caches.keys();
    let count = 0;
    await Promise.all(
      keys.map(async (key) => {
        try {
          if (await caches.delete(key)) count += 1;
        } catch {}
      })
    );
    return count;
  } catch {
    return 0;
  }
}

async function clearOpfsEntries(): Promise<number> {
  try {
    const navStorage = navigator?.storage as unknown as {
      getDirectory?: () => Promise<FileSystemDirectoryHandle & {
        keys?: () => AsyncIterable<string>;
        entries?: () => AsyncIterable<[string, FileSystemHandle]>;
      }>;
    };
    if (!navStorage || typeof navStorage.getDirectory !== 'function') return 0;
    const root = await navStorage.getDirectory();
    const names: string[] = [];
    if (typeof root.keys === 'function') {
      for await (const key of root.keys()) {
        names.push(key);
      }
    } else if (typeof root.entries === 'function') {
      for await (const [key] of root.entries()) {
        names.push(key);
      }
    }
    let removed = 0;
    for (const name of names) {
      try {
        await root.removeEntry(name, { recursive: true });
        removed += 1;
      } catch {}
    }
    return removed;
  } catch {
    return 0;
  }
}

async function unregisterAllServiceWorkers(): Promise<number> {
  try {
    if (!navigator?.serviceWorker?.getRegistrations) return 0;
    const regs = await navigator.serviceWorker.getRegistrations();
    let count = 0;
    for (const reg of regs) {
      try {
        if (await reg.unregister()) count += 1;
      } catch {}
    }
    return count;
  } catch {
    return 0;
  }
}

async function scrubBrowserHistoryAndRuntime(): Promise<number> {
  let rewound = 0;
  if (typeof window !== 'undefined' && typeof window.history !== 'undefined') {
    const depth = spaNavDepth;
    spaNavDepth = 0;
    if (depth > 0) {
      rewound = depth;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          window.removeEventListener('popstate', onPop);
          resolve();
        };
        const onPop = () => finish();
        const timer = setTimeout(finish, 150);
        window.addEventListener('popstate', onPop);
        try {
          window.history.go(-depth);
        } catch {
          finish();
        }
      });
    }

    try {
      const cleanUrl = window.location.pathname || '/';
      window.history.replaceState(null, '', cleanUrl);
    } catch {}
  }

  try {
    if (typeof document !== 'undefined') {
      document.title = DEFAULT_TITLE;
    }
  } catch {}

  try {
    if (typeof performance !== 'undefined') {
      performance.clearResourceTimings?.();
      performance.clearMarks?.();
      performance.clearMeasures?.();
    }
  } catch {}

  try {
    if (typeof window !== 'undefined') {
      window.getSelection?.()?.removeAllRanges?.();
    }
  } catch {}

  return rewound;
}

/**
 * Removes every client-side persistence, anonymous vote, cache, cookie,
 * local database, worker session, and JS-reachable history trace for this origin.
 */
export async function purgeAllClientData(): Promise<PurgeReport> {
  // Invalidate any in-flight live feed fetch cache writes
  bumpPurgeEpoch();

  // Snapshot initial localStorage key count before subsystems remove their own keys
  let initialLocalStorageCount = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      initialLocalStorageCount = localStorage.length;
    }
  } catch {}

  // 1. Retract P2P votes with tombstones, leave WebRTC room, wipe in-memory CRDT & salt
  const votesRetracted = await p2pVotes.purgeAllVotesAndDisconnect().catch(() => 0);

  // 2. Stop playback, revoke blob URLs, terminate Web Workers
  let workersTerminated = 0;
  try {
    if (newsAudioPlayer.purgeAndReset()) workersTerminated += 1;
  } catch {}
  try {
    if (terminateClusterWorker()) workersTerminated += 1;
  } catch {}

  // 3. Clear reading history, custom RSS feeds, and relay config (including in-memory fallbacks)
  try {
    clearReadingHistory();
  } catch {}
  try {
    clearCustomFeeds();
  } catch {}
  try {
    clearRelayConfig();
    nostrRelayPool.disconnectAll();
  } catch {}

  // 4. Clear localStorage, sessionStorage & reset color-scheme meta
  let localStorageKeysCleared = initialLocalStorageCount;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorageKeysCleared = Math.max(initialLocalStorageCount, localStorage.length);
      localStorage.clear();
    }
  } catch {}

  let sessionStorageKeysCleared = 0;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorageKeysCleared = sessionStorage.length;
      sessionStorage.clear();
    }
  } catch {}

  try {
    const metaTag = document?.querySelector?.('meta[name="color-scheme"]');
    if (metaTag) metaTag.setAttribute('content', 'light dark');
  } catch {}

  // 5. Clear cookies, IndexedDBs, Cache Storage, OPFS, Service Workers
  const [cookiesCleared, indexedDbsDeleted, cachesDeleted, opfsEntriesRemoved, serviceWorkersUnregistered] =
    await Promise.all([
      clearAllAccessibleCookies(),
      clearAllIndexedDbs(),
      clearAllCaches(),
      clearOpfsEntries(),
      unregisterAllServiceWorkers(),
    ]);

  // 6. Rewind intra-session SPA history, clear URL hash/query/state, title, perf buffers, selection
  const historyEntriesRewound = await scrubBrowserHistoryAndRuntime();

  // 7. Re-open clean BroadcastChannel listener (no stored salt or votes until user votes again)
  try {
    p2pVotes.reinitializeCleanSession();
  } catch {}

  return {
    votesRetracted,
    localStorageKeysCleared,
    sessionStorageKeysCleared,
    cookiesCleared,
    indexedDbsDeleted,
    cachesDeleted,
    opfsEntriesRemoved,
    serviceWorkersUnregistered,
    historyEntriesRewound,
    workersTerminated,
    completedAt: new Date().toISOString(),
  };
}
