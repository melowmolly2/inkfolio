import * as Y from 'yjs';
import type {
  AssetRecord,
  AudioRecording,
  ImageBlock,
  Notebook,
  Page,
  PageSize,
  PaperTemplate,
  Stroke,
  TapeBlock,
  TextBlock,
} from '../types/note';

export type CollabNotebookMetaPatch = Partial<
  Pick<Notebook, 'defaultTemplate' | 'defaultPageSize' | 'defaultLineSpacing'>
>;

const VALID_PAPER_TEMPLATES = new Set<string>([
  'blank',
  'ruled',
  'grid',
  'dot',
  'cornell',
  'isometric',
  'music',
  'two-column',
  'weekly',
  'hanzi',
  'engineering',
]);

const VALID_PAGE_SIZES = new Set<string>(['a4', 'letter', 'wide', 'infinite']);
import { getAsset as dbGetAsset, saveAsset as dbSaveAsset } from './db';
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
const FRAME_ASSET_REQUEST = 0x05;
const FRAME_ASSET_CHUNK = 0x06;

const WIRE_MAGIC_0 = 0x49; // 'I'
const WIRE_MAGIC_1 = 0x4b; // 'K'
const WIRE_MAGIC_2 = 0x46; // 'F'
const WIRE_FLAG_EPHEMERAL = 0x00;
const WIRE_FLAG_PERSISTENT = 0x01;

const VIEWPORT_THROTTLE_MS = 120;
const PRESENTER_HEARTBEAT_MS = 3500;

export const MAX_COLLAB_ASSET_BYTES = 8 * 1024 * 1024; // 8 MB max inline collab asset
export const COLLAB_ASSET_CHUNK_BYTES = 240 * 1024; // 240 KB raw chunk (<< 1 MB relay frame cap)
const MAX_INFLIGHT_ASSET_ASSEMBLIES = 16;
const MAX_ASSET_HEADER_BYTES = 2048;

const PEER_STALE_MS = 12_000;
const INCOMING_ASSET_STALE_MS = 60_000;
const CURSOR_THROTTLE_MS = 50;
const MAX_RECONNECT_ATTEMPTS = 6;

export interface CollabAssetStore {
  getAsset: (id: string) => Promise<AssetRecord | undefined>;
  saveAsset: (asset: AssetRecord) => Promise<void>;
}

const DEFAULT_ASSET_STORE: CollabAssetStore = {
  getAsset: async (id: string) => {
    if (typeof indexedDB === 'undefined') return undefined;
    try {
      return await dbGetAsset(id);
    } catch {
      return undefined;
    }
  },
  saveAsset: async (asset: AssetRecord) => {
    if (typeof indexedDB === 'undefined') return;
    try {
      await dbSaveAsset(asset);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  },
};

interface AssetChunkMeta {
  assetId: string;
  mimeType: string;
  name: string;
  totalBytes: number;
  index: number;
  totalChunks: number;
}

interface IncomingAssetAssembly {
  mimeType: string;
  name: string;
  totalBytes: number;
  totalChunks: number;
  receivedCount: number;
  chunks: Array<Uint8Array | undefined>;
  updatedAt: number;
}

function collectPageAssetIds(pages: Page[]): string[] {
  const ids = new Set<string>();
  for (const p of pages) {
    if (p.pdfAssetId) ids.add(p.pdfAssetId);
    for (const ib of p.imageBlocks) {
      if (ib.assetId) ids.add(ib.assetId);
    }
    if (p.audioRecordings) {
      for (const rec of p.audioRecordings) {
        if (rec.assetId) ids.add(rec.assetId);
      }
    }
  }
  return Array.from(ids);
}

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



export type {
  CollabRole,
  CollabSessionInfo,
  CollabStatus,
  CollabViewport,
  RemotePeerState,
} from './collabTypes';
import {
  registerCollabCursorSender,
  registerCollabViewportSender,
  type CollabRole,
  type CollabSessionInfo,
  type CollabStatus,
  type CollabViewport,
  type RemotePeerState,
} from './collabTypes';

export interface CollabWireAdapter {
  send: (encryptedFrame: Uint8Array) => void;
  onMessage: (handler: (encryptedFrame: Uint8Array) => void) => () => void;
  close: () => void;
}

export interface CollabSessionCallbacks {
  onRemoteUpdate: (
    pages: Page[],
    title?: string,
    metaPatch?: CollabNotebookMetaPatch
  ) => void;
  onPeersChange: (peers: RemotePeerState[]) => void;
  onStatusChange: (status: CollabStatus) => void;
}

export interface CollabRoomOptions {
  roomId?: string;
  key?: string;
  role?: CollabRole;
  notebookId: string;
  relayUrl?: string;
  localName?: string;
  baseHref?: string;
  customTransport?: CollabWireAdapter;
  assetStore?: CollabAssetStore;
  callbacks: CollabSessionCallbacks;
}

function packFrame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.byteLength);
  out[0] = type;
  out.set(payload, 1);
  return out;
}

