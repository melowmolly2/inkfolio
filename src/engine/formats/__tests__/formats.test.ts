import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import type { Notebook, StrokePoint } from '../../../types/note';
import { computeBBox } from '../../strokeRenderer';
import { parseBinaryPlist } from '../bplist';
import { exportNotebookToExcalidrawJson, importExcalidrawJson } from '../excalidraw';
import { importGoodNotesBuffer } from '../goodnotes';
import { exportNotebookToInkMLString, importInkMLString } from '../inkml';
import { importMarkdownString } from '../markdownImport';
import { importMsJournalInkBuffer, parseMsJournalInkBlob } from '../msJournalInk';
import { importNotabilityNoteBuffer } from '../notability';
import { importObsidianCanvasJson } from '../obsidianCanvas';
import { decodeSamsungFixed55, importSamsungNotesBuffer } from '../samsungNotes';
import { importSvgString } from '../svgImport';
import { exportNotebookToXoppBytes, importXoppBuffer } from '../xournalpp';

type TestPlistVal = null | boolean | number | string | Uint8Array | { uid: number } | TestPlistVal[] | { [k: string]: TestPlistVal };

function encodeBplist00(objects: TestPlistVal[], topIndex = 0): Uint8Array {
  const encodedObjs: Uint8Array[] = [];
  const encodeLenHeader = (baseMarker: number, len: number): Uint8Array => {
    if (len < 15) return new Uint8Array([baseMarker | len]);
    if (len <= 0xff) return new Uint8Array([baseMarker | 0x0f, 0x10, len]);
    return new Uint8Array([baseMarker | 0x0f, 0x11, (len >> 8) & 0xff, len & 0xff]);
  };
  const concat = (parts: Uint8Array[]): Uint8Array => {
    const sum = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(sum);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };

  for (const val of objects) {
    if (val === null) {
      encodedObjs.push(new Uint8Array([0x00]));
    } else if (typeof val === 'boolean') {
      encodedObjs.push(new Uint8Array([val ? 0x09 : 0x08]));
    } else if (typeof val === 'number') {
      const b = new Uint8Array(9);
      b[0] = 0x23;
      new DataView(b.buffer).setFloat64(1, val, false);
      encodedObjs.push(b);
    } else if (typeof val === 'string') {
      const ascii = new TextEncoder().encode(val);
      encodedObjs.push(concat([encodeLenHeader(0x50, ascii.length), ascii]));
    } else if (val instanceof Uint8Array) {
      encodedObjs.push(concat([encodeLenHeader(0x40, val.length), val]));
    } else if ('uid' in val && !Array.isArray(val)) {
      const u = (val as { uid: number }).uid;
      encodedObjs.push(new Uint8Array([0x81, (u >> 8) & 0xff, u & 0xff]));
    } else if (Array.isArray(val)) {
      const refs = new Uint8Array(val.length * 2);
      val.forEach((el, idx) => {
        const refId = (el as { uid: number }).uid;
        refs[idx * 2] = (refId >> 8) & 0xff;
        refs[idx * 2 + 1] = refId & 0xff;
      });
      encodedObjs.push(concat([encodeLenHeader(0xa0, val.length), refs]));
    } else {
      const entries = Object.entries(val);
      const refs = new Uint8Array(entries.length * 4);
      entries.forEach(([, v], idx) => {
        const [kUid, vUid] = v as unknown as [number, number];
        refs[idx * 2] = (kUid >> 8) & 0xff;
        refs[idx * 2 + 1] = kUid & 0xff;
        refs[(entries.length + idx) * 2] = (vUid >> 8) & 0xff;
        refs[(entries.length + idx) * 2 + 1] = vUid & 0xff;
      });
      encodedObjs.push(concat([encodeLenHeader(0xd0, entries.length), refs]));
    }
  }

  const header = new TextEncoder().encode('bplist00');
  const offsets: number[] = [];
  let pos = header.length;
  for (const chunk of encodedObjs) {
    offsets.push(pos);
    pos += chunk.length;
  }
  const offsetTableOffset = pos;
  const offsetTable = new Uint8Array(offsets.length * 4);
  const otView = new DataView(offsetTable.buffer);
  offsets.forEach((off, i) => otView.setUint32(i * 4, off, false));

  const trailer = new Uint8Array(32);
  const trView = new DataView(trailer.buffer);
  trailer[6] = 4; // offsetSize
  trailer[7] = 2; // objectRefSize
  trView.setBigUint64(8, BigInt(objects.length), false);
  trView.setBigUint64(16, BigInt(topIndex), false);
  trView.setBigUint64(24, BigInt(offsetTableOffset), false);

  return concat([header, ...encodedObjs, offsetTable, trailer]);
}

function makeSampleNotebook(): Notebook {
  const pts: StrokePoint[] = [
    { x: 100, y: 120, pressure: 0.35, tiltX: 0, tiltY: 0, t: 1000 },
    { x: 160, y: 150, pressure: 0.75, tiltX: 0, tiltY: 0, t: 1016 },
    { x: 220, y: 140, pressure: 0.55, tiltX: 0, tiltY: 0, t: 1032 },
  ];
  const rectPts = [
    { x: 300, y: 200 },
    { x: 420, y: 200 },
    { x: 420, y: 280 },
    { x: 300, y: 280 },
  ];
  const now = Date.now();
  return {
    id: 'nb-fmt-test',
    title: 'Format Roundtrip Test',
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'dot',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: 'p1',
        width: 794,
        height: 1123,
        template: 'dot',
        lineSpacing: 28,
        strokes: [
          {
            id: 's1',
            tool: 'ballpoint',
            color: '#2563eb',
            size: 3.5,
            opacity: 1,
            points: pts,
            bbox: computeBBox(pts),
          },
          {
            id: 's2',
            tool: 'highlighter',
            color: '#fde047',
            size: 10,
            opacity: 0.42,
            points: pts,
            bbox: computeBBox(pts),
          },
          {
            id: 's3',
            tool: 'ballpoint',
            color: '#18181b',
            size: 3,
            opacity: 1,
            points: rectPts.map((p, i) => ({ ...p, pressure: 0.5, tiltX: 0, tiltY: 0, t: i * 16 })),
            bbox: computeBBox(rectPts),
            shape: { kind: 'rectangle', points: rectPts },
          },
        ],
        textBlocks: [
          {
            id: 't1',
            x: 80,
            y: 360,
            width: 300,
            height: 70,
            content: 'Ghi chú kiểm thử',
            fontSize: 15,
            color: '#18181b',
            bgColor: 'transparent',
          },
        ],
        imageBlocks: [],
      },
    ],
  };
}

