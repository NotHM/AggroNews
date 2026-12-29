import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODEL_OUT_DIR = path.join(ROOT, 'public/models/kokoro');
const ONNX_OUT_DIR = path.join(MODEL_OUT_DIR, 'onnx');
const VOICES_OUT_DIR = path.join(MODEL_OUT_DIR, 'voices');
const ORT_OUT_DIR = path.join(ROOT, 'public/ort-wasm');

const HF_BASE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main';
const MAX_SHARD_BYTES = 23 * 1024 * 1024; // 23 MiB (< GitHub 50 MiB warning & 100 MiB hard limit)
const DEFAULT_VOICE = 'af_heart';

function findTransformersDist() {
  const candidates = [
    path.join(ROOT, 'node_modules/@huggingface/transformers/dist'),
    path.join(ROOT, 'node_modules/kokoro-js/node_modules/@huggingface/transformers/dist'),
    path.join(ROOT, 'node_modules/onnxruntime-web/dist'),
  ];
  return candidates.find(dir => fs.existsSync(path.join(dir, 'ort-wasm-simd-threaded.jsep.wasm'))) || null;
}

async function downloadToBuffer(url) {
  console.log(`Downloading ${url} ...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const ab = await res.arrayBuffer();
  return new Uint8Array(ab);
}

async function downloadIfMissing(destPath, url) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
    console.log(`✓ Already present: ${path.relative(ROOT, destPath)} (${(fs.statSync(destPath).size / 1048576).toFixed(2)} MB)`);
    return;
  }
  const buf = await downloadToBuffer(url);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  console.log(`✓ Saved: ${path.relative(ROOT, destPath)} (${(buf.byteLength / 1048576).toFixed(2)} MB)`);
}

async function main() {
  fs.mkdirSync(ONNX_OUT_DIR, { recursive: true });
  fs.mkdirSync(VOICES_OUT_DIR, { recursive: true });
  fs.mkdirSync(ORT_OUT_DIR, { recursive: true });

  // 1. Copy ORT WASM runtime from installed package (or CDN fallback during setup)
  const ortDist = findTransformersDist();
  const ortFiles = ['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.mjs'];
  let transformersVersion = '3.5.1';
  try {
    const pkgPath = [
      path.join(ROOT, 'node_modules/@huggingface/transformers/package.json'),
      path.join(ROOT, 'node_modules/kokoro-js/node_modules/@huggingface/transformers/package.json'),
    ].find(p => fs.existsSync(p));
    if (pkgPath) {
      transformersVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || transformersVersion;
    }
  } catch {}

  for (const fname of ortFiles) {
    const dest = path.join(ORT_OUT_DIR, fname);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
      console.log(`✓ Already present: ${path.relative(ROOT, dest)}`);
      continue;
    }
    if (ortDist && fs.existsSync(path.join(ortDist, fname))) {
      fs.copyFileSync(path.join(ortDist, fname), dest);
      console.log(`✓ Copied from node_modules: ${path.relative(ROOT, dest)} (${(fs.statSync(dest).size / 1048576).toFixed(2)} MB)`);
    } else {
      const cdnUrl = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${transformersVersion}/dist/${fname}`;
      await downloadIfMissing(dest, cdnUrl);
    }
  }

  // 2. Config, tokenizer, and default human voice (af_heart)
  for (const rel of ['config.json', 'tokenizer.json', 'tokenizer_config.json']) {
    await downloadIfMissing(path.join(MODEL_OUT_DIR, rel), `${HF_BASE}/${rel}`);
  }

  const voiceDest = path.join(VOICES_OUT_DIR, `${DEFAULT_VOICE}.bin`);
  const localVoice = path.join(ROOT, `node_modules/kokoro-js/voices/${DEFAULT_VOICE}.bin`);
  if (!fs.existsSync(voiceDest) || fs.statSync(voiceDest).size === 0) {
    if (fs.existsSync(localVoice)) {
      fs.copyFileSync(localVoice, voiceDest);
      console.log(`✓ Copied voice from kokoro-js: ${path.relative(ROOT, voiceDest)}`);
    } else {
      await downloadIfMissing(voiceDest, `${HF_BASE}/voices/${DEFAULT_VOICE}.bin`);
    }
  } else {
    console.log(`✓ Already present: ${path.relative(ROOT, voiceDest)}`);
  }

  // 3. Quantized q8 ONNX model split into <23 MiB shards for GitHub Pages static bundling
  const manifestPath = path.join(MODEL_OUT_DIR, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const allOk =
        Array.isArray(existing.shards) &&
        existing.shards.length > 0 &&
        existing.shards.every(s => {
          const p = path.join(ONNX_OUT_DIR, s.file);
          return fs.existsSync(p) && fs.statSync(p).size === s.bytes;
        });
      if (allOk) {
        console.log(`✓ All ${existing.shards.length} Kokoro-82M q8 ONNX shards verified (${(existing.totalBytes / 1048576).toFixed(2)} MB total).`);
        return;
      }
    } catch {}
  }

  const fullBytes = await downloadToBuffer(`${HF_BASE}/onnx/model_quantized.onnx`);
  const totalBytes = fullBytes.byteLength;
  const shards = [];

  for (let offset = 0, partIdx = 0; offset < totalBytes; offset += MAX_SHARD_BYTES, partIdx++) {
    const end = Math.min(totalBytes, offset + MAX_SHARD_BYTES);
    const slice = fullBytes.subarray(offset, end);
    const file = `model_quantized.onnx.part${partIdx}`;
    fs.writeFileSync(path.join(ONNX_OUT_DIR, file), slice);
    shards.push({ file, bytes: slice.byteLength });
    console.log(`✓ Wrote shard ${file}: ${(slice.byteLength / 1048576).toFixed(2)} MB`);
  }

  const manifest = {
    version: 1,
    modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    dtype: 'q8',
    voice: DEFAULT_VOICE,
    sampleRate: 24000,
    onnxFile: 'onnx/model_quantized.onnx',
    totalBytes,
    shards,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`✓ Wrote ${path.relative(ROOT, manifestPath)} (${shards.length} shards, ${(totalBytes / 1048576).toFixed(2)} MB total).`);
}

main().catch(err => {
  console.error('Failed to bundle Kokoro-82M model:', err);
  process.exit(1);
});
