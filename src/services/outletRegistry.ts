/// <reference types="vite/client" />
import { OutletInfo } from '../types';

let cachedRegistry: Record<string, OutletInfo> | null = null;
let registryPromise: Promise<Record<string, OutletInfo>> | null = null;

export function parseOutletRegistryPayload(data: unknown): Record<string, OutletInfo> {
  const registry: Record<string, OutletInfo> = {};
  if (!data || typeof data !== 'object') {
    return registry;
  }

  let list: OutletInfo[] = [];
  if (Array.isArray(data)) {
    list = data as OutletInfo[];
  } else if ('outlets' in data && Array.isArray((data as { outlets?: unknown }).outlets)) {
    list = (data as { outlets: OutletInfo[] }).outlets;
  } else {
    list = Object.entries(data as Record<string, unknown>)
      .filter(([, value]) => value && typeof value === 'object' && 'bias' in (value as Record<string, unknown>))
      .map(([key, value]) => {
        const entry = value as OutletInfo;
        return entry.domain ? entry : { ...entry, domain: key };
      });
  }

  for (const outlet of list) {
    if (outlet && outlet.domain) {
      const norm = normalizeDomain(outlet.domain);
      if (norm) {
        registry[norm] = { ...outlet, domain: norm };
      }
    }
  }
  return registry;
}

