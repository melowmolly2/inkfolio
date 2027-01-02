import { describe, expect, it, vi } from 'vitest';
import {
  buildCollabInviteUrl,
  generateCollabRoomId,
  generateCollabRoomKey,
  parseCollabInviteLink,
} from '../collabCrypto';
import {
  CollabRoomSession,
  type CollabAssetStore,
  type CollabWireAdapter,
  type RemotePeerState,
} from '../collabSession';
import type { AssetRecord, Notebook, Page } from '../../types/note';

function createWireBus() {
  const listeners = new Set<(from: number, frame: Uint8Array) => void>();
  const capturedCiphertexts: Uint8Array[] = [];
  const heldFrames: Array<{ from: number; frame: Uint8Array }> = [];
  let hold = false;
  let seq = 1;

  const attach = (): CollabWireAdapter => {
    const id = seq++;
    const handlers = new Set<(frame: Uint8Array) => void>();
    const onBus = (from: number, frame: Uint8Array) => {
      if (from === id) return;
      for (const h of handlers) h(frame);
    };
    listeners.add(onBus);
    return {
      send: (frame) => {
        capturedCiphertexts.push(frame);
        if (hold) {
          heldFrames.push({ from: id, frame });
          return;
        }
        for (const l of listeners) l(id, frame);
      },
      onMessage: (h) => {
        handlers.add(h);
        return () => handlers.delete(h);
      },
      close: () => {
        listeners.delete(onBus);
        handlers.clear();
      },
    };
  };

  const setHold = (next: boolean) => {
    hold = next;
    if (!hold) {
      for (const item of heldFrames.splice(0)) {
        for (const l of listeners) l(item.from, item.frame);
      }
    }
  };

  return { attach, capturedCiphertexts, setHold };
}

function makeNotebook(pages: Page[]): Notebook {
  return {
    id: 'nb-collab-1',
    title: 'Shared Board',
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt: 1000,
    pages,
  };
}

