import DOMPurify from 'dompurify';
import type { MermaidCurveOption, MermaidOptions, MermaidThemeOption } from '../types/note';

export const MERMAID_SNIPPET =
  '\n```mermaid\ngraph TD\n  A[Start] --> B{Condition?}\n  B -->|Yes| C[Done]\n  B -->|No| D[Retry]\n```\n';

export const DEFAULT_MERMAID_OPTIONS: Required<MermaidOptions> = {
  fontSize: 14,
  padding: 18,
  scale: 1,
  wrappingWidth: 260,
  nodeSpacing: 45,
  rankSpacing: 50,
  curve: 'basis',
  theme: 'auto',
};

const VALID_THEMES = new Set<MermaidThemeOption>(['auto', 'dark', 'default', 'forest', 'neutral']);
const VALID_CURVES = new Set<MermaidCurveOption>(['basis', 'linear', 'stepAfter']);

export function resolveMermaidOptions(options?: MermaidOptions): Required<MermaidOptions> {
  const clamp = (v: number | undefined, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  return {
    fontSize: clamp(options?.fontSize, 11, 24, DEFAULT_MERMAID_OPTIONS.fontSize),
    padding: clamp(options?.padding, 8, 36, DEFAULT_MERMAID_OPTIONS.padding),
    scale: clamp(options?.scale, 0.5, 2, DEFAULT_MERMAID_OPTIONS.scale),
    wrappingWidth: clamp(options?.wrappingWidth, 160, 480, DEFAULT_MERMAID_OPTIONS.wrappingWidth),
    nodeSpacing: clamp(options?.nodeSpacing, 20, 120, DEFAULT_MERMAID_OPTIONS.nodeSpacing),
    rankSpacing: clamp(options?.rankSpacing, 20, 120, DEFAULT_MERMAID_OPTIONS.rankSpacing),
    curve:
      options?.curve && VALID_CURVES.has(options.curve)
        ? options.curve
        : DEFAULT_MERMAID_OPTIONS.curve,
    theme:
      options?.theme && VALID_THEMES.has(options.theme)
        ? options.theme
        : DEFAULT_MERMAID_OPTIONS.theme,
  };
}

const svgCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 64;
let renderSeq = 0;

let mermaidPromise: Promise<typeof import('mermaid')['default']> | null = null;

async function getMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((m) => m.default);
  }
  return mermaidPromise;
}

function cacheSvg(key: string, svg: string): void {
  if (svgCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = svgCache.keys().next().value;
    if (firstKey !== undefined) svgCache.delete(firstKey);
  }
  svgCache.set(key, svg);
}

function sanitizeMermaidSvg(svg: string): string {
  if (typeof DOMPurify?.sanitize !== 'function') return '';
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject'],
    ADD_ATTR: ['dominant-baseline', 'text-anchor', 'marker-end', 'marker-start'],
  });
}

export function hasMermaidCodeBlock(html: string): boolean {
  return html.includes('language-mermaid');
}

function applyMermaidScale(wrapper: HTMLElement, scale: number): void {
  const svgEl = wrapper.querySelector('svg');
  if (!svgEl) return;
  if (Math.abs(scale - 1) < 0.01) {
    svgEl.style.removeProperty('width');
    svgEl.style.removeProperty('flex-shrink');
    svgEl.style.maxWidth = '100%';
    svgEl.style.height = 'auto';
    return;
  }
  const viewBox = svgEl.getAttribute('viewBox');
  let baseWidth = 0;
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0) {
      baseWidth = parts[2];
    }
  }
  if (!baseWidth) {
    const attrW = parseFloat(svgEl.getAttribute('width') ?? '');
    if (Number.isFinite(attrW) && attrW > 0) baseWidth = attrW;
  }
  if (baseWidth > 0) {
    svgEl.style.width = `${Math.round(baseWidth * scale)}px`;
    svgEl.style.flexShrink = '0';
    svgEl.style.maxWidth = scale > 1 ? 'none' : '100%';
    svgEl.style.height = 'auto';
    if (scale > 1) {
      wrapper.classList.remove('justify-center');
    }
  }
}

