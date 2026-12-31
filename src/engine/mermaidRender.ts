import DOMPurify from 'dompurify';

export const MERMAID_SNIPPET =
  '\n```mermaid\ngraph TD\n  A[Start] --> B{Condition?}\n  B -->|Yes| C[Done]\n  B -->|No| D[Retry]\n```\n';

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

/**
 * Finds fenced ` ```mermaid ` code blocks inside `container` and progressively
 * replaces them with sanitized Mermaid SVGs. Never loads the mermaid bundle
 * if no mermaid block exists in the container.
 */
export async function renderMermaidBlocksInContainer(
  container: HTMLElement,
  darkMode: boolean,
  isCancelled: () => boolean = () => false
): Promise<void> {
  const codeNodes = Array.from(
    container.querySelectorAll<HTMLElement>('pre > code.language-mermaid')
  );
  if (codeNodes.length === 0) return;

  const mermaid = await getMermaid();
  if (isCancelled()) return;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: darkMode ? 'dark' : 'default',
    suppressErrorRendering: true,
    fontFamily: 'inherit',
  });

  for (const codeEl of codeNodes) {
    if (isCancelled()) return;
    const preEl = codeEl.parentElement;
    if (!preEl || !preEl.isConnected) continue;

    const source = (codeEl.textContent ?? '').trim();
    if (!source) continue;

    const cacheKey = `${darkMode ? 'dark' : 'light'}:${source}`;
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
        if (isCancelled() || !preEl.isConnected) return;
        const msg = err instanceof Error ? err.message : String(err);
        const errBox = document.createElement('div');
        errBox.className =
          'inkfolio-mermaid-error my-1.5 rounded-md border border-amber-300 bg-amber-50/90 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200';
        errBox.textContent = `Mermaid syntax error: ${msg}`;
        preEl.replaceWith(errBox);
        continue;
      }
    }

    if (isCancelled() || !preEl.isConnected || !sanitizedSvg) continue;
    const wrapper = document.createElement('div');
    wrapper.className =
      'inkfolio-mermaid-diagram my-2 flex justify-center overflow-x-auto [&_svg]:max-w-full [&_svg]:h-auto';
    wrapper.innerHTML = sanitizedSvg;
    preEl.replaceWith(wrapper);
  }
}
