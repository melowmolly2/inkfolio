import type { Notebook, Page } from '../types/note';

function fnv1aUpdate(hash: number, str: string): number {
  let h = hash;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const pageHashCache = new WeakMap<Page, string>();

export function computePageContentHash(page: Page): string {
  const cached = pageHashCache.get(page);
  if (cached) return cached;

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (part: string) => {
    h1 = fnv1aUpdate(h1, part);
    h2 = fnv1aUpdate(h2, `${part.length}:${part}`);
  };

  feed(
    `p:${page.id}:${page.template}:${page.lineSpacing}:${Math.round(page.width)}x${Math.round(page.height)}:${page.bookmarked ? 1 : 0}:${page.pdfAssetId ?? ''}:${page.pdfPageIndex ?? ''}:${page.bookmarkTitle ?? ''}:${page.strokes.length}:${page.textBlocks.length}:${page.imageBlocks.length}:${page.tapeBlocks?.length ?? 0}:${page.audioRecordings?.length ?? 0}`
  );
  for (const s of page.strokes) {
    const pts = s.points;
    const first = pts[0];
    const mid = pts[pts.length >> 1];
    const last = pts[pts.length - 1];
    const shapeKey = s.shape ? JSON.stringify(s.shape) : '';
    feed(
      `|s:${s.id}:${s.tool}:${s.color}:${s.size}:${s.opacity}:${s.usePressure === false ? 0 : 1}:${pts.length}:${Math.round(s.bbox.minX * 10)},${Math.round(s.bbox.minY * 10)},${Math.round(s.bbox.maxX * 10)},${Math.round(s.bbox.maxY * 10)}:${first ? `${Math.round(first.x * 10)},${Math.round(first.y * 10)}` : ''}:${mid ? `${Math.round(mid.x * 10)},${Math.round(mid.y * 10)}` : ''}:${last ? `${Math.round(last.x * 10)},${Math.round(last.y * 10)}` : ''}:${shapeKey}`
    );
  }
  for (const t of page.textBlocks) {
    feed(
      `|tb:${t.id}:${Math.round(t.x)},${Math.round(t.y)},${Math.round(t.width)},${Math.round(t.height)}:${t.fontSize}:${t.fontFamily ?? ''}:${t.color}:${t.bgColor}:${t.mermaidOptions ? JSON.stringify(t.mermaidOptions) : ''}:${t.content}`
    );
  }
  for (const img of page.imageBlocks) {
    const clipKey = img.pdfClip
      ? `${img.pdfClip.pageIndex}:${Math.round(img.pdfClip.sourcePageWidth)}x${Math.round(img.pdfClip.sourcePageHeight)}:${Math.round(img.pdfClip.x * 10)},${Math.round(img.pdfClip.y * 10)},${Math.round(img.pdfClip.width * 10)}x${Math.round(img.pdfClip.height * 10)}`
      : '';
    feed(
      `|ib:${img.id}:${img.assetId}:${Math.round(img.x)},${Math.round(img.y)},${Math.round(img.width)},${Math.round(img.height)}:${img.rotation ?? 0}:${img.opacity ?? 1}:${img.locked ? 1 : 0}:${img.smartDarkInvert ? 1 : 0}:${clipKey}`
    );
  }
  if (page.tapeBlocks) {
    for (const tb of page.tapeBlocks) {
      feed(
        `|tp:${tb.id}:${Math.round(tb.x)},${Math.round(tb.y)},${Math.round(tb.width)},${Math.round(tb.height)}:${tb.color}:${tb.revealed ? 1 : 0}`
      );
    }
  }
  if (page.audioRecordings) {
    for (const rec of page.audioRecordings) {
      feed(`|ar:${rec.id}:${rec.assetId}:${rec.name}:${rec.startedAt}:${rec.durationMs}`);
    }
  }
  if (page.ocrText || page.ocrFingerprint) {
    feed(`|ocr:${page.ocrFingerprint ?? ''}:${page.ocrText ?? ''}`);
  }

  const hash = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  pageHashCache.set(page, hash);
  return hash;
}

export function computeNotebookPageHashes(notebook: Notebook): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of notebook.pages) {
    out[p.id] = computePageContentHash(p);
  }
  return out;
}

