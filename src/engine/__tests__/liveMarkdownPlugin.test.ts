import { describe, expect, it } from 'vitest';
import { inspectLivePreviewRanges } from '../liveMarkdownPlugin';
import { renderMarkdownWithMath } from '../markdownMath';

describe('Obsidian-style Live Preview parser', () => {
  it('hides heading # prefix as soon as cursor moves past "# "', () => {
    const doc = '# Tiêu đề lớn';
    // Cursor at end of heading text -> "# " should be hidden
    const atEnd = inspectLivePreviewRanges(doc, doc.length, doc.length);
    expect(atEnd.hiddenHeadingPrefixes).toEqual([{ from: 0, to: 2, level: 1 }]);

    // Cursor inside "# " prefix -> prefix stays visible for editing
    const inPrefix = inspectLivePreviewRanges(doc, 0, 0);
    expect(inPrefix.hiddenHeadingPrefixes).toHaveLength(0);
  });

  it('hides inline delimiters (**bold**, *italic*, ~~strike~~, ==mark==, `code`) when cursor is outside', () => {
    const doc = '**bold** and *italic* and ==mark== and `code` and ~~old~~ ';
    const atEnd = inspectLivePreviewRanges(doc, doc.length, doc.length);
    const kinds = atEnd.hiddenInlineDelimiters.map((d) => d.kind);
    expect(kinds).toContain('bold');
    expect(kinds).toContain('italic');
    expect(kinds).toContain('highlight');
    expect(kinds).toContain('code');
    expect(kinds).toContain('strike');

    // Cursor inside **bold** -> bold delimiters revealed while others remain hidden
    const inBold = inspectLivePreviewRanges(doc, 3, 3);
    expect(inBold.hiddenInlineDelimiters.some((d) => d.kind === 'bold')).toBe(false);
    expect(inBold.hiddenInlineDelimiters.some((d) => d.kind === 'italic')).toBe(true);
  });

  it('detects inline math, block math, and mermaid blocks when cursor is outside', () => {
    const doc = 'Formula $x^2$ ok\n\n$$\n\\int_0^1 x dx\n$$\n\n```mermaid\ngraph TD\n  A-->B\n```';
    const atStart = inspectLivePreviewRanges(doc, 0, 0);
    expect(atStart.mathWidgets).toHaveLength(2);
    expect(atStart.mathWidgets.some((w) => !w.display)).toBe(true);
    expect(atStart.mathWidgets.some((w) => w.display)).toBe(true);
    expect(atStart.mermaidBlocks).toHaveLength(1);
  });

  it('renders ==highlight== as <mark> in view mode', () => {
    const html = renderMarkdownWithMath('Note: ==important==');
    expect(html).toContain('<mark class="inkfolio-mark">important</mark>');
  });
});
