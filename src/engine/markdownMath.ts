import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';

/**
 * Renders Markdown containing $$...$$ display math and $...$ inline math.
 * Extracts math expressions into placeholders before Marked parses Markdown
 * so underscores, asterisks, and LaTeX backslashes are never mangled.
 */
export function renderMarkdownWithMath(
  raw: string,
  mathOutput: 'htmlAndMathml' | 'mathml' = 'htmlAndMathml'
): string {
  if (!raw) return '';

  const codeTokens: { token: string; raw: string }[] = [];
  const mathTokens: { token: string; expr: string; display: boolean }[] = [];
  let idx = 0;

  // 0. Protect fenced code blocks and inline code spans so $ inside code is never parsed as math
  let working = raw.replace(/(^|\n)(```|~~~)[\s\S]*?\n\2[ \t]*(?=\n|$)/g, (match) => {
    const token = `INKFOLIOCODEBLOCK${idx++}ENDTOKEN`;
    codeTokens.push({ token, raw: match });
    return token;
  });

  working = working.replace(/(`+)([^\n`]+?)\1/g, (match) => {
    const token = `INKFOLIOCODEINLINE${idx++}ENDTOKEN`;
    codeTokens.push({ token, raw: match });
    return token;
  });

  // 1. Extract display math $$...$$
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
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

  // Restore code spans/blocks before Marked parses Markdown
  for (let i = codeTokens.length - 1; i >= 0; i--) {
    const item = codeTokens[i];
    working = working.replaceAll(item.token, () => item.raw);
  }

  const parsedHtml = marked.parse(working, {
    breaks: true,
    gfm: true,
  }) as string;

  let sanitized =
    typeof DOMPurify?.sanitize === 'function' ? DOMPurify.sanitize(parsedHtml) : parsedHtml;

  for (const item of mathTokens) {
    const rendered = katex.renderToString(item.expr, {
      displayMode: item.display,
      output: mathOutput,
      throwOnError: false,
      strict: false,
    });
    sanitized = sanitized.replaceAll(item.token, () => rendered);
  }

  return sanitized;
}
