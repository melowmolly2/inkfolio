import { describe, expect, it } from 'vitest';
import type { Notebook } from '../../types/note';
import {
  buildBacklinksIndex,
  buildOutgoingLinks,
  buildWikilinkSuggestions,
  detectWikilinkTrigger,
  extractWikilinks,
  resolveWikilinkTarget,
} from '../wikilinks';
import {
  mergeObsidianMarkdownIntoNotebook,
  parseObsidianMarkdownToPages,
} from '../obsidianMdSync';
import { notebookToObsidianMarkdown } from '../../storage/localSync';
import { renderMarkdownWithMath } from '../markdownMath';

function makeNb(id: string, title: string, pages: Array<{ id: string; content?: string; bookmarkTitle?: string }>): Notebook {
  return {
    id,
    title,
    folderId: null,
    tags: ['math'],
    coverColor: '#2563eb',
    defaultTemplate: 'ruled',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt: 2000,
    pages: pages.map((p) => ({
      id: p.id,
      width: 794,
      height: 1123,
      template: 'ruled',
      lineSpacing: 32,
      ...(p.bookmarkTitle ? { bookmarked: true, bookmarkTitle: p.bookmarkTitle } : {}),
      strokes: [],
      textBlocks: p.content
        ? [
            {
              id: `tb-${p.id}`,
              x: 40,
              y: 40,
              width: 300,
              height: 80,
              content: p.content,
              fontSize: 15,
              color: '#000',
              bgColor: 'transparent',
            },
          ]
        : [],
      imageBlocks: [],
    })),
  };
}

describe('wikilinks & backlinks engine', () => {
  it('extracts wikilinks with page anchors & aliases while ignoring embeds and code blocks', () => {
    const md = [
      'Xem [[Giải tích 2#Trang 2]] và [[Đại số tuyến tính|ĐSTT]].',
      '![[attachments/drawing-p1.svg]]',
      '`[[InsideInlineCode]]`',
      '```md',
      '[[InsideFencedCode]]',
      '```',
    ].join('\n');

    const links = extractWikilinks(md);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      targetNotebook: 'Giải tích 2',
      targetPage: 'Trang 2',
      alias: undefined,
    });
    expect(links[1]).toMatchObject({
      targetNotebook: 'Đại số tuyến tính',
      targetPage: undefined,
      alias: 'ĐSTT',
    });
  });

  it('resolves notebook titles (diacritic-insensitive) and page numbers/bookmarks and builds backlinks', () => {
    const nbCalc = makeNb('nb-calc', 'Giải tích 2', [
      { id: 'c1', content: '# Tích phân bội' },
      { id: 'c2', bookmarkTitle: 'Định lý Stokes', content: 'Liên hệ [[Đại số tuyến tính]]' },
    ]);
    const nbLin = makeNb('nb-lin', 'Đại số tuyến tính', [
      { id: 'l1', content: 'Ứng dụng trong [[Giai tich 2#Trang 2]] và [[Giải tích 2#Stokes]]' },
    ]);

    const resolved1 = resolveWikilinkTarget(
      { targetNotebook: 'Giai tich 2', targetPage: 'Trang 2' },
      [nbCalc, nbLin]
    );
    expect(resolved1?.notebook.id).toBe('nb-calc');
    expect(resolved1?.page.id).toBe('c2');
    expect(resolved1?.pageIndex).toBe(1);

    const resolved2 = resolveWikilinkTarget(
      { targetNotebook: 'Giải tích 2', targetPage: 'Stokes' },
      [nbCalc, nbLin]
    );
    expect(resolved2?.page.id).toBe('c2');

    const backlinksToCalc = buildBacklinksIndex([nbCalc, nbLin], 'nb-calc');
    expect(backlinksToCalc).toHaveLength(2);
    expect(backlinksToCalc[0].sourceNotebookId).toBe('nb-lin');

    const outgoingFromLin = buildOutgoingLinks(nbLin, [nbCalc, nbLin]);
    expect(outgoingFromLin).toHaveLength(2);
    expect(outgoingFromLin.every((o) => o.resolved?.notebook.id === 'nb-calc')).toBe(true);
  });

  it('detects [[ autocomplete triggers and builds notebook & #page suggestions', () => {
    const nbCalc = makeNb('nb-calc', 'Giải tích 2', [
      { id: 'c1', bookmarkTitle: 'Mở đầu' },
      { id: 'c2', bookmarkTitle: 'Định lý Green' },
    ]);
    const line1 = 'Ôn lại [[Giai';
    const trig1 = detectWikilinkTrigger(line1, 0, line1.length);
    expect(trig1).not.toBeNull();
    expect(trig1?.hasHash).toBe(false);
    const sug1 = buildWikilinkSuggestions(trig1!, [nbCalc]);
    expect(sug1[0]?.insertText).toBe('[[Giải tích 2]]');

    const line2 = 'Xem [[Giải tích 2#Green';
    const trig2 = detectWikilinkTrigger(line2, 0, line2.length);
    expect(trig2?.hasHash).toBe(true);
    const sug2 = buildWikilinkSuggestions(trig2!, [nbCalc]);
    expect(sug2).toHaveLength(1);
    expect(sug2[0]?.insertText).toBe('[[Giải tích 2#Định lý Green]]');
  });
});

