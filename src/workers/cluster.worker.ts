import { analyzeAndClusterCorpus } from '../lib/clustering';
import { BiasAlgoConfig, OutletInfo, RawArticle } from '../types';

self.onmessage = (
  event: MessageEvent<{
    id: string;
    articles: RawArticle[];
    registry: Record<string, OutletInfo>;
    algoConfig?: Partial<BiasAlgoConfig>;
  }>
) => {
  const { id, articles, registry, algoConfig } = event.data;
  try {
    const result = analyzeAndClusterCorpus(articles, registry, algoConfig);
    self.postMessage({ id, clusters: result.clusters, outletStats: result.outletStats });
  } catch (err: any) {
    self.postMessage({ id, error: err?.message || 'Clustering failed' });
  }
};
