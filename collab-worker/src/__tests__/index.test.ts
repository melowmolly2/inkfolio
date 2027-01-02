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
  ROOM_TTL_MS,
  STORAGE_CHUNK_BYTES,
  WIRE_FLAG_EPHEMERAL,
  WIRE_FLAG_PERSISTENT,
  WIRE_MAGIC_0,
  WIRE_MAGIC_1,
  WIRE_MAGIC_2,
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

function createFakeStorage() {
  const map = new Map<string, unknown>();
  let alarmAt: number | null = null;
  const storage: DurableObjectStorage = {
    get: async <T = unknown>(key: string) => map.get(key) as T | undefined,
    put: async (key: string, value: unknown) => {
      map.set(key, value);
    },
    delete: async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      let count = 0;
      for (const k of list) {
        if (map.delete(k)) count += 1;
      }
      return count;
    },
    deleteAll: async () => {
      map.clear();
    },
    setAlarm: async (ts: number | Date) => {
      alarmAt = typeof ts === 'number' ? ts : ts.getTime();
    },
  };
  return {
    map,
    getAlarm: () => alarmAt,
    storage,
  };
}

function createFakeState(sockets: WebSocket[] = [], withStorage = false) {
  const fakeStorage = withStorage ? createFakeStorage() : null;
  return {
    acceptWebSocket: vi.fn((ws: WebSocket) => {
      sockets.push(ws);
    }),
    getWebSockets: vi.fn(() => sockets),
    ...(fakeStorage ? { storage: fakeStorage.storage } : {}),
    _storage: fakeStorage,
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

  it('persists encrypted persistent frames across reconnects, skips ephemeral frames, chunks >96KB frames, and purges on alarm', async () => {
    const sockets: WebSocket[] = [];
    const state = createFakeState(sockets, true);
    const room = new CollabRoom(state);

    const originalResponse = globalThis.Response;
    const serverSockets: Array<ReturnType<typeof createFakeWs>> = [];
    class FakeWsPair {
      0 = createFakeWs().ws;
      1: WebSocket;
      constructor() {
        const srv = createFakeWs();
        serverSockets.push(srv);
        this[1] = srv.ws;
      }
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

    // Peer 1 connects and sends 1 ephemeral frame + 1 large persistent frame (> STORAGE_CHUNK_BYTES)
    await room.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket' },
      })
    );
    const peer1 = serverSockets[0];

    const ephemeral = new Uint8Array([WIRE_MAGIC_0, WIRE_MAGIC_1, WIRE_MAGIC_2, WIRE_FLAG_EPHEMERAL, 1, 2, 3]);
    await room.webSocketMessage(peer1.ws, ephemeral.buffer);

    const largeSize = STORAGE_CHUNK_BYTES + 2048;
    const persistent = new Uint8Array(largeSize);
    persistent[0] = WIRE_MAGIC_0;
    persistent[1] = WIRE_MAGIC_1;
    persistent[2] = WIRE_MAGIC_2;
    persistent[3] = WIRE_FLAG_PERSISTENT;
    for (let i = 4; i < largeSize; i++) persistent[i] = (i * 13) & 0xff;
    await room.webSocketMessage(peer1.ws, persistent.buffer);

    // Alarm should be scheduled ~7 days ahead
    const alarmAt = state._storage!.getAlarm();
    expect(alarmAt).not.toBeNull();
    expect(alarmAt!).toBeGreaterThan(Date.now() + ROOM_TTL_MS - 10_000);

    // Peer 1 leaves (empty room)
    sockets.length = 0;

    // Peer 2 connects later (after hibernation/empty room) -> must receive ONLY the persisted frame reassembled intact
    await room.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket' },
      })
    );
    const peer2 = serverSockets[1];
    expect(peer2.sent).toHaveLength(1);
    const replayed = new Uint8Array(peer2.sent[0]);
    expect(replayed.byteLength).toBe(largeSize);
    expect(replayed.every((b, idx) => b === persistent[idx])).toBe(true);

    // Alarm fires -> wipes all persisted room frames
    await room.alarm();
    expect(state._storage!.map.size).toBe(0);

    // Peer 3 connects after TTL expiry -> receives nothing
    await room.fetch(
      new Request('https://relay.example/valid_room_1', {
        headers: { Upgrade: 'websocket' },
      })
    );
    expect(serverSockets[2].sent).toHaveLength(0);
  });
});
