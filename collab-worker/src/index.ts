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
    return new Response(null, { status: 101, webSocket: client });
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

    for (const peer of this.state.getWebSockets()) {
      if (peer === ws) continue;
      try {
        peer.send(message);
      } catch {
        // Ignore dead sockets; WebSocket close handler cleans them up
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
