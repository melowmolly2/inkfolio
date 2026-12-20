import { describe, expect, it, vi } from 'vitest';
import {
  computeStrokesBounds,
  normalizeOcrOutput,
  runHandwritingOcr,
  type OcrConfig,
} from '../handwritingOcr';
import { searchPdfText } from '../pdfImport';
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

  it('calls Gemini and Ollama/OpenAI endpoints cleanly', async () => {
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
      apiKey: 'test-key',
    };
    const geminiOut = await runHandwritingOcr('AAAA', geminiCfg, 'math', 'vi', mockGeminiFetch);
    expect(geminiOut).toBe('$x^2 + y^2 = r^2$');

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
  });
});