export function computeNotebookMetadataHash(notebook: Notebook): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const part = `t:${notebook.title}|f:${notebook.folderId ?? ''}|st:${notebook.starred ? 1 : 0}|cc:${notebook.coverColor}|g:${notebook.tags.join(',')}|dt:${notebook.defaultTemplate}|dp:${notebook.defaultPageSize}|dl:${notebook.defaultLineSpacing ?? ''}|tr:${notebook.trashedAt ?? ''}`;
  h1 = fnv1aUpdate(h1, part);
  h2 = fnv1aUpdate(h2, `${part.length}:${part}`);
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export interface PageDiffStats {
  strokes: number;
  texts: number;
  images: number;
  audio: number;
}

export type PageDiffStatus = 'unchanged' | 'modified' | 'only-original' | 'only-incoming';

export interface PageDiffEntry {
  pageId: string;
  originalIndex: number | null;
  incomingIndex: number | null;
  status: PageDiffStatus;
  originalPage: Page | null;
  incomingPage: Page | null;
  originalStats: PageDiffStats;
  incomingStats: PageDiffStats;
}

function statsOf(page: Page | null): PageDiffStats {
  if (!page) return { strokes: 0, texts: 0, images: 0, audio: 0 };
  return {
    strokes: page.strokes.length,
    texts: page.textBlocks.length,
    images: page.imageBlocks.length,
    audio: page.audioRecordings?.length ?? 0,
  };
}

export function diffNotebookPages(original: Notebook, incoming: Notebook): PageDiffEntry[] {
  const incomingById = new Map<string, { page: Page; index: number }>();
  incoming.pages.forEach((page, index) => {
    incomingById.set(page.id, { page, index });
  });

  const seenIds = new Set<string>();
  const entries: PageDiffEntry[] = [];

  original.pages.forEach((origPage, origIdx) => {
    seenIds.add(origPage.id);
    const match = incomingById.get(origPage.id);
    if (!match) {
      entries.push({
        pageId: origPage.id,
        originalIndex: origIdx,
        incomingIndex: null,
        status: 'only-original',
        originalPage: origPage,
        incomingPage: null,
        originalStats: statsOf(origPage),
        incomingStats: statsOf(null),
      });
      return;
    }
    const same = computePageContentHash(origPage) === computePageContentHash(match.page);
    entries.push({
      pageId: origPage.id,
      originalIndex: origIdx,
      incomingIndex: match.index,
      status: same ? 'unchanged' : 'modified',
      originalPage: origPage,
      incomingPage: match.page,
      originalStats: statsOf(origPage),
      incomingStats: statsOf(match.page),
    });
  });

  incoming.pages.forEach((incPage, incIdx) => {
    if (seenIds.has(incPage.id)) return;
    entries.push({
      pageId: incPage.id,
      originalIndex: null,
      incomingIndex: incIdx,
      status: 'only-incoming',
      originalPage: null,
      incomingPage: incPage,
      originalStats: statsOf(null),
      incomingStats: statsOf(incPage),
    });
  });

  return entries;
}

