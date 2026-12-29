import { RawArticle, OutletInfo, StoryCluster } from '../types';
import { buildStoryClusters } from '../lib/clustering';

export async function clusterArticlesAsync(
  articles: RawArticle[],
  registry: Record<string, OutletInfo>
): Promise<StoryCluster[]> {
  if (!articles || articles.length === 0) return [];

  if (typeof window !== 'undefined' && window.Worker) {
    try {
      return await new Promise<StoryCluster[]>((resolve, reject) => {
        const worker = new Worker(new URL('./cluster.worker.ts', import.meta.url), {
          type: 'module',
        });
        const workerId = Math.random().toString(36).substring(2, 9);

        const timeout = setTimeout(() => {
          worker.terminate();
          resolve(buildStoryClusters(articles, registry));
        }, 8000);

        worker.onmessage = (event) => {
          clearTimeout(timeout);
          worker.terminate();
          if (event.data?.error) {
            reject(new Error(event.data.error));
          } else {
            resolve(event.data.clusters || []);
          }
        };

        worker.onerror = () => {
          clearTimeout(timeout);
          worker.terminate();
          resolve(buildStoryClusters(articles, registry));
        };

        worker.postMessage({ id: workerId, articles, registry });
      });
    } catch {
      // Fallback
    }
  }

  return buildStoryClusters(articles, registry);
}
