import { describe, expect, it } from 'vitest';
import { generateCollabRoomId, generateCollabRoomKey } from '../collabCrypto';
import {
  CollabRoomSession,
  type CollabWireAdapter,
  type RemotePeerState,
} from '../collabSession';
import type { Notebook, Page } from '../../types/note';

function createWireBus() {
  const listeners = new Set<(from: number, frame: Uint8Array) => void>();
  const capturedCiphertexts: Uint8Array[] = [];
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

  return { attach, capturedCiphertexts };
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

    // Wait briefly for initial sync exchange
    await new Promise((r) => setTimeout(r, 40));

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
    await new Promise((r) => setTimeout(r, 60));

    // Both peers must converge to contain stroke-a, tape-a, and txt-b
    expect(peerAPages[0].strokes.map((s) => s.id)).toContain('stroke-a');
    expect(peerAPages[0].tapeBlocks?.map((t) => t.id)).toContain('tape-a');
    expect(peerAPages[0].textBlocks.map((t) => t.id)).toContain('txt-b');

    expect(peerBPages[0].strokes.map((s) => s.id)).toContain('stroke-a');
    expect(peerBPages[0].tapeBlocks?.map((t) => t.id)).toContain('tape-a');
    expect(peerBPages[0].textBlocks.map((t) => t.id)).toContain('txt-b');

    // Peer A received Peer B's presence cursor
    expect(peerASeenPeers.some((p) => p.name === 'Bob' && p.x === 150)).toBe(true);

    // Every wire frame must be encrypted (plaintext never leaks over the relay)
    const dec = new TextDecoder();
    for (const frame of bus.capturedCiphertexts) {
      expect(dec.decode(frame)).not.toContain('SUPER_SECRET_LATEX');
    }

    sessionA.disconnect();
    sessionB.disconnect();
  });
});