describe('External handwriting formats', () => {
  it('round-trips Xournal++ (.xopp) gzip XML preserving pages, templates, strokes, and text', async () => {
    const nb = makeSampleNotebook();
    const bytes = await exportNotebookToXoppBytes(nb);
    // Should be valid gzip when CompressionStream is available
    expect(bytes.length).toBeGreaterThan(50);

    const imported = await importXoppBuffer(bytes, 'test.xopp');
    expect(imported.title).toBe('Format Roundtrip Test');
    expect(imported.pages).toHaveLength(1);
    expect(imported.pages[0].template).toBe('dot');
    expect(imported.pages[0].strokes).toHaveLength(3);
    expect(imported.pages[0].strokes[1].tool).toBe('highlighter');
    expect(imported.pages[0].textBlocks[0].content).toBe('Ghi chú kiểm thử');
  });

  it('round-trips Excalidraw (.excalidraw) preserving freedraw, rectangle shape, and text', () => {
    const nb = makeSampleNotebook();
    const json = exportNotebookToExcalidrawJson(nb);
    const imported = importExcalidrawJson(json, 'board.excalidraw');
    expect(imported.pages[0].strokes).toHaveLength(3);
    expect(imported.pages[0].strokes[2].shape?.kind).toBe('rectangle');
    expect(imported.pages[0].textBlocks[0].content).toBe('Ghi chú kiểm thử');
  });

  it('round-trips W3C InkML (.inkml) preserving brushes, traces, and pressures', () => {
    const nb = makeSampleNotebook();
    const xml = exportNotebookToInkMLString(nb);
    const imported = importInkMLString(xml, 'notes.inkml');
    expect(imported.pages[0].strokes).toHaveLength(3);
    expect(imported.pages[0].strokes[0].color).toBe('#2563eb');
    expect(imported.pages[0].strokes[1].tool).toBe('highlighter');
    expect(imported.pages[0].strokes[0].points[1].pressure).toBeCloseTo(0.75, 2);
  });

  it('parses synthetic MS Journal 255-byte-framed ink blob cleanly', () => {
    // Build a minimal valid clean payload: 18-byte prefix + 1 style (46B) + 0 xforms + 1 stroke (1 pt * 28B)
    const clean = new Uint8Array(18 + 1 + 46 + 1 + 1 + 7 + 28);
    const view = new DataView(clean.buffer);
    let pos = 18;
    clean[pos++] = 1; // 1 style
    clean[pos] = 0; // flags
    clean[pos + 1] = 255; // alpha
    clean[pos + 2] = 0x25;
    clean[pos + 3] = 0x63;
    clean[pos + 4] = 0xeb; // #2563eb
    view.setFloat32(pos + 5, 2.5, true);
    pos += 46;
    clean[pos++] = 0; // 0 xforms
    clean[pos++] = 1; // 1 stroke
    clean[pos++] = 1; // id
    clean[pos++] = 0; // styleIdx
    clean[pos++] = 0; // xformIdx
    clean[pos++] = 3; // pointFormat
    clean[pos++] = 10; // dur
    clean[pos++] = 10; // ts
    clean[pos++] = 1; // 1 point
    view.setFloat32(pos, 150, true);
    view.setFloat32(pos + 4, 240, true);
    view.setFloat32(pos + 8, 0.65, true);

    const strokes = parseMsJournalInkBlob(clean);
    expect(strokes).toHaveLength(1);
    expect(strokes[0].color).toBe('#2563eb');
    expect(strokes[0].points[0].x).toBeCloseTo(150, 1);
    expect(strokes[0].points[0].y).toBeCloseTo(240, 1);
    expect(strokes[0].points[0].pressure).toBeCloseTo(0.65, 2);
  });

  it('imports portable SQLite Microsoft Journal (.ink) with BLOB owner_id, multi-style strokes, PDF/content rasters, and snapshot fallback', async () => {
    const initSqlJs = (await import('sql.js')).default;
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    try {
      db.run(`
        CREATE TABLE metadata (color TEXT);
        CREATE TABLE pages (id BLOB, page_order INTEGER, page_type_id INTEGER, style_id TEXT);
        CREATE TABLE blobs (owner_id BLOB, ordinal INTEGER, bytes BLOB);
        CREATE TABLE pdf_pages (page_id BLOB, pdf_page_id BLOB, x REAL, y REAL, width REAL, height REAL);
        CREATE TABLE content_objects (page_id BLOB, id BLOB, x REAL, y REAL, width REAL, height REAL);
      `);
      db.run(`INSERT INTO metadata (color) VALUES ('#FF1e40af')`);

      const page1Id = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
      const page2Id = new Uint8Array([0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18]);
      const pdfPageId = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
      const contentObjId = new Uint8Array([0x21, 0x22, 0x23, 0x24]);

      // Minimal valid PNG header (>8 bytes)
      const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);

      // Build clean ink payload with 2 styles (pen + highlighter) and 2 strokes
      const clean = new Uint8Array(18 + 1 + 2 * 46 + 1 + 1 + 2 * (7 + 28));
      const view = new DataView(clean.buffer);
      let pos = 18;
      clean[pos++] = 2; // 2 styles
      // Style 0: ballpoint #0030ab
      clean[pos] = 0x00;
      clean[pos + 1] = 255;
      clean[pos + 2] = 0x00;
      clean[pos + 3] = 0x30;
      clean[pos + 4] = 0xab;
      view.setFloat32(pos + 5, 2.0, true);
      pos += 46;
      // Style 1: highlighter #fde047
      clean[pos] = 0x02;
      clean[pos + 1] = 180;
      clean[pos + 2] = 0xfd;
      clean[pos + 3] = 0xe0;
      clean[pos + 4] = 0x47;
      view.setFloat32(pos + 5, 16.0, true);
      pos += 46;
      clean[pos++] = 0; // 0 xforms
      clean[pos++] = 2; // 2 strokes
      for (let s = 0; s < 2; s++) {
        clean[pos++] = s + 1;
        clean[pos++] = s;
        clean[pos++] = 0;
        clean[pos++] = 3;
        clean[pos++] = 10;
        clean[pos++] = 10;
        clean[pos++] = 1;
        view.setFloat32(pos, 100 + s * 40, true);
        view.setFloat32(pos + 4, 180 + s * 30, true);
        view.setFloat32(pos + 8, 0.7, true);
        pos += 28;
      }

      db.run(`INSERT INTO pages VALUES (?, 0, 1, 'C07_DOT')`, [page1Id]);
      db.run(`INSERT INTO pages VALUES (?, 1, 2, 'BLANK')`, [page2Id]);
      db.run(`INSERT INTO blobs VALUES (?, 2, ?)`, [page1Id, clean]);
      db.run(`INSERT INTO blobs VALUES (?, 0, ?)`, [pdfPageId, fakePng]);
      db.run(`INSERT INTO blobs VALUES (?, 1, ?)`, [contentObjId, fakePng]);
      db.run(`INSERT INTO blobs VALUES (?, 0, ?)`, [page2Id, fakePng]);
      db.run(`INSERT INTO pdf_pages VALUES (?, ?, 0, 0, 644, 912)`, [page1Id, pdfPageId]);
      db.run(`INSERT INTO content_objects VALUES (?, ?, 40, 50, 200, 150)`, [page1Id, contentObjId]);

      const sqliteBytes = db.export();
      const nb = await importMsJournalInkBuffer(sqliteBytes, 'portable_sample.ink');
      expect(nb.title).toBe('portable_sample');
      expect(nb.coverColor).toBe('#1e40af');
      expect(nb.pages).toHaveLength(2);
      expect(nb.pages[0].template).toBe('dot');
      expect(nb.pages[0].strokes).toHaveLength(2);
      expect(nb.pages[0].strokes[0].color).toBe('#0030ab');
      expect(nb.pages[0].strokes.some((s) => s.tool === 'highlighter')).toBe(true);
      expect(nb.pages[0].imageBlocks).toHaveLength(2);
      // Page 2 has no strokes/pdf/objects -> falls back to ordinal 0 PNG snapshot via BLOB owner_id lookup
      expect(nb.pages[1].imageBlocks).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it('consumes 10-byte 64-bit varints in MS Journal ink blobs without desynchronizing', () => {
    // 10-byte LEB128 varint encoding uint64 max / int64 -1 (0xff * 9 + 0x01)
    const tenByteVarint = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];
    const clean = new Uint8Array(18 + 1 + 46 + 1 + 1 + 6 + tenByteVarint.length + 28);
    const view = new DataView(clean.buffer);
    let pos = 18;
    clean[pos++] = 1; // 1 style
    clean[pos + 1] = 255;
    clean[pos + 2] = 0x16;
    clean[pos + 3] = 0xa3;
    clean[pos + 4] = 0x4a;
    view.setFloat32(pos + 5, 2.0, true);
    pos += 46;
    clean[pos++] = 0; // 0 xforms
    clean[pos++] = 1; // 1 stroke
    clean[pos++] = 1; // id
    clean[pos++] = 0; // styleIdx
    clean[pos++] = 0; // xformIdx
    clean[pos++] = 3; // pointFormat
    clean[pos++] = 10; // dur
    for (const b of tenByteVarint) clean[pos++] = b; // 10-byte ts
    clean[pos++] = 1; // ptCount = 1
    view.setFloat32(pos, 175, true);
    view.setFloat32(pos + 4, 260, true);
    view.setFloat32(pos + 8, 0.8, true);

    const strokes = parseMsJournalInkBlob(clean);
    expect(strokes).toHaveLength(1);
    expect(strokes[0].points[0].x).toBeCloseTo(175, 1);
    expect(strokes[0].points[0].y).toBeCloseTo(260, 1);
    expect(strokes[0].points[0].pressure).toBeCloseTo(0.8, 2);
  });

  it('parses Notability (.note) bplist00 archive preserving cubic Bezier strokes, highlighter, and text', () => {
    const countsBytes = new Uint8Array(8);
    new DataView(countsBytes.buffer).setInt32(0, 4, true);
    new DataView(countsBytes.buffer).setInt32(4, 2, true);

    const ptsFloats = [
      50, 100, 100, 80, 160, 120, 220, 100,
      80, 220, 300, 220,
    ];
    const ptsBytes = new Uint8Array(ptsFloats.length * 4);
    const ptsView = new DataView(ptsBytes.buffer);
    ptsFloats.forEach((v, i) => ptsView.setFloat32(i * 4, v, true));

    const widthBytes = new Uint8Array(8);
    new DataView(widthBytes.buffer).setFloat32(0, 2.5, true);
    new DataView(widthBytes.buffer).setFloat32(4, 14, true);

    const colorBytes = new Uint8Array([0x25, 0x63, 0xeb, 0xff, 0xea, 0xb3, 0x08, 0x78]);

    // Build $top / $objects archive with numeric dict pairs
    const dict = (pairs: [number, number][]) => {
      const o: Record<string, TestPlistVal> = {};
      pairs.forEach(([k, v], i) => {
        o[String(i)] = [k, v] as unknown as TestPlistVal;
      });
      return o;
    };

    const objs: TestPlistVal[] = [
      dict([[1, 2], [3, 4]]), // 0: plist wrapper -> $top=2, $objects=4
      '$top',
      dict([[5, 6]]), // 2: $top -> root = uid 6
      '$objects',
      [
        { uid: 0 }, // wait: unused null placeholder in index 0? let's map UIDs cleanly:
      ],
      'root',
      dict([[7, 8]]), // 6: root -> richText = uid 8
      'richText',
      dict([[9, 10], [11, 12], [13, 14]]), // 8: richText
      'reflowState',
      dict([[15, 16]]), // 10: reflowState
      'Handwriting Overlay',
      dict([[17, 18]]), // 12: overlay
      'attributedString',
      dict([[19, 20]]), // 14: attributedString
      'pageWidthInDocumentCoordsKey',
      794, // 16
      'SpatialHash',
      dict([[21, 22], [23, 24], [25, 26], [27, 28]]), // 18: spatialHash
      'stringKey',
      'Ghi chu Notability mau', // 20
      'curvesnumpoints',
      countsBytes, // 22
      'curvespoints',
      ptsBytes, // 24
      'curveswidth',
      widthBytes, // 26
      'curvescolors',
      colorBytes, // 28
    ];
    objs[4] = objs.map((_, idx) => ({ uid: idx }));
    // Keep top index 0 pointing at objects wrapper; objects array elements hold direct values in our minimal bplist
    const plistBytes = encodeBplist00(objs, 0);
    // Sanity check parseBinaryPlist directly
    const parsedPlist = parseBinaryPlist(plistBytes);
    expect(parsedPlist).toBeTruthy();

    const zipBytes = zipSync({ 'Sample/Session.plist': plistBytes });
    const nb = importNotabilityNoteBuffer(zipBytes, 'BaiGiang.note');
    expect(nb.title).toBe('BaiGiang');
    expect(nb.pages[0].strokes).toHaveLength(2);
    expect(nb.pages[0].strokes[0].color).toBe('#2563eb');
    expect(nb.pages[0].strokes[0].points.length).toBeGreaterThanOrEqual(4);
    expect(nb.pages[0].strokes[1].tool).toBe('highlighter');
    expect(nb.pages[0].textBlocks[0].content).toBe('Ghi chu Notability mau');
  });

  it('imports GoodNotes (.goodnotes) protobuf + bv4- + tpl binary package', () => {
    const varint = (v: number): number[] => {
      const out: number[] = [];
      let val = v;
      while (true) {
        const b = val & 0x7f;
        val >>= 7;
        if (val > 0) out.push(b | 0x80);
        else {
          out.push(b);
          break;
        }
      }
      return out;
    };
    const fBytes = (num: number, bytes: Uint8Array) => [
      ...varint((num << 3) | 2),
      ...varint(bytes.length),
      ...bytes,
    ];
    const fVarint = (num: number, val: number) => [...varint((num << 3) | 0), ...varint(val)];
    const fFloat = (num: number, val: number) => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setFloat32(0, val, true);
      return [...varint((num << 3) | 5), ...b];
    };

    // Build tpl blob: "tpl\0" + u32 len + "A(u)\0" + u32 6 + 2 triplets (x,y,w)
    const sig = new TextEncoder().encode('A(u)\0');
    const tpl = new Uint8Array(8 + sig.length + 4 + 24);
    tpl.set([0x74, 0x70, 0x6c, 0x00], 0);
    const tplView = new DataView(tpl.buffer);
    tplView.setUint32(4, tpl.length, true);
    tpl.set(sig, 8);
    tplView.setUint32(8 + sig.length, 6, true);
    const floats = [100, 120, 3.2, 240, 160, 4.0];
    floats.forEach((v, i) => tplView.setFloat32(8 + sig.length + 4 + i * 4, v, true));

    // Wrap tpl in bv4- + bv4$
    const bv4 = new Uint8Array(8 + tpl.length + 4);
    bv4.set([0x62, 0x76, 0x34, 0x2d], 0);
    new DataView(bv4.buffer).setUint32(4, tpl.length, true);
    bv4.set(tpl, 8);
    bv4.set([0x62, 0x76, 0x34, 0x24], 8 + tpl.length);

    const colorMsg = new Uint8Array([
      ...fFloat(1, 0.145),
      ...fFloat(2, 0.388),
      ...fFloat(3, 0.922),
      ...fFloat(4, 1.0),
    ]);
    const strokeMsg = new Uint8Array([
      ...fBytes(2, bv4),
      ...fVarint(3, 1), // pressure pen -> fountain
      ...fBytes(4, colorMsg),
    ]);
    const topRecord = new Uint8Array(fBytes(7, strokeMsg));
    const pageStream = new Uint8Array([...varint(topRecord.length), ...topRecord]);

    const zipBytes = zipSync({
      'schema.pb': new Uint8Array([0x08, 25]),
      'notes/PAGE-0001': pageStream,
    });
    const nb = importGoodNotesBuffer(zipBytes, 'TestNote.goodnotes');
    expect(nb.title).toBe('TestNote');
    expect(nb.pages).toHaveLength(1);
    expect(nb.pages[0].strokes).toHaveLength(1);
    expect(nb.pages[0].strokes[0].tool).toBe('fountain');
    expect(nb.pages[0].strokes[0].points).toHaveLength(2);
  });

  it('imports Samsung Notes (.sdocx) with 5.5 fixed-point delta strokes and title', () => {
    // Check 5.5 fixed-point decoder directly (+2.5 = (2<<5)|16 = 0x50; -1.25 = 0x8000 | (1<<5) | 8)
    expect(decodeSamsungFixed55(0x50)).toBeCloseTo(2.5, 4);
    expect(decodeSamsungFixed55(0x8028)).toBeCloseTo(-1.25, 4);

    // Build minimal note.note with empty noteId (2B at 18..19) -> title_size at byte 60
    const titleStr = 'BaiHoc';
    const noteBytes = new Uint8Array(64 + 28);
    const nView = new DataView(noteBytes.buffer);
    nView.setInt32(60, 24, true); // title_size
    nView.setInt32(64, titleStr.length, true);
    for (let i = 0; i < titleStr.length; i++) {
      nView.setUint16(68 + i * 2, titleStr.charCodeAt(i), true);
    }

    // Build Variant A stroke payload: non-zero byte at 16, pointCount=4 at 34, deltas at 60 (+2.5,+1.0), (+2.5,+1.0), (term)
    const strokePayload = new Uint8Array(76);
    strokePayload[16] = 1;
    const spView = new DataView(strokePayload.buffer);
    spView.setUint32(34, 4, true);
    spView.setUint16(60, 0x50, true);
    spView.setUint16(62, 0x20, true);
    spView.setUint16(64, 0x50, true);
    spView.setUint16(66, 0x20, true);
    spView.setUint16(68, 0x00, true);
    spView.setUint16(70, 0x180, true); // termination

    // Build ObjectBase header (size=total, type=0, varDataOffset=80, ... boundingRect)
    const varOff = 84;
    const objData = new Uint8Array(varOff + strokePayload.length);
    const oView = new DataView(objData.buffer);
    oView.setInt32(0, objData.length, true);
    oView.setInt16(4, 0, true);
    oView.setInt32(6, varOff, true);
    objData[10] = 2; // flag_byte_len
    objData[13] = 4; // field_byte_len
    oView.setInt32(22, 0, true); // uuid_len
    oView.setFloat64(32, 120, true); // left
    oView.setFloat64(40, 240, true); // top
    objData.set(strokePayload, varOff);

    // Build .page with layer at offset 64
    const layerOff = 64;
    const pageBuf = new Uint8Array(layerOff + 4 + 4 + 12 + 4 + 3 + 4 + objData.length + 32);
    const pView = new DataView(pageBuf.buffer);
    pView.setInt32(0, layerOff, true);
    pView.setInt32(22, 1440, true); // width
    pView.setInt32(26, 2036, true); // height
    pView.setInt16(layerOff, 1, true); // layerCount = 1
    let cur = layerOff + 4;
    cur += 4; // skip 4 before layer
    cur += 12; // nextOffset + flags + contentFlags + c
    pView.setInt32(cur, 1, true); // object_count = 1
    cur += 4;
    pageBuf[cur++] = 1; // OBJECT_TYPE_STROKE
    pView.setInt16(cur, 0, true); // child_count
    cur += 2;
    pView.setInt32(cur, objData.length, true);
    cur += 4;
    pageBuf.set(objData, cur);

    const zipBytes = zipSync({
      'note.note': noteBytes,
      'p1.page': pageBuf,
    });
    const nb = importSamsungNotesBuffer(zipBytes, 'notes.sdocx');
    expect(nb.title).toBe('BaiHoc');
    expect(nb.pages).toHaveLength(1);
    expect(nb.pages[0].strokes).toHaveLength(1);
    expect(nb.pages[0].strokes[0].points).toHaveLength(2);
  });

  it('imports Obsidian Canvas (.canvas), SVG (.svg), and Markdown (.md)', () => {
    const canvasJson = JSON.stringify({
      nodes: [
        { id: 'g1', type: 'group', x: 0, y: 0, width: 500, height: 300, label: 'Nhóm chính' },
        { id: 'n1', type: 'text', x: 40, y: 50, width: 160, height: 90, text: 'Ý tưởng A', color: '5' },
        { id: 'n2', type: 'file', x: 260, y: 50, width: 180, height: 90, file: 'README.md' },
      ],
      edges: [
        { id: 'e1', fromNode: 'n1', fromSide: 'right', toNode: 'n2', toSide: 'left', label: 'liên kết' },
      ],
    });
    const canvasNb = importObsidianCanvasJson(canvasJson, 'map.canvas');
    expect(canvasNb.pages[0].strokes.some((s) => s.shape?.kind === 'arrow')).toBe(true);
    expect(canvasNb.pages[0].textBlocks.some((t) => t.content.includes('Ý tưởng A'))).toBe(true);

    const svgStr = `<svg viewBox="0 0 200 200">
      <path d="M 10 10 L 80 80 Q 120 40 160 90 C 170 110 180 120 190 130 Z" stroke="#2563eb" fill="none" />
      <circle cx="100" cy="100" r="30" stroke="red" fill="none" />
      <text x="30" y="50">Vector Note</text>
    </svg>`;
    const svgNb = importSvgString(svgStr, 'diagram.svg');
    expect(svgNb.pages[0].strokes.length).toBeGreaterThanOrEqual(2);
    expect(svgNb.pages[0].strokes[0].color).toBe('#2563eb');
    expect(svgNb.pages[0].textBlocks[0].content).toBe('Vector Note');

    const mdNb = importMarkdownString('# Giải tích\n\nĐoạn mở đầu\n\n```ts\nconst x = 1;\n```\n');
    expect(mdNb.title).toBe('Giải tích');
    expect(mdNb.pages[0].textBlocks.some((b) => b.fontFamily === 'mono')).toBe(true);
  });

  it('blocks GoodNotes bv41 LZ4 budget bypass with compSize=0, decSize=32MB and short-decoding streams', () => {
    const varint = (v: number): number[] => {
      const out: number[] = [];
      let val = v;
      while (true) {
        const b = val & 0x7f;
        val >>= 7;
        if (val > 0) out.push(b | 0x80);
        else {
          out.push(b);
          break;
        }
      }
      return out;
    };
    const fBytes = (num: number, bytes: Uint8Array) => [
      ...varint((num << 3) | 2),
      ...varint(bytes.length),
      ...bytes,
    ];
    const makeGoodNotesZip = (bv4Payloads: Uint8Array[]) => {
      const parts: number[] = [];
      for (const payload of bv4Payloads) {
        const strokeMsg = new Uint8Array(fBytes(2, payload));
        const topRecord = new Uint8Array(fBytes(7, strokeMsg));
        parts.push(...varint(topRecord.length), ...topRecord);
      }
      return zipSync({
        'schema.pb': new Uint8Array([0x08, 25]),
        'notes/PAGE-0001': new Uint8Array(parts),
      });
    };

    // Case 1: Crafted stream of N bv41 headers with decSize=32MB and compSize=0
    const blockCount = 16;
    const crafted = new Uint8Array(blockCount * 12 + 4);
    const view = new DataView(crafted.buffer);
    for (let i = 0; i < blockCount; i++) {
      const off = i * 12;
      crafted.set([0x62, 0x76, 0x34, 0x31], off); // 'bv41'
      view.setUint32(off + 4, 32 * 1024 * 1024, true); // decSize = 32 MB
      view.setUint32(off + 8, 0, true); // compSize = 0
    }
    crafted.set([0x62, 0x76, 0x34, 0x24], blockCount * 12); // 'bv4$'

    const zipZeroComp = makeGoodNotesZip([crafted]);
    // With a tight notebook LZ4 budget, decSize > limit throws immediately
    expect(() =>
      importGoodNotesBuffer(zipZeroComp, 'bomb.goodnotes', { maxLz4Bytes: 1024 * 1024 })
    ).toThrow(/giới hạn giải nén LZ4/i);
    // With default budget (128 MB), impossible compSize=0 && decSize>0 is rejected before allocating
    const skippedNb = importGoodNotesBuffer(zipZeroComp, 'bomb.goodnotes');
    expect(skippedNb.pages[0].strokes).toHaveLength(0);

    // Case 2: Valid ratio (compSize=200, decSize=32768) that decodes to 0 bytes still charges decSize to budget
    const shortBlock = new Uint8Array(12 + 200 + 4);
    const sView = new DataView(shortBlock.buffer);
    shortBlock.set([0x62, 0x76, 0x34, 0x31], 0);
    sView.setUint32(4, 32_768, true);
    sView.setUint32(8, 200, true);
    shortBlock.set([0x62, 0x76, 0x34, 0x24], 212);

    const zipShortDecode = makeGoodNotesZip([shortBlock, shortBlock, shortBlock, shortBlock]);
    expect(() =>
      importGoodNotesBuffer(zipShortDecode, 'short.goodnotes', { maxLz4Bytes: 65_536 })
    ).toThrow(/giới hạn giải nén LZ4/i);
  });

  it('fixes SVG self-closing <defs/>, <text x="0" y="0">, percentage dimensions, named colors, and rotated <ellipse>', () => {
    const svgWithSelfClosingDefs = `<svg viewBox="0 0 200 200">
      <defs/>
      <path d="M 10 10 L 90 90" stroke="#2563eb" fill="none" />
      <rect x="20" y="20" width="50" height="40" stroke="constructor" fill="#16a34a" />
      <ellipse cx="100" cy="100" rx="40" ry="20" transform="rotate(30 100 100)" stroke="#dc2626" fill="none" />
      <g transform="translate(50, 60)">
        <text x="0" y="0" fill="constructor">OriginLabel</text>
      </g>
      <defs><linearGradient id="g1"/></defs>
    </svg>`;
    const nb = importSvgString(svgWithSelfClosingDefs, 'defs.svg');
    // Geometry between <defs/> and <defs>...</defs> must survive
    expect(nb.pages[0].strokes).toHaveLength(3);
    // stroke="constructor" must fall through to fill="#16a34a", never returning Object Function
    expect(nb.pages[0].strokes[1].color).toBe('#16a34a');
    // Rotated ellipse preserves rotation (~Math.PI / 6)
    expect(nb.pages[0].strokes[2].shape?.kind).toBe('ellipse');
    expect(nb.pages[0].strokes[2].shape?.rotation).toBeCloseTo(Math.PI / 6, 4);
    // <text x="0" y="0"> inside translate(50, 60) matches x=50, not x=70, and fill="constructor" falls back to #18181b
    const textAtOrigin = nb.pages[0].textBlocks[0];
    expect(textAtOrigin.content).toBe('OriginLabel');
    expect(textAtOrigin.color).toBe('#18181b');
    const svgTranslated50 = importSvgString(
      `<svg viewBox="0 0 200 200"><text x="50" y="60">Ref</text></svg>`,
      'ref.svg'
    );
    expect(textAtOrigin.x).toBeCloseTo(svgTranslated50.pages[0].textBlocks[0].x, 4);
    expect(textAtOrigin.y).toBeCloseTo(svgTranslated50.pages[0].textBlocks[0].y, 4);

    // Responsive width="100%" height="100%" without viewBox falls back to geometry bbox (not 100x100)
    const responsiveSvg = `<svg width="100%" height="100%">
      <path d="M 0 0 L 400 0 L 400 400" stroke="#18181b" fill="none" />
    </svg>`;
    const respNb = importSvgString(responsiveSvg, 'responsive.svg');
    const respPts = respNb.pages[0].strokes[0].points;
    const maxPtX = Math.max(...respPts.map((p) => p.x));
    expect(maxPtX).toBeLessThanOrEqual(respNb.pages[0].width);
    expect(maxPtX).toBeGreaterThan(respNb.pages[0].width * 0.5);
  });

  it('round-trips Excalidraw diamond, doubleArrow, dashed strokes and guards non-finite fields', () => {
    const now = 1_700_000_000_000;
    const nb: Notebook = {
      id: 'nb-exc-v14',
      title: 'Excalidraw V14',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: now,
      updatedAt: now,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 32,
          textBlocks: [],
          imageBlocks: [],
          strokes: [
            {
              id: 's-dia',
              tool: 'ballpoint',
              color: '#16a34a',
              size: 2,
              opacity: 1,
              points: [],
              bbox: { minX: 40, minY: 40, maxX: 160, maxY: 120 },
              shape: {
                kind: 'diamond',
                points: [
                  { x: 100, y: 40 },
                  { x: 160, y: 80 },
                  { x: 100, y: 120 },
                  { x: 40, y: 80 },
                ],
                dashed: true,
              },
            },
            {
              id: 's-dbl',
              tool: 'ballpoint',
              color: '#2563eb',
              size: 2.5,
              opacity: 1,
              points: [],
              bbox: { minX: 20, minY: 180, maxX: 220, maxY: 180 },
              shape: {
                kind: 'doubleArrow',
                points: [
                  { x: 20, y: 180 },
                  { x: 220, y: 180 },
                ],
                dashed: true,
              },
            },
          ],
        },
      ],
    };

    const json = exportNotebookToExcalidrawJson(nb);
    const reimported = importExcalidrawJson(json, 'v14.excalidraw');
    const dia = reimported.pages[0].strokes.find((s) => s.shape?.kind === 'diamond');
    expect(dia).toBeDefined();
    expect(dia?.shape?.dashed).toBe(true);
    expect(dia?.shape?.points).toHaveLength(4);
    const dbl = reimported.pages[0].strokes.find((s) => s.shape?.kind === 'doubleArrow');
    expect(dbl).toBeDefined();
    expect(dbl?.shape?.dashed).toBe(true);

    // Malformed non-finite numeric fields (passed via JSON null/strings/objects after parse) must never yield NaN
    const malformedJson = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        {
          id: 'f1',
          type: 'freedraw',
          x: 10,
          y: 20,
          width: 50,
          height: 50,
          opacity: null,
          strokeWidth: -5,
          points: [[0, 0], [10, 10]],
          pressures: [null, 'bad'],
        },
        {
          id: 't1',
          type: 'text',
          x: 10,
          y: 80,
          width: 0,
          height: 0,
          fontSize: -10,
          text: 'Safe',
        },
      ],
    });
    const safeNb = importExcalidrawJson(malformedJson, 'malformed.excalidraw');
    expect(Number.isFinite(safeNb.pages[0].strokes[0].opacity)).toBe(true);
    expect(Number.isFinite(safeNb.pages[0].strokes[0].size)).toBe(true);
    expect(Number.isFinite(safeNb.pages[0].strokes[0].points[0].pressure)).toBe(true);
    expect(Number.isFinite(safeNb.pages[0].textBlocks[0].fontSize)).toBe(true);
  });

  it('handles Xournal++ zero coords, attribute boundaries, single quotes, and prototype color names', async () => {
    const fakePngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const xoppXml = `<?xml version="1.0" standalone="no"?>
      <xournal creator="test" fileversion="4">
        <title>EdgeXopp</title>
        <page width="595" height="842">
          <background type="solid" color="white" style="plain"/>
          <layer>
            <text opacity="0.5" x="0" y="0" size='14' color="constructor">TopLeft</text>
            <image left="0" top="0" right="595" bottom="842">${fakePngB64}</image>
          </layer>
        </page>
      </xournal>`;
    const nb = await importXoppBuffer(new TextEncoder().encode(xoppXml), 'edge.xopp');
    const tb = nb.pages[0].textBlocks[0];
    expect(tb.x).toBe(0);
    expect(tb.y).toBe(0);
    expect(tb.color).toBe('#18181b');
    const ib = nb.pages[0].imageBlocks[0];
    expect(ib.x).toBe(0);
    expect(ib.y).toBe(0);
    expect(ib.width).toBeCloseTo(595 * (96 / 72), 1);
    expect(ib.height).toBeCloseTo(842 * (96 / 72), 1);
  });

  it('ignores Notability __MACOSX/._Session.plist forks and clamps non-positive pageWidthInDocumentCoordsKey', () => {
    const dict = (pairs: [number, number][]) => {
      const o: Record<string, TestPlistVal> = {};
      pairs.forEach(([k, v], i) => {
        o[String(i)] = [k, v] as unknown as TestPlistVal;
      });
      return o;
    };
    const objs: TestPlistVal[] = [
      dict([[1, 2], [3, 4]]),
      '$top',
      dict([[5, 6]]),
      '$objects',
      [],
      'root',
      dict([[7, 8]]),
      'richText',
      dict([[9, 10]]),
      'reflowState',
      dict([[11, 12]]),
      'pageWidthInDocumentCoordsKey',
      -200, // non-positive width should fall back to 679
    ];
    objs[4] = objs.map((_, idx) => ({ uid: idx }));
    const plistBytes = encodeBplist00(objs, 0);

    // Place AppleDouble resource fork BEFORE the real Session.plist
    const zipBytes = zipSync({
      '__MACOSX/MyNote/._Session.plist': new Uint8Array([0x00, 0x05, 0x16, 0x07]),
      'MyNote/Session.plist': plistBytes,
    });
    const nb = importNotabilityNoteBuffer(zipBytes, 'MyNote.note');
    expect(nb.pages).toHaveLength(1);
    expect(nb.pages[0].height).toBeGreaterThan(0);
  });

  it('guards bplist against null-prototype dict keys and malformed UIDs, Obsidian Canvas bad colors, Samsung Notes NaN/negative size, and Markdown code-fence # comments', () => {
    // 1. bplist: dict whose key is another dict (null prototype) + out-of-bounds UID
    const dict = (pairs: [number, number][]) => {
      const o: Record<string, TestPlistVal> = {};
      pairs.forEach(([k, v], i) => {
        o[String(i)] = [k, v] as unknown as TestPlistVal;
      });
      return o;
    };
    const plistWithDictKey = encodeBplist00(
      [
        dict([[1, 2], [3, 4]]), // 0: root dict -> key 1 (a dict!), key 3 ('ok') -> 'val'
        dict([]), // 1: empty dict used as key
        'ignored', // 2
        'ok', // 3
        'val', // 4
      ],
      0
    );
    const parsed = parseBinaryPlist(plistWithDictKey) as Record<string, unknown>;
    expect(parsed.ok).toBe('val');

    // Oversized UID (marker 0x8f => byteCount = 16 > 8) should return null instead of { __uid: NaN }
    const badUidHeader = new TextEncoder().encode('bplist00');
    const badUidBody = new Uint8Array([0x8f, 0x01, 0x02]);
    const offsetTable = new Uint8Array([8]);
    const trailer = new Uint8Array(32);
    const trView = new DataView(trailer.buffer);
    trailer[6] = 1;
    trailer[7] = 1;
    trView.setBigUint64(8, 1n, false);
    trView.setBigUint64(16, 0n, false);
    trView.setBigUint64(24, BigInt(badUidHeader.length + badUidBody.length), false);
    const badUidPlist = new Uint8Array(badUidHeader.length + badUidBody.length + 1 + 32);
    badUidPlist.set(badUidHeader, 0);
    badUidPlist.set(badUidBody, badUidHeader.length);
    badUidPlist.set(offsetTable, badUidHeader.length + badUidBody.length);
    badUidPlist.set(trailer, badUidHeader.length + badUidBody.length + 1);
    expect(parseBinaryPlist(badUidPlist)).toBeNull();

    // 2. Obsidian Canvas prototype color & numeric color
    const badCanvas = JSON.stringify({
      nodes: [
        { id: 'n1', type: 'text', x: 0, y: 0, width: 120, height: 80, text: 'A', color: 'constructor' },
        { id: 'n2', type: 'text', x: 200, y: 0, width: 120, height: 80, text: 'B', color: 1 },
      ],
      edges: [
        { id: 'e1', fromNode: 'n1', toNode: 'n2', color: 'toString' },
      ],
    });
    const canvasNb = importObsidianCanvasJson(badCanvas, 'bad.canvas');
    for (const s of canvasNb.pages[0].strokes) {
      expect(typeof s.color).toBe('string');
      expect(s.color).toMatch(/^#/);
    }

    // 3. Samsung Notes: NaN bLeft/bTop and negative binarySize must not poison page
    const strokePayload = new Uint8Array(76);
    strokePayload[16] = 1;
    const spView = new DataView(strokePayload.buffer);
    spView.setUint32(34, 4, true);
    spView.setUint16(60, 0x50, true);
    spView.setUint16(62, 0x20, true);
    const varOff = 84;
    const badObj = new Uint8Array(varOff + strokePayload.length);
    const oView = new DataView(badObj.buffer);
    oView.setInt32(0, badObj.length, true);
    oView.setInt16(4, 0, true);
    oView.setInt32(6, varOff, true);
    badObj[10] = 2;
    badObj[13] = 4;
    oView.setFloat64(32, Number.NaN, true); // NaN bLeft
    oView.setFloat64(40, Number.POSITIVE_INFINITY, true); // Inf bTop
    badObj.set(strokePayload, varOff);

    const layerOff = 64;
    const pageBuf = new Uint8Array(layerOff + 4 + 4 + 12 + 4 + 3 + 4 + badObj.length + 3 + 4 + 32);
    const pView = new DataView(pageBuf.buffer);
    pView.setInt32(0, layerOff, true);
    pView.setInt32(22, 1440, true);
    pView.setInt32(26, 2036, true);
    pView.setInt16(layerOff, 1, true);
    let cur = layerOff + 4 + 4 + 12;
    pView.setInt32(cur, 2, true); // 2 objects: NaN stroke + negative binarySize container
    cur += 4;
    pageBuf[cur++] = 1;
    pView.setInt16(cur, 0, true);
    cur += 2;
    pView.setInt32(cur, badObj.length, true);
    cur += 4;
    pageBuf.set(badObj, cur);
    cur += badObj.length;
    pageBuf[cur++] = 11; // OBJECT_TYPE_CONTAINER
    pView.setInt16(cur, 5, true); // childCount > 0
    cur += 2;
    pView.setInt32(cur, -100, true); // negative binarySize

    const sdNb = importSamsungNotesBuffer(zipSync({ 'p1.page': pageBuf }), 'bad.sdocx');
    expect(sdNb.pages[0].strokes).toHaveLength(0);

    // 4. Markdown: # comment inside fenced bash code block must not become notebook title
    const mdNoH1 = 'Intro paragraph\n\n```bash\n# install deps\nnpm ci\n```\n';
    const mdNb = importMarkdownString(mdNoH1, 'deploy-guide.md');
    expect(mdNb.title).toBe('deploy-guide');
  });

  it('preserves diamond/polygon/doubleArrow in Excalidraw, circle/ellipse in InkML, and rotated ellipse/arrowheads in XOPP', async () => {
    const now = 1_700_000_000_000;
    const shapeNb: Notebook = {
      id: 'nb-shapes-fmt',
      title: 'Shapes Roundtrip',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: now,
      updatedAt: now,
      pages: [
        {
          id: 'p-1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 32,
          textBlocks: [],
          imageBlocks: [],
          strokes: [
            {
              id: 's-diamond',
              tool: 'ballpoint',
              color: '#16a34a',
              size: 2,
              opacity: 1,
              points: [],
              bbox: { minX: 40, minY: 40, maxX: 140, maxY: 120 },
              shape: {
                kind: 'polygon',
                points: [
                  { x: 90, y: 40 },
                  { x: 140, y: 80 },
                  { x: 90, y: 120 },
                  { x: 40, y: 80 },
                ],
                dashed: true,
                fillOpacity: 0.14,
              },
            },
            {
              id: 's-darrow',
              tool: 'ballpoint',
              color: '#2563eb',
              size: 3,
              opacity: 1,
              points: [],
              bbox: { minX: 20, minY: 200, maxX: 220, maxY: 200 },
              shape: {
                kind: 'doubleArrow',
                points: [
                  { x: 20, y: 200 },
                  { x: 220, y: 200 },
                ],
              },
            },
            {
              id: 's-rot-ellipse',
              tool: 'ballpoint',
              color: '#dc2626',
              size: 2,
              opacity: 1,
              points: [],
              bbox: { minX: 200, minY: 200, maxX: 340, maxY: 280 },
              shape: {
                kind: 'ellipse',
                points: [],
                cx: 270,
                cy: 240,
                rx: 70,
                ry: 40,
                rotation: Math.PI / 6,
              },
            },
          ],
        },
      ],
    };

    const excalidraw = JSON.parse(exportNotebookToExcalidrawJson(shapeNb)) as {
      elements: Array<{ type: string; strokeStyle?: string; startArrowhead?: string | null; endArrowhead?: string | null }>;
    };
    const polyEl = excalidraw.elements.find((e) => e.type === 'line');
    expect(polyEl?.strokeStyle).toBe('dashed');
    const arrowEl = excalidraw.elements.find((e) => e.type === 'arrow');
    expect(arrowEl?.startArrowhead).toBe('arrow');
    expect(arrowEl?.endArrowhead).toBe('arrow');

    const inkml = exportNotebookToInkMLString(shapeNb);
    expect(inkml.match(/<trace /g)?.length ?? 0).toBeGreaterThanOrEqual(3);

    const xoppBytes = await exportNotebookToXoppBytes(shapeNb);
    const reimportedXopp = await importXoppBuffer(xoppBytes, 'shapes.xopp');
    // Rotated ellipse (1) + diamond (1) + doubleArrow shaft (1) + 2 arrowhead strokes = >= 5 strokes
    expect(reimportedXopp.pages[0].strokes.length).toBeGreaterThanOrEqual(5);
    const ellipseStroke = reimportedXopp.pages[0].strokes.find((s) => s.points.length >= 20);
    expect(ellipseStroke).toBeDefined();
  });
});
