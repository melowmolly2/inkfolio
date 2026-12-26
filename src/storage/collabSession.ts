import * as Y from 'yjs';
import type { ImageBlock, Notebook, Page, Stroke, TapeBlock, TextBlock } from '../types/note';
import {
  buildCollabInviteUrl,
  decryptCollabFrame,
  encryptCollabFrame,
  generateCollabRoomId,
  generateCollabRoomKey,
} from './collabCrypto';

const FRAME_YJS_UPDATE = 0x01;
const FRAME_SYNC_REQUEST = 0x02;
const FRAME_PRESENCE = 0x03;
const FRAME_LEAVE = 0x04;

const PEER_STALE_MS = 12_000;
const CURSOR_THROTTLE_MS = 50;
const MAX_RECONNECT_ATTEMPTS = 6;

const PEER_COLORS = [
  '#2563eb',
  '#db2777',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#dc2626',
  '#4f46e5',
];



export type { CollabStatus, CollabSessionInfo, RemotePeerState } from './collabTypes';
import {
  registerCollabCursorSender,
  type CollabSessionInfo,
  type CollabStatus,
  type RemotePeerState,
} from './collabTypes';

export interface CollabWireAdapter {
  send: (encryptedFrame: Uint8Array) => void;
  onMessage: (handler: (encryptedFrame: Uint8Array) => void) => () => void;
  close: () => void;
}

export interface CollabSessionCallbacks {
  onRemoteUpdate: (pages: Page[], title?: string) => void;
  onPeersChange: (peers: RemotePeerState[]) => void;
  onStatusChange: (status: CollabStatus) => void;
}

export interface CollabRoomOptions {
  roomId?: string;
  key?: string;
  notebookId: string;
  relayUrl?: string;
  localName?: string;
  baseHref?: string;
  customTransport?: CollabWireAdapter;
  callbacks: CollabSessionCallbacks;
}

function packFrame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.byteLength);
  out[0] = type;
  out.set(payload, 1);
  return out;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function normalizeRelayWsUrl(relayUrl: string, roomId: string): string {
  const clean = relayUrl.trim().replace(/\/+$/, '');
  const seg = encodeURIComponent(roomId);
  if (clean.endsWith(`/${seg}`)) return clean;
  return `${clean}/${seg}`;
}

function pickPeerColor(clientId: number): string {
  return PEER_COLORS[Math.abs(clientId) % PEER_COLORS.length];
}

function syncEntityMap<T extends { id: string }>(
  yMap: Y.Map<string>,
  items: T[] | undefined,
  prevHashes: Map<string, string>
): void {
  const nextIds = new Set<string>();
  const list = items ?? [];
  for (const item of list) {
    nextIds.add(item.id);
    const json = JSON.stringify(item);
    if (prevHashes.get(item.id) !== json) {
      yMap.set(item.id, json);
      prevHashes.set(item.id, json);
    }
  }
  for (const existingKey of Array.from(yMap.keys())) {
    if (!nextIds.has(existingKey)) {
      yMap.delete(existingKey);
      prevHashes.delete(existingKey);
    }
  }
}

function readEntityMap<T>(yMap: Y.Map<string> | undefined): T[] {
  if (!yMap) return [];
  const out: T[] = [];
  for (const raw of yMap.values()) {
    try {
      out.push(JSON.parse(raw) as T);
    } catch {
      // Skip malformed entries
    }
  }
  return out;
}

interface PageMetaSnapshot {
  id: string;
  width: number;
  height: number;
  template: Page['template'];
  lineSpacing: number;
  bookmarked?: boolean;
  bookmarkTitle?: string;
  pdfAssetId?: string;
  pdfPageIndex?: number;
  ocrText?: string;
  ocrFingerprint?: string;
}

export class CollabRoomSession {
  readonly roomId: string;
  readonly key: string;
  readonly shareUrl: string;
  readonly notebookId: string;
  readonly relayUrl: string;
  readonly localClientId: number;
  readonly localName: string;
  readonly localColor: string;
  readonly ydoc: Y.Doc;

  private readonly callbacks: CollabSessionCallbacks;
  private readonly metaMap: Y.Map<unknown>;
  private readonly pagesMap: Y.Map<Y.Map<unknown>>;
  private readonly entityHashes = new Map<string, Map<string, string>>();
  private readonly peers = new Map<number, RemotePeerState>();

