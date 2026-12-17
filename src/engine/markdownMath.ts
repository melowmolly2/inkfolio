import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';

/**
 * Renders Markdown containing $$...$$ display math and $...$ inline math.
 * Extracts math expressions into placeholders before Marked parses Markdown
 * so underscores, asterisks, and LaTeX backslashes are never mangled.
 */
export function renderMarkdownWithMath(raw: string): string {
  if (!raw) return '';

  const mathTokens: { token: string; expr: string; display: boolean }[] = [];
  let idx = 0;

  // 1. Extract display math $$...$$
  let working = raw.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
    const token = `INKFOLIOMATHBLOCK${idx++}ENDTOKEN`;
    mathTokens.push({ token, expr: expr.trim(), display: true });
    return `\n\n${token}\n\n`;
  });

  // 2. Extract inline math $...$ (avoid matching escaped \$ or empty $$)
  working = working.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_match, expr: string) => {
    const token = `INKFOLIOMATHINLINE${idx++}ENDTOKEN`;
    mathTokens.push({ token, expr: expr.trim(), display: false });
    return token;
  });

  const parsedHtml = marked.parse(working, {
    breaks: true,
    gfm: true,
  }) as string;

  let sanitized =
    typeof DOMPurify?.sanitize === 'function' ? DOMPurify.sanitize(parsedHtml) : parsedHtml;

  for (const item of mathTokens) {
    const rendered = katex.renderToString(item.expr, {
      displayMode: item.display,
      throwOnError: false,
      strict: false,
    });
    sanitized = sanitized.replaceAll(item.token, () => rendered);
  }

  return sanitized;
}
