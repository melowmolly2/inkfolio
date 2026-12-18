import { describe, expect, it } from 'vitest';
import DOMPurify from 'dompurify';
import { importExcalidrawJson } from '../formats/excalidraw';
import { importInkMLString } from '../formats/inkml';
import { parseMsJournalInkBlob } from '../formats/msJournalInk';
import { importXoppBuffer } from '../formats/xournalpp';
import { isScratchOutGesture } from '../gestures';
import { renderMarkdownWithMath } from '../markdownMath';
import { recognizeShape } from '../shapeRecognition';
import { buildStrokeOutline, computeBBox, splitStrokeByEraser } from '../strokeRenderer';
import type { Stroke, StrokePoint } from '../../types/note';

describe('Security & Malformed Inputs / Edge Cases', () => {
  it('renderMarkdownWithMath preserves inline and display KaTeX math cleanly', () => {
    const html = renderMarkdownWithMath('Inline $a_1 + b_1$ và display:\n$$\n\\int_0^1 x^2 dx\n$$');
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
    expect(html).toContain('a');
    expect(html).toContain('b');
  });

  it('DOMPurify detection in Node vs Browser DOM runtime', () => {
    // Documents whether DOMPurify.sanitize is active in current Node test runner
    const hasDomSanitize = typeof (DOMPurify as unknown as { sanitize?: unknown })?.sanitize === 'function';
    if (hasDomSanitize) {
      const sanitized = renderMarkdownWithMath(
        '<script>alert(1)</script><img src=x onerror=alert(2)> [x](javascript:alert(3)) $x_0$'
      );
      expect(sanitized).not.toContain('<script');
      expect(sanitized).not.toContain('onerror');
      expect(sanitized).not.toContain('javascript:');
      expect(sanitized).toContain('katex');
    } else {
      // Pure Node Vitest lacks window/DOM so DOMPurify default export is factory function
      expect(typeof DOMPurify).toBe('function');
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
});
