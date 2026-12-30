import type { BBox, Stroke } from '../types/note';
import { renderStroke } from './strokeRenderer';

export type OcrProvider = 'windows' | 'local-math' | 'gemini' | 'openai' | 'ollama';
export type OcrMode = 'text' | 'math';

export interface OcrConfig {
  provider: OcrProvider;
  endpoint: string;
  model: string;
  apiKey: string;
  autoIndex?: boolean;
  autoIndexMode?: OcrMode;
}

export const OCR_CONFIG_STORAGE_KEY = 'inkfolio:ocr:config';
export const OCR_CONFIG_CHANGED_EVENT = 'inkfolio:ocr-config-changed';
const OCR_HTTP_TIMEOUT_MS = 60_000;

/**
 * Keeps OCR cloud API keys in session-only memory instead of persisting plaintext
 * credentials into localStorage.
 */
const sessionOcrApiKeys = new Map<OcrProvider, string>();

export const OCR_PROVIDER_PRESETS: Record<OcrProvider, { endpoint: string; model: string; requiresKey: boolean }> = {
  windows: {
    endpoint: 'native://windows-ocr',
    model: 'Windows.Media.Ocr',
    requiresKey: false,
  },
  'local-math': {
    endpoint: 'local://onnx-math',
    model: 'onnx-community/texify-ONNX',
    requiresKey: false,
  },
  gemini: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    requiresKey: true,
  },
  openai: {
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    requiresKey: true,
  },
  ollama: {
    endpoint: 'http://localhost:11434/v1',
    model: 'qwen2.5vl',
    requiresKey: false,
  },
};

export function isTauriWindowsDesktop(): boolean {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false;
  if (typeof navigator === 'undefined') return false;
  return /windows/i.test(navigator.userAgent);
}

export async function checkWindowsOcrAvailable(): Promise<boolean> {
  if (!isTauriWindowsDesktop()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('is_windows_ocr_available');
  } catch {
    return false;
  }
}

export function loadOcrConfig(): OcrConfig {
  const defaultProvider: OcrProvider = isTauriWindowsDesktop() ? 'windows' : 'ollama';
  const defaultPreset = OCR_PROVIDER_PRESETS[defaultProvider];
  const defaultCfg: OcrConfig = {
    provider: defaultProvider,
    endpoint: defaultPreset.endpoint,
    model: defaultPreset.model,
    apiKey: '',
    autoIndex: false,
    autoIndexMode: 'text',
  };
  try {
    if (typeof localStorage === 'undefined') return defaultCfg;
    const raw = localStorage.getItem(OCR_CONFIG_STORAGE_KEY);
    if (!raw) return defaultCfg;
    const parsed = JSON.parse(raw) as Partial<OcrConfig>;
    const provider: OcrProvider =
      parsed.provider === 'windows' ||
      parsed.provider === 'local-math' ||
      parsed.provider === 'gemini' ||
      parsed.provider === 'openai' ||
      parsed.provider === 'ollama'
        ? parsed.provider
        : defaultProvider;
    const preset = OCR_PROVIDER_PRESETS[provider];
    const autoIndexMode: OcrMode = parsed.autoIndexMode === 'math' ? 'math' : 'text';
    // Migrate and scrub any legacy plaintext apiKey previously stored in localStorage
    if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
      if (!sessionOcrApiKeys.has(provider)) {
        sessionOcrApiKeys.set(provider, parsed.apiKey);
      }
      try {
        const { apiKey: _scrubbed, ...safeRest } = parsed;
        localStorage.setItem(OCR_CONFIG_STORAGE_KEY, JSON.stringify(safeRest));
      } catch {
        // Ignore storage scrub errors
      }
    }
    return {
      provider,
      endpoint:
        typeof parsed.endpoint === 'string' && parsed.endpoint.trim()
          ? parsed.endpoint.trim()
          : preset.endpoint,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : preset.model,
      apiKey: sessionOcrApiKeys.get(provider) ?? '',
      autoIndex: Boolean(parsed.autoIndex),
      autoIndexMode,
    };
  } catch {
    return defaultCfg;
  }
}