  private status: CollabStatus = 'connecting';
  private destroyed = false;
  private bc: BroadcastChannel | null = null;
  private ws: WebSocket | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private customCleanup: (() => void) | null = null;
  private customTransport: CollabWireAdapter | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private lastCursorSentAt = 0;
  private pendingCursor: {
    pageId: string;
    x: number;
    y: number;
    activePoints?: Array<{ x: number; y: number }>;
  } | null = null;
  private cursorTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFallbackPages: Page[] = [];
  private textEncoder = new TextEncoder();
  private textDecoder = new TextDecoder();

  constructor(opts: CollabRoomOptions) {
    this.ydoc = new Y.Doc();
    this.localClientId = this.ydoc.clientID;
    this.roomId = opts.roomId ?? generateCollabRoomId();
    this.key = opts.key ?? generateCollabRoomKey();
    this.notebookId = opts.notebookId;
    this.relayUrl = opts.relayUrl?.trim() ?? '';
    this.localName = opts.localName?.trim() || `User ${this.localClientId % 1000}`;
    this.localColor = pickPeerColor(this.localClientId);
    this.callbacks = opts.callbacks;

    const baseHref =
      opts.baseHref ??
      (typeof window !== 'undefined' ? window.location.href : 'https://inkfolio.local/app/');
    this.shareUrl = buildCollabInviteUrl(baseHref, this.roomId, this.key, this.relayUrl);

    this.metaMap = this.ydoc.getMap('meta');
    this.pagesMap = this.ydoc.getMap('pages');

    this.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
      if (this.destroyed) return;
      if (origin === 'remote') {
        const titleVal = this.metaMap.get('title');
        const nextPages = this.extractPages(this.lastFallbackPages);
        this.lastFallbackPages = nextPages;
        this.callbacks.onRemoteUpdate(
          nextPages,
          typeof titleVal === 'string' && titleVal.trim() ? titleVal : undefined
        );
        return;
      }
      void this.broadcastPlain(packFrame(FRAME_YJS_UPDATE, update));
    });

    if (opts.customTransport) {
      this.customTransport = opts.customTransport;
      this.customCleanup = opts.customTransport.onMessage((frame) => {
        void this.handleIncomingEncrypted(frame);
      });
      this.setStatus('connected');
    } else {
      this.attachBroadcastChannel();
      if (this.relayUrl) {
        this.connectWebSocket();
      } else {
        this.setStatus('connected');
      }
    }

    this.pruneTimer = setInterval(() => {
      if (this.destroyed) return;
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.peers) {
        if (now - peer.updatedAt > PEER_STALE_MS) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) {
        this.emitPeers();
      }
    }, 4000);

    // Ask existing peers for any CRDT updates we missed
    void this.sendSyncRequest();
  }

  getInfo(): CollabSessionInfo {
    return {
      roomId: this.roomId,
      key: this.key,
      shareUrl: this.shareUrl,
      notebookId: this.notebookId,
      relayUrl: this.relayUrl,
      status: this.status,
      peerCount: this.peers.size + 1,
      localClientId: this.localClientId,
      localName: this.localName,
      localColor: this.localColor,
    };
  }

  seedFromNotebook(nb: Notebook): void {
    this.syncFromLocalNotebook(nb);
  }

  syncFromLocalNotebook(nb: Notebook): void {
    if (this.destroyed) return;
    this.lastFallbackPages = nb.pages;

    this.ydoc.transact(() => {
      if (this.metaMap.get('title') !== nb.title) {
        this.metaMap.set('title', nb.title);
      }
      const nextOrder = nb.pages.map((p) => p.id);
      const prevOrder = this.metaMap.get('pageOrder');
      if (JSON.stringify(prevOrder) !== JSON.stringify(nextOrder)) {
        this.metaMap.set('pageOrder', nextOrder);
      }

      const activePageIds = new Set(nextOrder);
      for (const p of nb.pages) {
        let pMap = this.pagesMap.get(p.id);
        if (!pMap) {
          pMap = new Y.Map<unknown>();
          this.pagesMap.set(p.id, pMap);
        }
        const metaSnap: PageMetaSnapshot = {
          id: p.id,
          width: p.width,
          height: p.height,
          template: p.template,
          lineSpacing: p.lineSpacing,
          ...(p.bookmarked !== undefined ? { bookmarked: p.bookmarked } : {}),
          ...(p.bookmarkTitle !== undefined ? { bookmarkTitle: p.bookmarkTitle } : {}),
          ...(p.pdfAssetId !== undefined ? { pdfAssetId: p.pdfAssetId } : {}),
          ...(p.pdfPageIndex !== undefined ? { pdfPageIndex: p.pdfPageIndex } : {}),
          ...(p.ocrText !== undefined ? { ocrText: p.ocrText } : {}),
          ...(p.ocrFingerprint !== undefined ? { ocrFingerprint: p.ocrFingerprint } : {}),
        };
        const metaJson = JSON.stringify(metaSnap);
        if (pMap.get('meta') !== metaJson) {
          pMap.set('meta', metaJson);
        }

        const ensureMap = (field: string): Y.Map<string> => {
          let m = pMap!.get(field) as Y.Map<string> | undefined;
          if (!m) {
            m = new Y.Map<string>();
            pMap!.set(field, m);
          }
          return m;
        };
        const hashKey = (field: string) => {
          const k = `${p.id}:${field}`;
          let h = this.entityHashes.get(k);
          if (!h) {
            h = new Map<string, string>();
            this.entityHashes.set(k, h);
          }
          return h;
        };

        syncEntityMap<Stroke>(ensureMap('strokes'), p.strokes, hashKey('strokes'));
        syncEntityMap<TextBlock>(ensureMap('textBlocks'), p.textBlocks, hashKey('textBlocks'));
        syncEntityMap<ImageBlock>(ensureMap('imageBlocks'), p.imageBlocks, hashKey('imageBlocks'));
        syncEntityMap<TapeBlock>(ensureMap('tapeBlocks'), p.tapeBlocks, hashKey('tapeBlocks'));
      }

      for (const existingPageId of Array.from(this.pagesMap.keys())) {
        if (!activePageIds.has(existingPageId)) {
          this.pagesMap.delete(existingPageId);
          for (const field of ['strokes', 'textBlocks', 'imageBlocks', 'tapeBlocks']) {
            this.entityHashes.delete(`${existingPageId}:${field}`);
          }
        }
      }
    }, 'local');
  }

  extractPages(fallbackPages: Page[]): Page[] {
    const orderRaw = this.metaMap.get('pageOrder');
    const order: string[] = Array.isArray(orderRaw)
      ? orderRaw.filter((id): id is string => typeof id === 'string')
      : Array.from(this.pagesMap.keys());
    const fallbackById = new Map(fallbackPages.map((p) => [p.id, p]));
    const out: Page[] = [];

    for (const pageId of order) {
      const pMap = this.pagesMap.get(pageId);
      if (!pMap) continue;
      const metaRaw = pMap.get('meta');
      const fallback = fallbackById.get(pageId);
      let meta: PageMetaSnapshot | null = null;
      if (typeof metaRaw === 'string') {
        try {
          meta = JSON.parse(metaRaw) as PageMetaSnapshot;
        } catch {
          meta = null;
        }
      }
      const strokes = readEntityMap<Stroke>(pMap.get('strokes') as Y.Map<string> | undefined);
      const textBlocks = readEntityMap<TextBlock>(
        pMap.get('textBlocks') as Y.Map<string> | undefined
      );
      const imageBlocks = readEntityMap<ImageBlock>(
        pMap.get('imageBlocks') as Y.Map<string> | undefined
      );
      const tapeBlocks = readEntityMap<TapeBlock>(
        pMap.get('tapeBlocks') as Y.Map<string> | undefined
      );

      // Keep local hash cache synced so remote entities aren't echoed back as local diffs
      const syncHash = <T extends { id: string }>(field: string, items: T[]) => {
        const map = new Map<string, string>();
        for (const item of items) {
          map.set(item.id, JSON.stringify(item));
        }
        this.entityHashes.set(`${pageId}:${field}`, map);
      };
      syncHash('strokes', strokes);
      syncHash('textBlocks', textBlocks);
      syncHash('imageBlocks', imageBlocks);
      syncHash('tapeBlocks', tapeBlocks);

      out.push({
        id: meta?.id ?? fallback?.id ?? pageId,
        width: meta?.width ?? fallback?.width ?? 794,
        height: meta?.height ?? fallback?.height ?? 1123,
        template: meta?.template ?? fallback?.template ?? 'ruled',
        lineSpacing: meta?.lineSpacing ?? fallback?.lineSpacing ?? 32,
        ...(meta?.bookmarked !== undefined ? { bookmarked: meta.bookmarked } : {}),
        ...(meta?.bookmarkTitle !== undefined ? { bookmarkTitle: meta.bookmarkTitle } : {}),
        ...(meta?.pdfAssetId !== undefined ? { pdfAssetId: meta.pdfAssetId } : {}),
        ...(meta?.pdfPageIndex !== undefined ? { pdfPageIndex: meta.pdfPageIndex } : {}),
        ...(meta?.ocrText !== undefined ? { ocrText: meta.ocrText } : {}),
        ...(meta?.ocrFingerprint !== undefined ? { ocrFingerprint: meta.ocrFingerprint } : {}),
        strokes,
        textBlocks,
        imageBlocks,
        ...(tapeBlocks.length > 0 ? { tapeBlocks } : {}),
      });
    }

    return out.length > 0 ? out : fallbackPages;
  }

  broadcastCursor(
    pageId: string,
    x: number,
    y: number,
    activePoints?: Array<{ x: number; y: number }>
  ): void {
    if (this.destroyed) return;
    const now = Date.now();
    const trimmed =
      activePoints && activePoints.length > 80 ? activePoints.slice(-80) : activePoints;

    if (now - this.lastCursorSentAt >= CURSOR_THROTTLE_MS) {
      this.lastCursorSentAt = now;
      this.pendingCursor = null;
      this.sendPresence(pageId, x, y, trimmed);
      return;
    }

    this.pendingCursor = { pageId, x, y, activePoints: trimmed };
    if (this.cursorTimer === null) {
      this.cursorTimer = setTimeout(() => {
        this.cursorTimer = null;
        if (!this.pendingCursor || this.destroyed) return;
        const c = this.pendingCursor;
        this.pendingCursor = null;
        this.lastCursorSentAt = Date.now();
        this.sendPresence(c.pageId, c.x, c.y, c.activePoints);
      }, CURSOR_THROTTLE_MS);
    }
  }

  private sendPresence(
    pageId: string,
    x: number,
    y: number,
    activePoints?: Array<{ x: number; y: number }>
  ): void {
    const payload: RemotePeerState = {
      clientId: this.localClientId,
      name: this.localName,
      color: this.localColor,
      pageId,
      x,
      y,
      ...(activePoints && activePoints.length >= 2 ? { activePoints } : {}),
      updatedAt: Date.now(),
    };
    const encoded = this.textEncoder.encode(JSON.stringify(payload));
    void this.broadcastPlain(packFrame(FRAME_PRESENCE, encoded));
  }

  async sendSyncRequest(): Promise<void> {
    if (this.destroyed) return;
    const sv = Y.encodeStateVector(this.ydoc);
    await this.broadcastPlain(packFrame(FRAME_SYNC_REQUEST, sv));
  }

  disconnect(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    const leavePayload = this.textEncoder.encode(
      JSON.stringify({ clientId: this.localClientId })
    );
    void this.broadcastPlain(packFrame(FRAME_LEAVE, leavePayload), true);

    if (this.pruneTimer !== null) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.cursorTimer !== null) {
      clearTimeout(this.cursorTimer);
      this.cursorTimer = null;
    }
    if (this.wsReconnectTimer !== null) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.customCleanup) {
      this.customCleanup();
      this.customCleanup = null;
    }
    if (this.customTransport) {
      this.customTransport.close();
      this.customTransport = null;
    }
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.peers.clear();
    this.setStatus('offline');
    this.ydoc.destroy();
  }

  private setStatus(status: CollabStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatusChange(status);
  }

  private emitPeers(): void {
    this.callbacks.onPeersChange(Array.from(this.peers.values()));
  }

  private attachBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(`inkfolio-collab-${this.roomId}`);
      bc.addEventListener('message', (event: MessageEvent<ArrayBuffer | Uint8Array>) => {
        const raw = event.data;
        if (raw instanceof Uint8Array) {
          void this.handleIncomingEncrypted(raw);
        } else if (raw instanceof ArrayBuffer) {
          void this.handleIncomingEncrypted(new Uint8Array(raw));
        }
      });
      this.bc = bc;
    } catch {
      this.bc = null;
    }
  }

  private connectWebSocket(): void {
    if (this.destroyed || !this.relayUrl || typeof WebSocket === 'undefined') return;
    try {
      const wsUrl = normalizeRelayWsUrl(this.relayUrl, this.roomId);
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      ws.addEventListener('open', () => {
        if (this.destroyed) {
          ws.close();
          return;
        }
        this.reconnectAttempt = 0;
        this.setStatus('connected');
        void this.sendSyncRequest();
      });
      ws.addEventListener('message', (event: MessageEvent<ArrayBuffer | Blob>) => {
        if (this.destroyed) return;
        if (event.data instanceof ArrayBuffer) {
          void this.handleIncomingEncrypted(new Uint8Array(event.data));
        } else if (event.data instanceof Blob) {
          void event.data.arrayBuffer().then((buf) => {
            if (!this.destroyed) void this.handleIncomingEncrypted(new Uint8Array(buf));
          });
        }
      });
      ws.addEventListener('close', () => {
        if (this.destroyed) return;
        this.scheduleReconnect();
      });
      ws.addEventListener('error', () => {
        if (this.destroyed) return;
        this.setStatus('reconnecting');
      });
      this.ws = ws;
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this.setStatus(this.bc ? 'connected' : 'offline');
      return;
    }
    this.setStatus('reconnecting');
    const delayMs = Math.min(10_000, 600 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt++;
    this.wsReconnectTimer = setTimeout(() => {
      this.wsReconnectTimer = null;
      this.connectWebSocket();
    }, delayMs);
  }

  private async broadcastPlain(plainFrame: Uint8Array, allowWhenDestroyed = false): Promise<void> {
    if (this.destroyed && !allowWhenDestroyed) return;
    let encrypted: Uint8Array;
    try {
      encrypted = await encryptCollabFrame(this.key, plainFrame);
    } catch {
      return;
    }
    if (this.customTransport) {
      this.customTransport.send(encrypted);
    }
    if (this.bc) {
      try {
        this.bc.postMessage(toExactArrayBuffer(encrypted));
      } catch {
        // Ignore closed channel
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(toExactArrayBuffer(encrypted));
      } catch {
        // Ignore transient socket error
      }
    }
  }

  private async handleIncomingEncrypted(encryptedFrame: Uint8Array): Promise<void> {
    if (this.destroyed) return;
    let plain: Uint8Array;
    try {
      plain = await decryptCollabFrame(this.key, encryptedFrame);
    } catch {
      // Wrong key or tampered frame -> silently drop
      return;
    }
    if (plain.byteLength < 2 || this.destroyed) return;

    const frameType = plain[0];
    const body = plain.subarray(1);

    if (frameType === FRAME_YJS_UPDATE) {
      try {
        Y.applyUpdate(this.ydoc, body, 'remote');
      } catch {
        // Ignore malformed CRDT update
      }
      return;
    }

    if (frameType === FRAME_SYNC_REQUEST) {
      try {
        const diff = Y.encodeStateAsUpdate(this.ydoc, body);
        if (diff.byteLength > 0) {
          await this.broadcastPlain(packFrame(FRAME_YJS_UPDATE, diff));
        }
      } catch {
        // Ignore invalid state vector
      }
      return;
    }

    if (frameType === FRAME_PRESENCE) {
      try {
        const peer = JSON.parse(this.textDecoder.decode(body)) as RemotePeerState;
        if (peer && typeof peer.clientId === 'number' && peer.clientId !== this.localClientId) {
          this.peers.set(peer.clientId, { ...peer, updatedAt: Date.now() });
          this.emitPeers();
        }
      } catch {
        // Ignore malformed presence frame
      }
      return;
    }

    if (frameType === FRAME_LEAVE) {
      try {
        const data = JSON.parse(this.textDecoder.decode(body)) as { clientId?: number };
        if (typeof data.clientId === 'number' && this.peers.delete(data.clientId)) {
          this.emitPeers();
        }
      } catch {
        // Ignore
      }
    }
  }
}

let activeSession: CollabRoomSession | null = null;

export function getActiveCollabSession(): CollabRoomSession | null {
  return activeSession;
}

export function startCollabSession(opts: CollabRoomOptions): CollabRoomSession {
  leaveCollabSession();
  const session = new CollabRoomSession(opts);
  activeSession = session;
  registerCollabCursorSender((nbId, pageId, x, y, activePoints) => {
    if (activeSession && activeSession.notebookId === nbId) {
      activeSession.broadcastCursor(pageId, x, y, activePoints);
    }
  });
  return session;
}

export function leaveCollabSession(): void {
  registerCollabCursorSender(null);
  if (activeSession) {
    activeSession.disconnect();
    activeSession = null;
  }
}

export function broadcastCollabCursor(
  notebookId: string,
  pageId: string,
  x: number,
  y: number,
  activePoints?: Array<{ x: number; y: number }>
): void {
  if (!activeSession || activeSession.notebookId !== notebookId) return;
  activeSession.broadcastCursor(pageId, x, y, activePoints);
}