/**
 * Finds fenced ` ```mermaid ` code blocks (or previously rendered Mermaid wrappers)
 * inside `container` and progressively replaces them with sanitized Mermaid SVGs.
 * Never loads the mermaid bundle if no mermaid block exists in the container.
 */
export async function renderMermaidBlocksInContainer(
  container: HTMLElement,
  darkMode: boolean,
  isCancelled: () => boolean = () => false,
  options?: MermaidOptions
): Promise<void> {
  interface MermaidTarget {
    hostEl: HTMLElement;
    source: string;
  }
  const targets: MermaidTarget[] = [];
  for (const codeEl of Array.from(
    container.querySelectorAll<HTMLElement>('pre > code.language-mermaid')
  )) {
    const preEl = codeEl.parentElement;
    const source = (codeEl.textContent ?? '').trim();
    if (preEl && source) targets.push({ hostEl: preEl, source });
  }
  for (const existingEl of Array.from(
    container.querySelectorAll<HTMLElement>(
      '.inkfolio-mermaid-diagram[data-mermaid-source], .inkfolio-mermaid-error[data-mermaid-source]'
    )
  )) {
    const source = (existingEl.dataset.mermaidSource ?? '').trim();
    if (source) targets.push({ hostEl: existingEl, source });
  }
  if (targets.length === 0) return;

  const mermaid = await getMermaid();
  if (isCancelled()) return;

  const resolved = resolveMermaidOptions(options);
  const effectiveTheme =
    resolved.theme === 'auto' ? (darkMode ? 'dark' : 'default') : resolved.theme;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: effectiveTheme,
    suppressErrorRendering: true,
    fontFamily: 'inherit',
    themeVariables: {
      fontSize: `${resolved.fontSize}px`,
    },
    flowchart: {
      padding: resolved.padding,
      nodeSpacing: resolved.nodeSpacing,
      rankSpacing: resolved.rankSpacing,
      wrappingWidth: resolved.wrappingWidth,
      curve: resolved.curve,
    },
  });

  const optSig = `${effectiveTheme}|${resolved.fontSize}|${resolved.padding}|${resolved.wrappingWidth}|${resolved.nodeSpacing}|${resolved.rankSpacing}|${resolved.curve}`;

  for (const { hostEl, source } of targets) {
    if (isCancelled()) return;
    if (!hostEl.isConnected) continue;

    const cacheKey = `${optSig}:${source}`;
    let sanitizedSvg = svgCache.get(cacheKey);

    if (!sanitizedSvg) {
      try {
        const id = `inkfolio-mmd-${Date.now()}-${++renderSeq}`;
        const { svg } = await mermaid.render(id, source);
        if (isCancelled()) return;
        sanitizedSvg = sanitizeMermaidSvg(svg);
        if (sanitizedSvg) {
          cacheSvg(cacheKey, sanitizedSvg);
        }
      } catch (err) {
        if (isCancelled() || !hostEl.isConnected) return;
        const msg = err instanceof Error ? err.message : String(err);
        const errBox = document.createElement('div');
        errBox.dataset.mermaidSource = source;
        errBox.className =
          'inkfolio-mermaid-error my-1.5 rounded-md border border-amber-300 bg-amber-50/90 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200';
        errBox.textContent = `Mermaid syntax error: ${msg}`;
        hostEl.replaceWith(errBox);
        continue;
      }
    }

    if (isCancelled() || !hostEl.isConnected || !sanitizedSvg) continue;
    const wrapper = document.createElement('div');
    wrapper.dataset.mermaidSource = source;
    wrapper.className =
      'inkfolio-mermaid-diagram my-2 flex justify-center overflow-x-auto [&_svg]:max-w-full [&_svg]:h-auto';
    wrapper.innerHTML = sanitizedSvg;
    applyMermaidScale(wrapper, resolved.scale);
    hostEl.replaceWith(wrapper);
  }
}
