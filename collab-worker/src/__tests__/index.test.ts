import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, {
  CLOSE_CODE_MESSAGE_TOO_BIG,
  CLOSE_CODE_RATE_LIMITED,
  CollabRoom,
  MAX_BYTES_PER_SEC,
  MAX_FRAME_BYTES,
  MAX_MESSAGES_PER_SEC,
  MAX_PEERS_PER_IP,
  MAX_PEERS_PER_ROOM,
  type Env,
} from '../index';

function createFakeWs(): { ws: WebSocket; sent: ArrayBuffer[]; close: ReturnType<typeof vi.fn> } {
  const sent: ArrayBuffer[] = [];
  const close = vi.fn();
  const ws = {
    send: vi.fn((data: ArrayBuffer) => {
      sent.push(data);
    }),
    close,
  } as unknown as WebSocket;
  return { ws, sent, close };
}

function createFakeState(sockets: WebSocket[] = []) {
  return {
    acceptWebSocket: vi.fn((ws: WebSocket) => {
      sockets.push(ws);
    }),
    getWebSockets: vi.fn(() => sockets),
  };
}

function createFakeEnv(overrides?: Partial<Env>): Env {
  const stub = {
    fetch: vi.fn(async () => new Response('stub-ok', { status: 200 })),
  };
  return {
    COLLAB_ROOMS: {
      idFromName: vi.fn(() => ({ toString: () => 'room-id' })),
      get: vi.fn(() => stub),
    },
    ...overrides,
  };
}