export function saveOcrConfig(config: OcrConfig): void {
  if (config.apiKey.trim()) {
    sessionOcrApiKeys.set(config.provider, config.apiKey);
  } else {
    sessionOcrApiKeys.delete(config.provider);
  }
  try {
    if (typeof localStorage === 'undefined') return;
    const { apiKey: _redacted, ...persisted } = config;
    localStorage.setItem(OCR_CONFIG_STORAGE_KEY, JSON.stringify(persisted));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(OCR_CONFIG_CHANGED_EVENT));
    }
  } catch {
    // Ignore storage errors
  }
}

export function isOcrConfigReady(config: OcrConfig): boolean {
  if (config.provider === 'windows' || config.provider === 'local-math') return true;
  if (!config.endpoint.trim() || !config.model.trim()) return false;
  if (OCR_PROVIDER_PRESETS[config.provider].requiresKey && !config.apiKey.trim()) {
    return false;
  }
  return true;
}

export function getHandwritingStrokesForOcr(strokes: Stroke[]): Stroke[] {
  return strokes.filter((s) => s.tool !== 'highlighter');
}

export function computeStrokesFingerprint(strokes: Stroke[]): string {
  const hw = getHandwritingStrokesForOcr(strokes);
  if (hw.length === 0) return '';
  let hash = 2166136261 >>> 0;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  };
  for (const s of hw) {
    const first = s.points[0];
    const last = s.points[s.points.length - 1];
    feed(
      `${s.id}|${s.points.length}|${first ? `${Math.round(first.x)},${Math.round(first.y)}` : ''}|${
        last ? `${Math.round(last.x)},${Math.round(last.y)}` : ''
      }|${s.shape ? `${s.shape.kind}:${Math.round(s.bbox.minX)},${Math.round(s.bbox.maxX)}` : ''};`
    );
  }
  return `${hw.length}:${hash.toString(16)}`;
}