export function mergeTwoPagesCombine(original: Page, incoming: Page): Page {
  const strokeIds = new Set(original.strokes.map((s) => s.id));
  const mergedStrokes = [
    ...original.strokes,
    ...incoming.strokes.filter((s) => !strokeIds.has(s.id)),
  ];

  const textById = new Map(original.textBlocks.map((tb) => [tb.id, tb]));
  const mergedTexts = [...original.textBlocks];
  for (const tb of incoming.textBlocks) {
    const existing = textById.get(tb.id);
    if (!existing) {
      mergedTexts.push(tb);
    } else if (existing.content !== tb.content) {
      // Preserve diverging text block content rather than silently dropping edits
      mergedTexts.push({
        ...tb,
        id: `txt-${crypto.randomUUID()}`,
        y: tb.y + 24,
      });
    }
  }

  const imageIds = new Set(original.imageBlocks.map((ib) => ib.id));
  const mergedImages = [
    ...original.imageBlocks,
    ...incoming.imageBlocks.filter((ib) => !imageIds.has(ib.id)),
  ];

  const origTapes = original.tapeBlocks ?? [];
  const incTapes = incoming.tapeBlocks ?? [];
  const tapeIds = new Set(origTapes.map((tp) => tp.id));
  const mergedTapes = [...origTapes, ...incTapes.filter((tp) => !tapeIds.has(tp.id))];

  const origAudio = original.audioRecordings ?? [];
  const incAudio = incoming.audioRecordings ?? [];
  const audioIds = new Set(origAudio.map((a) => a.id));
  const mergedAudio = [...origAudio, ...incAudio.filter((a) => !audioIds.has(a.id))];

  const origOcr = original.ocrText?.trim() ?? '';
  const incOcr = incoming.ocrText?.trim() ?? '';
  const mergedOcr = !incOcr
    ? original.ocrText
    : !origOcr || origOcr.includes(incOcr)
      ? original.ocrText || incoming.ocrText
      : `${origOcr}\n${incOcr}`;

  return {
    ...original,
    width: Math.max(original.width, incoming.width),
    height: Math.max(original.height, incoming.height),
    bookmarked: Boolean(original.bookmarked || incoming.bookmarked),
    bookmarkTitle: original.bookmarkTitle || incoming.bookmarkTitle,
    strokes: mergedStrokes,
    textBlocks: mergedTexts,
    imageBlocks: mergedImages,
    ...(mergedTapes.length > 0 ? { tapeBlocks: mergedTapes } : {}),
    ...(mergedAudio.length > 0 ? { audioRecordings: mergedAudio } : {}),
    ...(mergedOcr ? { ocrText: mergedOcr } : {}),
  };
}

