import { zipSync } from 'fflate';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type { Notebook, Page, TapeBlock } from '../../types/note';
import { renderPageCompositeCanvas } from '../export';
import { saveExportedBlob, type SaveFileResult } from '../saveFile';
import type { ThemeId } from '../themes';

export interface AnkiCardMediaEntry {
  id: string;
  pageLabel: string;
  questionPng: Uint8Array;
  answerPng: Uint8Array;
  questionFilename: string;
  answerFilename: string;
  tags?: string[];
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ANKI_MODEL_ID = 1712345678901;
const ANKI_DEFAULT_DECK_ID = 1712345678902;

function sanitizeFilename(name: string): string {
  const invalidChars = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*']);
  let replaced = '';
  for (let i = 0; i < name.length; i++) {
    const ch = name[i];
    const code = name.charCodeAt(i);
    replaced += code <= 0x1f || invalidChars.has(ch) ? '_' : ch;
  }
  const cleaned = replaced.replace(/\s+/g, ' ').trim();
  return cleaned || 'InkFolio-Deck';
}

function sanitizeAnkiField(value: string): string {
  // Strip ASCII Unit Separator (0x1f) so Anki SQLite `notes.flds` column structure cannot be broken
  return value.split(String.fromCharCode(0x1f)).join(' ');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fnv1aHash32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Computes a padded context rectangle around a TapeBlock so learners see
 * surrounding text/formulas while keeping the target occlusion clearly centered.
 */
export function computeTapeCropRect(
  pageWidth: number,
  pageHeight: number,
  tape: TapeBlock,
  fullPage = false
): CropRect {
  if (fullPage) {
    return { x: 0, y: 0, width: pageWidth, height: pageHeight };
  }
  const padX = Math.max(120, Math.min(260, tape.width * 1.1));
  const padY = Math.max(90, Math.min(200, tape.height * 1.4));

  let x0 = Math.max(0, tape.x - padX);
  let y0 = Math.max(0, tape.y - padY);
  let x1 = Math.min(pageWidth, tape.x + tape.width + padX);
  let y1 = Math.min(pageHeight, tape.y + tape.height + padY);

  // Enforce comfortable minimum context dimensions
  const minW = Math.min(pageWidth, 420);
  const minH = Math.min(pageHeight, 260);
  if (x1 - x0 < minW) {
    const extra = (minW - (x1 - x0)) / 2;
    x0 = Math.max(0, x0 - extra);
    x1 = Math.min(pageWidth, x0 + minW);
    if (x1 - x0 < minW) x0 = Math.max(0, x1 - minW);
  }
  if (y1 - y0 < minH) {
    const extra = (minH - (y1 - y0)) / 2;
    y0 = Math.max(0, y0 - extra);
    y1 = Math.min(pageHeight, y0 + minH);
    if (y1 - y0 < minH) y0 = Math.max(0, y1 - minH);
  }

  return {
    x: x0,
    y: y0,
    width: Math.max(1, x1 - x0),
    height: Math.max(1, y1 - y0),
  };
}

function drawHatchedTape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  highlightOnly: boolean
): void {
  ctx.save();
  const r = Math.min(6, w / 4, h / 4);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);