export function computeStrokesBounds(strokes: Stroke[]): BBox | null {
  if (strokes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    if (s.bbox.minX < minX) minX = s.bbox.minX;
    if (s.bbox.minY < minY) minY = s.bbox.minY;
    if (s.bbox.maxX > maxX) maxX = s.bbox.maxX;
    if (s.bbox.maxY > maxY) maxY = s.bbox.maxY;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

export function renderStrokesToPngDataUrl(
  strokes: Stroke[],
  opts?: { padding?: number; maxDimension?: number }
): { dataUrl: string; base64: string; width: number; height: number; bbox: BBox } | null {
  const bbox = computeStrokesBounds(strokes);
  if (!bbox) return null;

  const padding = opts?.padding ?? 28;
  const maxDimension = opts?.maxDimension ?? 1600;
  const rawW = Math.max(40, bbox.maxX - bbox.minX + padding * 2);
  const rawH = Math.max(40, bbox.maxY - bbox.minY + padding * 2);
  const scale = Math.min(2, maxDimension / Math.max(rawW, rawH));

  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // High-contrast white background for maximum OCR accuracy regardless of active theme
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-bbox.minX + padding, -bbox.minY + padding);

    for (const stroke of strokes) {
      const isVeryLight =
        stroke.color.toLowerCase() === '#ffffff' ||
        stroke.color.toLowerCase() === '#f8fafc' ||
        stroke.color.toLowerCase() === '#fafafa';
      const highContrastStroke = isVeryLight ? { ...stroke, color: '#111827' } : stroke;
      renderStroke(ctx, highContrastStroke, false);
    }
    ctx.restore();

    const width = canvas.width;
    const height = canvas.height;
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    return {
      dataUrl,
      base64,
      width,
      height,
      bbox,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function buildOcrPrompt(mode: OcrMode, language: string): string {
  if (mode === 'math') {
    return [
      'Transcribe the handwritten mathematical formulas and accompanying notes from this image into clean Markdown with KaTeX-compatible LaTeX.',
      'Use $...$ for inline math and $$...$$ for display equations.',
      'Return ONLY the transcribed content without commentary or code fences.',
    ].join(' ');
  }
  const langHint = language === 'vi' ? 'Vietnamese or English' : `language code "${language}" or English`;
  return [
    `Transcribe all handwritten text in this image accurately (${langHint}).`,
    'Preserve line breaks, bullet lists, and inline math ($...$) if present.',
    'Return ONLY the transcribed text without extra explanation or code fences.',
  ].join(' ');
}

export function normalizeOcrOutput(rawText: string, mode: OcrMode): string {
  let text = rawText.trim();
  // Strip outer markdown code fences if the model wrapped its response
  const fenceMatch = /^```(?:markdown|md|latex|tex|text)?\s*\n?([\s\S]*?)\n?```$/i.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  // Convert \[ ... \] and \( ... \) to KaTeX-friendly $$...$$ and $...$
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `$$\n${inner.trim()}\n$$`);
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  if (
    mode === 'math' &&
    text.length > 0 &&
    !text.includes('$') &&
    /\\(?:frac|sum|int|sqrt|alpha|beta|gamma|theta|lim|infty|cdot|times|leq|geq|neq|partial|vec|hat|overline|begin)/.test(
      text
    )
  ) {
    text = `$$\n${text}\n$$`;
  }
  return text.trim();
}

function createOcrTimeoutSignal(
  externalSignal?: AbortSignal,
  timeoutMs = OCR_HTTP_TIMEOUT_MS
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`OCR request timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export async function runHandwritingOcr(
  base64Png: string,
  config: OcrConfig,
  mode: OcrMode,
  language: string,
  fetchImpl: typeof fetch = fetch,
  onProgress?: (p: import('./offlineMathOcr').MathOcrProgress) => void,
  signal?: AbortSignal
): Promise<string> {
  if (config.provider === 'windows') {
    const { invoke } = await import('@tauri-apps/api/core');
    const raw = await invoke<string>('run_windows_ocr', {
      pngBase64: base64Png,
      languageHint: language,
    });
    return normalizeOcrOutput(raw, mode);
  }

  if (config.provider === 'local-math') {
    const { runOfflineMathOcr } = await import('./offlineMathOcr');
    const raw = await runOfflineMathOcr(base64Png, {
      modelId: config.model,
      onProgress,
    });
    return normalizeOcrOutput(raw, 'math');
  }

  const prompt = buildOcrPrompt(mode, language);
  const endpoint = config.endpoint.trim().replace(/\/+$/, '');
  const model = config.model.trim();

  if (config.provider === 'gemini') {
    if (!config.apiKey.trim()) {
      throw new Error('Google Gemini API Key is required');
    }
    const url = `${endpoint}/models/${encodeURIComponent(model)}:generateContent`;
    const reqSignal = createOcrTimeoutSignal(signal);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.apiKey.trim(),
        },
        signal: reqSignal.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/png', data: base64Png } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini OCR error (HTTP ${res.status})`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('') ?? '';
      return normalizeOcrOutput(raw, mode);
    } finally {
      reqSignal.cleanup();
    }
  }

  // OpenAI or Ollama (OpenAI-compatible /chat/completions)
  if (config.provider === 'openai' && !config.apiKey.trim()) {
    throw new Error('OpenAI API Key is required');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  const url = `${endpoint}/chat/completions`;
  const reqSignal = createOcrTimeoutSignal(signal);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      signal: reqSignal.signal,
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:image/png;base64,${base64Png}` },
              },
            ],
          },
        ],
        temperature: 0.1,
      }),
    });
    if (!res.ok) {
      throw new Error(`OCR endpoint error (HTTP ${res.status})`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content ?? '';
    return normalizeOcrOutput(raw, mode);
  } finally {
    reqSignal.cleanup();
  }
}
