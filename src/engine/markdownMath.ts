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

function resolveCalloutTone(rawType: string): string {
  const lower = rawType.toLowerCase();
  if (lower === 'tip' || lower === 'hint' || lower === 'success' || lower === 'check' || lower === 'done') {
    return 'tip';
  }
  if (lower === 'warning' || lower === 'caution' || lower === 'attention') {
    return 'warning';
  }
  if (lower === 'danger' || lower === 'error' || lower === 'bug' || lower === 'failure' || lower === 'fail') {
    return 'danger';
  }
  if (lower === 'important' || lower === 'example' || lower === 'question' || lower === 'faq' || lower === 'quote') {
    return 'purple';
  }
  return 'info';
}

/**
 * Converts Obsidian-style callout blockquotes using balanced <blockquote> matching
 * so custom titles and nested blockquotes are preserved accurately.
 */
function transformCalloutBlockquotes(html: string): string {
  const openTag = '<blockquote>';
  const closeTag = '</blockquote>';
  const calloutHeaderRe =
    /^\s*<p>\[!([a-zA-Z]+)\][+-]?(?:[ \t]+([^\n<]+))?(?:(<br\s*\/?>|\n)|(?=<\/p>))([\s\S]*)$/;

  let cursor = 0;
  let out = '';

  while (cursor < html.length) {
    const start = html.indexOf(openTag, cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }

    // Find matching closing </blockquote> respecting nested blockquotes
    let depth = 1;
    let scan = start + openTag.length;
    let end = -1;
    while (scan < html.length && depth > 0) {
      const nextOpen = html.indexOf(openTag, scan);
      const nextClose = html.indexOf(closeTag, scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        scan = nextOpen + openTag.length;
      } else {
        depth--;
        if (depth === 0) {
          end = nextClose;
          break;
        }
        scan = nextClose + closeTag.length;
      }
    }

    if (end === -1) {
      out += html.slice(cursor);
      break;
    }

    const inner = html.slice(start + openTag.length, end);
    const match = calloutHeaderRe.exec(inner);
    if (!match) {
      // Not a callout — emit opening tag and continue scanning inside (so nested callouts still transform)
      out += html.slice(cursor, start + openTag.length);
      cursor = start + openTag.length;
      continue;
    }

    out += html.slice(cursor, start);
    const [, rawType, rawCustomTitle, _sep, rest] = match;
    const tone = resolveCalloutTone(rawType);
    const defaultLabel = rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase();
    const titleText = rawCustomTitle?.trim() ? rawCustomTitle.trim() : defaultLabel;
    const trimmedRest = rest.trim();
    const bodyHtml = trimmedRest.startsWith('</p>')
      ? trimmedRest.slice(4).trim()
      : trimmedRest
        ? `<p>${rest}`
        : '';
    // Recursively transform any nested callout blockquotes in body
    const transformedBody = bodyHtml ? transformCalloutBlockquotes(bodyHtml) : '';

    out += `<div class="inkfolio-callout inkfolio-callout-${tone}"><div class="inkfolio-callout-title">${escapeHtml(titleText)}</div><div class="inkfolio-callout-body">${transformedBody}</div></div>`;
    cursor = end + closeTag.length;
  }

  return out;
}

function hardenAnchorRels(html: string): string {
  return html.replace(/<a\b([^>]*)>/gi, (_full, attrs: string) => {
    const withoutRel = attrs.replace(/\s+rel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<a${withoutRel} rel="noopener noreferrer">`;
  });
}

const FORBIDDEN_MARKDOWN_TAGS = [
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
];

function sanitizeHtmlWithoutDom(html: string): string {
  let out = html;
  for (const tag of FORBIDDEN_MARKDOWN_TAGS) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    const singleRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    out = out.replace(pairedRe, '').replace(singleRe, '');
  }
  // Strip inline event handlers (on*="...", on*='...', on*=...) and dangerous URI schemes
  out = out.replace(
    /(<[^>]*?)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    '$1'
  );
  out = out.replace(
    /(\s+(?:href|src|xlink:href|action|formaction)\s*=\s*["']?\s*)(?:javascript|vbscript|data:text\/html):[^"'\s>]*/gi,
    '$1#'
  );
  return hardenAnchorRels(out);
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

  // 2b2. Obsidian-style [[Notebook#Page|Alias]] wikilinks (skipping ![[embeds]])
  working = working.replace(
    /(?<!!)\[\[([^[\]\n|]+?)(?:\|([^[\]\n]+?))?\]\]/g,
    (_m, rawTarget: string, rawAlias?: string) => {
      const target = rawTarget.trim();
      if (!target) return _m;
      const display = (rawAlias?.trim() || target).trim();
      return `<a href="#wikilink" class="inkfolio-wikilink" data-wikilink="${escapeHtml(target)}">${escapeHtml(display)}</a>`;
    }
  );

  // Restore code spans/blocks before Marked parses Markdown
  for (let i = codeTokens.length - 1; i >= 0; i--) {
    const item = codeTokens[i];
    working = working.replaceAll(item.token, () => item.raw);
  }

  let html = marked.parse(working, {
    breaks: true,
    gfm: true,
  }) as string;

  // 2c. Convert Obsidian-style callout blockquotes into styled callout divs (preserving custom titles & nested quotes)
  html = transformCalloutBlockquotes(html);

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
    const sanitized = DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true, mathMl: true, svg: true },
      ADD_TAGS: ['semantics', 'annotation'],
      ADD_ATTR: ['encoding', 'aria-hidden', 'xmlns', 'data-wikilink'],
      FORBID_TAGS: FORBIDDEN_MARKDOWN_TAGS,
    });
    return hardenAnchorRels(sanitized);
  }

  // Fail closed in browser runtimes if DOMPurify failed to initialize
  if (typeof window !== 'undefined') {
    return escapeHtml(raw);
  }

  // Non-DOM runtimes (Node/Worker): never return raw unstripped HTML
  return sanitizeHtmlWithoutDom(html);
}
