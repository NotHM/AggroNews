import { StoryCluster } from '../types';

export interface ParsedSearchQuery {
  isEmpty: boolean;
  raw: string;
  terms: string[];
  stemmedTerms: string[];
  phrases: string[];
  excluded: string[];
  filters: {
    outlets: string[];
    biases: string[];
    topics: string[];
    owners: string[];
  };
  highlightTerms: string[];
}

export interface ClusterSearchDoc {
  id: string;
  headlineNorm: string;
  headlineTokens: Set<string>;
  headlineStems: Set<string>;
  outletsNorm: string;
  outletsTokens: Set<string>;
  outletsStems: Set<string>;
  articleTitlesNorm: string;
  articleTitlesTokens: Set<string>;
  articleTitlesStems: Set<string>;
  leadAndMetaNorm: string;
  leadAndMetaTokens: Set<string>;
  leadAndMetaStems: Set<string>;
  articleDescsNorm: string;
  articleDescsTokens: Set<string>;
  articleDescsStems: Set<string>;
  ownersNorm: string;
  biasSet: Set<string>;
  categoryNorm: string;
  primaryVocab: string[];
}

export interface SearchRankResult {
  results: StoryCluster[];
  scores: Map<string, number>;
  highlightTerms: string[];
  didFuzzyFallback: boolean;
  parsed: ParsedSearchQuery;
}

