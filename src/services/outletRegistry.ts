/// <reference types="vite/client" />
import { OutletInfo } from '../types';

let cachedRegistry: Record<string, OutletInfo> | null = null;
let registryPromise: Promise<Record<string, OutletInfo>> | null = null;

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
      const registry: Record<string, OutletInfo> = {};
      const list: OutletInfo[] = Array.isArray(data) ? data : data.outlets || [];
      for (const outlet of list) {
        if (outlet.domain) {
          const norm = normalizeDomain(outlet.domain);
          registry[norm] = outlet;
        }
      }
      cachedRegistry = registry;
      return registry;
    } catch (err) {
      console.warn('Failed to load outlet registry, using empty registry fallback', err);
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
    for (const [_, val] of u.searchParams.entries()) {
      if (val.startsWith('http://') || val.startsWith('https://')) {
        try {
          const inner = new URL(val);
          return normalizeDomain(inner.hostname);
        } catch {}
      }
    }
    return normalizeDomain(u.hostname);
  } catch {
    return null;
  }
}

export function resolveOutlet(
  registry: Record<string, OutletInfo>,
  domain: string,
  sourceName?: string
): OutletInfo {
  const normDomain = normalizeDomain(domain);

  if (registry[normDomain]) {
    return registry[normDomain];
  }

  for (const regDomain of Object.keys(registry)) {
    if (normDomain === regDomain || normDomain.endsWith('.' + regDomain)) {
      return registry[regDomain];
    }
  }

  if (sourceName) {
    const cleanSource = sourceName.trim().toLowerCase();
    for (const regDomain of Object.keys(registry)) {
      const outlet = registry[regDomain];
      if (outlet.name.toLowerCase() === cleanSource) {
        return outlet;
      }
      if (outlet.aliases && outlet.aliases.some(a => a.toLowerCase() === cleanSource)) {
        return outlet;
      }
    }
    for (const regDomain of Object.keys(registry)) {
      const outlet = registry[regDomain];
      if (cleanSource.includes(outlet.name.toLowerCase()) || outlet.name.toLowerCase().includes(cleanSource)) {
        return outlet;
      }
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
  };
}