describe('2-way Obsidian Markdown sync', () => {
  it('round-trips notebookToObsidianMarkdown and merges Obsidian edits while preserving strokes', () => {
    const nb = makeNb('nb-obs-1', 'Vật lý đại cương', [
      { id: 'p1', bookmarkTitle: 'Cơ học', content: 'Định luật Newton: $F = ma$' },
    ]);
    nb.pages[0].strokes.push({
      id: 's-keep',
      tool: 'ballpoint',
      color: '#000',
      size: 2,
      opacity: 1,
      points: [{ x: 10, y: 10, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 }],
      bbox: { minX: 10, minY: 10, maxX: 10, maxY: 10 },
    });

    const exported = notebookToObsidianMarkdown(nb, { lang: 'vi' });
    const parsed = parseObsidianMarkdownToPages(exported);
    expect(parsed.title).toBe('Vật lý đại cương');
    expect(parsed.pages).toHaveLength(1);

    // Unmodified Markdown must report changed: false
    const noop = mergeObsidianMarkdownIntoNotebook(nb, exported, 5000);
    expect(noop.changed).toBe(false);

    // Simulate user editing text & adding a wikilink in Obsidian
    const editedInObsidian = exported.replace(
      'Định luật Newton: $F = ma$',
      'Định luật Newton: $F = ma$\n\nXem thêm [[Giải tích 2#Trang 1]]'
    );
    const merged = mergeObsidianMarkdownIntoNotebook(nb, editedInObsidian, 6000);
    expect(merged.changed).toBe(true);
    expect(merged.notebook.pages[0].textBlocks[0].content).toContain('[[Giải tích 2#Trang 1]]');
    // Handwritten strokes MUST remain intact
    expect(merged.notebook.pages[0].strokes).toHaveLength(1);
    expect(merged.notebook.pages[0].strokes[0].id).toBe('s-keep');
  });

  it('renders [[Notebook#Page|Alias]] as clickable wikilink anchors in Markdown while ignoring embeds and code', () => {
    const html = renderMarkdownWithMath(
      'Xem [[Giải tích 2#Trang 2|GT2]] và ![[attachments/a.svg]] và `[[CodeOnly]]`'
    );
    expect(html).toContain('class="inkfolio-wikilink"');
    expect(html).toContain('data-wikilink="Giải tích 2#Trang 2"');
    expect(html).toContain('>GT2</a>');
    expect(html).not.toContain('data-wikilink="attachments/a.svg"');
    expect(html).not.toContain('data-wikilink="CodeOnly"');
  });
});