export function normalizeSearchText(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201a\u201b`´]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2013\u2014\u2015\u2212]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchWords(normalized: string): string[] {
  if (!normalized) return [];
  return normalized
    .split(/[^a-z0-9']+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t.length >= 2);
}

export function lightStemSearchToken(token: string): string {
  let t = token.replace(/'s$/, '');
  if (t.length >= 5) {
    if (t.endsWith('ies')) return `${t.slice(0, -3)}y`;
    if (t.endsWith('ing') && t.length >= 6) return t.slice(0, -3);
    if (t.endsWith('ed') && t.length >= 5) return t.slice(0, -2);
    if (t.endsWith('es') && (t.endsWith('ses') || t.endsWith('xes') || t.endsWith('zes') || t.endsWith('ches') || t.endsWith('shes'))) {
      return t.slice(0, -2);
    }
    if (t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  } else if (t.length === 4 && t.endsWith('s') && !t.endsWith('ss')) {
    return t.slice(0, -1);
  }
  return t;
}

function buildTokenSets(norm: string): { tokens: Set<string>; stems: Set<string> } {
  const words = tokenizeSearchWords(norm);
  const tokens = new Set<string>();
  const stems = new Set<string>();
  for (const w of words) {
    tokens.add(w);
    tokens.add(w.replace(/'s$/, ''));
    stems.add(lightStemSearchToken(w));
  }
  return { tokens, stems };
}

export function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const raw = rawQuery || '';
  const cleaned = normalizeSearchText(raw);
  const parsed: ParsedSearchQuery = {
    isEmpty: cleaned.length === 0,
    raw,
    terms: [],
    stemmedTerms: [],
    phrases: [],
    excluded: [],
    filters: { outlets: [], biases: [], topics: [], owners: [] },
    highlightTerms: [],
  };

  if (parsed.isEmpty) return parsed;

  // Match optional negated phrase, quoted phrase, field:value, or plain token
  const pattern = /(-?"[^"]+"|\S+)/g;
  const matches = cleaned.match(pattern) || [];

  for (const tok of matches) {
    if (tok.startsWith('-"') && tok.endsWith('"') && tok.length > 3) {
      const phrase = tok.slice(2, -1).trim();
      if (phrase) parsed.excluded.push(phrase);
      continue;
    }
    if (tok.startsWith('"') && tok.endsWith('"') && tok.length > 2) {
      const phrase = tok.slice(1, -1).trim();
      if (phrase) {
        parsed.phrases.push(phrase);
        parsed.highlightTerms.push(phrase);
      }
      continue;
    }

    const fieldMatch = tok.match(/^(outlet|site|source|bias|topic|owner):(.+)$/);
    if (fieldMatch) {
      const key = fieldMatch[1];
      const val = fieldMatch[2].replace(/^["']|["']$/g, '').trim();
      if (!val) continue;
      if (key === 'outlet' || key === 'site' || key === 'source') {
        parsed.filters.outlets.push(val);
      } else if (key === 'bias') {
        parsed.filters.biases.push(val);
      } else if (key === 'topic') {
        parsed.filters.topics.push(val);
      } else if (key === 'owner') {
        parsed.filters.owners.push(val);
      }
      continue;
    }

    if (tok.startsWith('-') && tok.length > 2) {
      const neg = tok.slice(1).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
      if (neg) parsed.excluded.push(neg);
      continue;
    }

    const subTokens = tokenizeSearchWords(tok);
    for (const w of subTokens) {
      const base = w.replace(/'s$/, '');
      if (!base) continue;
      parsed.terms.push(base);
      parsed.stemmedTerms.push(lightStemSearchToken(base));
      parsed.highlightTerms.push(base);
    }
  }

  parsed.isEmpty =
    parsed.terms.length === 0 &&
    parsed.phrases.length === 0 &&
    parsed.excluded.length === 0 &&
    parsed.filters.outlets.length === 0 &&
    parsed.filters.biases.length === 0 &&
    parsed.filters.topics.length === 0 &&
    parsed.filters.owners.length === 0;

  return parsed;
}

export function buildClusterSearchDoc(cluster: StoryCluster): ClusterSearchDoc {
  const headlineNorm = normalizeSearchText(cluster.headline);
  const hlSets = buildTokenSets(headlineNorm);

  const outletParts: string[] = [];
  const titleParts: string[] = [];
  const descParts: string[] = [];
  const ownerParts: string[] = [];
  const biasSet = new Set<string>();

  for (const art of cluster.articles) {
    if (art.sourceName) outletParts.push(art.sourceName);
    if (art.outlet?.name) outletParts.push(art.outlet.name);
    if (art.domain) outletParts.push(art.domain);
    if (art.outlet?.domain) outletParts.push(art.outlet.domain);
    if (art.outlet?.aliases) outletParts.push(...art.outlet.aliases);
    if (art.title) titleParts.push(art.title);
    if (art.description) descParts.push(art.description);
    if (art.outlet?.owner) ownerParts.push(art.outlet.owner);
    if (art.outlet?.ownershipType) ownerParts.push(art.outlet.ownershipType);

    const effBias = art.analysis?.predictedBias || art.outlet?.bias || 'unrated';
    biasSet.add(effBias);
    if (effBias === 'lean-left') biasSet.add('left');
    if (effBias === 'lean-right') biasSet.add('right');
  }

  const outletsNorm = normalizeSearchText(outletParts.join(' '));
  const outSets = buildTokenSets(outletsNorm);

  const articleTitlesNorm = normalizeSearchText(titleParts.join(' | '));
  const titleSets = buildTokenSets(articleTitlesNorm);

  // IMPORTANT: Index ONLY Paragraph 1 (factual lead), keywords, category, framing & owners.
  // Exclude generated Paragraph 2 boilerplate ("billionaire", "left", "outlets", etc.).
  const leadParagraph =
    cluster.summaryParagraphs && cluster.summaryParagraphs.length > 0
      ? cluster.summaryParagraphs[0]
      : (cluster.summary || '').split(/\n{2,}/)[0] || '';

  const framingTerms = cluster.framing
    ? [
        ...cluster.framing.leftTerms,
        ...cluster.framing.centerTerms,
        ...cluster.framing.rightTerms,
      ]
    : [];

  const leadAndMetaNorm = normalizeSearchText(
    [
      leadParagraph,
      cluster.category,
      ...(cluster.keywords || []),
      ...framingTerms,
      ...ownerParts,
    ].join(' ')
  );
  const leadSets = buildTokenSets(leadAndMetaNorm);

  const articleDescsNorm = normalizeSearchText(descParts.join(' '));
  const descSets = buildTokenSets(articleDescsNorm);

  const ownersNorm = normalizeSearchText(ownerParts.join(' '));

  const primaryVocabSet = new Set<string>();
  for (const t of hlSets.tokens) if (t.length >= 4) primaryVocabSet.add(t);
  for (const t of outSets.tokens) if (t.length >= 4) primaryVocabSet.add(t);
  for (const t of titleSets.tokens) if (t.length >= 4) primaryVocabSet.add(t);

  return {
    id: cluster.id,
    headlineNorm,
    headlineTokens: hlSets.tokens,
    headlineStems: hlSets.stems,
    outletsNorm,
    outletsTokens: outSets.tokens,
    outletsStems: outSets.stems,
    articleTitlesNorm,
    articleTitlesTokens: titleSets.tokens,
    articleTitlesStems: titleSets.stems,
    leadAndMetaNorm,
    leadAndMetaTokens: leadSets.tokens,
    leadAndMetaStems: leadSets.stems,
    articleDescsNorm,
    articleDescsTokens: descSets.tokens,
    articleDescsStems: descSets.stems,
    ownersNorm,
    biasSet,
    categoryNorm: normalizeSearchText(cluster.category),
    primaryVocab: Array.from(primaryVocabSet),
  };
}

export function buildClusterSearchIndex(clusters: StoryCluster[]): Map<string, ClusterSearchDoc> {
  const index = new Map<string, ClusterSearchDoc>();
  for (const cluster of clusters) {
    index.set(cluster.id, buildClusterSearchDoc(cluster));
  }
  return index;
}

function damerauLevenshteinAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;

  if (la === lb) {
    let diff = 0;
    let firstIdx = -1;
    let secondIdx = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        diff += 1;
        if (diff === 1) firstIdx = i;
        else if (diff === 2) secondIdx = i;
        else return false;
      }
    }
    if (diff === 1) return true;
    // Adjacent transposition ("ukriane" <-> "ukraine")
    return (
      diff === 2 &&
      secondIdx === firstIdx + 1 &&
      a[firstIdx] === b[secondIdx] &&
      a[secondIdx] === b[firstIdx]
    );
  }

  // Single insertion / deletion
  const shorter = la < lb ? a : b;
  const longer = la < lb ? b : a;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      j += 1;
    }
  }
  return true;
}

function matchFieldTerm(
  term: string,
  stem: string,
  tokens: Set<string>,
  stems: Set<string>
): 'exact' | 'prefix' | null {
  if (tokens.has(term) || stems.has(stem)) return 'exact';
  if (term.length >= 3) {
    for (const tok of tokens) {
      if (tok.startsWith(term)) return 'prefix';
    }
  }
  return null;
}

function matchesMetadataFilters(doc: ClusterSearchDoc, parsed: ParsedSearchQuery): boolean {
  for (const out of parsed.filters.outlets) {
    if (!doc.outletsNorm.includes(out)) return false;
  }
  for (const b of parsed.filters.biases) {
    const normBias = b.replace(/\s+/g, '-');
    if (!doc.biasSet.has(normBias)) return false;
  }
  for (const t of parsed.filters.topics) {
    if (!doc.categoryNorm.includes(t)) return false;
  }
  for (const o of parsed.filters.owners) {
    if (!doc.ownersNorm.includes(o)) return false;
  }
  for (const ex of parsed.excluded) {
    if (
      doc.headlineNorm.includes(ex) ||
      doc.articleTitlesNorm.includes(ex) ||
      doc.outletsNorm.includes(ex) ||
      doc.leadAndMetaNorm.includes(ex)
    ) {
      return false;
    }
  }
  for (const phrase of parsed.phrases) {
    if (
      !doc.headlineNorm.includes(phrase) &&
      !doc.articleTitlesNorm.includes(phrase) &&
      !doc.leadAndMetaNorm.includes(phrase) &&
      !doc.articleDescsNorm.includes(phrase)
    ) {
      return false;
    }
  }
  return true;
}

export function searchAndRankClusters(
  clusters: StoryCluster[],
  rawQuery: string,
  providedIndex?: Map<string, ClusterSearchDoc>
): SearchRankResult {
  const parsed = parseSearchQuery(rawQuery);
  const scores = new Map<string, number>();

  if (parsed.isEmpty) {
    return {
      results: clusters,
      scores,
      highlightTerms: [],
      didFuzzyFallback: false,
      parsed,
    };
  }

  const index = providedIndex ?? buildClusterSearchIndex(clusters);

  const runPass = (allowFuzzy: boolean) => {
    const matched: StoryCluster[] = [];
    const fuzzyHits = new Set<string>();

    for (const cluster of clusters) {
      const doc = index.get(cluster.id);
      if (!doc) continue;
      if (!matchesMetadataFilters(doc, parsed)) continue;

      let score = 0;
      let allTermsMatched = true;

      for (const phrase of parsed.phrases) {
        if (doc.headlineNorm.includes(phrase)) score += 12;
        else if (doc.articleTitlesNorm.includes(phrase)) score += 7;
        else if (doc.leadAndMetaNorm.includes(phrase)) score += 4;
        else score += 2;
      }

      for (let i = 0; i < parsed.terms.length; i++) {
        const term = parsed.terms[i];
        const stem = parsed.stemmedTerms[i];

        let termScore = 0;
        const hlMatch = matchFieldTerm(term, stem, doc.headlineTokens, doc.headlineStems);
        if (hlMatch === 'exact') termScore = Math.max(termScore, 5.0);
        else if (hlMatch === 'prefix') termScore = Math.max(termScore, 3.5);

        const outMatch = matchFieldTerm(term, stem, doc.outletsTokens, doc.outletsStems);
        if (outMatch === 'exact') termScore = Math.max(termScore, 4.2);
        else if (outMatch === 'prefix') termScore = Math.max(termScore, 3.0);

        const titleMatch = matchFieldTerm(term, stem, doc.articleTitlesTokens, doc.articleTitlesStems);
        if (titleMatch === 'exact') termScore = Math.max(termScore, 2.8);
        else if (titleMatch === 'prefix') termScore = Math.max(termScore, 2.0);

        const leadMatch = matchFieldTerm(term, stem, doc.leadAndMetaTokens, doc.leadAndMetaStems);
        if (leadMatch === 'exact') termScore = Math.max(termScore, 1.8);
        else if (leadMatch === 'prefix') termScore = Math.max(termScore, 1.2);

        const descMatch = matchFieldTerm(term, stem, doc.articleDescsTokens, doc.articleDescsStems);
        if (descMatch === 'exact') termScore = Math.max(termScore, 1.0);
        else if (descMatch === 'prefix') termScore = Math.max(termScore, 0.7);

        if (termScore === 0 && allowFuzzy && term.length >= 5) {
          for (const vocabWord of doc.primaryVocab) {
            if (damerauLevenshteinAtMostOne(term, vocabWord)) {
              termScore = 2.2;
              fuzzyHits.add(vocabWord);
              break;
            }
          }
        }

        if (termScore === 0) {
          allTermsMatched = false;
          break;
        }
        score += termScore;
      }

      if (allTermsMatched) {
        score += 0.01 * Math.min(100, cluster.rankScore);
        scores.set(cluster.id, Number(score.toFixed(3)));
        matched.push(cluster);
      }
    }

    matched.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0));
    return { matched, fuzzyHits };
  };

  const pass1 = runPass(false);
  if (pass1.matched.length > 0 || !parsed.terms.some((t) => t.length >= 5)) {
    return {
      results: pass1.matched,
      scores,
      highlightTerms: parsed.highlightTerms,
      didFuzzyFallback: false,
      parsed,
    };
  }

  const pass2 = runPass(true);
  return {
    results: pass2.matched,
    scores,
    highlightTerms: Array.from(new Set([...parsed.highlightTerms, ...pass2.fuzzyHits])),
    didFuzzyFallback: pass2.matched.length > 0,
    parsed,
  };
}

export function splitHighlightSegments(
  text: string,
  highlightTerms: string[]
): Array<{ text: string; match: boolean }> {
  if (!text || !highlightTerms || highlightTerms.length === 0) {
    return [{ text, match: false }];
  }

  const normalizedTerms = Array.from(
    new Set(
      highlightTerms
        .map((t) => normalizeSearchText(t))
        .filter((t) => t.length >= 2)
    )
  ).sort((a, b) => b.length - a.length);

  if (normalizedTerms.length === 0) {
    return [{ text, match: false }];
  }

  // Build regex matching curly apostrophes interchangeably with straight apostrophes
  const escapedParts = normalizedTerms.map((term) =>
    term
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/'/g, "['\\u2018\\u2019]")
  );

  const re = new RegExp(`(${escapedParts.join('|')})`, 'gi');
  const segments: Array<{ text: string; match: boolean }> = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, m.index), match: false });
    }
    segments.push({ text: m[0], match: true });
    lastIndex = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex += 1;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), match: false });
  }

  return segments.length > 0 ? segments : [{ text, match: false }];
}
