import { BroadcastSegment, StoryCluster } from '../types';

export const TARGET_CATCHUP_SECONDS = 3600; // 60:00 (1 hour)
const ESTIMATED_WORDS_PER_SECOND = 2.45; // ~147 wpm broadcast pace

const PRESERVED_ACRONYMS = new Set([
  'US', 'USA', 'UK', 'EU', 'UN', 'NATO', 'AI', 'CEO', 'CFO', 'CTO',
  'FBI', 'CIA', 'NSA', 'DHS', 'EPA', 'FDA', 'CDC', 'WHO', 'IMF', 'WTO',
  'SEC', 'FTC', 'FCC', 'DOJ', 'DOD', 'ICE', 'IRS', 'CPI', 'GDP', 'GOP',
  'DNC', 'RNC', 'NASA', 'NOAA', 'OPEC', 'WSJ', 'BBC', 'CNN', 'NPR', 'NYT',
  'ABC', 'CBS', 'NBC', 'PBS', 'DW', 'CBC', 'AP', 'AFP', 'IPO', 'ETF', 'EV',
  'LNG', 'LLM', 'GPU', 'CPU', 'TV', 'NFL', 'NBA', 'MLB', 'NHL', 'FIFA',
]);

export function fnv1aHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeForSpokenNews(text: string): string {
  if (!text) return '';
  let s = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\bU\.S\./g, 'US')
    .replace(/\bU\.K\./g, 'UK')
    .replace(/\bE\.U\./g, 'EU')
    .replace(/\bU\.N\./g, 'UN')
    .replace(/\$(\d+(?:\.\d+)?)\s*B(?:n|illion)?\b/gi, '$1 billion dollars')
    .replace(/\$(\d+(?:\.\d+)?)\s*M(?:n|illion)?\b/gi, '$1 million dollars')
    .replace(/\$(\d+(?:\.\d+)?)\s*K\b/gi, '$1 thousand dollars')
    .replace(/\$(\d+(?:\.\d+)?)\b/g, '$1 dollars')
    .replace(/(\d+(?:\.\d+)?)%/g, '$1 percent')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s*[|•·]\s*/g, ', ')
    .replace(/["[\]()]/g, '')
    .replace(/(\w)–(\w)|(\w)—(\w)/g, '$1$3, $2$4')
    .replace(/\s+/g, ' ')
    .trim();

  // Lowercase shouting ALL-CAPS non-acronyms so eSpeak reads them naturally
  s = s.replace(/\b[A-Z]{3,}\b/g, token => {
    if (PRESERVED_ACRONYMS.has(token)) return token;
    return token.toLowerCase();
  });

  if (s && !/[.!?]$/.test(s)) {
    s = `${s}.`;
  }
  return s;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function estimateSeconds(text: string): number {
  return Math.max(1.5, Number((countWords(text) / ESTIMATED_WORDS_PER_SECOND).toFixed(2)));
}

function chunkIntoSpokenSegments(rawText: string, firstChunkMaxWords = 34, maxWords = 38): string[] {
  const normalized = normalizeForSpokenNews(rawText);
  if (!normalized) return [];

  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 0);

  const chunks: string[] = [];
  let current = '';
  let currentLimit = firstChunkMaxWords;

  for (const sent of sentences) {
    const sentWords = countWords(sent);
    if (!current) {
      if (sentWords <= currentLimit) {
        current = sent;
      } else {
        // Split very long sentence on clause punctuation or word limit
        const words = sent.split(/\s+/);
        for (let i = 0; i < words.length; i += currentLimit) {
          let part = words.slice(i, i + currentLimit).join(' ').trim();
          if (part && !/[.!?]$/.test(part)) part += '.';
          if (part) chunks.push(part);
          currentLimit = maxWords;
        }
      }
      continue;
    }

    if (countWords(current) + sentWords <= currentLimit) {
      current = `${current} ${sent}`;
    } else {
      chunks.push(current);
      current = sent;
      currentLimit = maxWords;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function buildOneHourBroadcastQueue(
  clusters: StoryCluster[],
  targetSeconds = TARGET_CATCHUP_SECONDS
): BroadcastSegment[] {
  if (!clusters || clusters.length === 0) return [];

  const segments: BroadcastSegment[] = [];
  let totalEstSec = 0;

  for (let storyIdx = 0; storyIdx < clusters.length && totalEstSec < targetSeconds; storyIdx++) {
    const cluster = clusters[storyIdx];
    const headline = normalizeForSpokenNews(cluster.headline).replace(/\.$/, '');
    const paragraphs =
      cluster.summaryParagraphs && cluster.summaryParagraphs.length > 0
        ? cluster.summaryParagraphs
        : cluster.summary
          ? [cluster.summary]
          : [];

    if (storyIdx === 0) {
      // Keep chunk 0 short (~14-20 words) so first human voice playback begins rapidly (~2-4s)
      const introWords = headline.split(/\s+/).slice(0, 15).join(' ');
      const introText = `AggroNews one hour catch-up. Top story: ${introWords}.`;
      const est = estimateSeconds(introText);
      segments.push({
        id: `seg-${storyIdx}-0-${cluster.id}`,
        clusterId: cluster.id,
        storyHeadline: cluster.headline,
        storyIndex: storyIdx,
        chunkIndex: 0,
        text: introText,
        estimatedDurationSec: est,
      });
      totalEstSec += est;

      const bodyChunks = chunkIntoSpokenSegments(paragraphs.join(' '), 30, 38);
      for (let cIdx = 0; cIdx < bodyChunks.length && totalEstSec < targetSeconds; cIdx++) {
        const text = bodyChunks[cIdx];
        const cEst = estimateSeconds(text);
        segments.push({
          id: `seg-${storyIdx}-${cIdx + 1}-${cluster.id}`,
          clusterId: cluster.id,
          storyHeadline: cluster.headline,
          storyIndex: storyIdx,
          chunkIndex: cIdx + 1,
          text,
          estimatedDurationSec: cEst,
        });
        totalEstSec += cEst;
      }
    } else {
      const leadLabel =
        cluster.blindspot ? `${cluster.blindspot.label}.` : `Story ${storyIdx + 1}, ${cluster.category}.`;
      const fullStoryText = `${leadLabel} ${headline}. ${paragraphs.join(' ')}`;
      const chunks = chunkIntoSpokenSegments(fullStoryText, 34, 40);
      for (let cIdx = 0; cIdx < chunks.length && totalEstSec < targetSeconds; cIdx++) {
        const text = chunks[cIdx];
        const cEst = estimateSeconds(text);
        segments.push({
          id: `seg-${storyIdx}-${cIdx}-${cluster.id}`,
          clusterId: cluster.id,
          storyHeadline: cluster.headline,
          storyIndex: storyIdx,
          chunkIndex: cIdx,
          text,
          estimatedDurationSec: cEst,
        });
        totalEstSec += cEst;
      }
    }
  }

  return segments;
}

export function encodeFloat32ToWav(samples: Float32Array, sampleRate = 24000): ArrayBuffer {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2; // 16-bit mono PCM
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export function isValidWavHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}
