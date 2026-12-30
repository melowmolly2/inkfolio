import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OCR_CONFIG_STORAGE_KEY,
  computeStrokesBounds,
  computeStrokesFingerprint,
  isOcrConfigReady,
  loadOcrConfig,
  normalizeOcrOutput,
  runHandwritingOcr,
  saveOcrConfig,
  type OcrConfig,
} from '../handwritingOcr';
import {
  buildPdfHighlightStrokes,
  sanitizePdfLinkUrl,
  searchPdfText,
} from '../pdfImport';
import type { Stroke } from '../../types/note';

describe('searchPdfText', () => {
  it('finds case-insensitive matches across pages with snippets', () => {
    const pages = new Map<number, string>([
      [1, 'Introduction to Linear Algebra and eigenvalues of symmetric matrices.'],
      [2, 'Chapter 2 covers Fourier transform and orthogonal basis.'],
      [3, 'Another discussion of EIGENVALUES in spectral theorem.'],
    ]);

    const hits = searchPdfText(pages, 'eigenvalues');
    expect(hits).toHaveLength(2);
    expect(hits[0].pageIndex).toBe(1);
    expect(hits[0].snippet.toLowerCase()).toContain('eigenvalues');
    expect(hits[1].pageIndex).toBe(3);
  });

  it('returns empty array for blank query and respects maxResults', () => {
    const pages = new Map<number, string>([[1, 'test test test test']]);
    expect(searchPdfText(pages, '   ')).toEqual([]);
    expect(searchPdfText(pages, 'test', 2)).toHaveLength(2);
  });
});