function wrapWireEnvelope(encrypted: Uint8Array, persistent: boolean): Uint8Array {
  const out = new Uint8Array(4 + encrypted.byteLength);
  out[0] = WIRE_MAGIC_0;
  out[1] = WIRE_MAGIC_1;
  out[2] = WIRE_MAGIC_2;
  out[3] = persistent ? WIRE_FLAG_PERSISTENT : WIRE_FLAG_EPHEMERAL;
  out.set(encrypted, 4);
  return out;
}

function unwrapWireEnvelope(frame: Uint8Array): Uint8Array {
  if (
    frame.byteLength > 4 &&
    frame[0] === WIRE_MAGIC_0 &&
    frame[1] === WIRE_MAGIC_1 &&
    frame[2] === WIRE_MAGIC_2 &&
    (frame[3] === WIRE_FLAG_EPHEMERAL || frame[3] === WIRE_FLAG_PERSISTENT)
  ) {
    return frame.subarray(4);
  }
  return frame;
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

function readEntityMap<T extends { id: string }>(
  yMap: Y.Map<string> | undefined,
  order?: string[]
): T[] {
  if (!yMap) return [];
  const byId = new Map<string, T>();
  for (const [k, raw] of yMap.entries()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id) continue;
      byId.set(k, parsed as T);
    } catch {
      // Skip malformed entries
    }
  }
  const out: T[] = [];
  const seen = new Set<string>();
  if (Array.isArray(order)) {
    for (const id of order) {
      const item = byId.get(id);
      if (item && !seen.has(id)) {
        seen.add(id);
        out.push(item);
      }
    }
  }
  for (const [id, item] of byId.entries()) {
    if (!seen.has(id)) {
      out.push(item);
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
  strokeOrder?: string[];
  textOrder?: string[];
  imageOrder?: string[];
  tapeOrder?: string[];
}

type CollabEntityField =
  | 'strokes'
  | 'textBlocks'
  | 'imageBlocks'
  | 'tapeBlocks'
  | 'audioRecordings';

const COLLAB_ENTITY_FIELDS: CollabEntityField[] = [
  'strokes',
  'textBlocks',
  'imageBlocks',
  'tapeBlocks',
  'audioRecordings',
];

export class CollabRoomSession {
  readonly roomId: string;
  readonly key: string;
  readonly role: CollabRole;
  readonly shareUrl: string;
  readonly readOnlyShareUrl: string;
  readonly notebookId: string;
  readonly relayUrl: string;
  readonly localClientId: number;
  readonly localName: string;
  readonly localColor: string;
  readonly ydoc: Y.Doc;

  private readonly callbacks: CollabSessionCallbacks;
  private readonly assetStore: CollabAssetStore;
  private readonly metaMap: Y.Map<unknown>;
  private readonly pageMetaMap: Y.Map<string>;
  private readonly entityHashes = new Map<string, Map<string, string>>();
  private readonly peers = new Map<number, RemotePeerState>();
  private readonly referencedAssets = new Set<string>();
  private readonly knownLocalAssets = new Set<string>();
  private readonly requestedAssetsAt = new Map<string, number>();
  private readonly sentAssetsAt = new Map<string, number>();
  private readonly incomingAssets = new Map<string, IncomingAssetAssembly>();

  private status: CollabStatus = 'connecting';
  private isPresenter = false;
  private lastViewport: CollabViewport | null = null;
  private lastViewportSentAt = 0;
  private viewportTimer: ReturnType<typeof setTimeout> | null = null;
  private presenterHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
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
    this.role = opts.role === 'view' ? 'view' : 'edit';
    this.notebookId = opts.notebookId;
    this.relayUrl = opts.relayUrl?.trim() ?? '';
    this.localName = opts.localName?.trim() || `User ${this.localClientId % 1000}`;
    this.localColor = pickPeerColor(this.localClientId);
    this.callbacks = opts.callbacks;
    this.assetStore = opts.assetStore ?? DEFAULT_ASSET_STORE;

    const baseHref =
      opts.baseHref ??
      (typeof window !== 'undefined' ? window.location.href : 'https://inkfolio.local/app/');
    this.readOnlyShareUrl = buildCollabInviteUrl(
      baseHref,
      this.roomId,
      this.key,
      this.relayUrl,
      'view'
    );
    this.shareUrl =
      this.role === 'view'
        ? this.readOnlyShareUrl
        : buildCollabInviteUrl(baseHref, this.roomId, this.key, this.relayUrl);

    this.metaMap = this.ydoc.getMap('meta');
    this.pageMetaMap = this.ydoc.getMap<string>('pageMeta');

    this.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
      if (this.destroyed) return;
      if (origin === 'remote') {
        const titleVal = this.metaMap.get('title');
        const nextPages = this.extractPages(this.lastFallbackPages);
        this.lastFallbackPages = nextPages;
        this.updateReferencedAssets(nextPages);
        const metaPatch: CollabNotebookMetaPatch = {};
        const dt = this.metaMap.get('defaultTemplate');
        if (typeof dt === 'string' && VALID_PAPER_TEMPLATES.has(dt)) {
          metaPatch.defaultTemplate = dt as PaperTemplate;
        }
        const dp = this.metaMap.get('defaultPageSize');
        if (typeof dp === 'string' && VALID_PAGE_SIZES.has(dp)) {
          metaPatch.defaultPageSize = dp as PageSize;
        }
        const dl = this.metaMap.get('defaultLineSpacing');
        if (typeof dl === 'number' && Number.isFinite(dl) && dl >= 12 && dl <= 128) {
          metaPatch.defaultLineSpacing = dl;
        }
        this.callbacks.onRemoteUpdate(
          nextPages,
          typeof titleVal === 'string' && titleVal.trim() ? titleVal : undefined,
          Object.keys(metaPatch).length > 0 ? metaPatch : undefined
        );
        void this.ensureReferencedAssets(nextPages);
        return;
      }
      if (this.role === 'view') return;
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
      for (const [assetId, entry] of this.incomingAssets) {
        if (now - entry.updatedAt > INCOMING_ASSET_STALE_MS) {
          this.incomingAssets.delete(assetId);
        }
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
      readOnlyShareUrl: this.readOnlyShareUrl,
      role: this.role,
      isPresenter: this.isPresenter,
      followingPresenterId: null,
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
    if (this.role === 'view') return;
    this.syncFromLocalNotebook(nb);
  }

  private getPageEntityMap(pageId: string, field: CollabEntityField): Y.Map<string> {
    return this.ydoc.getMap<string>(`p:${pageId}:${field}`);
  }

  private updateReferencedAssets(pages: Page[]): void {
    this.referencedAssets.clear();
    for (const assetId of collectPageAssetIds(pages)) {
      this.referencedAssets.add(assetId);
    }
  }

  syncFromLocalNotebook(nb: Notebook): void {
    if (this.destroyed || this.role === 'view') return;
    this.lastFallbackPages = nb.pages;
    this.updateReferencedAssets(nb.pages);
    for (const assetId of this.referencedAssets) {
      this.knownLocalAssets.add(assetId);
    }

    this.ydoc.transact(() => {
      if (this.metaMap.get('title') !== nb.title) {
        this.metaMap.set('title', nb.title);
      }
      if (this.metaMap.get('defaultTemplate') !== nb.defaultTemplate) {
        this.metaMap.set('defaultTemplate', nb.defaultTemplate);
      }
      if (this.metaMap.get('defaultPageSize') !== nb.defaultPageSize) {
        this.metaMap.set('defaultPageSize', nb.defaultPageSize);
      }
      if (nb.defaultLineSpacing !== undefined) {
        if (this.metaMap.get('defaultLineSpacing') !== nb.defaultLineSpacing) {
          this.metaMap.set('defaultLineSpacing', nb.defaultLineSpacing);
        }
      } else if (this.metaMap.has('defaultLineSpacing')) {
        this.metaMap.delete('defaultLineSpacing');
      }
      const nextOrder = nb.pages.map((p) => p.id);
      const prevOrder = this.metaMap.get('pageOrder');
      if (JSON.stringify(prevOrder) !== JSON.stringify(nextOrder)) {
        this.metaMap.set('pageOrder', nextOrder);
      }

      const activePageIds = new Set(nextOrder);
      for (const p of nb.pages) {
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
          strokeOrder: p.strokes.map((s) => s.id),
          textOrder: p.textBlocks.map((tb) => tb.id),
          imageOrder: p.imageBlocks.map((ib) => ib.id),
          ...(p.tapeBlocks && p.tapeBlocks.length > 0
            ? { tapeOrder: p.tapeBlocks.map((tp) => tp.id) }
            : {}),
        };
        const metaJson = JSON.stringify(metaSnap);
        if (this.pageMetaMap.get(p.id) !== metaJson) {
          this.pageMetaMap.set(p.id, metaJson);
        }

        const hashKey = (field: CollabEntityField) => {
          const k = `${p.id}:${field}`;
          let h = this.entityHashes.get(k);
          if (!h) {
            h = new Map<string, string>();
            this.entityHashes.set(k, h);
          }
          return h;
        };

        // Deterministic top-level Y.Map per (pageId, field) prevents Yjs LWW overwriting
        // a peer's entire nested Y.Map when two peers initialize the same page concurrently.
        syncEntityMap<Stroke>(
          this.getPageEntityMap(p.id, 'strokes'),
          p.strokes,
          hashKey('strokes')
        );
        syncEntityMap<TextBlock>(
          this.getPageEntityMap(p.id, 'textBlocks'),
          p.textBlocks,
          hashKey('textBlocks')
        );
        syncEntityMap<ImageBlock>(
          this.getPageEntityMap(p.id, 'imageBlocks'),
          p.imageBlocks,
          hashKey('imageBlocks')
        );
        syncEntityMap<TapeBlock>(
          this.getPageEntityMap(p.id, 'tapeBlocks'),
          p.tapeBlocks,
          hashKey('tapeBlocks')
        );
        syncEntityMap<AudioRecording>(
          this.getPageEntityMap(p.id, 'audioRecordings'),
          p.audioRecordings,
          hashKey('audioRecordings')
        );
      }

      for (const existingPageId of Array.from(this.pageMetaMap.keys())) {
        if (!activePageIds.has(existingPageId)) {
          this.pageMetaMap.delete(existingPageId);
          for (const field of COLLAB_ENTITY_FIELDS) {
            const entityMap = this.getPageEntityMap(existingPageId, field);
            for (const key of Array.from(entityMap.keys())) {
              entityMap.delete(key);
            }
            this.entityHashes.delete(`${existingPageId}:${field}`);
          }
        }
      }
    }, 'local');
  }

  extractPages(fallbackPages: Page[]): Page[] {
    const orderRaw = this.metaMap.get('pageOrder');
    const order: string[] = [];
    const seenOrder = new Set<string>();
    if (Array.isArray(orderRaw)) {
      for (const id of orderRaw) {
        if (typeof id === 'string' && !seenOrder.has(id)) {
          seenOrder.add(id);
          order.push(id);
        }
      }
    }
    const extraPageIds: string[] = [];
    for (const pageId of this.pageMetaMap.keys()) {
      if (!seenOrder.has(pageId)) {
        seenOrder.add(pageId);
        extraPageIds.push(pageId);
      }
    }
    extraPageIds.sort();
    order.push(...extraPageIds);
    const fallbackById = new Map(fallbackPages.map((p) => [p.id, p]));
    const out: Page[] = [];

    for (const pageId of order) {
      const hasPageMeta = this.pageMetaMap.has(pageId);
      const metaRaw = this.pageMetaMap.get(pageId);
      const strokesMap = this.getPageEntityMap(pageId, 'strokes');
      const textBlocksMap = this.getPageEntityMap(pageId, 'textBlocks');
      const imageBlocksMap = this.getPageEntityMap(pageId, 'imageBlocks');
      const tapeBlocksMap = this.getPageEntityMap(pageId, 'tapeBlocks');
      const audioMap = this.getPageEntityMap(pageId, 'audioRecordings');

      if (
        !hasPageMeta &&
        strokesMap.size === 0 &&
        textBlocksMap.size === 0 &&
        imageBlocksMap.size === 0 &&
        tapeBlocksMap.size === 0 &&
        audioMap.size === 0
      ) {
        continue;
      }

      const fallback = fallbackById.get(pageId);
      let meta: PageMetaSnapshot | null = null;
      if (typeof metaRaw === 'string') {
        try {
          meta = JSON.parse(metaRaw) as PageMetaSnapshot;
        } catch {
          meta = null;
        }
      }
      const strokes = readEntityMap<Stroke>(strokesMap, meta?.strokeOrder);
      const textBlocks = readEntityMap<TextBlock>(textBlocksMap, meta?.textOrder);
      const imageBlocks = readEntityMap<ImageBlock>(imageBlocksMap, meta?.imageOrder);
      const tapeBlocks = readEntityMap<TapeBlock>(tapeBlocksMap, meta?.tapeOrder);
      const audioRecordings = readEntityMap<AudioRecording>(audioMap);

      // Keep local hash cache synced so remote entities aren't echoed back as local diffs
      const syncHash = <T extends { id: string }>(field: CollabEntityField, items: T[]) => {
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
      syncHash('audioRecordings', audioRecordings);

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
        ...(hasPageMeta
          ? audioRecordings.length > 0
            ? { audioRecordings }
            : {}
          : fallback?.audioRecordings?.length
            ? { audioRecordings: fallback.audioRecordings }
            : {}),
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

  setPresenterMode(enabled: boolean, viewport?: CollabViewport): void {
    if (this.destroyed) return;
    this.isPresenter = enabled;
    if (viewport) {
      this.lastViewport = viewport;
    }
    if (this.presenterHeartbeatTimer !== null) {
      clearInterval(this.presenterHeartbeatTimer);
      this.presenterHeartbeatTimer = null;
    }
    if (enabled) {
      this.presenterHeartbeatTimer = setInterval(() => {
        if (this.destroyed || !this.isPresenter) return;
        this.sendPresence(this.lastViewport?.pageId ?? '', -1, -1);
      }, PRESENTER_HEARTBEAT_MS);
    }
    this.sendPresence(this.lastViewport?.pageId ?? '', -1, -1);
  }

  broadcastViewport(viewport: CollabViewport): void {
    this.lastViewport = viewport;
    if (this.destroyed || !this.isPresenter) return;
    const now = Date.now();
    if (now - this.lastViewportSentAt >= VIEWPORT_THROTTLE_MS) {
      this.lastViewportSentAt = now;
      this.sendPresence(viewport.pageId, -1, -1);
      return;
    }
    if (this.viewportTimer === null) {
      this.viewportTimer = setTimeout(() => {
        this.viewportTimer = null;
        if (this.destroyed || !this.isPresenter || !this.lastViewport) return;
        this.lastViewportSentAt = Date.now();
        this.sendPresence(this.lastViewport.pageId, -1, -1);
      }, VIEWPORT_THROTTLE_MS);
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
      role: this.role,
      ...(this.isPresenter ? { isPresenter: true } : {}),
      ...(this.isPresenter && this.lastViewport ? { viewport: this.lastViewport } : {}),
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

    if (this.pruneTimer !== null) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.cursorTimer !== null) {
      clearTimeout(this.cursorTimer);
      this.cursorTimer = null;
    }
    if (this.viewportTimer !== null) {
      clearTimeout(this.viewportTimer);
      this.viewportTimer = null;
    }
    if (this.presenterHeartbeatTimer !== null) {
      clearInterval(this.presenterHeartbeatTimer);
      this.presenterHeartbeatTimer = null;
    }
    this.isPresenter = false;
    if (this.wsReconnectTimer !== null) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.customCleanup) {
      this.customCleanup();
      this.customCleanup = null;
    }

    const transport = this.customTransport;
    this.customTransport = null;
    const bc = this.bc;
    this.bc = null;
    const ws = this.ws;
    this.ws = null;

    this.peers.clear();
    this.referencedAssets.clear();
    this.incomingAssets.clear();
    this.requestedAssetsAt.clear();
    this.sentAssetsAt.clear();
    this.setStatus('offline');
    this.ydoc.destroy();

    if (transport || bc || ws) {
      void (async () => {
        try {
          const encrypted = wrapWireEnvelope(
            await encryptCollabFrame(this.key, packFrame(FRAME_LEAVE, leavePayload)),
            false
          );
          if (transport) {
            try {
              transport.send(encrypted);
            } catch {
              // Ignore closed transport
            }
          }
          if (bc) {
            try {
              bc.postMessage(toExactArrayBuffer(encrypted));
            } catch {
              // Ignore closed channel
            }
          }
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(toExactArrayBuffer(encrypted));
            } catch {
              // Ignore transient socket error
            }
          }
        } catch {
          // Ignore encryption failure during teardown
        } finally {
          if (transport) {
            try {
              transport.close();
            } catch {
              // Ignore close errors
            }
          }
          if (bc) {
            try {
              bc.close();
            } catch {
              // Ignore close errors
            }
          }
          if (ws) {
            try {
              ws.close();
            } catch {
              // Ignore close errors
            }
          }
        }
      })();
    }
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
    if (this.destroyed) return;
    if (this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this.setStatus(this.relayUrl ? 'offline' : this.bc ? 'connected' : 'offline');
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
    const wireFrame = wrapWireEnvelope(encrypted, plainFrame[0] === FRAME_YJS_UPDATE);
    if (this.customTransport) {
      this.customTransport.send(wireFrame);
    }
    if (this.bc) {
      try {
        this.bc.postMessage(toExactArrayBuffer(wireFrame));
      } catch {
        // Ignore closed channel
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(toExactArrayBuffer(wireFrame));
      } catch {
        // Ignore transient socket error
      }
    }
  }

  private async handleIncomingEncrypted(encryptedFrame: Uint8Array): Promise<void> {
    if (this.destroyed) return;
    let plain: Uint8Array;
    try {
      plain = await decryptCollabFrame(this.key, unwrapWireEnvelope(encryptedFrame));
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
        if (diff.byteLength > 2) {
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
      return;
    }

    if (frameType === FRAME_ASSET_REQUEST) {
      try {
        const data = JSON.parse(this.textDecoder.decode(body)) as { assetId?: unknown };
        if (
          typeof data.assetId === 'string' &&
          data.assetId.length > 0 &&
          data.assetId.length <= 128
        ) {
          void this.handleAssetRequest(data.assetId);
        }
      } catch {
        // Ignore malformed asset request
      }
      return;
    }

    if (frameType === FRAME_ASSET_CHUNK) {
      this.handleAssetChunk(body);
    }
  }

  private async ensureReferencedAssets(pages: Page[]): Promise<void> {
    const assetIds = collectPageAssetIds(pages);
    for (const assetId of assetIds) {
      if (this.destroyed) return;
      if (this.knownLocalAssets.has(assetId)) continue;
      const lastReq = this.requestedAssetsAt.get(assetId) ?? 0;
      if (Date.now() - lastReq < 10_000) continue;
      const local = await this.assetStore.getAsset(assetId);
      if (this.destroyed) return;
      if (local) {
        this.knownLocalAssets.add(assetId);
        continue;
      }
      this.requestedAssetsAt.set(assetId, Date.now());
      const reqPayload = this.textEncoder.encode(JSON.stringify({ assetId }));
      await this.broadcastPlain(packFrame(FRAME_ASSET_REQUEST, reqPayload));
    }
  }

  private async handleAssetRequest(assetId: string): Promise<void> {
    if (this.destroyed) return;
    if (!this.referencedAssets.has(assetId)) return;
    if (Date.now() - (this.sentAssetsAt.get(assetId) ?? 0) < 2500) return;
    const asset = await this.assetStore.getAsset(assetId);
    if (
      this.destroyed ||
      !asset ||
      !asset.blob ||
      asset.blob.size <= 0 ||
      asset.blob.size > MAX_COLLAB_ASSET_BYTES
    ) {
      return;
    }
    this.sentAssetsAt.set(assetId, Date.now());
    this.knownLocalAssets.add(assetId);

    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await asset.blob.arrayBuffer());
    } catch {
      return;
    }
    const totalBytes = bytes.byteLength;
    if (this.destroyed || totalBytes === 0 || totalBytes > MAX_COLLAB_ASSET_BYTES) return;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / COLLAB_ASSET_CHUNK_BYTES));
    const mimeType = asset.mimeType || 'application/octet-stream';
    const name = asset.name || assetId;

    for (let index = 0; index < totalChunks; index++) {
      if (this.destroyed) return;
      const start = index * COLLAB_ASSET_CHUNK_BYTES;
      const end = Math.min(totalBytes, start + COLLAB_ASSET_CHUNK_BYTES);
      const chunk = bytes.subarray(start, end);
      const header: AssetChunkMeta = { assetId, mimeType, name, totalBytes, index, totalChunks };
      const headerBytes = this.textEncoder.encode(JSON.stringify(header));
      if (headerBytes.byteLength > MAX_ASSET_HEADER_BYTES) return;

      const body = new Uint8Array(4 + headerBytes.byteLength + chunk.byteLength);
      new DataView(body.buffer).setUint32(0, headerBytes.byteLength, false);
      body.set(headerBytes, 4);
      body.set(chunk, 4 + headerBytes.byteLength);

      await this.broadcastPlain(packFrame(FRAME_ASSET_CHUNK, body));

      // Pace multi-megabyte transfers to stay well under relay 4 MB/s & 120 msg/s limits
      if ((index + 1) % 8 === 0 && index + 1 < totalChunks) {
        await new Promise((r) => setTimeout(r, 140));
      }
    }
  }

  private handleAssetChunk(body: Uint8Array): void {
    if (body.byteLength <= 4) return;
    const headerLen = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(
      0,
      false
    );
    if (headerLen === 0 || headerLen > MAX_ASSET_HEADER_BYTES || 4 + headerLen > body.byteLength) {
      return;
    }

    let meta: AssetChunkMeta;
    try {
      meta = JSON.parse(
        this.textDecoder.decode(body.subarray(4, 4 + headerLen))
      ) as AssetChunkMeta;
    } catch {
      return;
    }

    const maxChunks = Math.ceil(MAX_COLLAB_ASSET_BYTES / COLLAB_ASSET_CHUNK_BYTES) + 1;
    if (
      typeof meta.assetId !== 'string' ||
      meta.assetId.length === 0 ||
      meta.assetId.length > 128 ||
      typeof meta.mimeType !== 'string' ||
      typeof meta.name !== 'string' ||
      typeof meta.totalBytes !== 'number' ||
      !Number.isFinite(meta.totalBytes) ||
      meta.totalBytes <= 0 ||
      meta.totalBytes > MAX_COLLAB_ASSET_BYTES ||
      !Number.isInteger(meta.totalChunks) ||
      meta.totalChunks < 1 ||
      meta.totalChunks > maxChunks ||
      !Number.isInteger(meta.index) ||
      meta.index < 0 ||
      meta.index >= meta.totalChunks
    ) {
      return;
    }

    if (this.knownLocalAssets.has(meta.assetId)) return;
    if (!this.referencedAssets.has(meta.assetId)) return;

    const chunkCopy = new Uint8Array(body.byteLength - 4 - headerLen);
    if (chunkCopy.byteLength === 0 || chunkCopy.byteLength > COLLAB_ASSET_CHUNK_BYTES) {
      return;
    }
    chunkCopy.set(body.subarray(4 + headerLen));

    let entry = this.incomingAssets.get(meta.assetId);
    if (!entry) {
      if (this.incomingAssets.size >= MAX_INFLIGHT_ASSET_ASSEMBLIES) {
        const oldestKey = this.incomingAssets.keys().next().value;
        if (oldestKey !== undefined) {
          this.incomingAssets.delete(oldestKey);
        }
      }
      entry = {
        mimeType: meta.mimeType,
        name: meta.name,
        totalBytes: meta.totalBytes,
        totalChunks: meta.totalChunks,
        receivedCount: 0,
        chunks: new Array<Uint8Array | undefined>(meta.totalChunks),
        updatedAt: Date.now(),
      };
      this.incomingAssets.set(meta.assetId, entry);
    } else if (entry.totalChunks !== meta.totalChunks || entry.totalBytes !== meta.totalBytes) {
      return;
    }

    if (!entry.chunks[meta.index]) {
      entry.chunks[meta.index] = chunkCopy;
      entry.receivedCount += 1;
      entry.updatedAt = Date.now();
    }

    if (entry.receivedCount === entry.totalChunks) {
      this.incomingAssets.delete(meta.assetId);
      const assembled = new Uint8Array(entry.totalBytes);
      let offset = 0;
      for (let i = 0; i < entry.totalChunks; i++) {
        const part = entry.chunks[i];
        if (!part || offset + part.byteLength > entry.totalBytes) return;
        assembled.set(part, offset);
        offset += part.byteLength;
      }
      if (offset !== entry.totalBytes) return;
      void this.finalizeReceivedAsset(meta.assetId, entry.mimeType, entry.name, assembled);
    }
  }

  private async finalizeReceivedAsset(
    assetId: string,
    mimeType: string,
    name: string,
    assembled: Uint8Array<ArrayBuffer>
  ): Promise<void> {
    if (this.destroyed || !this.referencedAssets.has(assetId)) return;
    const existing = await this.assetStore.getAsset(assetId);
    if (this.destroyed) return;
    if (existing) {
      this.knownLocalAssets.add(assetId);
      return;
    }
    await this.assetStore.saveAsset({
      id: assetId,
      mimeType,
      name,
      blob: new Blob([assembled], { type: mimeType }),
      createdAt: Date.now(),
    });
    if (this.destroyed) return;
    this.knownLocalAssets.add(assetId);
    const extracted = this.extractPages(this.lastFallbackPages);
    const refreshed = extracted.map((p) => {
      const hasMatch =
        p.pdfAssetId === assetId ||
        p.imageBlocks.some((ib) => ib.assetId === assetId) ||
        Boolean(p.audioRecordings?.some((rec) => rec.assetId === assetId));
      if (!hasMatch) return p;
      return {
        ...p,
        imageBlocks: [...p.imageBlocks],
        ...(p.audioRecordings ? { audioRecordings: [...p.audioRecordings] } : {}),
      };
    });
    this.lastFallbackPages = refreshed;
    this.callbacks.onRemoteUpdate(refreshed);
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
  registerCollabViewportSender((nbId, viewport) => {
    if (activeSession && activeSession.notebookId === nbId) {
      activeSession.broadcastViewport(viewport);
    }
  });
  return session;
}

export function leaveCollabSession(): void {
  registerCollabCursorSender(null);
  registerCollabViewportSender(null);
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