  if (highlightOnly) {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = Math.max(1.5, Math.min(3, w * 0.015));
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.fillStyle = color;
  ctx.globalAlpha = 0.98;
  ctx.fill();

  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 4;
  const step = 14;
  for (let d = -h; d < w + h; d += step) {
    ctx.beginPath();
    ctx.moveTo(x + d, y);
    ctx.lineTo(x + d + h, y + h);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a cropped Question or Answer canvas for a single TapeBlock from a
 * pre-rendered page composite canvas. Reused by both ActiveRecallModal and .apkg export.
 */
export function renderTapeCardCropCanvas(
  pageCanvas: HTMLCanvasElement,
  page: Page,
  tape: TapeBlock,
  options: {
    revealed: boolean;
    fullPage?: boolean;
    maxOutputWidth?: number;
  }
): HTMLCanvasElement {
  const scaleX = pageCanvas.width / Math.max(1, page.width);
  const scaleY = pageCanvas.height / Math.max(1, page.height);
  const crop = computeTapeCropRect(page.width, page.height, tape, options.fullPage);

  const srcX = crop.x * scaleX;
  const srcY = crop.y * scaleY;
  const srcW = Math.max(1, crop.width * scaleX);
  const srcH = Math.max(1, crop.height * scaleY);

  const maxW = options.maxOutputWidth ?? 1200;
  const downscale = srcW > maxW ? maxW / srcW : 1;
  const outW = Math.max(1, Math.round(srcW * downscale));
  const outH = Math.max(1, Math.round(srcH * downscale));

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(pageCanvas, srcX, srcY, srcW, srcH, 0, 0, outW, outH);

  const toOutX = (px: number) => (px - crop.x) * scaleX * downscale;
  const toOutY = (py: number) => (py - crop.y) * scaleY * downscale;
  const toOutW = (pw: number) => pw * scaleX * downscale;
  const toOutH = (ph: number) => ph * scaleY * downscale;

  // Draw sibling tapes as subtle translucent masks so they don't spoil adjacent cards
  for (const other of page.tapeBlocks ?? []) {
    if (other.id === tape.id) continue;
    const ox = other.x;
    const oy = other.y;
    const ow = other.width;
    const oh = other.height;
    if (
      ox + ow < crop.x ||
      ox > crop.x + crop.width ||
      oy + oh < crop.y ||
      oy > crop.y + crop.height
    ) {
      continue;
    }
    ctx.save();
    ctx.globalAlpha = 0.35;
    drawHatchedTape(ctx, toOutX(ox), toOutY(oy), toOutW(ow), toOutH(oh), other.color, false);
    ctx.restore();
  }

  // Draw the active target tape (solid opaque for question, dashed outline for answer)
  drawHatchedTape(
    ctx,
    toOutX(tape.x),
    toOutY(tape.y),
    toOutW(tape.width),
    toOutH(tape.height),
    tape.color,
    options.revealed
  );

  return out;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode card image as PNG.'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      'image/png'
    );
  });
}

async function getSqlEngine() {
  const mod = await import('sql.js');
  const initSqlJs = mod.default;
  const maybeNode = (
    globalThis as unknown as { process?: { versions?: { node?: string } } }
  ).process?.versions?.node;

  if (maybeNode) {
    return initSqlJs();
  }
  return initSqlJs({
    locateFile: () => sqlWasmUrl,
  });
}

/**
 * Builds a spec-compliant Anki 2.1 `.apkg` archive (ZIP containing `collection.anki2`,
 * `media` JSON index, and numbered PNG media entries).
 */
