export interface Env {
  COLLAB_ROOMS: DurableObjectNamespace;
  ALLOWED_ORIGINS?: string;
}

const ROOM_PATH_RE = /^\/([A-Za-z0-9_-]{6,64})$/;
export const MAX_FRAME_BYTES = 1024 * 1024; // 1 MB cap per encrypted CRDT frame
export const MAX_PEERS_PER_ROOM = 32;
export const MAX_PEERS_PER_IP = 4;
export const MAX_MESSAGES_PER_SEC = 120;
export const MAX_BYTES_PER_SEC = 4 * 1024 * 1024;
export const CLOSE_CODE_MESSAGE_TOO_BIG = 1009;
export const CLOSE_CODE_RATE_LIMITED = 4008;

// Optional 4-byte outer envelope ("IKF" + persistence flag) so the blind relay can
// persist encrypted CRDT state updates without storing high-frequency ephemeral cursors.
export const WIRE_MAGIC_0 = 0x49; // 'I'
export const WIRE_MAGIC_1 = 0x4b; // 'K'
export const WIRE_MAGIC_2 = 0x46; // 'F'
export const WIRE_FLAG_EPHEMERAL = 0x00;
export const WIRE_FLAG_PERSISTENT = 0x01;

export const STORAGE_CHUNK_BYTES = 96 * 1024; // 96 KiB (safely under 128 KiB DO value cap)
export const MAX_PERSISTED_FRAMES = 128;
export const MAX_PERSISTED_BYTES = 4 * 1024 * 1024; // 4 MB persisted opaque ciphertext cap per room
export const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days idle expiry

const ROOM_META_KEY = 'room:meta';

interface PersistedFrameEntry {
  seq: number;
  chunks: number;
  bytes: number;
}

interface PersistedRoomMeta {
  nextSeq: number;
  frames: PersistedFrameEntry[];
}

function shouldPersistFrame(buf: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buf);
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === WIRE_MAGIC_0 &&
    bytes[1] === WIRE_MAGIC_1 &&
    bytes[2] === WIRE_MAGIC_2
  ) {
    return bytes[3] === WIRE_FLAG_PERSISTENT;
  }
  // Legacy / unprefixed opaque frames are persisted by default
  return true;
}

function chunkKey(seq: number, idx: number): string {
  return `f:${seq}:${idx}`;
}

interface RateWindow {
  windowStart: number;
  count: number;
  bytes: number;
}

function isOriginAllowed(origin: string | null, allowlistRaw: string | undefined): boolean {
  const raw = allowlistRaw?.trim();
  // Fail closed unless ALLOWED_ORIGINS is explicitly configured (use "*" only if public relay is intended)
  if (!raw) return false;
  const allowed = raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (allowed.length === 0) return false;
  if (allowed.includes('*')) return true;
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, '');
  return allowed.includes(normalized);
}

export class CollabRoom implements DurableObject {
  private readonly state: DurableObjectState;
  private readonly rateWindows = new WeakMap<WebSocket, RateWindow>();
  private readonly peerIps = new WeakMap<WebSocket, string>();

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const activeSockets = this.state.getWebSockets();
    if (activeSockets.length >= MAX_PEERS_PER_ROOM) {
      return new Response('Room is full', { status: 503 });
    }

