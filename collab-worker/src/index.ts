export interface Env {
  COLLAB_ROOMS: DurableObjectNamespace;
}

const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MAX_FRAME_BYTES = 1024 * 1024; // 1 MB cap per encrypted CRDT frame

export class CollabRoom implements DurableObject {
  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    // Zero-knowledge blind relay: forward only bounded opaque encrypted binary frames
    if (typeof message === 'string') return;
    if (message.byteLength === 0 || message.byteLength > MAX_FRAME_BYTES) return;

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
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // Already closed
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response('ok', { status: 200 });
    }

    const roomId = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (!ROOM_ID_RE.test(roomId)) {
      return new Response('Invalid room ID', { status: 400 });
    }

    const stub = env.COLLAB_ROOMS.get(env.COLLAB_ROOMS.idFromName(roomId));
    return stub.fetch(request);
  },
};
