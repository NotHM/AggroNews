import { BiasAlgoConfig, OutletEmpiricalStats, OutletInfo, RawArticle, StoryCluster } from '../types';
import { analyzeAndClusterCorpus } from '../lib/clustering';

let worker: Worker | null = null;
let reqCounter = 0;

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./cluster.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return null;
    }
  }
  return worker;
}

export async function analyzeAndClusterAsync(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>,
  algoConfig?: Partial<BiasAlgoConfig>
): Promise<{ clusters: StoryCluster[]; outletStats: OutletEmpiricalStats[] }> {
  const w = getWorker();
  if (!w) {
    return analyzeAndClusterCorpus(articles, registry, algoConfig);
  }

  return new Promise(resolve => {
    const id = `req-${++reqCounter}`;
    const timeout = setTimeout(() => {
      w.removeEventListener('message', handler);
      resolve(analyzeAndClusterCorpus(articles, registry, algoConfig));
    }, 10000);

    const handler = (event: MessageEvent) => {
      if (event.data?.id !== id) return;
      clearTimeout(timeout);
      w.removeEventListener('message', handler);
      if (event.data.error) {
        resolve(analyzeAndClusterCorpus(articles, registry, algoConfig));
      } else {
        resolve({
          clusters: event.data.clusters || [],
          outletStats: event.data.outletStats || [],
        });
      }
    };

    w.addEventListener('message', handler);
    try {
      w.postMessage({ id, articles, registry, algoConfig });
    } catch {
      clearTimeout(timeout);
      w.removeEventListener('message', handler);
      resolve(analyzeAndClusterCorpus(articles, registry, algoConfig));
    }
  });
}

export async function clusterArticlesAsync(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>,
  algoConfig?: Partial<BiasAlgoConfig>
): Promise<StoryCluster[]> {
  const res = await analyzeAndClusterAsync(articles, registry, algoConfig);
  return res.clusters;
}

export function terminateClusterWorker(): boolean {
  if (!worker) return false;
  try {
    worker.terminate();
  } catch {}
  worker = null;
  return true;
}
