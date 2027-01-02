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

  it('hides bold delimiters wrapping inline code and nested italic (e.g. **`OPEN`:**)', () => {
    const doc = '- **`OPEN`:** Thiết lập kết nối TCP và **chữ *nghiêng* lồng nhau**';
    const atStart = inspectLivePreviewRanges(doc, 0, 0);
    const boldDelims = atStart.hiddenInlineDelimiters.filter((d) => d.kind === 'bold');
    const codeDelims = atStart.hiddenInlineDelimiters.filter((d) => d.kind === 'code');
    const italicDelims = atStart.hiddenInlineDelimiters.filter((d) => d.kind === 'italic');
    expect(boldDelims).toHaveLength(4); // 2 bold spans => 4 delimiters
    expect(codeDelims).toHaveLength(2); // `OPEN` => 2 backticks
    expect(italicDelims).toHaveLength(2); // *nghiêng* => 2 asterisks

    // Asterisks inside inline code must NOT be parsed as italic
    const codeWithStars = 'Code `a * b * c` end';
    const res = inspectLivePreviewRanges(codeWithStars, 0, 0);
    expect(res.hiddenInlineDelimiters.filter((d) => d.kind === 'italic')).toHaveLength(0);
    expect(res.hiddenInlineDelimiters.filter((d) => d.kind === 'code')).toHaveLength(2);
  });

  it('keeps GFM tables rendered as Obsidian-style widgets even when cursor touches or ends at the table, revealing raw Markdown only in rawTable mode', () => {
    const doc = [
      'Intro text',
      '',
      '| Loại Router | Vai trò |',
      '| :--- | :--- |',
      '| **Internal Router** | Nằm trong Local Area |',
      '| **ABR** | Nằm ở biên Area 0 |',
    ].join('\n');

    const atStart = inspectLivePreviewRanges(doc, 0, 0);
    expect(atStart.tableBlocks).toHaveLength(1);
    const tbl = atStart.tableBlocks[0];
    expect(doc.slice(tbl.from, tbl.to)).toContain('| Loại Router | Vai trò |');
    expect(doc.slice(tbl.from, tbl.to)).toContain('| **ABR** | Nằm ở biên Area 0 |');

    // Cursor inside or at the very end of the table -> stays rendered as TableWidget (Obsidian-style)
    const insideTablePos = doc.indexOf('Internal Router');
    expect(inspectLivePreviewRanges(doc, insideTablePos, insideTablePos).tableBlocks).toHaveLength(1);
    expect(inspectLivePreviewRanges(doc, doc.length, doc.length).tableBlocks).toHaveLength(1);

    // Explicit rawTable mode (</>) with cursor touching table -> raw Markdown shown
    expect(
      inspectLivePreviewRanges(doc, insideTablePos, insideTablePos, { rawTable: true }).tableBlocks
    ).toHaveLength(0);
    // Moving cursor outside table even with rawTable flag -> visual table returns
    expect(inspectLivePreviewRanges(doc, 0, 0, { rawTable: true }).tableBlocks).toHaveLength(1);
  });

  it('supports underscore __bold__ and _italic_ without mangling snake_case identifiers', () => {
    const doc = '__bold__ and _italic_ and ___both___ but keep snake_case_var intact';
    const atEnd = inspectLivePreviewRanges(doc, doc.length, doc.length);
    const bold = atEnd.hiddenInlineDelimiters.filter((d) => d.kind === 'bold');
    const italic = atEnd.hiddenInlineDelimiters.filter((d) => d.kind === 'italic');
    const both = atEnd.hiddenInlineDelimiters.filter((d) => d.kind === 'bold-italic');
    expect(bold).toHaveLength(2);
    expect(italic).toHaveLength(2);
    expect(both).toHaveLength(2);
  });

  it('hides non-mermaid code block fences when cursor is outside and supports double-backtick inline code', () => {
    const doc = 'Inline ``a `b` c`` here\n\n```python\nprint("hi")\n```\n\nEnd';
    const atEnd = inspectLivePreviewRanges(doc, doc.length, doc.length);
    expect(atEnd.hiddenCodeFences).toHaveLength(1);
    expect(atEnd.hiddenCodeFences[0].lang).toBe('python');
    const codeDelims = atEnd.hiddenInlineDelimiters.filter((d) => d.kind === 'code');
    expect(codeDelims).toHaveLength(2);
    expect(codeDelims[0].to - codeDelims[0].from).toBe(2);
  });

  it('detects Obsidian callouts in Live Preview & View Mode and keeps ![alt](url) separate from links', () => {
    const doc = '> [!WARNING] Lưu ý BGP\n> Cần mở cổng 179\n\n![Sơ đồ](https://example.com/bgp.png) và [Tài liệu](https://example.com)';
    const atStart = inspectLivePreviewRanges(doc, 0, 0);
    expect(atStart.calloutBlocks).toHaveLength(1);
    expect(atStart.calloutBlocks[0].type).toBe('warning');
    expect(atStart.imageWidgets).toHaveLength(1);
    expect(atStart.imageWidgets[0].alt).toBe('Sơ đồ');
    // Only the real link [Tài liệu](...) should have link delimiters, not ![Sơ đồ](...)
    expect(atStart.hiddenInlineDelimiters.filter((d) => d.kind === 'link')).toHaveLength(2);

    const viewHtml = renderMarkdownWithMath('> [!TIP] Mẹo nhanh\n> Dùng `show ip bgp`');
    expect(viewHtml).toContain('inkfolio-callout-tip');
    expect(viewHtml).toContain('Mẹo nhanh');
  });
});
