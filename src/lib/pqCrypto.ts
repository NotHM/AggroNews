import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { sha3_256, shake256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { schnorr } from '@noble/curves/secp256k1.js';
import { P2PVoteDelta, VoteValue } from '../types';

export const PQ_CIPHER_SUITE =
  'X-Wing (ML-KEM-768+X25519) · ML-DSA-65 · AES-256-GCM · SHA3-256';
export const DEFAULT_ROOM_KEY = 'public-global-v1';

const ML_DSA_PUB_LEN = 1952;
const ML_DSA_SIG_LEN = 3309;
const EPOCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function zeroizeBytes(buf: Uint8Array | null | undefined): void {
  if (buf && buf.byteLength > 0) {
    buf.fill(0);
  }
}

export function generatePqMasterSeed(): Uint8Array {
  const seed = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(seed);
  } else {
    throw new Error('Secure CSPRNG unavailable for post-quantum seed generation.');
  }
  return seed;
}

export function deriveTargetIdentities(
  masterSeed: Uint8Array,
  targetKey: string
): {
  pqPublicKey: Uint8Array;
  pqSecretKey: Uint8Array;
  voterToken: string;
  nostrSecretKey: Uint8Array;
  nostrPublicKeyHex: string;
} {
  const dsaMaterial = concatBytes(
    utf8ToBytes('aggronews-pq-mldsa65-v2:'),
    masterSeed,
    utf8ToBytes(`:${targetKey}`)
  );
  const dsaSeed = shake256(dsaMaterial, { dkLen: ml_dsa65.lengths.seed ?? 32 });
  const { publicKey: pqPublicKey, secretKey: pqSecretKey } = ml_dsa65.keygen(dsaSeed);
  zeroizeBytes(dsaSeed);
  zeroizeBytes(dsaMaterial);

  const voterToken = bytesToHex(sha3_256(pqPublicKey)).slice(0, 24);

  const nostrMaterial = concatBytes(
    utf8ToBytes('aggronews-nostr-id-v2:'),
    masterSeed,
    utf8ToBytes(`:${targetKey}`)
  );
  const nostrSeedLen = schnorr.lengths.seed ?? 48;
  const nostrSeed = shake256(nostrMaterial, { dkLen: nostrSeedLen });
  const { secretKey: nostrSecretKey, publicKey: nostrPub } = schnorr.keygen(nostrSeed);
  zeroizeBytes(nostrSeed);
  zeroizeBytes(nostrMaterial);

  return {
    pqPublicKey,
    pqSecretKey,
    voterToken,
    nostrSecretKey,
    nostrPublicKeyHex: bytesToHex(nostrPub),
  };
}

export function canonicalVoteBytes(
  d: Pick<P2PVoteDelta, 'targetKey' | 'voterToken' | 'vote' | 'seq' | 'tsBucket'>
): Uint8Array {
  return utf8ToBytes(
    `aggronews-vote-v2|${d.targetKey}|${d.voterToken}|${d.vote}|${d.seq}|${d.tsBucket}`
  );
}

export function signPqVoteDelta(
  masterSeed: Uint8Array,
  targetKey: string,
  vote: VoteValue,
  seq: number,
  tsBucket: number
): {
  delta: P2PVoteDelta;
  nostrSecretKey: Uint8Array;
  nostrPublicKeyHex: string;
} {
  const id = deriveTargetIdentities(masterSeed, targetKey);
  const baseDelta: P2PVoteDelta = {
    targetKey,
    voterToken: id.voterToken,
    vote,
    seq,
    tsBucket,
  };
  const msg = canonicalVoteBytes(baseDelta);
  const sig = ml_dsa65.sign(msg, id.pqSecretKey);
  zeroizeBytes(id.pqSecretKey);

  return {
    delta: {
      ...baseDelta,
      pqAlg: 'ML-DSA-65',
      pqPubKey: bytesToBase64(id.pqPublicKey),
      pqSig: bytesToBase64(sig),
    },
    nostrSecretKey: id.nostrSecretKey,
    nostrPublicKeyHex: id.nostrPublicKeyHex,
  };
}

export function verifyPqVoteDelta(delta: P2PVoteDelta): boolean {
  if (delta.pqAlg !== 'ML-DSA-65' || !delta.pqPubKey || !delta.pqSig) {
    return false;
  }
  try {
    const pubKey = base64ToBytes(delta.pqPubKey);
    const sig = base64ToBytes(delta.pqSig);
    if (pubKey.byteLength !== ML_DSA_PUB_LEN || sig.byteLength !== ML_DSA_SIG_LEN) {
      return false;
    }
    const expectedToken = bytesToHex(sha3_256(pubKey)).slice(0, 24);
    if (expectedToken !== delta.voterToken) {
      return false;
    }
    const msg = canonicalVoteBytes(delta);
    return ml_dsa65.verify(sig, msg, pubKey);
  } catch {
    return false;
  }
}

export function deriveBlindedTargetTag(
  targetKey: string,
  roomKey: string = DEFAULT_ROOM_KEY
): string {
  return bytesToHex(
    sha3_256(utf8ToBytes(`aggronews-blind-target-v2:${roomKey}:${targetKey}`))
  ).slice(0, 24);
}