export async function loadOutletRegistry(): Promise<Record<string, OutletInfo>> {
  if (cachedRegistry) return cachedRegistry;
  if (registryPromise) return registryPromise;

  registryPromise = (async () => {
    try {
      const baseUrl = (import.meta as any).env?.BASE_URL || '/';
      const url = `${baseUrl.endsWith('/') ? baseUrl : baseUrl + '/'}data/outlets.json`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to load outlets.json: ${res.status}`);
      }
      const data = await res.json();
      const registry = parseOutletRegistryPayload(data);
      cachedRegistry = registry;
      return registry;
    } catch (err) {
      console.warn('Failed to load outlet registry, using empty registry fallback', err);
      registryPromise = null;
      return {};
    }
  })();

  return registryPromise;
}

export function normalizeDomain(input: string): string {
  if (!input) return '';
  let clean = input.trim().toLowerCase();
  if (clean.includes('://')) {
    try {
      const u = new URL(clean);
      clean = u.hostname;
    } catch {
      clean = clean.replace(/^[a-z]+:\/\//, '');
    }
  }
  const slashIdx = clean.indexOf('/');
  if (slashIdx !== -1) {
    clean = clean.substring(0, slashIdx);
  }
  const portIdx = clean.indexOf(':');
  if (portIdx !== -1) {
    clean = clean.substring(0, portIdx);
  }

  const prefixes = ['www.', 'm.', 'mobile.', 'amp.', 'edition.', 'feeds.', 'rss.', 'moxie.'];
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of prefixes) {
      if (clean.startsWith(p)) {
        clean = clean.substring(p.length);
        changed = true;
      }
    }
  }
  return clean.trim();
}

export function extractDomainFromIconUrl(iconUrl?: string): string | null {
  if (!iconUrl) return null;
  try {
    if (iconUrl.includes('url=')) {
      const parsed = new URL(iconUrl.startsWith('http') ? iconUrl : `https://${iconUrl}`);
      const targetUrl = parsed.searchParams.get('url');
      if (targetUrl) {
        return normalizeDomain(targetUrl);
      }
    }
    const u = new URL(iconUrl.startsWith('http') ? iconUrl : `https://${iconUrl}`);
    for (const [, val] of u.searchParams.entries()) {
      if (val.startsWith('http://') || val.startsWith('https://')) {
        try {
          const inner = new URL(val);
          return normalizeDomain(inner.hostname);
        } catch {
          // ignore malformed inner URL
        }
      }
    }
    return normalizeDomain(u.hostname);
  } catch {
    return null;
  }
}

function normalizeLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function resolveOutlet(
  registry: Record<string, OutletInfo>,
  domain: string,
  sourceName?: string
): OutletInfo {
  const normDomain = normalizeDomain(domain);

  if (normDomain && registry[normDomain]) {
    return registry[normDomain];
  }

  if (normDomain) {
    const keys = Object.keys(registry);
    // Prefer longest suffix match first (e.g. abcnews.go.com before go.com)
    let bestMatch: OutletInfo | null = null;
    let bestLen = 0;
    for (const regDomain of keys) {
      if (normDomain === regDomain || normDomain.endsWith('.' + regDomain)) {
        if (regDomain.length > bestLen) {
          bestLen = regDomain.length;
          bestMatch = registry[regDomain];
        }
      }
    }
    if (bestMatch) return bestMatch;
  }

  if (sourceName) {
    const cleanSource = sourceName.trim().toLowerCase();
    const compactSource = normalizeLabel(cleanSource);
    const keys = Object.keys(registry);

    // Exact name or alias match (case- and punctuation-insensitive)
    for (const regDomain of keys) {
      const outlet = registry[regDomain];
      if (outlet.name.toLowerCase() === cleanSource || normalizeLabel(outlet.name) === compactSource) {
        return outlet;
      }
      if (outlet.aliases && outlet.aliases.some(a => a.toLowerCase() === cleanSource || normalizeLabel(a) === compactSource)) {
        return outlet;
      }
    }

    // Safe substring fallback only for sufficiently long labels to prevent false positives like "it" or "us"
    if (cleanSource.length >= 4) {
      let bestAliasMatch: OutletInfo | null = null;
      let bestAliasLen = 0;
      for (const regDomain of keys) {
        const outlet = registry[regDomain];
        const nameLower = outlet.name.toLowerCase();
        if (nameLower.length >= 4 && (cleanSource.includes(nameLower) || nameLower.includes(cleanSource))) {
          if (nameLower.length > bestAliasLen) {
            bestAliasLen = nameLower.length;
            bestAliasMatch = outlet;
          }
        }
        if (outlet.aliases) {
          for (const alias of outlet.aliases) {
            const alLower = alias.toLowerCase();
            if (alLower.length >= 4 && (cleanSource.includes(alLower) || (cleanSource.length >= 6 && alLower.includes(cleanSource)))) {
              if (alLower.length > bestAliasLen) {
                bestAliasLen = alLower.length;
                bestAliasMatch = outlet;
              }
            }
          }
        }
      }
      if (bestAliasMatch) return bestAliasMatch;
    }
  }

  return {
    domain: normDomain || domain || 'unknown',
    name: sourceName || normDomain || 'Unknown Source',
    bias: 'unrated',
    biasScore: 0,
    factuality: 'unknown',
    ownershipType: 'unknown',
    owner: 'Unknown',
    country: 'INTL',
    paywall: false,
    accessTier: 'free',
  };
}

export function mergeRegistryWithOverrides(
  base: Record<string, OutletInfo>,
  overrides: Record<string, Partial<OutletInfo>>
): Record<string, OutletInfo> {
  const merged: Record<string, OutletInfo> = { ...base };
  for (const [rawDomain, patch] of Object.entries(overrides)) {
    const dom = normalizeDomain(rawDomain);
    if (!dom) continue;
    const prev = merged[dom];
    const paywall = patch.paywall ?? prev?.paywall ?? false;
    const accessTier =
      patch.accessTier ??
      (patch.paywall !== undefined
        ? patch.paywall
          ? 'hard-paywall'
          : 'free'
        : prev?.accessTier ?? (paywall ? 'hard-paywall' : 'free'));
    merged[dom] = {
      domain: dom,
      name: patch.name || prev?.name || dom,
      bias: patch.bias ?? prev?.bias ?? 'unrated',
      biasScore: patch.biasScore ?? prev?.biasScore ?? 0,
      factuality: patch.factuality ?? prev?.factuality ?? 'unknown',
      ownershipType: patch.ownershipType ?? prev?.ownershipType ?? 'unknown',
      owner: patch.owner || prev?.owner || 'Custom Feed',
      country: patch.country || prev?.country || 'INTL',
      paywall,
      accessTier,
      aliases: patch.aliases ?? prev?.aliases,
    };
  }
  return merged;
}

const PAYWALL_URL_PATTERN = /\/(subscriber|subscribers|premium|exclusives|paid-only|members-only)(\/|$|\?)/i;

export function getArticleAccessTier(
  article: Pick<import('../types').EnrichedArticle, 'url' | 'outlet'>
): 'free' | 'metered' | 'hard-paywall' {
  const declared = article.outlet?.accessTier;
  if (declared === 'hard-paywall' || declared === 'metered') {
    return declared;
  }
  if (article.outlet?.paywall) {
    return 'hard-paywall';
  }
  if (article.url && PAYWALL_URL_PATTERN.test(article.url)) {
    return 'hard-paywall';
  }
  return 'free';
}

export function isArticleExcludedByPaywall(
  article: Pick<import('../types').EnrichedArticle, 'url' | 'outlet'>,
  mode: import('../types').PaywallFilterMode
): boolean {
  if (mode === 'show-all') return false;
  const tier = getArticleAccessTier(article);
  if (mode === 'hide-hard') {
    return tier === 'hard-paywall';
  }
  return tier === 'hard-paywall' || tier === 'metered' || Boolean(article.outlet?.paywall);
}

export function isArticleEligibleForFactuality(
  article: Pick<import('../types').EnrichedArticle, 'outlet' | 'analysis'>,
  mode: import('../types').FactualityFilterMode
): boolean {
  if (mode === 'any') return true;
  const fact = article.outlet?.factuality || 'unknown';
  if (mode === 'very-high-only') {
    return fact === 'very-high';
  }
  if (fact === 'very-high' || fact === 'high') {
    return true;
  }
  // Allow unrated/custom RSS articles only when AggroBias flags them as objective & low-spin
  if (fact === 'unknown' && article.analysis) {
    return (
      article.analysis.objectivityScore >= 80 &&
      article.analysis.sensationalismLevel === 'low'
    );
  }
  return false;
}