describe('CollabRoomSession', () => {
  it('converges simultaneous stroke/text/tape edits across 2 peers over opaque E2EE frames', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    const basePage: Page = {
      id: 'p1',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
      tapeBlocks: [],
    };

    let peerAPages: Page[] = [basePage];
    let peerBPages: Page[] = [basePage];
    let peerASeenPeers: RemotePeerState[] = [];

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerAPages = pages;
        },
        onPeersChange: (peers) => {
          peerASeenPeers = peers;
        },
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(makeNotebook([basePage]));

    let peerBSynced = false;
    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Bob',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerBPages = pages;
          peerBSynced = true;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    await vi.waitFor(
      () => {
        expect(peerBSynced).toBe(true);
        expect(peerBPages[0]?.id).toBe('p1');
      },
      { timeout: 3000 }
    );

    // Concurrent edits on Peer A (adds stroke + tape) and Peer B (adds text block with secret string)
    sessionA.syncFromLocalNotebook(
      makeNotebook([
        {
          ...peerAPages[0],
          strokes: [
            {
              id: 'stroke-a',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [{ x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 }],
              bbox: { minX: 10, minY: 10, maxX: 10, maxY: 10 },
            },
          ],
          tapeBlocks: [
            { id: 'tape-a', x: 50, y: 50, width: 120, height: 30, color: '#fde047', revealed: false },
          ],
        },
      ])
    );

    sessionB.syncFromLocalNotebook(
      makeNotebook([
        {
          ...peerBPages[0],
          textBlocks: [
            {
              id: 'txt-b',
              x: 100,
              y: 100,
              width: 200,
              height: 60,
              content: 'SUPER_SECRET_LATEX',
              fontSize: 16,
              color: '#000',
              bgColor: 'transparent',
            },
          ],
        },
      ])
    );

    sessionB.broadcastCursor('p1', 150, 120);

    // Both peers must converge to contain stroke-a, tape-a, and txt-b
    await vi.waitFor(
      () => {
        expect(peerAPages[0]?.strokes.map((s) => s.id)).toContain('stroke-a');
        expect(peerAPages[0]?.tapeBlocks?.map((t) => t.id)).toContain('tape-a');
        expect(peerAPages[0]?.textBlocks.map((t) => t.id)).toContain('txt-b');

        expect(peerBPages[0]?.strokes.map((s) => s.id)).toContain('stroke-a');
        expect(peerBPages[0]?.tapeBlocks?.map((t) => t.id)).toContain('tape-a');
        expect(peerBPages[0]?.textBlocks.map((t) => t.id)).toContain('txt-b');

        expect(peerASeenPeers.some((p) => p.name === 'Bob' && p.x === 150)).toBe(true);
      },
      { timeout: 3000 }
    );

    // Every wire frame must be encrypted (plaintext never leaks over the relay)
    const dec = new TextDecoder();
    for (const frame of bus.capturedCiphertexts) {
      expect(dec.decode(frame)).not.toContain('SUPER_SECRET_LATEX');
    }

    sessionA.disconnect();
    sessionB.disconnect();
  });

  it('syncs audioRecordings without dropping them and delivers FRAME_LEAVE on disconnect', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    const basePage: Page = {
      id: 'p1',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
      audioRecordings: [
        {
          id: 'aud-1',
          assetId: 'asset-aud-1',
          name: 'Lecture.webm',
          startedAt: 1000,
          durationMs: 4200,
        },
      ],
    };

    let peerAPages: Page[] = [basePage];
    let peerBPages: Page[] = [];
    let peerASeenPeers: RemotePeerState[] = [];

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerAPages = pages;
        },
        onPeersChange: (peers) => {
          peerASeenPeers = peers;
        },
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(makeNotebook([basePage]));

    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Bob',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerBPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    await vi.waitFor(
      () => {
        expect(peerBPages[0]?.audioRecordings?.map((a) => a.id)).toContain('aud-1');
      },
      { timeout: 3000 }
    );

    // Bob adds a stroke; Alice's audioRecordings must survive and appear on Bob too
    sessionB.syncFromLocalNotebook(
      makeNotebook([
        {
          ...peerBPages[0],
          strokes: [
            {
              id: 'stroke-b',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [{ x: 20, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 200 }],
              bbox: { minX: 20, minY: 20, maxX: 20, maxY: 20 },
            },
          ],
        },
      ])
    );
    sessionB.broadcastCursor('p1', 80, 90);
    await vi.waitFor(
      () => {
        expect(peerAPages[0]?.strokes.map((s) => s.id)).toContain('stroke-b');
        expect(peerAPages[0]?.audioRecordings?.map((a) => a.id)).toContain('aud-1');
        expect(peerASeenPeers.some((p) => p.name === 'Bob')).toBe(true);
      },
      { timeout: 3000 }
    );

    // Bob disconnects -> FRAME_LEAVE must be encrypted & sent before closing transport
    sessionB.disconnect();
    await vi.waitFor(
      () => {
        expect(peerASeenPeers).toHaveLength(0);
      },
      { timeout: 3000 }
    );

    sessionA.disconnect();
  });

  it('transfers multi-chunk image assets E2EE across isolated device asset stores and refreshes pages', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    const makeMemoryStore = () => {
      const map = new Map<string, AssetRecord>();
      const store: CollabAssetStore = {
        getAsset: async (id) => map.get(id),
        saveAsset: async (asset) => {
          map.set(asset.id, asset);
        },
      };
      return { map, store };
    };

    const storeA = makeMemoryStore();
    const storeB = makeMemoryStore();

    // 600 KB payload -> forces 3 chunks at 240 KB each
    const payloadBytes = new Uint8Array(600 * 1024);
    for (let i = 0; i < payloadBytes.length; i++) {
      payloadBytes[i] = (i * 31 + 17) & 0xff;
    }
    const marker = new TextEncoder().encode('SECRET_IMAGE_MARKER_XYZ');
    payloadBytes.set(marker, 1024);

    storeA.map.set('img-cross-device-1', {
      id: 'img-cross-device-1',
      mimeType: 'image/webp',
      name: 'diagram.webp',
      blob: new Blob([payloadBytes], { type: 'image/webp' }),
      createdAt: 1000,
    });

    let peerBUpdates = 0;
    const basePage: Page = {
      id: 'p1',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    };

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      assetStore: storeA.store,
      callbacks: {
        onRemoteUpdate: () => {},
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(makeNotebook([basePage]));

    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Bob',
      customTransport: bus.attach(),
      assetStore: storeB.store,
      callbacks: {
        onRemoteUpdate: () => {
          peerBUpdates += 1;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    await vi.waitFor(
      () => {
        expect(peerBUpdates).toBeGreaterThanOrEqual(1);
      },
      { timeout: 3000 }
    );
    const updatesBefore = peerBUpdates;

    sessionA.syncFromLocalNotebook(
      makeNotebook([
        {
          ...basePage,
          imageBlocks: [
            {
              id: 'ib-1',
              assetId: 'img-cross-device-1',
              x: 40,
              y: 60,
              width: 300,
              height: 200,
            },
          ],
        },
      ])
    );

    await vi.waitFor(
      () => {
        expect(storeB.map.get('img-cross-device-1')).toBeDefined();
        expect(peerBUpdates - updatesBefore).toBeGreaterThanOrEqual(2);
      },
      { timeout: 4000 }
    );

    const received = storeB.map.get('img-cross-device-1');
    expect(received).toBeDefined();
    expect(received?.mimeType).toBe('image/webp');
    const receivedBytes = new Uint8Array(await received!.blob.arrayBuffer());
    expect(receivedBytes.byteLength).toBe(payloadBytes.byteLength);
    expect(receivedBytes.every((b, i) => b === payloadBytes[i])).toBe(true);

    // Every wire frame must remain encrypted
    const dec = new TextDecoder();
    for (const frame of bus.capturedCiphertexts) {
      const text = dec.decode(frame);
      expect(text).not.toContain('SECRET_IMAGE_MARKER_XYZ');
      expect(text).not.toContain('img-cross-device-1');
    }

    sessionA.disconnect();
    sessionB.disconnect();
  });

  it('preserves concurrent edits to the same page even before peers exchange initial state (no LWW map overwrite)', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();
    bus.setHold(true);

    const basePage: Page = {
      id: 'p-race',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
      tapeBlocks: [],
    };

    let peerAPages: Page[] = [];
    let peerBPages: Page[] = [];

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerAPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Bob',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerBPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    // Both peers independently initialize and edit the same page ID BEFORE any wire frame arrives
    sessionA.syncFromLocalNotebook(
      makeNotebook([
        {
          ...basePage,
          strokes: [
            {
              id: 'stroke-a',
              tool: 'ballpoint',
              color: '#000',
              size: 2,
              opacity: 1,
              points: [{ x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 }],
              bbox: { minX: 10, minY: 10, maxX: 10, maxY: 10 },
            },
          ],
          tapeBlocks: [
            { id: 'tape-a', x: 50, y: 50, width: 120, height: 30, color: '#fde047', revealed: false },
          ],
        },
      ])
    );

    sessionB.syncFromLocalNotebook(
      makeNotebook([
        {
          ...basePage,
          strokes: [
            {
              id: 'stroke-b',
              tool: 'fountain',
              color: '#2563eb',
              size: 3,
              opacity: 1,
              points: [{ x: 40, y: 40, pressure: 0.5, tiltX: 0, tiltY: 0, t: 150 }],
              bbox: { minX: 40, minY: 40, maxX: 40, maxY: 40 },
            },
          ],
          textBlocks: [
            {
              id: 'txt-b',
              x: 100,
              y: 100,
              width: 200,
              height: 60,
              content: 'CONCURRENT_SAFE',
              fontSize: 16,
              color: '#000',
              bgColor: 'transparent',
            },
          ],
        },
      ])
    );

    // Wait for local AES-GCM encrypt microtasks (2 FRAME_SYNC_REQUEST + 2 FRAME_YJS_UPDATE = 4 frames),
    // then deliver all queued frames simultaneously
    await vi.waitFor(() => expect(bus.capturedCiphertexts.length).toBeGreaterThanOrEqual(4), {
      timeout: 3000,
    });
    bus.setHold(false);

    await vi.waitFor(
      () => {
        expect(peerAPages[0]?.strokes.map((s) => s.id)).toEqual(
          expect.arrayContaining(['stroke-a', 'stroke-b'])
        );
        expect(peerAPages[0]?.tapeBlocks?.map((t) => t.id)).toContain('tape-a');
        expect(peerAPages[0]?.textBlocks.map((t) => t.id)).toContain('txt-b');

        expect(peerBPages[0]?.strokes.map((s) => s.id)).toEqual(
          expect.arrayContaining(['stroke-a', 'stroke-b'])
        );
        expect(peerBPages[0]?.tapeBlocks?.map((t) => t.id)).toContain('tape-a');
        expect(peerBPages[0]?.textBlocks.map((t) => t.id)).toContain('txt-b');
      },
      { timeout: 3000 }
    );

    sessionA.disconnect();
    sessionB.disconnect();
  });

  it('preserves stroke/text z-order, skips malformed JSON entries, and syncs notebook metaPatch', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    const makeOrderedStroke = (id: string, x: number) => ({
      id,
      tool: 'ballpoint' as const,
      color: '#18181b',
      size: 2,
      opacity: 1,
      points: [{ x, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 }],
      bbox: { minX: x, minY: 10, maxX: x, maxY: 10 },
    });

    const orderedPage: Page = {
      id: 'p-ord',
      width: 794,
      height: 1123,
      template: 'grid',
      lineSpacing: 28,
      strokes: [makeOrderedStroke('z-first', 30), makeOrderedStroke('a-second', 10)],
      textBlocks: [
        {
          id: 'tb-2',
          x: 0,
          y: 0,
          width: 100,
          height: 40,
          content: 'First visual',
          fontSize: 14,
          color: '#000',
          bgColor: 'transparent',
        },
        {
          id: 'tb-1',
          x: 0,
          y: 50,
          width: 100,
          height: 40,
          content: 'Second visual',
          fontSize: 14,
          color: '#000',
          bgColor: 'transparent',
        },
      ],
      imageBlocks: [],
    };

    const hostNb: Notebook = {
      ...makeNotebook([orderedPage]),
      defaultTemplate: 'hanzi',
      defaultPageSize: 'letter',
      defaultLineSpacing: 46,
    };

    let peerBPages: Page[] = [];
    let peerBMeta: { defaultTemplate?: string; defaultPageSize?: string; defaultLineSpacing?: number } | undefined;

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: () => {},
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(hostNb);

    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Bob',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages, _title, metaPatch) => {
          peerBPages = pages;
          peerBMeta = metaPatch;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    await vi.waitFor(
      () => {
        expect(peerBPages[0]?.strokes.map((s) => s.id)).toEqual(['z-first', 'a-second']);
        expect(peerBPages[0]?.textBlocks.map((t) => t.id)).toEqual(['tb-2', 'tb-1']);
        expect(peerBMeta).toEqual({
          defaultTemplate: 'hanzi',
          defaultPageSize: 'letter',
          defaultLineSpacing: 46,
        });
      },
      { timeout: 3000 }
    );

    // Inject malformed JSON directly into Y.Map and ensure extractPages skips it cleanly
    const rawMap = sessionB.ydoc.getMap<string>('p:p-ord:strokes');
    rawMap.set('corrupt-1', '{not valid json');
    rawMap.set('corrupt-2', JSON.stringify({ missingId: true }));
    const extracted = sessionB.extractPages([]);
    expect(extracted[0]?.strokes.map((s) => s.id)).toEqual(['z-first', 'a-second']);

    sessionA.disconnect();
    sessionB.disconnect();
  });

  it('blocks cross-notebook asset exfiltration and unsolicited asset writes over the collab channel', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();
    const { encryptCollabFrame } = await import('../collabCrypto');

    const mapA = new Map<string, AssetRecord>();
    mapA.set('private-other-nb-asset', {
      id: 'private-other-nb-asset',
      mimeType: 'application/pdf',
      name: 'tax-return.pdf',
      blob: new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: 'application/pdf' }),
      createdAt: 1000,
    });
    const storeA: CollabAssetStore = {
      getAsset: async (id) => mapA.get(id),
      saveAsset: async (asset) => {
        mapA.set(asset.id, asset);
      },
    };

    const basePage: Page = {
      id: 'p1',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    };

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-1',
      localName: 'Alice',
      customTransport: bus.attach(),
      assetStore: storeA,
      callbacks: {
        onRemoteUpdate: () => {},
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(makeNotebook([basePage]));

    // Attach a malicious peer wire directly to the bus
    const maliciousWire = bus.attach();
    const framesFromA: Uint8Array[] = [];
    maliciousWire.onMessage((frame) => {
      framesFromA.push(frame);
    });

    // Wait for initial seed frames to settle
    await new Promise((r) => setTimeout(r, 80));
    framesFromA.length = 0;

    // 1. Malicious peer requests a private asset ID NOT referenced by the collaborated notebook
    const reqJson = new TextEncoder().encode(JSON.stringify({ assetId: 'private-other-nb-asset' }));
    const reqPlain = new Uint8Array(1 + reqJson.byteLength);
    reqPlain[0] = 0x05; // FRAME_ASSET_REQUEST
    reqPlain.set(reqJson, 1);
    maliciousWire.send(await encryptCollabFrame(key, reqPlain));

    // 2. Malicious peer pushes an unsolicited asset chunk for an unreferenced asset ID
    const evilHeader = new TextEncoder().encode(
      JSON.stringify({
        assetId: 'unsolicited-evil-asset',
        mimeType: 'image/png',
        name: 'evil.png',
        totalBytes: 4,
        index: 0,
        totalChunks: 1,
      })
    );
    const evilBody = new Uint8Array(1 + 4 + evilHeader.byteLength + 4);
    evilBody[0] = 0x06; // FRAME_ASSET_CHUNK
    new DataView(evilBody.buffer).setUint32(1, evilHeader.byteLength, false);
    evilBody.set(evilHeader, 5);
    evilBody.set(new Uint8Array([9, 8, 7, 6]), 5 + evilHeader.byteLength);
    maliciousWire.send(await encryptCollabFrame(key, evilBody));

    await new Promise((r) => setTimeout(r, 120));

    // Alice must NOT have sent any asset chunks for the unreferenced private asset
    expect(framesFromA).toHaveLength(0);
    // Alice must NOT have persisted the unsolicited asset into her store
    expect(mapA.has('unsolicited-evil-asset')).toBe(false);

    maliciousWire.close();
    sessionA.disconnect();
  });

  it('preserves both peers pages on concurrent page additions without dropping the losing page', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    const makePage = (id: string): Page => ({
      id,
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    });

    const p1 = makePage('p1');
    let peerAPages: Page[] = [p1];
    let peerBPages: Page[] = [p1];

    const sessionA = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-pages',
      localName: 'Alice',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerAPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    sessionA.seedFromNotebook(makeNotebook([p1]));

    const sessionB = new CollabRoomSession({
      roomId,
      key,
      notebookId: 'nb-collab-pages',
      localName: 'Bob',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          peerBPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    await vi.waitFor(() => expect(peerBPages.map((p) => p.id)).toEqual(['p1']), { timeout: 3000 });

    // Hold wire while Alice adds page-a and Bob concurrently adds page-b
    const beforeCount = bus.capturedCiphertexts.length;
    bus.setHold(true);

    sessionA.syncFromLocalNotebook(makeNotebook([p1, makePage('page-a')]));
    sessionB.syncFromLocalNotebook(makeNotebook([p1, makePage('page-b')]));

    await vi.waitFor(
      () => expect(bus.capturedCiphertexts.length).toBeGreaterThanOrEqual(beforeCount + 2),
      { timeout: 3000 }
    );
    bus.setHold(false);

    await vi.waitFor(
      () => {
        expect(peerAPages.map((p) => p.id)).toEqual(expect.arrayContaining(['p1', 'page-a', 'page-b']));
        expect(peerBPages.map((p) => p.id)).toEqual(expect.arrayContaining(['p1', 'page-a', 'page-b']));
      },
      { timeout: 3000 }
    );

    // Subsequent local sync on Peer A must NOT delete Peer B's page
    sessionA.syncFromLocalNotebook(makeNotebook(peerAPages));
    await new Promise((r) => setTimeout(r, 80));
    expect(sessionB.extractPages([]).map((p) => p.id)).toEqual(
      expect.arrayContaining(['p1', 'page-a', 'page-b'])
    );

    sessionA.disconnect();
    sessionB.disconnect();
  });

  it('transitions to offline (not connected) when WebSocket retries exhaust even if BroadcastChannel exists', async () => {
    vi.useFakeTimers();
    const statuses: string[] = [];

    class FakeBroadcastChannel {
      addEventListener() {}
      postMessage() {}
      close() {}
    }

    class FailingWebSocket {
      static OPEN = 1;
      readyState = 3;
      binaryType = 'arraybuffer';
      private listeners = new Map<string, Array<() => void>>();
      constructor() {
        queueMicrotask(() => {
          for (const fn of this.listeners.get('close') ?? []) fn();
        });
      }
      addEventListener(ev: string, fn: () => void) {
        const list = this.listeners.get(ev) ?? [];
        list.push(fn);
        this.listeners.set(ev, list);
      }
      send() {}
      close() {}
    }

    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    vi.stubGlobal('WebSocket', FailingWebSocket);

    try {
      const session = new CollabRoomSession({
        roomId: generateCollabRoomId(),
        key: generateCollabRoomKey(),
        notebookId: 'nb-offline-test',
        relayUrl: 'wss://relay.unreachable.example/ws',
        callbacks: {
          onRemoteUpdate: () => {},
          onPeersChange: () => {},
          onStatusChange: (s) => statuses.push(s),
        },
      });

      // Advance past all 6 exponential backoff retries
      for (let i = 0; i < 8; i++) {
        await vi.advanceTimersByTimeAsync(11_000);
      }

      expect(statuses[statuses.length - 1]).toBe('offline');
      expect(session.getInfo().status).toBe('offline');

      session.disconnect();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('enforces read-only role on invite links and blocks outbound CRDT mutations from view-only peers', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();

    const editUrl = buildCollabInviteUrl('https://inkfolio.app/', roomId, key);
    const viewUrl = buildCollabInviteUrl('https://inkfolio.app/', roomId, key, undefined, 'view');
    expect(parseCollabInviteLink(editUrl)?.role).toBeUndefined();
    expect(parseCollabInviteLink(viewUrl)?.role).toBe('view');

    const bus = createWireBus();
    const basePage: Page = {
      id: 'p-ro',
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
    };

    let hostPages: Page[] = [basePage];
    let viewerPages: Page[] = [];

    const host = new CollabRoomSession({
      roomId,
      key,
      role: 'edit',
      notebookId: 'nb-ro',
      localName: 'Teacher',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          hostPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });
    host.seedFromNotebook(makeNotebook([basePage]));

    const viewer = new CollabRoomSession({
      roomId,
      key,
      role: 'view',
      notebookId: 'nb-ro',
      localName: 'Student',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: (pages) => {
          viewerPages = pages;
        },
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    expect(viewer.getInfo().role).toBe('view');
    expect(viewer.getInfo().shareUrl).toContain('role=view');

    await vi.waitFor(() => expect(viewerPages[0]?.id).toBe('p-ro'), { timeout: 3000 });

    // Viewer attempts a local mutation -> must be blocked and never reach Host
    viewer.syncFromLocalNotebook(
      makeNotebook([
        {
          ...viewerPages[0],
          strokes: [
            {
              id: 'illegal-viewer-stroke',
              tool: 'ballpoint',
              color: '#dc2626',
              size: 4,
              opacity: 1,
              points: [{ x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 }],
              bbox: { minX: 10, minY: 10, maxX: 10, maxY: 10 },
            },
          ],
        },
      ])
    );

    await new Promise((r) => setTimeout(r, 120));
    expect(hostPages[0]?.strokes).toHaveLength(0);

    host.disconnect();
    viewer.disconnect();
  });

  it('broadcasts presenter mode and viewport state over E2EE presence frames for Follow Presenter', async () => {
    const roomId = generateCollabRoomId();
    const key = generateCollabRoomKey();
    const bus = createWireBus();

    let viewerPeers: RemotePeerState[] = [];

    const presenter = new CollabRoomSession({
      roomId,
      key,
      role: 'edit',
      notebookId: 'nb-pres',
      localName: 'Professor',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: () => {},
        onPeersChange: () => {},
        onStatusChange: () => {},
      },
    });

    const viewer = new CollabRoomSession({
      roomId,
      key,
      role: 'view',
      notebookId: 'nb-pres',
      localName: 'Student',
      customTransport: bus.attach(),
      callbacks: {
        onRemoteUpdate: () => {},
        onPeersChange: (peers) => {
          viewerPeers = peers;
        },
        onStatusChange: () => {},
      },
    });

    presenter.setPresenterMode(true, { pageId: 'p2', scrollRatioY: 0.42, zoom: 1.5 });

    await vi.waitFor(
      () => {
        const p = viewerPeers.find((peer) => peer.name === 'Professor');
        expect(p?.isPresenter).toBe(true);
        expect(p?.viewport).toEqual({ pageId: 'p2', scrollRatioY: 0.42, zoom: 1.5 });
      },
      { timeout: 3000 }
    );

    presenter.setPresenterMode(false);
    await vi.waitFor(
      () => {
        const p = viewerPeers.find((peer) => peer.name === 'Professor');
        expect(p?.isPresenter).toBeUndefined();
      },
      { timeout: 3000 }
    );

    presenter.disconnect();
    viewer.disconnect();
  });
});
