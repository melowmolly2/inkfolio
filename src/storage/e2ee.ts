export const E2EE_FORMAT = 'inkfolio-e2ee-v1';
export const PBKDF2_ITERATIONS = 210_000;
export const MIN_PBKDF2_ITERATIONS = 10_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;

export function isValidPbkdf2Iterations(iterations: unknown): iterations is number {
  return (
    typeof iterations === 'number' &&
    Number.isInteger(iterations) &&
    iterations >= MIN_PBKDF2_ITERATIONS &&
    iterations <= MAX_PBKDF2_ITERATIONS
  );
}

export interface EncryptedNotebookEnvelope {
  format: typeof E2EE_FORMAT;
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedEnvelope(val: unknown): val is EncryptedNotebookEnvelope {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    obj.format === E2EE_FORMAT &&
    obj.alg === 'AES-GCM-256' &&
    obj.kdf === 'PBKDF2-SHA256' &&
    isValidPbkdf2Iterations(obj.iterations) &&
    typeof obj.salt === 'string' &&
    obj.salt.length > 0 &&
    typeof obj.iv === 'string' &&
    obj.iv.length > 0 &&
    typeof obj.ciphertext === 'string' &&
    obj.ciphertext.length > 0
  );
}

/**
 * Derives an opaque, passphrase-keyed 64-hex identifier for an encrypted binary asset
 * so remote filenames neither leak the plaintext SHA-256 nor collide across passphrase rotations.
 */
export async function deriveEncryptedAssetKey(
  passphrase: string,
  plaintextSha256: string
): Promise<string> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('E2EE passphrase cannot be empty');
  }
  const enc = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(cleanPass),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    enc.encode(`inkfolio-e2ee-asset-v1:${plaintextSha256.toLowerCase()}`)
  );
  const bytes = new Uint8Array(mac);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function encryptJsonWithPassphrase(
  plaintextJson: string,
  passphrase: string
): Promise<EncryptedNotebookEnvelope> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('E2EE passphrase cannot be empty');
  }
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const key = await deriveAesKey(cleanPass, salt, PBKDF2_ITERATIONS);
  const plaintextBytes = new TextEncoder().encode(plaintextJson);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintextBytes);
  return {
    format: E2EE_FORMAT,
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptJsonWithPassphrase(
  envelope: EncryptedNotebookEnvelope,
  passphrase: string
): Promise<string> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('E2EE passphrase is required to decrypt');
  }
  if (!isValidPbkdf2Iterations(envelope.iterations)) {
    throw new Error('Invalid E2EE iteration count');
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(cleanPass, salt, envelope.iterations);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(plainBuf);
}

const BINARY_E2EE_MAGIC = new Uint8Array([0x49, 0x4e, 0x4b, 0x46, 0x5f, 0x45, 0x32, 0x45, 0x45, 0x31]); // "INKF_E2EE1"
const BINARY_E2EE_HEADER_LEN = BINARY_E2EE_MAGIC.length + 4 + 16 + 12; // 42 bytes

export function isEncryptedBinaryAsset(bytes: Uint8Array): boolean {
  if (bytes.byteLength < BINARY_E2EE_HEADER_LEN + 16) return false;
  for (let i = 0; i < BINARY_E2EE_MAGIC.length; i++) {
    if (bytes[i] !== BINARY_E2EE_MAGIC[i]) return false;
  }
  return true;
}

export async function encryptBytesWithPassphrase(
  plainBytes: Uint8Array,
  passphrase: string
): Promise<Uint8Array<ArrayBuffer>> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('E2EE passphrase cannot be empty');
  }
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const key = await deriveAesKey(cleanPass, salt, PBKDF2_ITERATIONS);
  const copy = new Uint8Array(new ArrayBuffer(plainBytes.byteLength));
  copy.set(plainBytes);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, copy);
  const cipherBytes = new Uint8Array(cipherBuf);

  const outBuf = new ArrayBuffer(BINARY_E2EE_HEADER_LEN + cipherBytes.byteLength);
  const out = new Uint8Array(outBuf);
  out.set(BINARY_E2EE_MAGIC, 0);
  new DataView(outBuf).setUint32(BINARY_E2EE_MAGIC.length, PBKDF2_ITERATIONS, false);
  out.set(salt, BINARY_E2EE_MAGIC.length + 4);
  out.set(iv, BINARY_E2EE_MAGIC.length + 4 + 16);
  out.set(cipherBytes, BINARY_E2EE_HEADER_LEN);
  return out;
}

export async function decryptBytesWithPassphrase(
  encryptedBytes: Uint8Array,
  passphrase: string
): Promise<Uint8Array<ArrayBuffer>> {
  if (!isEncryptedBinaryAsset(encryptedBytes)) {
    throw new Error('Invalid encrypted binary asset envelope');
  }
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('E2EE passphrase is required to decrypt binary asset');
  }
  const view = new DataView(
    encryptedBytes.buffer,
    encryptedBytes.byteOffset,
    encryptedBytes.byteLength
  );
  const iterations = view.getUint32(BINARY_E2EE_MAGIC.length, false);
  if (!isValidPbkdf2Iterations(iterations)) {
    throw new Error('Invalid E2EE iteration count');
  }
  const saltStart = BINARY_E2EE_MAGIC.length + 4;
  const ivStart = saltStart + 16;
  const salt = new Uint8Array(new ArrayBuffer(16));
  salt.set(encryptedBytes.subarray(saltStart, ivStart));
  const iv = new Uint8Array(new ArrayBuffer(12));
  iv.set(encryptedBytes.subarray(ivStart, BINARY_E2EE_HEADER_LEN));
  const cipher = new Uint8Array(new ArrayBuffer(encryptedBytes.byteLength - BINARY_E2EE_HEADER_LEN));
  cipher.set(encryptedBytes.subarray(BINARY_E2EE_HEADER_LEN));

  const key = await deriveAesKey(cleanPass, salt, iterations);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plainBuf);
}
