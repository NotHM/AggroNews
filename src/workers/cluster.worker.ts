import { buildStoryClusters } from '../lib/clustering';
import { RawArticle, OutletInfo } from '../types';

self.onmessage = (event: MessageEvent<{ id: string; articles: RawArticle[]; registry: Record<string, OutletInfo> }>) => {
  const { id, articles, registry } = event.data;
  try {
    const clusters = buildStoryClusters(articles, registry);
    self.postMessage({ id, clusters });
  } catch (err: any) {
    self.postMessage({ id, error: err?.message || 'Clustering failed' });
  }
};
