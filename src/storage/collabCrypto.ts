import type { CollabRole } from './collabTypes';

const IV_BYTES = 12;
const KEY_BYTES = 32;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

const MAX_CACHED_ROOM_KEYS = 32;
const roomKeyCache = new Map<string, Promise<CryptoKey>>();

function importRoomKey(keyB64Url: string): Promise<CryptoKey> {
  const cached = roomKeyCache.get(keyB64Url);
  if (cached) {
    return cached;
  }
  const promise = (async () => {
    const raw = fromBase64Url(keyB64Url);
    if (raw.byteLength !== KEY_BYTES) {
      throw new Error('Invalid collaboration room key length');
    }
    return crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]);
  })().catch((err) => {
    roomKeyCache.delete(keyB64Url);
    throw err;
  });

  if (roomKeyCache.size >= MAX_CACHED_ROOM_KEYS) {
    const oldestKey = roomKeyCache.keys().next().value;
    if (oldestKey !== undefined) {
      roomKeyCache.delete(oldestKey);
    }
  }
  roomKeyCache.set(keyB64Url, promise);
  return promise;
}

export function generateCollabRoomId(): string {
  const raw = new Uint8Array(12);
  crypto.getRandomValues(raw);
  return toBase64Url(raw);
}

export function generateCollabRoomKey(): string {
  const raw = new Uint8Array(KEY_BYTES);
  crypto.getRandomValues(raw);
  return toBase64Url(raw);
}

export async function encryptCollabFrame(
  keyB64Url: string,
  plain: Uint8Array
): Promise<Uint8Array> {
  const key = await importRoomKey(keyB64Url);
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plain)
  );
  const out = new Uint8Array(IV_BYTES + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), IV_BYTES);
  return out;
}

export async function decryptCollabFrame(
  keyB64Url: string,
  frame: Uint8Array
): Promise<Uint8Array> {
  if (frame.byteLength <= IV_BYTES + 16) {
    throw new Error('Encrypted collaboration frame is truncated');
  }
  const key = await importRoomKey(keyB64Url);
  const iv = frame.subarray(0, IV_BYTES);
  const ciphertext = frame.subarray(IV_BYTES);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ciphertext)
  );
  return new Uint8Array(plain);
}

export function buildCollabInviteUrl(
  baseHref: string,
  roomId: string,
  keyB64Url: string,
  relayUrl?: string,
  role?: CollabRole
): string {
  const url = new URL(baseHref);
  const params = new URLSearchParams();
  params.set('room', roomId);
  params.set('key', keyB64Url);
  const cleanRelay = relayUrl?.trim();
  if (cleanRelay) {
    params.set('relay', cleanRelay);
  }
  if (role === 'view') {
    params.set('role', 'view');
  }
  url.hash = `collab=${params.toString()}`;
  return url.toString();
}

export interface ParsedCollabInvite {
  roomId: string;
  key: string;
  relayUrl?: string;
  role?: CollabRole;
}

const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const KEY_B64_RE = /^[A-Za-z0-9_-]{43}$/;

export function parseCollabInviteLink(input: string): ParsedCollabInvite | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Support compact "roomId:key" paste format
  if (!trimmed.includes('#') && !trimmed.includes('://') && trimmed.includes(':')) {
    const [roomId, key] = trimmed.split(':');
    if (ROOM_ID_RE.test(roomId) && KEY_B64_RE.test(key)) {
      return { roomId, key };
    }
    return null;
  }

  let hashPart = trimmed;
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    hashPart = trimmed.slice(hashIdx + 1);
  }
  if (!hashPart.startsWith('collab=')) return null;
  const rawParams = hashPart.slice('collab='.length);
  const params = new URLSearchParams(rawParams);
  const roomId = params.get('room')?.trim() ?? '';
  const key = params.get('key')?.trim() ?? '';
  const relay = params.get('relay')?.trim() ?? '';
  const roleParam = params.get('role')?.trim().toLowerCase();

  if (!ROOM_ID_RE.test(roomId) || !KEY_B64_RE.test(key)) {
    return null;
  }
  let safeRelay: string | undefined;
  if (relay) {
    try {
      const u = new URL(relay);
      const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (u.protocol === 'wss:' || (u.protocol === 'ws:' && isLocal)) {
        safeRelay = relay;
      }
    } catch {
      safeRelay = undefined;
    }
  }

  const role: CollabRole | undefined = roleParam === 'view' ? 'view' : undefined;
  return {
    roomId,
    key,
    ...(safeRelay ? { relayUrl: safeRelay } : {}),
    ...(role ? { role } : {}),
  };
}