describe('collab-worker relay', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns 200 ok for /health and /health/ and 400 for invalid or trailing-segment room paths', async () => {
    const env = createFakeEnv({ ALLOWED_ORIGINS: '*' });
    for (const healthPath of ['/health', '/health/']) {
      const health = await worker.fetch(new Request(`https://relay.example${healthPath}`), env);
      expect(health.status).toBe(200);
      expect(await health.text()).toBe('ok');
    }
    expect(env.COLLAB_ROOMS.get).not.toHaveBeenCalled();

    for (const badPath of [
      '/',
      '/ab',
      '/bad!room',
      `/${'a'.repeat(65)}`,
      '/valid_room_1/extra',
      '/valid_room_1/',
      '//valid_room_1',
    ]) {
      const res = await worker.fetch(new Request(`https://relay.example${badPath}`), env);
      expect(res.status).toBe(400);
    }
  });

  it('fails closed when ALLOWED_ORIGINS is unset and enforces Origin allowlist including missing Origin', async () => {
    // Unset ALLOWED_ORIGINS denies requests
    const unsetEnv = createFakeEnv();
    const deniedUnset = await worker.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket', Origin: 'https://inkfolio.app' },
      }),
      unsetEnv
    );
    expect(deniedUnset.status).toBe(403);

    const env = createFakeEnv({
      ALLOWED_ORIGINS: 'https://inkfolio.app, https://melowmolly2.github.io',
    });

    // Missing Origin header is rejected
    const missingOrigin = await worker.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket' },
      }),
      env
    );
    expect(missingOrigin.status).toBe(403);

    const denied = await worker.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket', Origin: 'https://evil.example' },
      }),
      env
    );
    expect(denied.status).toBe(403);

    const allowed = await worker.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket', Origin: 'https://inkfolio.app/' },
      }),
      env
    );
    expect(allowed.status).toBe(200);

    // Explicit wildcard allows public relay opt-in
    const wildcardEnv = createFakeEnv({ ALLOWED_ORIGINS: '*' });
    const wildcardAllowed = await worker.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket', Origin: 'https://any.example' },
      }),
      wildcardEnv
    );
    expect(wildcardAllowed.status).toBe(200);
  });

  it('rejects non-WebSocket upgrades with 426, full rooms with 503, and per-IP floods with 429', async () => {
    const room = new CollabRoom(createFakeState());
    const nonWs = await room.fetch(new Request('https://relay.example/valid_room_1'));
    expect(nonWs.status).toBe(426);

    const fullSockets = Array.from({ length: MAX_PEERS_PER_ROOM }, () => createFakeWs().ws);
    const fullRoom = new CollabRoom(createFakeState(fullSockets));
    const fullRes = await fullRoom.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket' },
      })
    );
    expect(fullRes.status).toBe(503);

    // Stub WebSocketPair and Response with 101 handling for per-IP limit check
    const originalResponse = globalThis.Response;
    class FakeWsPair {
      0 = createFakeWs().ws;
      1 = createFakeWs().ws;
    }
    vi.stubGlobal('WebSocketPair', FakeWsPair);
    vi.stubGlobal(
      'Response',
      class extends originalResponse {
        constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: WebSocket }) {
          super(body, { ...init, status: init?.status === 101 ? 200 : init?.status });
        }
      }
    );

    const ipRoom = new CollabRoom(createFakeState([]));
    for (let i = 0; i < MAX_PEERS_PER_IP; i++) {
      const okRes = await ipRoom.fetch(
        new Request('https://relay.example/valid_room_1', {
          headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '203.0.113.10' },
        })
      );
      expect(okRes.status).toBe(200);
    }
    const tooManyRes = await ipRoom.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '203.0.113.10' },
      })
    );
    expect(tooManyRes.status).toBe(429);
  });

  it('closes oversized frames with 1009, rate-limits message/byte/string bursts deterministically, and isolates dead peers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const sender = createFakeWs();
    const deadPeer = createFakeWs();
    (deadPeer.ws.send as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('socket closed');
    });
    const healthyPeer = createFakeWs();
    const room = new CollabRoom(createFakeState([sender.ws, deadPeer.ws, healthyPeer.ws]));

    // Oversized frame closes sender with 1009 (Message Too Big) and is not relayed
    await room.webSocketMessage(sender.ws, new ArrayBuffer(MAX_FRAME_BYTES + 1));
    expect(sender.close).toHaveBeenCalledWith(CLOSE_CODE_MESSAGE_TOO_BIG, 'Message too big');
    expect(healthyPeer.sent).toHaveLength(0);

    // Valid binary frame reaches healthyPeer despite deadPeer throwing
    const payload = new Uint8Array([1, 2, 3, 4]).buffer;
    await room.webSocketMessage(sender.ws, payload);
    expect(healthyPeer.sent).toHaveLength(1);
    expect(sender.sent).toHaveLength(0);

    // Rate-limit bursts above MAX_MESSAGES_PER_SEC deterministically within the same 1s window
    healthyPeer.sent.length = 0;
    sender.close.mockClear();
    const small = new Uint8Array([9]).buffer;
    for (let i = 0; i < MAX_MESSAGES_PER_SEC + 5; i++) {
      await room.webSocketMessage(sender.ws, small);
    }
    expect(healthyPeer.sent.length).toBe(MAX_MESSAGES_PER_SEC - 1);
    expect(sender.close).toHaveBeenCalledWith(CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');

    // Window resets after advancing 1000ms
    vi.advanceTimersByTime(1000);
    healthyPeer.sent.length = 0;
    sender.close.mockClear();

    // Byte-rate limit (MAX_BYTES_PER_SEC) closes with 4008
    const halfMb = new ArrayBuffer(512 * 1024);
    const maxFrames = Math.floor(MAX_BYTES_PER_SEC / halfMb.byteLength);
    for (let i = 0; i < maxFrames + 1; i++) {
      await room.webSocketMessage(sender.ws, halfMb);
    }
    expect(healthyPeer.sent.length).toBe(maxFrames);
    expect(sender.close).toHaveBeenCalledWith(CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');

    // String / empty frame floods also count toward rate limits and close with 4008
    const spammer = createFakeWs();
    const spamRoom = new CollabRoom(createFakeState([spammer.ws, healthyPeer.ws]));
    for (let i = 0; i < MAX_MESSAGES_PER_SEC + 1; i++) {
      await spamRoom.webSocketMessage(spammer.ws, i % 2 === 0 ? 'spam' : new ArrayBuffer(0));
    }
    expect(spammer.close).toHaveBeenCalledWith(CLOSE_CODE_RATE_LIMITED, 'Rate limit exceeded');
  });

  it('returns 426 for non-WebSocket HTTP requests without waking Durable Object and handles close/error codes', async () => {
    const env = createFakeEnv({ ALLOWED_ORIGINS: '*' });
    const res = await worker.fetch(new Request('https://relay.example/valid_room_1'), env);
    expect(res.status).toBe(426);
    expect(env.COLLAB_ROOMS.get).not.toHaveBeenCalled();

    const ws1 = createFakeWs();
    const ws2 = createFakeWs();
    const ws3 = createFakeWs();
    const room = new CollabRoom(createFakeState([ws1.ws, ws2.ws, ws3.ws]));
    await room.webSocketClose(ws1.ws, 1005, 'no status');
    expect(ws1.close).toHaveBeenCalledWith(1000, 'no status');
    await room.webSocketClose(ws2.ws, 1006, 'abnormal');
    expect(ws2.close).toHaveBeenCalledWith(1000, 'abnormal');
    await room.webSocketError(ws3.ws);
    expect(ws3.close).toHaveBeenCalledWith(1011, 'Socket error');
  });
});