export interface ThreeWayMergeResult {
  canAutoMerge: boolean;
  merged: Notebook;
  autoMergedPages: number;
  conflictingPageIds: string[];
  metaConflict: boolean;
  orderConflict?: boolean;
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function mergeNotebookPagesThreeWay(
  local: Notebook,
  remote: Notebook,
  basePageHashes: Record<string, string>,
  baseMetaHash?: string,
  basePageOrder?: string[]
): ThreeWayMergeResult {
  const localMeta = computeNotebookMetadataHash(local);
  const remoteMeta = computeNotebookMetadataHash(remote);
  let metaConflict = false;
  let mergedMeta = {
    title: local.title,
    folderId: local.folderId,
    starred: local.starred,
    coverColor: local.coverColor,
    tags: local.tags,
    defaultTemplate: local.defaultTemplate,
    defaultPageSize: local.defaultPageSize,
    defaultLineSpacing: local.defaultLineSpacing,
    trashedAt: local.trashedAt,
  };

  if (localMeta !== remoteMeta) {
    if (baseMetaHash && localMeta === baseMetaHash) {
      mergedMeta = {
        title: remote.title,
        folderId: remote.folderId,
        starred: remote.starred,
        coverColor: remote.coverColor,
        tags: remote.tags,
        defaultTemplate: remote.defaultTemplate,
        defaultPageSize: remote.defaultPageSize,
        defaultLineSpacing: remote.defaultLineSpacing,
        trashedAt: remote.trashedAt,
      };
    } else if (baseMetaHash && remoteMeta === baseMetaHash) {
      // Keep local metadata
    } else {
      metaConflict = true;
    }
  }

  const localById = new Map(local.pages.map((p) => [p.id, p]));
  const remoteById = new Map(remote.pages.map((p) => [p.id, p]));

  // Compare surviving base page orders to honor single-sided reordering and detect conflicting reorders
  const effectiveBaseOrder = basePageOrder ?? Object.keys(basePageHashes);
  const baseIdSet = new Set(effectiveBaseOrder);
  const localBaseSeq = local.pages.map((p) => p.id).filter((id) => baseIdSet.has(id));
  const remoteBaseSeq = remote.pages.map((p) => p.id).filter((id) => baseIdSet.has(id));
  const expectedLocalBaseSeq = effectiveBaseOrder.filter((id) => localById.has(id));
  const expectedRemoteBaseSeq = effectiveBaseOrder.filter((id) => remoteById.has(id));
  const localReordered = !stringArraysEqual(localBaseSeq, expectedLocalBaseSeq);
  const remoteReordered = !stringArraysEqual(remoteBaseSeq, expectedRemoteBaseSeq);

  let orderConflict = false;
  let preferRemoteOrder = false;

  if (localReordered && remoteReordered) {
    const localCommonSeq = localBaseSeq.filter((id) => remoteById.has(id));
    const remoteCommonSeq = remoteBaseSeq.filter((id) => localById.has(id));
    if (!stringArraysEqual(localCommonSeq, remoteCommonSeq)) {
      orderConflict = true;
    }
  } else if (remoteReordered && !localReordered) {
    preferRemoteOrder = true;
  } else if (!localReordered && !remoteReordered) {
    const localAddedPages = local.pages.some((p) => !baseIdSet.has(p.id));
    const remoteAddedPages = remote.pages.some((p) => !baseIdSet.has(p.id));
    if (!localAddedPages && remoteAddedPages) {
      preferRemoteOrder = true;
    }
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const primaryPages = preferRemoteOrder ? remote.pages : local.pages;
  const secondaryPages = preferRemoteOrder ? local.pages : remote.pages;
  for (const p of primaryPages) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      orderedIds.push(p.id);
    }
  }
  for (const p of secondaryPages) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      orderedIds.push(p.id);
    }
  }

  const mergedPages: Page[] = [];
  const conflictingPageIds: string[] = [];
  let autoMergedPages = 0;

  for (const id of orderedIds) {
    const localPage = localById.get(id);
    const remotePage = remoteById.get(id);
    const baseH = basePageHashes[id];
    const localH = localPage ? computePageContentHash(localPage) : undefined;
    const remoteH = remotePage ? computePageContentHash(remotePage) : undefined;

    if (localH === remoteH) {
      if (localPage) mergedPages.push(localPage);
    } else if (baseH !== undefined && localH === baseH) {
      if (remotePage) mergedPages.push(remotePage);
      autoMergedPages++;
    } else if (baseH !== undefined && remoteH === baseH) {
      if (localPage) mergedPages.push(localPage);
      autoMergedPages++;
    } else if (baseH === undefined && localPage && !remotePage) {
      mergedPages.push(localPage);
      autoMergedPages++;
    } else if (baseH === undefined && remotePage && !localPage) {
      mergedPages.push(remotePage);
      autoMergedPages++;
    } else {
      conflictingPageIds.push(id);
      if (localPage) mergedPages.push(localPage);
      else if (remotePage) mergedPages.push(remotePage);
    }
  }

  if (mergedPages.length === 0) {
    const fallback = local.pages[0] ?? remote.pages[0];
    if (fallback) {
      mergedPages.push(fallback);
      conflictingPageIds.push(fallback.id);
    }
  }

  const merged: Notebook = {
    ...local,
    ...mergedMeta,
    pages: mergedPages,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt, Date.now()),
  };
  delete merged.conflictOfNotebookId;

  return {
    canAutoMerge: !metaConflict && !orderConflict && conflictingPageIds.length === 0,
    merged,
    autoMergedPages,
    conflictingPageIds,
    metaConflict,
    orderConflict,
  };
}
