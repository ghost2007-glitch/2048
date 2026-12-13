/**
 * security.js — Cryptographic storage, secure RNG, and strict state validation.
 *
 * Uses Web Crypto API (AES-256-GCM with non-extractable CryptoKey stored in
 * IndexedDB) to protect persisted scores and active game state against tampering
 * and casual inspection, with strict schema validation on all loaded values.
 */

const DB_NAME = 'puzzle2048_keystore';
const STORE_NAME = 'keys';
const KEY_ID = 'storage_aes_gcm_v1';
const AAD_BYTES = new TextEncoder().encode('puzzle2048-v1');
const MAX_THEORETICAL_SCORE = 4_000_000;
const MAX_TILE_VALUE = 131_072; // 2^17 (theoretical max on 4x4 board)

function getCrypto() {
  return typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
}

/**
 * Cryptographically unbiased random float in [0, 1).
 * Falls back to Math.random only in environments without Web Crypto.
 */
export function secureRandom() {
  const c = getCrypto();
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return buf[0] / 0x100000000;
  }
  return Math.random();
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isPowerOfTwoTile(n) {
  return Number.isInteger(n) && n >= 2 && n <= MAX_TILE_VALUE && (n & (n - 1)) === 0;
}

/** Validate a persisted best score value */
export function validateBestScore(val) {
  return Number.isInteger(val) && val >= 0 && val <= MAX_THEORETICAL_SCORE;
}

/** Validate a persisted 4x4 game state object */
export function validateGameState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
  const { board, score, moves, wonAlready } = state;

  if (!Array.isArray(board) || board.length !== 4) return false;
  let nonEmptyCount = 0;
  for (let r = 0; r < 4; r++) {
    if (!Array.isArray(board[r]) || board[r].length !== 4) return false;
    for (let c = 0; c < 4; c++) {
      const v = board[r][c];
      if (v !== null) {
        if (!isPowerOfTwoTile(v)) return false;
        nonEmptyCount++;
      }
    }
  }

  if (nonEmptyCount === 0) return false;
  if (!Number.isInteger(score) || score < 0 || score > MAX_THEORETICAL_SCORE) return false;
  if (!Number.isInteger(moves) || moves < 0 || moves > 1_000_000) return false;
  if (typeof wonAlready !== 'boolean') return false;

  return true;
}

/** Validate user preferences object */
export function validatePreferences(prefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return false;
  return typeof prefs.soundEnabled === 'boolean';
}

/** Generate a non-extractable AES-256-GCM CryptoKey */
export async function generateStorageKey() {
  const c = getCrypto();
  if (!c?.subtle) throw new Error('Web Crypto Subtle API unavailable');
  return c.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Encrypt JSON-serializable data with AES-256-GCM + AAD */
export async function encryptPayload(key, data) {
  const c = getCrypto();
  if (!c?.subtle) throw new Error('Web Crypto Subtle API unavailable');

  const iv = new Uint8Array(12);
  c.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ciphertext = await c.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: AAD_BYTES },
    key,
    plaintext
  );

  return JSON.stringify({
    v: 1,
    alg: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  });
}

/** Decrypt and authenticate an AES-256-GCM envelope */
export async function decryptPayload(key, rawEnvelope) {
  const c = getCrypto();
  if (!c?.subtle) throw new Error('Web Crypto Subtle API unavailable');
  if (typeof rawEnvelope !== 'string' || rawEnvelope.length > 65_536) {
    throw new Error('Invalid encrypted envelope');
  }

  const envelope = JSON.parse(rawEnvelope);
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-256-GCM' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ct !== 'string'
  ) {
    throw new Error('Malformed encrypted envelope');
  }

  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  if (iv.length !== 12 || ct.length < 16) {
    throw new Error('Invalid cipher parameters');
  }

  const decrypted = await c.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: AAD_BYTES },
    key,
    ct
  );

  return JSON.parse(new TextDecoder().decode(decrypted));
}

function openKeyStore() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

async function getOrCreateDeviceKey() {
  const db = await openKeyStore();
  try {
    const existing = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(KEY_ID);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (existing) return existing;

    const freshKey = await generateStorageKey();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).put(freshKey, KEY_ID);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    return freshKey;
  } finally {
    db.close();
  }
}

/** Deterministic FNV-1a integrity tag for restricted environments lacking SubtleCrypto */
function fnvIntegrity(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

class SecureStorageManager {
  constructor() {
    this._keyPromise = null;
  }

  async _getKey() {
    if (!this._keyPromise) {
      this._keyPromise = getOrCreateDeviceKey().catch(() => null);
    }
    return this._keyPromise;
  }

  async setSecureItem(storageKey, value, validator) {
    if (validator && !validator(value)) {
      throw new Error(`Refusing to persist invalid payload for ${storageKey}`);
    }

    try {
      const key = await this._getKey();
      if (key) {
        const encrypted = await encryptPayload(key, value);
        localStorage.setItem(storageKey, encrypted);
        return true;
      }

      // Fallback when SubtleCrypto/IndexedDB is unavailable (e.g. insecure HTTP)
      const json = JSON.stringify(value);
      const envelope = JSON.stringify({
        v: 1,
        alg: 'FNV1A-INTEGRITY',
        data: json,
        sig: fnvIntegrity(`puzzle2048:${storageKey}:${json}`),
      });
      localStorage.setItem(storageKey, envelope);
      return true;
    } catch {
      return false;
    }
  }

  async getSecureItem(storageKey, validator, fallbackValue = null) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return fallbackValue;

      const parsed = JSON.parse(raw);
      if (parsed && parsed.alg === 'AES-256-GCM') {
        const key = await this._getKey();
        if (!key) return fallbackValue;
        const decrypted = await decryptPayload(key, raw);
        return !validator || validator(decrypted) ? decrypted : fallbackValue;
      }

      if (parsed && parsed.alg === 'FNV1A-INTEGRITY' && typeof parsed.data === 'string') {
        const expected = fnvIntegrity(`puzzle2048:${storageKey}:${parsed.data}`);
        if (parsed.sig !== expected) return fallbackValue;
        const decoded = JSON.parse(parsed.data);
        return !validator || validator(decoded) ? decoded : fallbackValue;
      }

      // Migrate legacy plain integer best score safely if valid
      if (typeof parsed === 'number' && (!validator || validator(parsed))) {
        await this.setSecureItem(storageKey, parsed, validator);
        return parsed;
      }

      return fallbackValue;
    } catch {
      return fallbackValue;
    }
  }

  removeItem(storageKey) {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage restrictions
    }
  }
}

export const secureStorage = new SecureStorageManager();