export async function buildAnkiApkgBytes(
  deckTitle: string,
  entries: AnkiCardMediaEntry[],
  nowSec = Math.floor(Date.now() / 1000)
): Promise<Uint8Array> {
  const SQL = await getSqlEngine();
  const db = new SQL.Database();

  try {
    db.run(`
      CREATE TABLE col (
        id integer primary key,
        crt integer not null,
        mod integer not null,
        scm integer not null,
        ver integer not null,
        dty integer not null,
        usn integer not null,
        ls integer not null,
        conf text not null,
        models text not null,
        decks text not null,
        dconf text not null,
        tags text not null
      );
      CREATE TABLE notes (
        id integer primary key,
        guid text not null,
        mid integer not null,
        mod integer not null,
        usn integer not null,
        tags text not null,
        flds text not null,
        sfld text not null,
        csum integer not null,
        flags integer not null,
        data text not null
      );
      CREATE TABLE cards (
        id integer primary key,
        nid integer not null,
        did integer not null,
        ord integer not null,
        mod integer not null,
        usn integer not null,
        type integer not null,
        queue integer not null,
        due integer not null,
        ivl integer not null,
        factor integer not null,
        reps integer not null,
        lapses integer not null,
        left integer not null,
        odue integer not null,
        odid integer not null,
        flags integer not null,
        data text not null
      );
      CREATE TABLE revlog (
        id integer primary key,
        cid integer not null,
        usn integer not null,
        ease integer not null,
        ivl integer not null,
        lastIvl integer not null,
        factor integer not null,
        time integer not null,
        type integer not null
      );
      CREATE TABLE graves (
        usn integer not null,
        oid integer not null,
        type integer not null
      );
      CREATE INDEX ix_notes_usn ON notes (usn);
      CREATE INDEX ix_cards_usn ON cards (usn);
      CREATE INDEX ix_revlog_usn ON revlog (usn);
      CREATE INDEX ix_cards_nid ON cards (nid);
      CREATE INDEX ix_cards_sched ON cards (did, queue, due);
      CREATE INDEX ix_revlog_cid ON revlog (cid);
      CREATE INDEX ix_notes_csum ON notes (csum);
    `);

    const nowMs = nowSec * 1000;
    const deckId = ANKI_DEFAULT_DECK_ID;
    const deckName = deckTitle.trim() || 'InkFolio';

    const conf = {
      nextPos: entries.length + 1,
      estTimes: true,
      activeDecks: [deckId],
      sortType: 'noteFld',
      timeLim: 0,
      sortBackwards: false,
      addToCur: true,
      curDeck: deckId,
      newBury: true,
      newSpread: 0,
      dueCounts: true,
      curModel: String(ANKI_MODEL_ID),
      collapseTime: 1200,
    };

    const models = {
      [String(ANKI_MODEL_ID)]: {
        id: ANKI_MODEL_ID,
        name: 'InkFolio Tape Occlusion',
        type: 0,
        mod: nowSec,
        usn: -1,
        sortf: 2,
        did: deckId,
        tmpls: [
          {
            name: 'Tape Card',
            ord: 0,
            qfmt: '<div class="inkfolio-card"><div class="inkfolio-meta">{{Page}}</div><div class="inkfolio-img">{{Front}}</div></div>',
            afmt: '<div class="inkfolio-card"><div class="inkfolio-meta">{{Page}}</div><div class="inkfolio-img">{{Back}}</div></div>',
            bqfmt: '',
            bafmt: '',
            did: null,
            bfont: '',
            bsize: 0,
          },
        ],
        flds: [
          { name: 'Front', ord: 0, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
          { name: 'Back', ord: 1, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
          { name: 'Page', ord: 2, sticky: false, rtl: false, font: 'Arial', size: 14, media: [] },
        ],
        css: `.card { font-family: system-ui, -apple-system, sans-serif; text-align: center; color: #18181b; background-color: #ffffff; margin: 0; padding: 12px; }
.nightMode .card { color: #f4f4f5; background-color: #18181b; }
.inkfolio-card { max-width: 960px; margin: 0 auto; }
.inkfolio-meta { font-size: 12px; color: #71717a; margin-bottom: 8px; }
.inkfolio-img img { max-width: 100%; height: auto; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.08); }`,
        latexPre: '',
        latexPost: '',
        latexsvg: false,
        req: [[0, 'any', [0]]],
        tags: [],
        vers: [],
      },
    };

    const decks = {
      '1': {
        id: 1,
        name: 'Default',
        mod: nowSec,
        usn: -1,
        lrnToday: [0, 0],
        revToday: [0, 0],
        newToday: [0, 0],
        timeToday: [0, 0],
        collapsed: false,
        browserCollapsed: false,
        desc: '',
        dyn: 0,
        conf: 1,
        extendNew: 0,
        extendRev: 0,
      },
      [String(deckId)]: {
        id: deckId,
        name: deckName,
        mod: nowSec,
        usn: -1,
        lrnToday: [0, 0],
        revToday: [0, 0],
        newToday: [0, 0],
        timeToday: [0, 0],
        collapsed: false,
        browserCollapsed: false,
        desc: 'Exported from InkFolio Study Tape',
        dyn: 0,
        conf: 1,
        extendNew: 0,
        extendRev: 0,
      },
    };

    const dconf = {
      '1': {
        id: 1,
        name: 'Default',
        mod: nowSec,
        usn: -1,
        maxTaken: 60,
        autoplay: true,
        timer: 0,
        replayq: true,
        new: {
          bury: true,
          delays: [1, 10],
          initialFactor: 2500,
          separate: true,
          order: 1,
          perDay: 20,
        },
        rev: {
          bury: true,
          ease4: 1.3,
          ivlFct: 1,
          maxIvl: 36500,
          perDay: 200,
          hardFactor: 1.2,
        },
        lapse: {
          delays: [10],
          leechAction: 0,
          leechFails: 8,
          minInt: 1,
          mult: 0,
        },
        dyn: false,
      },
    };

    db.run(
      `INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
       VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`,
      [
        nowSec,
        nowMs,
        nowMs,
        JSON.stringify(conf),
        JSON.stringify(models),
        JSON.stringify(decks),
        JSON.stringify(dconf),
      ]
    );

    const mediaMap: Record<string, string> = {};
    const zipEntries: Record<string, Uint8Array> = {};
    let mediaIdx = 0;

    const noteStmt = db.prepare(
      `INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
       VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')`
    );
    const cardStmt = db.prepare(
      `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
       VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 2500, 0, 0, 0, 0, 0, 0, '')`
    );

    entries.forEach((entry, idx) => {
      const qKey = String(mediaIdx++);
      mediaMap[qKey] = entry.questionFilename;
      zipEntries[qKey] = entry.questionPng;

      const aKey = String(mediaIdx++);
      mediaMap[aKey] = entry.answerFilename;
      zipEntries[aKey] = entry.answerPng;

      const noteId = nowMs + idx * 2;
      const cardId = nowMs + idx * 2 + 1;
      const guid = `ink${fnv1aHash32(`${deckName}:${entry.id}`).toString(36)}`;
      const frontHtml = sanitizeAnkiField(`<img src="${escapeHtml(entry.questionFilename)}" />`);
      const backHtml = sanitizeAnkiField(`<img src="${escapeHtml(entry.answerFilename)}" />`);
      const safePageLabelPlain = sanitizeAnkiField(entry.pageLabel);
      const safePageLabelHtml = escapeHtml(safePageLabelPlain);
      const flds = `${frontHtml}\x1f${backHtml}\x1f${safePageLabelHtml}`;
      const tags = entry.tags && entry.tags.length > 0 ? ` ${entry.tags.join(' ')} ` : ' inkfolio ';

      noteStmt.run([
        noteId,
        guid,
        ANKI_MODEL_ID,
        nowSec,
        tags,
        flds,
        safePageLabelPlain,
        fnv1aHash32(flds),
      ]);
      cardStmt.run([cardId, noteId, deckId, nowSec, idx + 1]);
    });

    noteStmt.free();
    cardStmt.free();

    const dbBytes = db.export();
    zipEntries['collection.anki2'] = dbBytes;
    zipEntries['media'] = new TextEncoder().encode(JSON.stringify(mediaMap));

    return zipSync(zipEntries, { level: 6 });
  } finally {
    db.close();
  }
}

export interface ExportAnkiResult extends SaveFileResult {
  cardCount: number;
}

/**
 * Renders every TapeBlock across the notebook into cropped Question/Answer PNGs
 * and packages them into an Anki 2.1 `.apkg` file.
 */
export async function exportNotebookToAnkiApkg(
  notebook: Notebook,
  themeOrDark: boolean | ThemeId = 'light'
): Promise<ExportAnkiResult> {
  const entries: AnkiCardMediaEntry[] = [];
  const safeSlug = sanitizeFilename(notebook.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 24);

  for (let pageIdx = 0; pageIdx < notebook.pages.length; pageIdx++) {
    const page = notebook.pages[pageIdx];
    const tapes = page.tapeBlocks ?? [];
    if (tapes.length === 0) continue;

    // Render each page with tapes exactly once
    const pageCanvas = await renderPageCompositeCanvas(page, themeOrDark, 1.5);

    for (let tapeIdx = 0; tapeIdx < tapes.length; tapeIdx++) {
      const tape = tapes[tapeIdx];
      const qCanvas = renderTapeCardCropCanvas(pageCanvas, page, tape, {
        revealed: false,
        maxOutputWidth: 1200,
      });
      const aCanvas = renderTapeCardCropCanvas(pageCanvas, page, tape, {
        revealed: true,
        maxOutputWidth: 1200,
      });

      const [questionPng, answerPng] = await Promise.all([
        canvasToPngBytes(qCanvas),
        canvasToPngBytes(aCanvas),
      ]);

      const suffix = `${pageIdx + 1}_${tapeIdx + 1}_${tape.id.slice(0, 6)}`;
      entries.push({
        id: `${page.id}_${tape.id}`,
        pageLabel: `${notebook.title} — p.${pageIdx + 1} (${tapeIdx + 1}/${tapes.length})`,
        questionPng,
        answerPng,
        questionFilename: `inkfolio_${safeSlug}_${suffix}_q.png`,
        answerFilename: `inkfolio_${safeSlug}_${suffix}_a.png`,
        tags: ['inkfolio', ...notebook.tags.map((t) => t.replace(/\s+/g, '_'))],
      });
    }
  }

  if (entries.length === 0) {
    throw new Error('No study tape blocks found in this notebook.');
  }

  const apkgBytes = await buildAnkiApkgBytes(notebook.title, entries);
  const blob = new Blob([apkgBytes.slice().buffer], {
    type: 'application/octet-stream',
  });
  const saved = await saveExportedBlob(blob, `${sanitizeFilename(notebook.title)}.apkg`);
  return { ...saved, cardCount: entries.length };
}