    const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || null;
    if (clientIp) {
      let sameIpCount = 0;
      for (const existing of activeSockets) {
        if (this.peerIps.get(existing) === clientIp) {
          sameIpCount += 1;
        }
      }
      if (sameIpCount >= MAX_PEERS_PER_IP) {
        return new Response('Too many connections from this IP', { status: 429 });
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.state.acceptWebSocket(server);
    if (clientIp) {
      this.peerIps.set(server, clientIp);
    }
    await this.replayPersistedFrames(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async replayPersistedFrames(ws: WebSocket): Promise<void> {
    const storage = this.state.storage;
    if (!storage) return;
    try {
      const meta = await storage.get<PersistedRoomMeta>(ROOM_META_KEY);
      if (!meta || !Array.isArray(meta.frames) || meta.frames.length === 0) return;

      for (const entry of meta.frames) {
        if (entry.chunks <= 0 || entry.bytes <= 0 || entry.bytes > MAX_FRAME_BYTES) continue;
        const assembled = new Uint8Array(entry.bytes);
        let offset = 0;
        let complete = true;
        for (let i = 0; i < entry.chunks; i++) {
          const rawChunk = await storage.get<ArrayBuffer | Uint8Array>(chunkKey(entry.seq, i));
          if (!rawChunk) {
            complete = false;
            break;
          }
          const view =
            rawChunk instanceof Uint8Array ? rawChunk : new Uint8Array(rawChunk);
          if (offset + view.byteLength > entry.bytes) {
            complete = false;
            break;
          }
          assembled.set(view, offset);
          offset += view.byteLength;
        }
        if (!complete || offset !== entry.bytes) continue;
        try {
          ws.send(assembled.buffer);
        } catch {
          return;
        }
      }
    } catch {
      // Storage unavailable or corrupted -> continue live relay without failing handshake
    }
  }

  private async persistFrame(message: ArrayBuffer): Promise<void> {
    const storage = this.state.storage;
    if (!storage || !shouldPersistFrame(message)) return;
    try {
      const bytes = new Uint8Array(message);
      const totalLen = bytes.byteLength;
      if (totalLen === 0 || totalLen > MAX_FRAME_BYTES) return;

      const existing = await storage.get<PersistedRoomMeta>(ROOM_META_KEY);
      const meta: PersistedRoomMeta =
        existing && Array.isArray(existing.frames)
          ? { nextSeq: existing.nextSeq, frames: [...existing.frames] }
          : { nextSeq: 1, frames: [] };

      const seq = meta.nextSeq;
      meta.nextSeq += 1;
      const numChunks = Math.max(1, Math.ceil(totalLen / STORAGE_CHUNK_BYTES));
      for (let i = 0; i < numChunks; i++) {
        const start = i * STORAGE_CHUNK_BYTES;
        const end = Math.min(totalLen, start + STORAGE_CHUNK_BYTES);
        const copy = new Uint8Array(end - start);
        copy.set(bytes.subarray(start, end));
        await storage.put(chunkKey(seq, i), copy.buffer);
      }

      meta.frames.push({ seq, chunks: numChunks, bytes: totalLen });

      let totalPersistedBytes = meta.frames.reduce((acc, f) => acc + f.bytes, 0);
      const keysToDelete: string[] = [];
      while (
        meta.frames.length > 1 &&
        (meta.frames.length > MAX_PERSISTED_FRAMES || totalPersistedBytes > MAX_PERSISTED_BYTES)
      ) {
        const evicted = meta.frames.shift()!;
        totalPersistedBytes -= evicted.bytes;
        for (let i = 0; i < evicted.chunks; i++) {
          keysToDelete.push(chunkKey(evicted.seq, i));
        }
      }

      await storage.put(ROOM_META_KEY, meta);
      if (keysToDelete.length > 0) {
        await storage.delete(keysToDelete);
      }
      if (storage.setAlarm) {
        await storage.setAlarm(Date.now() + ROOM_TTL_MS);
      }
    } catch {
      // Never break live relay if DO storage write fails
    }
  }

  private safeClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }
  }

  private allowMessage(ws: WebSocket, byteLength: number): boolean {
    const now = Date.now();
    let win = this.rateWindows.get(ws);
    if (!win || now - win.windowStart >= 1000) {
      win = { windowStart: now, count: 0, bytes: 0 };
      this.rateWindows.set(ws, win);
    }
    if (win.count + 1 > MAX_MESSAGES_PER_SEC || win.bytes + byteLength > MAX_BYTES_PER_SEC) {
      return false;
    }
    win.count += 1;
    win.bytes += byteLength;
    return true;
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    // Zero-knowledge blind relay: forward only bounded opaque encrypted binary frames.
    // Count invalid frames toward rate limits and close on oversized/rate-limited frames
    // so peers reconnect and resync Yjs state instead of silently diverging.
    if (typeof message === 'string') {
      if (!this.allowMessage(ws, Math.max(1, message.length))) {
        this.safeClose(ws, CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');
      }
      return;
    }
    if (message.byteLength === 0) {
      if (!this.allowMessage(ws, 1)) {
        this.safeClose(ws, CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');
      }
      return;
    }
    if (message.byteLength > MAX_FRAME_BYTES) {
      this.safeClose(ws, CLOSE_CODE_MESSAGE_TOO_BIG, 'Message too big');
      return;
    }
    if (!this.allowMessage(ws, message.byteLength)) {
      this.safeClose(ws, CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');
      return;
    }

    await this.persistFrame(message);

    for (const peer of this.state.getWebSockets()) {
      if (peer === ws) continue;
      try {
        peer.send(message);
      } catch {
        // Ignore dead sockets; WebSocket close handler cleans them up
      }
    }
  }

  async alarm(): Promise<void> {
    if (this.state.storage) {
      try {
        await this.state.storage.deleteAll();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    this.safeClose(ws, safeCode, reason);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.safeClose(ws, 1011, 'Socket error');
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health' || url.pathname === '/health/') {
      return new Response('ok', { status: 200 });
    }

    const match = ROOM_PATH_RE.exec(url.pathname);
    if (!match) {
      return new Response('Invalid room ID', { status: 400 });
    }
    const roomId = match[1];

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    if (!isOriginAllowed(request.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
      return new Response('Origin not allowed', { status: 403 });
    }

    const stub = env.COLLAB_ROOMS.get(env.COLLAB_ROOMS.idFromName(roomId));
    return stub.fetch(request);
  },
};
