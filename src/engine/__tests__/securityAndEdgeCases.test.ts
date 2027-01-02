import { afterEach, describe, expect, it, vi } from 'vitest';
import DOMPurify from 'dompurify';
import { zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { buildConflictCopy, notebookBaseName, notebookToObsidianMarkdown } from '../../storage/localSync';
import {
  buildNotebookPdfBytes,
  buildPageSvgString,
  computeSafeExportCanvasScale,
  parseCssColorRgba,
} from '../export';
import { getFolderPathSegments } from '../folders';
import { exportNotebookToExcalidrawJson, importExcalidrawJson } from '../formats/excalidraw';
import { importGoodNotesBuffer } from '../formats/goodnotes';
import { importInkMLString } from '../formats/inkml';
import { importMarkdownString } from '../formats/markdownImport';
import { parseMsJournalInkBlob } from '../formats/msJournalInk';
import { importObsidianCanvasJson } from '../formats/obsidianCanvas';
import { importSvgString } from '../formats/svgImport';
import { importXoppBuffer } from '../formats/xournalpp';
import { isScratchOutGesture } from '../gestures';
import { computePageContentBounds } from '../infiniteCanvas';
import { renderMarkdownWithMath } from '../markdownMath';
import { runOfflineMathOcr, terminateOfflineMathWorker } from '../offlineMathOcr';
import { recognizeShape } from '../shapeRecognition';
import { adaptInkColor } from '../smartColor';
import {
  buildStrokeOutline,
  computeBBox,
  computeShapeBBox,
  hitTestStroke,
  splitStrokeByEraser,
} from '../strokeRenderer';
import type { Notebook, Stroke, StrokePoint } from '../../types/note';

describe('Security & Malformed Inputs / Edge Cases', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renderMarkdownWithMath preserves inline and display KaTeX math cleanly', () => {
    const html = renderMarkdownWithMath('Inline $a_1 + b_1$ và display:\n$$\n\\int_0^1 x^2 dx\n$$');
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
    expect(html).toContain('a');
    expect(html).toContain('b');
  });

  it('renderMarkdownWithMath invokes DOMPurify.sanitize with strict profiles and fails closed in browser runtimes without sanitizer', () => {
    const xssPayload =
      '<script>alert(1)</script><img src=x onerror=alert(2)>\n\n[x](javascript:alert(3)) $x_0$';

    // 1. Fail-closed guard: when window is present but DOMPurify.sanitize is missing, return escaped plain text
    vi.stubGlobal('window', {});
    const failedClosed = renderMarkdownWithMath(xssPayload);
    expect(failedClosed).not.toContain('<script');
    expect(failedClosed).not.toContain('<img');
    expect(failedClosed).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    vi.unstubAllGlobals();

    // 2. Active DOMPurify.sanitize path: verify renderMarkdownWithMath delegates post-KaTeX HTML
    //    to DOMPurify.sanitize with the exact MathML/SVG/HTML security profile
    const purifyObj = DOMPurify as unknown as {
      sanitize?: (dirty: string, cfg?: Record<string, unknown>) => string;
    };
    const origSanitize = purifyObj.sanitize;
    const sanitizeSpy = vi.fn((dirty: string) =>
      dirty
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
        .replace(/href\s*=\s*"javascript:[^"]*"/gi, '')
    );
    purifyObj.sanitize = sanitizeSpy;
    try {
      const sanitized = renderMarkdownWithMath(xssPayload);
      expect(sanitizeSpy).toHaveBeenCalledTimes(1);
      const [dirtyArg, cfgArg] = sanitizeSpy.mock.calls[0] as unknown as [
        string,
        Record<string, unknown>,
      ];
      expect(dirtyArg).toContain('katex');
      expect(dirtyArg).toContain('href="javascript:alert(3)"');
      expect(cfgArg).toEqual({
        USE_PROFILES: { html: true, mathMl: true, svg: true },
        ADD_TAGS: ['semantics', 'annotation'],
        ADD_ATTR: ['encoding', 'aria-hidden', 'xmlns', 'data-wikilink'],
        FORBID_TAGS: [
          'style',
          'script',
          'iframe',
          'object',
          'embed',
          'form',
          'input',
          'button',
          'textarea',
          'select',
          'dialog',
          'meta',
          'link',
          'base',
        ],
      });
      expect(sanitized).not.toContain('<script');
      expect(sanitized).not.toContain('onerror');
      expect(sanitized).not.toContain('javascript:');
      expect(sanitized).toContain('katex');
    } finally {
      if (origSanitize === undefined) {
        delete purifyObj.sanitize;
      } else {
        purifyObj.sanitize = origSanitize;
      }
    }
  });

  it('parsers reject or safely handle empty, corrupted, and truncated inputs without hanging', async () => {
    await expect(importXoppBuffer(new Uint8Array([]), 'empty.xopp')).rejects.toThrow();
    await expect(importXoppBuffer(new TextEncoder().encode('<not-xopp/>'), 'corrupt.xoj')).rejects.toThrow();
    // Truncated gzip header [0x1f, 0x8b, ...]
    await expect(
      importXoppBuffer(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x99]), 'trunc.xopp')
    ).rejects.toThrow();

    expect(() => importExcalidrawJson('', 'empty.excalidraw')).toThrow();
    expect(() => importExcalidrawJson('{bad json', 'bad.excalidraw')).toThrow();
    expect(() => importExcalidrawJson('{"type":"unknown"}', 'wrong.excalidraw')).toThrow();

    expect(() => importInkMLString('', 'empty.inkml')).toThrow();
    expect(() => importInkMLString('<ink></ink>', 'no-traces.inkml')).toThrow();
    expect(() => importInkMLString('<ink><trace>abc def</trace></ink>', 'nan.inkml')).toThrow();

    expect(parseMsJournalInkBlob(new Uint8Array([]))).toEqual([]);
    expect(parseMsJournalInkBlob(new Uint8Array(30).fill(0xff))).toEqual([]);
  });

  it('stroke geometry helpers handle 0-point, 1-point, negative, and huge coordinates safely', () => {
    const emptyStroke: Stroke = {
      id: 's0',
      tool: 'ballpoint',
      color: '#18181b',
      size: 3,
      opacity: 1,
      points: [],
      bbox: computeBBox([]),
    };
    const singlePt: StrokePoint = { x: -5000, y: 1_000_000, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 };
    const onePointStroke: Stroke = {
      id: 's1',
      tool: 'ballpoint',
      color: '#18181b',
      size: 3,
      opacity: 1,
      points: [singlePt],
      bbox: computeBBox([singlePt]),
    };

    expect(buildStrokeOutline(emptyStroke)).toEqual([]);
    expect(buildStrokeOutline(onePointStroke).length).toBeGreaterThan(0);

    expect(splitStrokeByEraser(emptyStroke, [{ x: 0, y: 0 }], 10)).toBeNull();
    expect(splitStrokeByEraser(onePointStroke, [{ x: -5000, y: 1_000_000 }], 10)).toEqual([]);

    expect(recognizeShape([])).toBeNull();
    expect(recognizeShape([singlePt])).toBeNull();

    expect(isScratchOutGesture([], [onePointStroke])).toEqual({ triggered: false, erasedIds: [] });
    expect(isScratchOutGesture([singlePt], [onePointStroke])).toEqual({ triggered: false, erasedIds: [] });
  });

  it('renderMarkdownWithMath does not parse $ inside fenced or inline code as KaTeX (including CRLF)', () => {
    const md =
      'Inline `echo $HOME and $USER` và block:\r\n```bash\r\necho $A + $B\r\n```\r\nToán thật: $x^2$';
    const html = renderMarkdownWithMath(md);
    expect(html).toContain('echo $HOME and $USER');
    expect(html).toContain('echo $A + $B');
    expect(html).not.toMatch(/<code>[\s\S]*katex[\s\S]*<\/code>/);
    expect(html).toContain('katex');
  });

  it('adaptInkColor rejects invalid and partially non-hex strings instead of parsing garbage', () => {
    expect(adaptInkColor('#ggg', true)).toBe('#ggg');
    expect(adaptInkColor('#xyz', false)).toBe('#xyz');
    expect(adaptInkColor('#1z2z3z', true)).toBe('#1z2z3z');
    expect(adaptInkColor('#1g2', true)).toBe('#1g2');
  });

  it('hitTestStroke and computeShapeBBox respect ellipse rotation', () => {
    // Horizontal ellipse rx=100, ry=20 rotated 90 degrees -> major axis becomes vertical
    const shape = {
      kind: 'ellipse' as const,
      points: [],
      cx: 200,
      cy: 200,
      rx: 100,
      ry: 20,
      rotation: Math.PI / 2,
    };
    const stroke: Stroke = {
      id: 'rot-e',
      tool: 'ballpoint',
      color: '#18181b',
      size: 3,
      opacity: 1,
      points: [],
      shape,
      bbox: computeShapeBBox(shape, 10),
    };
    // Top of rotated ellipse is at (200, 100); right side is at (220, 200), NOT (300, 200)
    expect(hitTestStroke(stroke, 200, 100, 8)).toBe(true);
    expect(hitTestStroke(stroke, 300, 200, 8)).toBe(false);
  });

  it('Excalidraw skips isDeleted elements on import and exports triangle shapes', () => {
    const raw = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        { id: '1', type: 'rectangle', x: 10, y: 10, width: 100, height: 50, isDeleted: true },
        { id: '2', type: 'rectangle', x: 20, y: 20, width: 80, height: 40, isDeleted: false },
      ],
    });
    const imported = importExcalidrawJson(raw, 'test.excalidraw');
    expect(imported.pages[0].strokes).toHaveLength(1);

    const triPts = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 150, y: 20 },
    ];
    const nb: Notebook = {
      id: 'nb-tri',
      title: 'Tri\\Test\n"Note"',
      folderId: null,
      tags: ['tag\\1', 'a"b'],
      coverColor: '#2563eb',
      defaultTemplate: 'blank',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 0,
      updatedAt: 0,
      pages: [
        {
          id: 'p1',
          width: 794,
          height: 1123,
          template: 'blank',
          lineSpacing: 28,
          strokes: [
            {
              id: 'tri-1',
              tool: 'ballpoint',
              color: '#18181b',
              size: 3,
              opacity: 1,
              points: [],
              shape: { kind: 'triangle', points: triPts },
              bbox: computeBBox(triPts),
            },
          ],
          textBlocks: [],
          imageBlocks: [],
        },
      ],
    };
    const exported = JSON.parse(exportNotebookToExcalidrawJson(nb)) as {
      elements: { type: string; points?: [number, number][] }[];
    };
    expect(exported.elements).toHaveLength(1);
    expect(exported.elements[0].type).toBe('line');
    expect(exported.elements[0].points).toHaveLength(4);

    // Also verify YAML escaping for backslashes and newlines
    const md = notebookToObsidianMarkdown(nb);
    expect(md).toContain('title: "Tri\\\\Test \\"Note\\""');
    expect(md).toContain('tags: ["tag\\\\1", "a\\"b"]');
  });

  it('importSvgString respects opacity=0 and negative-scale rect transforms', () => {
    const svg = `<svg viewBox="0 0 200 200">
      <rect x="10" y="10" width="50" height="50" opacity="0" stroke="#000" />
      <g transform="translate(100, 100) scale(-1, -1)">
        <rect x="0" y="0" width="40" height="30" stroke="#2563eb" />
      </g>
    </svg>`;
    const nb = importSvgString(svg, 'edge.svg');
    expect(nb.pages[0].strokes).toHaveLength(1);
    expect(nb.pages[0].strokes[0].shape?.kind).toBe('rectangle');
  });

  it('renderMarkdownWithMath blocks KaTeX placeholder attribute-breakout XSS', () => {
    const payload = '[click](https://example.com "$x$<img src=x onerror=alert(1)>")';
    const html = renderMarkdownWithMath(payload);
    // KaTeX HTML must never be injected inside an HTML attribute (title="...")
    expect(html).not.toContain('title="<span');
    expect(html).not.toMatch(/<img\b[^>]*onerror=/i);
    expect(html).toContain('href="https://example.com"');
  });

  it('buildPageSvgString escapes malicious color and bgColor attributes against SVG/XML injection', async () => {
    const malicious = '#000" onload="alert(1)';
    const svg = await buildPageSvgString(
      {
        id: 'p-xss',
        width: 400,
        height: 400,
        template: 'blank',
        lineSpacing: 32,
        strokes: [
          {
            id: 's-xss',
            tool: 'ballpoint',
            color: malicious,
            size: 3,
            opacity: 1,
            points: [
              { x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
              { x: 80, y: 80, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
            ],
            shape: {
              kind: 'line',
              points: [
                { x: 10, y: 10 },
                { x: 80, y: 80 },
              ],
            },
            bbox: { minX: 10, minY: 10, maxX: 80, maxY: 80 },
          },
        ],
        textBlocks: [
          {
            id: 'tb-xss',
            x: 20,
            y: 20,
            width: 150,
            height: 60,
            content: 'Hello',
            fontSize: 16,
            color: malicious,
            bgColor: malicious,
          },
        ],
        imageBlocks: [],
      },
      'light',
      { includePdfBg: false, includeImages: false }
    );
    expect(svg).not.toContain('" onload="');
    expect(svg).toContain('&quot; onload=&quot;alert(1)');
  });

  it('notebookBaseName assigns unique hyphen-free ID suffixes to conflict copies', () => {
    const baseNb: Notebook = {
      id: 'nb-a1b2c3d4-e5f6-7890-abcd-ef1234567890',
      title: 'Giải tích',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'ruled',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1,
      updatedAt: 2,
      pages: [],
    };
    const c1 = buildConflictCopy(baseNb);
    const c2 = buildConflictCopy(baseNb);
    const name1 = notebookBaseName(c1);
    const name2 = notebookBaseName(c2);
    expect(name1).not.toBe(name2);
    expect(name1).not.toContain('-nb-con');
    expect(name2).not.toContain('-nb-con');
    expect(notebookBaseName(baseNb)).toBe('giai-tich-a1b2c3d4');
  });

  it('hitTestStroke detects arrow head wings and splitStrokeByEraser matches highlighter width', () => {
    const arrowStroke: Stroke = {
      id: 'arr-1',
      tool: 'ballpoint',
      color: '#18181b',
      size: 4,
      opacity: 1,
      points: [],
      shape: {
        kind: 'arrow',
        points: [
          { x: 0, y: 100 },
          { x: 100, y: 100 },
        ],
      },
      bbox: computeShapeBBox(
        {
          kind: 'arrow',
          points: [
            { x: 0, y: 100 },
            { x: 100, y: 100 },
          ],
        },
        4
      ),
    };
    // Wing tip is near (100 - headLen*cos(pi/6.5), 100 - headLen*sin(pi/6.5)) ~ (89, 94.5)
    expect(hitTestStroke(arrowStroke, 90, 94.5, 2)).toBe(true);

    // Highlighter with size=10 has visual half-width 15.5px; erasing at dy=16 with radius=4 should split it
    const hlPts: StrokePoint[] = Array.from({ length: 11 }, (_, i) => ({
      x: i * 20,
      y: 100,
      pressure: 0.5,
      tiltX: 0,
      tiltY: 0,
      t: i * 10,
    }));
    const hlStroke: Stroke = {
      id: 'hl-1',
      tool: 'highlighter',
      color: '#fde047',
      size: 10,
      opacity: 0.4,
      points: hlPts,
      bbox: computeBBox(hlPts, 20),
    };
    const split = splitStrokeByEraser(hlStroke, [{ x: 100, y: 116 }], 4);
    expect(split).not.toBeNull();
    expect(split!.length).toBe(2);
  });

  it('format parsers handle reversed InkML attrs, ~~~ fences, negative Excalidraw dims, Canvas sanitization, and SVG matrix/entities', () => {
    const inkml = `<ink><definitions><brush xml:id='b1'><brushProperty value='#dc2626' name='color'/><brushProperty value='5' name='width'/></brush></definitions><trace brushRef='#b1'>10 20 0.5, 50 60 0.5</trace></ink>`;
    const nbInkml = importInkMLString(inkml, 'test.inkml');
    expect(nbInkml.pages[0].strokes[0].color).toBe('#dc2626');
    expect(nbInkml.pages[0].strokes[0].size).toBe(5);

    const md = '# Title\n\n~~~ts\nconst a = 1;\n~~~\n\n$$x = 1\ny = 2$$\n\nAfter math';
    const nbMd = importMarkdownString(md, 'doc.md');
    const blocks = nbMd.pages[0].textBlocks;
    expect(blocks.some((b) => b.fontFamily === 'mono' && b.content.includes('const a = 1;'))).toBe(true);
    expect(blocks.some((b) => b.content === 'After math')).toBe(true);

    const exc = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        { id: 'r1', type: 'rectangle', x: 200, y: 200, width: -100, height: -80 },
        { id: 'e1', type: 'ellipse', x: 150, y: 150, width: -60, height: -40 },
      ],
    });
    const nbExc = importExcalidrawJson(exc, 'neg.excalidraw');
    expect(nbExc.pages[0].strokes).toHaveLength(2);
    expect(nbExc.pages[0].strokes[1].shape?.rx).toBeGreaterThanOrEqual(25);

    const canvas = JSON.stringify({
      nodes: [
        { id: 'n1', type: 'text', x: 10, y: 20, width: 120, height: 60, text: 'Ok', color: '#000" onload="x' },
      ],
      edges: [],
    });
    const nbCanvas = importObsidianCanvasJson(canvas, 'safe.canvas');
    expect(nbCanvas.pages[0].textBlocks[0].color).toBe('#18181b');

    const svg = `<svg viewBox="0 0 200 200"><g transform="matrix(2, 0, 0, 2, 10, 20)"><text x="5" y="10">A &amp; B &lt; C</text></g></svg>`;
    const nbSvg = importSvgString(svg, 'mat.svg');
    expect(nbSvg.pages[0].textBlocks[0].content).toBe('A & B < C');
  });

  it('renderMarkdownWithMath splits HTML tags quote-aware so ">" in attributes cannot break out', () => {
    const payload = '[click](https://example.com "a>b $x$ <img src=x onerror=alert(1)>")';
    const html = renderMarkdownWithMath(payload);
    expect(html).not.toContain('title="a>b <span');
    expect(html).not.toMatch(/<img\b[^>]*onerror=/i);
    expect(html).toContain('href="https://example.com"');
  });

  it('importSvgString preserves rotated and skewed matrix()/rotate() transforms', () => {
    const svg = `<svg viewBox="0 0 200 200">
      <g transform="matrix(0, 1, -1, 0, 100, 100)">
        <line x1="0" y1="0" x2="50" y2="0" stroke="#000" />
        <rect x="0" y="0" width="40" height="20" stroke="#2563eb" />
        <circle cx="20" cy="10" r="10" stroke="#dc2626" />
      </g>
    </svg>`;
    const nb = importSvgString(svg, 'rotated.svg');
    const strokes = nb.pages[0].strokes;
    expect(strokes).toHaveLength(3);

    // Line (0,0)->(50,0) rotated 90° becomes vertical (100,100)->(100,150)
    const lineBBox = strokes[0].bbox;
    expect(lineBBox.maxY - lineBBox.minY).toBeGreaterThan(20);
    expect(lineBBox.maxX - lineBBox.minX).toBeLessThan(lineBBox.maxY - lineBBox.minY);

    // Rotated rect emits closed polygon points with non-degenerate width & height
    const rectBBox = strokes[1].bbox;
    expect(strokes[1].points.length).toBe(5);
    expect(rectBBox.maxX - rectBBox.minX).toBeGreaterThan(10);
    expect(rectBBox.maxY - rectBBox.minY).toBeGreaterThan(10);

    // Circle stays non-degenerate after rotation
    const circleBBox = strokes[2].bbox;
    expect(circleBBox.maxX - circleBBox.minX).toBeGreaterThan(10);
    expect(circleBBox.maxY - circleBBox.minY).toBeGreaterThan(10);
  });

  it('importGoodNotesBuffer enforces cumulative notebook-wide LZ4 decompression budget', () => {
    const encodeVarint = (n: number): number[] => {
      const out: number[] = [];
      let v = n >>> 0;
      while (v >= 0x80) {
        out.push((v & 0x7f) | 0x80);
        v >>>= 7;
      }
      out.push(v);
      return out;
    };
    const fieldBytes = (fieldNum: number, payload: Uint8Array): Uint8Array => {
      const tag = encodeVarint((fieldNum << 3) | 2);
      const len = encodeVarint(payload.length);
      const out = new Uint8Array(tag.length + len.length + payload.length);
      out.set(tag, 0);
      out.set(len, tag.length);
      out.set(payload, tag.length + len.length);
      return out;
    };
    const makeBv4Raw = (size: number): Uint8Array => {
      const out = new Uint8Array(8 + size + 4);
      out.set([0x62, 0x76, 0x34, 0x2d], 0); // 'bv4-'
      new DataView(out.buffer).setUint32(4, size, true);
      out.set([0x62, 0x76, 0x34, 0x24], 8 + size); // 'bv4$'
      return out;
    };
    const makeDelimitedStrokeRecord = (rawSize: number): Uint8Array => {
      const strokeInner = fieldBytes(2, makeBv4Raw(rawSize));
      const top = fieldBytes(7, strokeInner);
      const len = encodeVarint(top.length);
      const out = new Uint8Array(len.length + top.length);
      out.set(len, 0);
      out.set(top, len.length);
      return out;
    };

    const rec1 = makeDelimitedStrokeRecord(600);
    const rec2 = makeDelimitedStrokeRecord(600);
    const pageBytes = new Uint8Array(rec1.length + rec2.length);
    pageBytes.set(rec1, 0);
    pageBytes.set(rec2, rec1.length);

    const zipBytes = zipSync({
      'notes/page-1': pageBytes,
    });

    // Each individual record (600 bytes) fits within maxLz4Bytes=1000, but 600+600=1200 exceeds it
    expect(() =>
      importGoodNotesBuffer(zipBytes, 'bomb.goodnotes', { maxLz4Bytes: 1000 })
    ).toThrow(/giới hạn giải nén LZ4/i);
  });

  it('parseCssColorRgba and PDF export preserve rgba() alpha, rotated ellipses, and clamped infinite-canvas scale', async () => {
    expect(parseCssColorRgba('rgba(24, 24, 27, 0.085)')).toEqual([
      24 / 255,
      24 / 255,
      27 / 255,
      0.085,
    ]);
    expect(parseCssColorRgba('#ff008080')).toEqual([1, 0, 128 / 255, 128 / 255]);
    expect(parseCssColorRgba('transparent')).toEqual([0, 0, 0, 0]);

    // Infinite canvas max dimensions (8000x12000) must clamp scale so backing store stays <= 64M px
    const safeScale = computeSafeExportCanvasScale(8000, 12000, 2);
    expect(Math.round(8000 * safeScale)).toBeLessThanOrEqual(8192);
    expect(Math.round(12000 * safeScale)).toBeLessThanOrEqual(8192);
    expect(Math.round(8000 * safeScale) * Math.round(12000 * safeScale)).toBeLessThanOrEqual(
      64_000_000
    );

    const nb: Notebook = {
      id: 'nb-rgba-pdf',
      title: 'RGBA Templates',
      folderId: null,
      tags: [],
      coverColor: '#2563eb',
      defaultTemplate: 'isometric',
      defaultPageSize: 'a4',
      starred: false,
      createdAt: 1,
      updatedAt: 1,
      pages: [
        {
          id: 'p-iso',
          width: 400,
          height: 400,
          template: 'isometric',
          lineSpacing: 32,
          strokes: [
            {
              id: 's-rot-ellipse',
              tool: 'ballpoint',
              color: '#2563eb',
              size: 4,
              opacity: 1,
              points: [],
              shape: {
                kind: 'ellipse',
                points: [],
                cx: 200,
                cy: 200,
                rx: 80,
                ry: 25,
                rotation: Math.PI / 4,
                fillOpacity: 0.25,
              },
              bbox: computeShapeBBox({
                kind: 'ellipse',
                points: [],
                cx: 200,
                cy: 200,
                rx: 80,
                ry: 25,
                rotation: Math.PI / 4,
              }),
            },
          ],
          textBlocks: [
            {
              id: 'tb-rgba',
              x: 20,
              y: 20,
              width: 120,
              height: 50,
              content: 'Alpha box',
              fontSize: 14,
              color: '#18181b',
              bgColor: 'rgba(253, 224, 71, 0.35)',
            },
          ],
          imageBlocks: [],
        },
      ],
    };

    const bytes = await buildNotebookPdfBytes(nb, 'dark');
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    // Graphics state alpha objects (/ca, /CA) must be emitted for rgba() template lines & bgColor
    const allObjs = loaded.context.enumerateIndirectObjects().map(([, obj]) => obj.toString());
    expect(allObjs.some((s) => s.includes('/CA 0.08') || s.includes('/ca 0.35'))).toBe(true);
  });

  it('buildPageSvgString matches highlighter shape widths, circle ry fallback, and uses valid SVG clipPath for isometric', async () => {
    const svg = await buildPageSvgString(
      {
        id: 'p-svg-fixes',
        width: 400,
        height: 400,
        template: 'isometric',
        lineSpacing: 32,
        strokes: [
          {
            id: 's-hl-line',
            tool: 'highlighter',
            color: '#fde047',
            size: 10,
            opacity: 0.4,
            points: [],
            shape: {
              kind: 'line',
              points: [
                { x: 10, y: 20 },
                { x: 150, y: 20 },
              ],
            },
            bbox: { minX: 10, minY: 10, maxX: 150, maxY: 30 },
          },
          {
            id: 's-circle-no-ry',
            tool: 'ballpoint',
            color: '#18181b',
            size: 3,
            opacity: 1,
            points: [],
            shape: { kind: 'circle', points: [], cx: 100, cy: 100, rx: 45 },
            bbox: { minX: 55, minY: 55, maxX: 145, maxY: 145 },
          },
        ],
        textBlocks: [],
        imageBlocks: [],
      },
      'light',
      { includePdfBg: false, includeImages: false }
    );
    expect(svg).toContain('clip-path="url(#iso-clip)"');
    expect(svg).not.toContain('clip-path="inset(0)"');
    expect(svg).toContain('stroke-width="26"');
    expect(svg).toContain('rx="45" ry="45"');
  });

  it('recognizeShape rejects bent monotonic lines as arrows and strokeRenderer handles eccentric ellipses, highlighter arrows, and 2-point stroke splits', () => {
    // Slightly bent monotonic line without any backward hook must NOT become an arrow
    const bentLine: StrokePoint[] = Array.from({ length: 12 }, (_, i) => ({
      x: 20 + i * 20,
      y: 100 + (i >= 8 ? (i - 7) * 8 : 0),
      pressure: 0.5,
      tiltX: 0,
      tiltY: 0,
      t: i * 10,
    }));
    expect(recognizeShape(bentLine)?.kind).not.toBe('arrow');

    // Eccentric ellipse (rx=200, ry=10): hit on flat side 5px above top edge with radius=8 must hit
    const flatEllipse: Stroke = {
      id: 'flat-e',
      tool: 'ballpoint',
      color: '#18181b',
      size: 2,
      opacity: 1,
      points: [],
      shape: { kind: 'ellipse', points: [], cx: 300, cy: 200, rx: 200, ry: 10 },
      bbox: computeShapeBBox({ kind: 'ellipse', points: [], cx: 300, cy: 200, rx: 200, ry: 10 }, 4),
    };
    expect(hitTestStroke(flatEllipse, 300, 185, 8)).toBe(true);
    expect(hitTestStroke(flatEllipse, 300, 170, 8)).toBe(false);

    // 2-point PDF highlight stroke split in the middle should produce 2 surviving strokes
    const twoPtHighlight: Stroke = {
      id: 'pdf-hl-2pt',
      tool: 'highlighter',
      color: '#fde047',
      size: 10,
      opacity: 0.42,
      points: [
        { x: 0, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
        { x: 200, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
      ],
      bbox: computeBBox(
        [
          { x: 0, y: 100 },
          { x: 200, y: 100 },
        ],
        16
      ),
    };
    const split = splitStrokeByEraser(twoPtHighlight, [{ x: 100, y: 100 }], 8);
    expect(split).not.toBeNull();
    expect(split!.length).toBe(2);
  });

  it('sanitizeFolderSegment handles truncated trailing dots and Windows reserved names, and computePageContentBounds includes tapeBlocks', () => {
    const folders = [
      { id: 'f1', name: 'a'.repeat(59) + '.ext', color: '#000', parentId: null, createdAt: 1 },
      { id: 'f2', name: 'CON', color: '#000', parentId: 'f1', createdAt: 2 },
      { id: 'f3', name: 'lpt9.notes', color: '#000', parentId: 'f2', createdAt: 3 },
    ];
    const segs = getFolderPathSegments('f3', folders);
    expect(segs[0].endsWith('.')).toBe(false);
    expect(segs[1]).toBe('_CON');
    expect(segs[2]).toBe('_lpt9.notes');

    const bounds = computePageContentBounds({
      id: 'p-tape',
      width: 794,
      height: 1123,
      template: 'blank',
      lineSpacing: 28,
      strokes: [],
      textBlocks: [],
      imageBlocks: [],
      tapeBlocks: [{ id: 't1', x: 50, y: 80, width: 120, height: 30, color: '#fbbf24', revealed: false }],
    });
    expect(bounds).toEqual({ minX: 50, minY: 80, maxX: 170, maxY: 110 });
  });

  it('offlineMathOcr terminates and resets dead worker on error so subsequent calls recover', async () => {
    const createdWorkers: Array<{
      terminated: boolean;
      listeners: Record<string, Array<(ev: unknown) => void>>;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
      addEventListener: (type: string, cb: (ev: unknown) => void) => void;
    }> = [];

    class FakeWorker {
      terminated = false;
      listeners: Record<string, Array<(ev: unknown) => void>> = {};
      postMessage = vi.fn((msg: { id: number }) => {
        if (createdWorkers.length === 1) {
          queueMicrotask(() => {
            for (const cb of this.listeners.error ?? []) {
              cb({ message: 'WASM OOM' });
            }
          });
        } else {
          queueMicrotask(() => {
            for (const cb of this.listeners.message ?? []) {
              cb({ data: { type: 'result', id: msg.id, text: 'x^2' } });
            }
          });
        }
      });
      terminate = vi.fn(() => {
        this.terminated = true;
      });
      addEventListener(type: string, cb: (ev: unknown) => void) {
        (this.listeners[type] ??= []).push(cb);
      }
      constructor() {
        createdWorkers.push(this);
      }
    }

    vi.stubGlobal('Worker', FakeWorker);
    try {
      await expect(runOfflineMathOcr('AAAA')).rejects.toThrow(/WASM OOM/);
      expect(createdWorkers).toHaveLength(1);
      expect(createdWorkers[0].terminated).toBe(true);

      // Next call must spawn a fresh Worker and resolve cleanly instead of hanging
      const recovered = await runOfflineMathOcr('BBBB');
      expect(recovered).toBe('x^2');
      expect(createdWorkers).toHaveLength(2);
    } finally {
      terminateOfflineMathWorker();
    }
  });
});