export function deriveBlindedEpochTag(
  roomKey: string = DEFAULT_ROOM_KEY,
  nowMs: number = Date.now(),
  epochOffset = 0
): string {
  const bucket = Math.floor(nowMs / EPOCH_WINDOW_MS) + epochOffset;
  return bytesToHex(
    sha3_256(utf8ToBytes(`aggronews-blind-epoch-v2:${roomKey}:${bucket}`))
  ).slice(0, 20);
}

function deriveRoomAeadKey(roomKey: string): Uint8Array {
  return sha3_256(utf8ToBytes(`aggronews-relay-aead-v2:${roomKey || DEFAULT_ROOM_KEY}`));
}

export async function aesGcmEncrypt(
  key32: Uint8Array,
  plaintext: Uint8Array,
  aad?: Uint8Array
): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(key32),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const params: AesGcmParams = aad
    ? { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) }
    : { name: 'AES-GCM', iv: toArrayBuffer(iv) };
  const cipherBuf = await crypto.subtle.encrypt(params, cryptoKey, toArrayBuffer(plaintext));
  const combined = new Uint8Array(12 + cipherBuf.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipherBuf), 12);
  return bytesToBase64(combined);
}

export async function aesGcmDecrypt(
  key32: Uint8Array,
  encodedB64: string,
  aad?: Uint8Array
): Promise<Uint8Array | null> {
  try {
    const combined = base64ToBytes(encodedB64);
    if (combined.byteLength <= 28) return null;
    const iv = combined.subarray(0, 12);
    const ct = combined.subarray(12);
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      toArrayBuffer(key32),
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const params: AesGcmParams = aad
      ? { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) }
      : { name: 'AES-GCM', iv: toArrayBuffer(iv) };
    const plainBuf = await crypto.subtle.decrypt(params, cryptoKey, toArrayBuffer(ct));
    return new Uint8Array(plainBuf);
  } catch {
    return null;
  }
}

export async function encryptRelayVoteEnvelope(
  delta: P2PVoteDelta,
  roomKey: string = DEFAULT_ROOM_KEY
): Promise<string> {
  const key = deriveRoomAeadKey(roomKey);
  const plain = utf8ToBytes(JSON.stringify(delta));
  return aesGcmEncrypt(key, plain, utf8ToBytes('aggronews-nip78-v2'));
}

export async function decryptRelayVoteEnvelope(
  ciphertextB64: string,
  roomKey: string = DEFAULT_ROOM_KEY
): Promise<P2PVoteDelta | null> {
  const key = deriveRoomAeadKey(roomKey);
  const plain = await aesGcmDecrypt(key, ciphertextB64, utf8ToBytes('aggronews-nip78-v2'));
  if (!plain) return null;
  try {
    const text = new TextDecoder().decode(plain);
    const parsed = JSON.parse(text) as P2PVoteDelta;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createXWingSessionKeypair(): {
  publicKey: Uint8Array;
  publicKeyB64: string;
  secretKey: Uint8Array;
} {
  const { publicKey, secretKey } = ml_kem768_x25519.keygen();
  return {
    publicKey,
    publicKeyB64: bytesToBase64(publicKey),
    secretKey,
  };
}

export function encapsulateXWingPeerKey(peerPublicKeyB64: string): {
  cipherTextB64: string;
  sessionKey32: Uint8Array;
} {
  const peerPub = base64ToBytes(peerPublicKeyB64);
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(peerPub);
  const sessionKey32 = sha3_256(
    concatBytes(utf8ToBytes('aggronews-xwing-tunnel-v1:'), sharedSecret)
  );
  zeroizeBytes(sharedSecret);
  return {
    cipherTextB64: bytesToBase64(cipherText),
    sessionKey32,
  };
}

export function decapsulateXWingPeerKey(
  cipherTextB64: string,
  mySecretKey: Uint8Array
): Uint8Array {
  const ct = base64ToBytes(cipherTextB64);
  const sharedSecret = ml_kem768_x25519.decapsulate(ct, mySecretKey);
  const sessionKey32 = sha3_256(
    concatBytes(utf8ToBytes('aggronews-xwing-tunnel-v1:'), sharedSecret)
  );
  zeroizeBytes(sharedSecret);
  return sessionKey32;
}

export interface SignedNostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export function createSignedNostrEvent(params: {
  kind: number;
  tags: string[][];
  content: string;
  secretKey: Uint8Array;
  pubkeyHex?: string;
  createdAt?: number;
}): SignedNostrEvent {
  const pubkey = params.pubkeyHex || bytesToHex(schnorr.getPublicKey(params.secretKey));
  const created_at = params.createdAt ?? Math.floor(Date.now() / 1000);
  const serialized = JSON.stringify([
    0,
    pubkey,
    created_at,
    params.kind,
    params.tags,
    params.content,
  ]);
  const idBytes = sha256(utf8ToBytes(serialized));
  const id = bytesToHex(idBytes);
  const sig = bytesToHex(schnorr.sign(idBytes, params.secretKey));
  return {
    id,
    pubkey,
    created_at,
    kind: params.kind,
    tags: params.tags,
    content: params.content,
    sig,
  };
}
