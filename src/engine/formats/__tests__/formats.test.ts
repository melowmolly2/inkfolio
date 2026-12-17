import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Notebook, StrokePoint } from '../../../types/note';
import { computeBBox } from '../../strokeRenderer';
import { exportNotebookToExcalidrawJson, importExcalidrawJson } from '../excalidraw';
import { exportNotebookToInkMLString, importInkMLString } from '../inkml';
import { importMsJournalInkBuffer, parseMsJournalInkBlob } from '../msJournalInk';
import { exportNotebookToXoppBytes, importXoppBuffer } from '../xournalpp';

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
});