describe('handwritingOcr helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes fenced LaTeX and standard delimiters for KaTeX', () => {
    const raw = '```latex\n\\[ \\int_0^1 x^2 \\, dx = \\frac{1}{3} \\]\n```';
    expect(normalizeOcrOutput(raw, 'math')).toBe('$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$');

    const inline = 'Here is \\(E = mc^2\\) inline.';
    expect(normalizeOcrOutput(inline, 'text')).toBe('Here is $E = mc^2$ inline.');

    const bareLatex = '\\frac{a + b}{2}';
    expect(normalizeOcrOutput(bareLatex, 'math')).toBe('$$\n\\frac{a + b}{2}\n$$');
  });

  it('computes combined stroke bounding box', () => {
    const strokes: Stroke[] = [
      {
        id: 's1',
        tool: 'ballpoint',
        color: '#000',
        size: 3,
        opacity: 1,
        points: [],
        bbox: { minX: 10, minY: 20, maxX: 50, maxY: 60 },
      },
      {
        id: 's2',
        tool: 'ballpoint',
        color: '#000',
        size: 3,
        opacity: 1,
        points: [],
        bbox: { minX: 5, minY: 40, maxX: 120, maxY: 95 },
      },
    ];
    expect(computeStrokesBounds(strokes)).toEqual({
      minX: 5,
      minY: 20,
      maxX: 120,
      maxY: 95,
    });
    expect(computeStrokesBounds([])).toBeNull();
  });

  it('calls Gemini (via x-goog-api-key header, never query string) and Ollama/OpenAI endpoints cleanly', async () => {
    const mockGeminiFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '\\(x^2 + y^2 = r^2\\)' }] } }],
      }),
    })) as unknown as typeof fetch;

    const geminiCfg: OcrConfig = {
      provider: 'gemini',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      apiKey: 'test-secret-key',
    };
    const geminiOut = await runHandwritingOcr('AAAA', geminiCfg, 'math', 'vi', mockGeminiFetch);
    expect(geminiOut).toBe('$x^2 + y^2 = r^2$');
    const [geminiUrl, geminiInit] = (mockGeminiFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(geminiUrl).not.toContain('key=');
    expect(geminiUrl).not.toContain('test-secret-key');
    expect((geminiInit.headers as Record<string, string>)['x-goog-api-key']).toBe('test-secret-key');
    expect(geminiInit.signal).toBeInstanceOf(AbortSignal);

    const mockOllamaFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: 'Xin chào InkFolio' } }],
      }),
    })) as unknown as typeof fetch;

    const ollamaCfg: OcrConfig = {
      provider: 'ollama',
      endpoint: 'http://localhost:11434/v1',
      model: 'qwen2.5vl',
      apiKey: '',
    };
    const ollamaOut = await runHandwritingOcr('AAAA', ollamaCfg, 'text', 'vi', mockOllamaFetch);
    expect(ollamaOut).toBe('Xin chào InkFolio');
    const [, ollamaInit] = (mockOllamaFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(ollamaInit.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects cleanly on missing keys, non-OK HTTP responses, and network errors', async () => {
    const failingFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    await expect(
      runHandwritingOcr(
        'AAAA',
        { provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', apiKey: '' },
        'text',
        'en',
        failingFetch
      )
    ).rejects.toThrow(/Gemini API Key/i);

    await expect(
      runHandwritingOcr(
        'AAAA',
        { provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', apiKey: 'bad-key' },
        'text',
        'en',
        failingFetch
      )
    ).rejects.toThrow(/HTTP 401/);

    await expect(
      runHandwritingOcr(
        'AAAA',
        { provider: 'openai', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' },
        'text',
        'en',
        failingFetch
      )
    ).rejects.toThrow(/OpenAI API Key/i);

    await expect(
      runHandwritingOcr(
        'AAAA',
        { provider: 'openai', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-bad' },
        'text',
        'en',
        failingFetch
      )
    ).rejects.toThrow(/HTTP 401/);

    const networkErrorFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    await expect(
      runHandwritingOcr(
        'AAAA',
        { provider: 'ollama', endpoint: 'http://localhost:11434/v1', model: 'qwen2.5vl', apiKey: '' },
        'text',
        'en',
        networkErrorFetch
      )
    ).rejects.toThrow(/ECONNREFUSED/);
  });

  it('validates OCR config readiness, ignores highlighters in fingerprints, and persists autoIndex', () => {
    const basePts = [
      { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1 },
      { x: 40, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 2 },
    ];
    const hwStroke: Stroke = {
      id: 'hw-1',
      tool: 'ballpoint',
      color: '#000',
      size: 3,
      opacity: 1,
      points: basePts,
      bbox: { minX: 10, minY: 20, maxX: 40, maxY: 20 },
    };
    const hlStroke: Stroke = {
      id: 'hl-1',
      tool: 'highlighter',
      color: '#fde047',
      size: 12,
      opacity: 0.4,
      points: basePts,
      bbox: { minX: 10, minY: 20, maxX: 40, maxY: 20 },
    };
    expect(computeStrokesFingerprint([])).toBe('');
    expect(computeStrokesFingerprint([hlStroke])).toBe('');
    const fp1 = computeStrokesFingerprint([hwStroke]);
    const fp2 = computeStrokesFingerprint([hwStroke, hlStroke]);
    expect(fp1).not.toBe('');
    expect(fp1).toBe(fp2);

    expect(
      isOcrConfigReady({ provider: 'ollama', endpoint: 'http://localhost:11434/v1', model: 'qwen2.5vl', apiKey: '' })
    ).toBe(true);
    expect(
      isOcrConfigReady({ provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', apiKey: '' })
    ).toBe(false);
    expect(
      isOcrConfigReady({ provider: 'openai', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
    ).toBe(true);
    expect(
      isOcrConfigReady({ provider: 'windows', endpoint: 'native://windows-ocr', model: 'Windows.Media.Ocr', apiKey: '' })
    ).toBe(true);
    expect(
      isOcrConfigReady({ provider: 'local-math', endpoint: 'local://onnx-math', model: 'onnx-community/texify-ONNX', apiKey: '' })
    ).toBe(true);

    const ls = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => ls.set(k, v),
      removeItem: (k: string) => ls.delete(k),
    });
    saveOcrConfig({
      provider: 'openai',
      endpoint: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-123',
      autoIndex: true,
      autoIndexMode: 'math',
    });
    // API key must NOT be persisted in plaintext localStorage, only kept in session memory
    expect(ls.get(OCR_CONFIG_STORAGE_KEY)).not.toContain('sk-123');
    const reloaded = loadOcrConfig();
    expect(reloaded.autoIndex).toBe(true);
    expect(reloaded.autoIndexMode).toBe('math');
    expect(reloaded.apiKey).toBe('sk-123');

    saveOcrConfig({
      provider: 'windows',
      endpoint: 'native://windows-ocr',
      model: 'Windows.Media.Ocr',
      apiKey: '',
    });
    expect(loadOcrConfig().provider).toBe('windows');

    saveOcrConfig({
      provider: 'local-math',
      endpoint: 'local://onnx-math',
      model: 'onnx-community/texify-ONNX',
      apiKey: '',
    });
    expect(loadOcrConfig().provider).toBe('local-math');
  });
});

describe('PDF text layer helpers', () => {
  it('sanitizes PDF link URLs to http/https/mailto only', () => {
    expect(sanitizePdfLinkUrl('https://example.com/doc')).toBe('https://example.com/doc');
    expect(sanitizePdfLinkUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(sanitizePdfLinkUrl('mailto:hi@example.com')).toBe('mailto:hi@example.com');
    expect(sanitizePdfLinkUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePdfLinkUrl('data:text/html,<script>x</script>')).toBeNull();
    expect(sanitizePdfLinkUrl('file:///etc/passwd')).toBeNull();
  });

  it('merges same-line PDF selection rects into highlighter strokes and separates lines', () => {
    const strokes = buildPdfHighlightStrokes(
      [
        { x: 100, y: 120, width: 80, height: 14 },
        { x: 185, y: 121, width: 60, height: 14 },
        { x: 100, y: 160, width: 120, height: 16 },
        { x: 10, y: 10, width: 1, height: 1 }, // too tiny -> filtered out
      ],
      '#fde047'
    );
    expect(strokes).toHaveLength(2);
    expect(strokes[0].tool).toBe('highlighter');
    expect(strokes[0].color).toBe('#fde047');
    expect(strokes[0].points[0].x).toBe(100);
    expect(strokes[0].points[1].x).toBe(245);
    expect(strokes[1].points[0].x).toBe(100);
    expect(strokes[1].points[1].x).toBe(220);

    // Multi-column rects on nearly the same baseline must NOT merge across a wide column gap
    const twoCol = buildPdfHighlightStrokes([
      { x: 400, y: 10, width: 80, height: 16 }, // cy = 18
      { x: 10, y: 15, width: 80, height: 16 },  // cy = 23 (within 8.8px vertical merge window)
      { x: 96, y: 14, width: 50, height: 16 },  // adjacent to left column
    ]);
    expect(twoCol).toHaveLength(2);
    expect(twoCol[0].points[0].x).toBe(10);
    expect(twoCol[0].points[1].x).toBe(146);
    expect(twoCol[1].points[0].x).toBe(400);
    expect(twoCol[1].points[1].x).toBe(480);
  });
});
