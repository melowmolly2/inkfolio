import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * Renders Markdown containing $$...$$ display math and $...$ inline math.
 * Extracts math expressions into random-nonce placeholders before Marked parses Markdown
 * so underscores, asterisks, and LaTeX backslashes are never mangled, then substitutes
 * KaTeX output *before* DOMPurify sanitization to prevent attribute-breakout XSS.
 */
export function renderMarkdownWithMath(
  raw: string,
  mathOutput: 'htmlAndMathml' | 'mathml' = 'htmlAndMathml'
): string {
  if (!raw) return '';

  const nonce = createNonce();
  const codeTokens: { token: string; raw: string }[] = [];
  const mathTokens: { token: string; expr: string; display: boolean }[] = [];
  let idx = 0;

  // 0. Normalize CRLF/CR line endings and protect fenced code blocks & inline code spans
  //    so $ inside code is never parsed as math (including Windows-pasted Markdown).
  const normalized = raw.replace(/\r\n?/g, '\n');
  let working = normalized.replace(/(^|\n)(```|~~~)[\s\S]*?\n\2[ \t]*(?=\n|$)/g, (match) => {
    const token = `INKFOLIOCODEBLOCK${nonce}N${idx++}ENDTOKEN`;
    codeTokens.push({ token, raw: match });
    return token;
  });

  working = working.replace(/(`+)([^\n`]+?)\1/g, (match) => {
    const token = `INKFOLIOCODEINLINE${nonce}N${idx++}ENDTOKEN`;
    codeTokens.push({ token, raw: match });
    return token;
  });

  // 1. Extract display math $$...$$
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
    const token = `INKFOLIOMATHBLOCK${nonce}N${idx++}ENDTOKEN`;
    mathTokens.push({ token, expr: expr.trim(), display: true });
    return `\n\n${token}\n\n`;
  });

  // 2. Extract inline math $...$ (avoid matching escaped \$ or empty $$)
  working = working.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_match, expr: string) => {
    const token = `INKFOLIOMATHINLINE${nonce}N${idx++}ENDTOKEN`;
    mathTokens.push({ token, expr: expr.trim(), display: false });
    return token;
  });

  // 2b. Obsidian-style ==highlight== syntax
  working = working.replace(/==([^\n=]+?)==/g, '<mark class="inkfolio-mark">$1</mark>');

  // Restore code spans/blocks before Marked parses Markdown
  for (let i = codeTokens.length - 1; i >= 0; i--) {
    const item = codeTokens[i];
    working = working.replaceAll(item.token, () => item.raw);
  }

  let html = marked.parse(working, {
    breaks: true,
    gfm: true,
  }) as string;

  // 2c. Convert Obsidian-style callout blockquotes (<blockquote><p>[!TYPE] Title<br>...) into styled callout divs
  html = html.replace(
    /<blockquote>\s*<p>\[!([a-zA-Z]+)\][+-]?(?:[ \t]*([^\n<]*?))?(?:<br\s*\/?>|\n)?([\s\S]*?)<\/blockquote>/g,
    (_full, rawType: string, customTitle: string | undefined, rest: string) => {
      const lower = rawType.toLowerCase();
      const tone =
        lower === 'tip' || lower === 'hint' || lower === 'success' || lower === 'check' || lower === 'done'
          ? 'tip'
          : lower === 'warning' || lower === 'caution' || lower === 'attention'
            ? 'warning'
            : lower === 'danger' || lower === 'error' || lower === 'bug' || lower === 'failure' || lower === 'fail'
              ? 'danger'
              : lower === 'important' || lower === 'example' || lower === 'question' || lower === 'faq' || lower === 'quote'
                ? 'purple'
                : 'info';
      const defaultLabel = rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase();
      const titleText = customTitle?.trim() ? customTitle.trim() : defaultLabel;
      const cleanedRest = rest.trim().startsWith('</p>') ? rest.trim().slice(4) : `<p>${rest}`;
      return `<div class="inkfolio-callout inkfolio-callout-${tone}"><div class="inkfolio-callout-title">${escapeHtml(titleText)}</div><div class="inkfolio-callout-body">${cleanedRest}</div></div>`;
    }
  );

  // 3. Substitute KaTeX only in text nodes (never inside HTML tag attributes)
  //    and ALWAYS before DOMPurify.sanitize so broken-out markup can never bypass sanitization.
  if (mathTokens.length > 0) {
    const tokenMap = new Map<string, string>();
    for (const item of mathTokens) {
      const rendered = katex.renderToString(item.expr, {
        displayMode: item.display,
        output: mathOutput,
        throwOnError: false,
        strict: false,
      });
      tokenMap.set(item.token, rendered);
    }

    const tokenPattern = new RegExp(`INKFOLIOMATH(?:BLOCK|INLINE)${nonce}N\\d+ENDTOKEN`, 'g');
    // Split on HTML tags so tokens inside tag attributes (e.g. <a title="...">) stay plain text
    const parts = html.split(/(<(?:[^>"']|"[^"]*"|'[^']*')*>)/g);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        // Inside an HTML tag: restore raw math expression escaped as text, never inject HTML
        parts[i] = parts[i].replace(tokenPattern, (tok) => {
          const entry = mathTokens.find((m) => m.token === tok);
          return entry ? escapeHtml(entry.display ? `$$${entry.expr}$$` : `$${entry.expr}$`) : '';
        });
      } else {
        parts[i] = parts[i].replace(tokenPattern, (tok) => tokenMap.get(tok) ?? '');
      }
    }
    html = parts.join('');
  }

  if (typeof DOMPurify?.sanitize === 'function') {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true, mathMl: true, svg: true },
      ADD_TAGS: ['semantics', 'annotation'],
      ADD_ATTR: ['encoding', 'aria-hidden', 'xmlns'],
    });
  }

  // Fail closed in browser runtimes if DOMPurify failed to initialize
  if (typeof window !== 'undefined') {
    return escapeHtml(raw);
  }

  return html;
}
