import fs from 'node:fs';
import path from 'node:path';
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
      const u = val.uid;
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

  const journalDir = 'C:\\Users\\Acer\\Documents\\Microsoft.MicrosoftJournal_8wekyb3d8bbwe!App\\Journals';
  const puzzlePath = path.join(journalDir, 'puzzlehunt.ink');
  const testPath = path.join(journalDir, 'test.ink');

  it.skipIf(!fs.existsSync(puzzlePath))('imports real Microsoft Journal puzzlehunt.ink (66 strokes)', async () => {
    const buf = new Uint8Array(fs.readFileSync(puzzlePath));
    const nb = await importMsJournalInkBuffer(buf, 'puzzlehunt.ink');
    expect(nb.title).toBe('puzzlehunt');
    expect(nb.pages).toHaveLength(1);
    expect(nb.pages[0].strokes).toHaveLength(66);
    expect(nb.pages[0].strokes[0].color).toBe('#0030ab');
  });

  it.skipIf(!fs.existsSync(testPath))('imports real Microsoft Journal test.ink (257 multi-style strokes)', async () => {
    const buf = new Uint8Array(fs.readFileSync(testPath));
    const nb = await importMsJournalInkBuffer(buf, 'test.ink');
    expect(nb.pages).toHaveLength(1);
    expect(nb.pages[0].strokes).toHaveLength(257);
    expect(nb.pages[0].strokes.some((s) => s.tool === 'highlighter')).toBe(true);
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

  const scratchSampleDir =
    'C:\\Users\\Acer\\.gemini\\antigravity\\brain\\0e1558c0-68d6-418b-bd1c-f48028327392\\scratch\\format-samples';

  it.skipIf(!fs.existsSync(scratchSampleDir))('imports all 7 real downloaded public sample files cleanly', () => {
    const gn = importGoodNotesBuffer(
      new Uint8Array(fs.readFileSync(path.join(scratchSampleDir, 'sample_goodnotes.goodnotes'))),
      'Test4.goodnotes'
    );
    expect(gn.pages).toHaveLength(2);
    expect(gn.pages[1].strokes.length).toBe(5);

    const nbJvns = importNotabilityNoteBuffer(
      new Uint8Array(fs.readFileSync(path.join(scratchSampleDir, 'sample_jvns.note'))),
      'sample_jvns.note'
    );
    expect(nbJvns.pages[0].strokes.length).toBe(4);

    const nbReal = importNotabilityNoteBuffer(
      new Uint8Array(fs.readFileSync(path.join(scratchSampleDir, 'sample_notability_real.note'))),
      'sample_notability_real.note'
    );
    const totalRealStrokes = nbReal.pages.reduce((acc, p) => acc + p.strokes.length, 0);
    expect(totalRealStrokes).toBe(596);

    const sd1 = importSamsungNotesBuffer(
      new Uint8Array(fs.readFileSync(path.join(scratchSampleDir, 'sample_samsung_1.sdocx'))),
      'sample_samsung_1.sdocx'
    );
    expect(sd1.title).toBe('ThisIsTheTitle');
    expect(sd1.pages[0].strokes).toHaveLength(1);

    const sdRich = importSamsungNotesBuffer(
      new Uint8Array(fs.readFileSync(path.join(scratchSampleDir, 'sample_samsung_rich.sdocx'))),
      'sample_samsung_rich.sdocx'
    );
    expect(sdRich.title).toBe('Eg walker O(n^2) case');
    expect(sdRich.pages[0].strokes).toHaveLength(47);

    const cv = importObsidianCanvasJson(
      fs.readFileSync(path.join(scratchSampleDir, 'sample_obsidian.canvas'), 'utf-8'),
      'sample.canvas'
    );
    expect(cv.pages[0].textBlocks.length).toBeGreaterThanOrEqual(4);
    expect(cv.pages[0].strokes.some((s) => s.shape?.kind === 'arrow')).toBe(true);

    const sv = importSvgString(
      fs.readFileSync(path.join(scratchSampleDir, 'sample_letter_a.svg'), 'utf-8'),
      'letter_a.svg'
    );
    expect(sv.pages[0].strokes.length).toBeGreaterThan(0);
  });
});
