import { describe, expect, it } from 'vitest';
import { computeAlignmentGuides } from '../alignmentGuides';
import { extractNotebookBookmarks, extractNotebookHeadings } from '../markdownToc';
import { detectSlashTrigger, filterSlashCommands } from '../slashCommands';
import type { Page } from '../../types/note';

describe('slashCommands', () => {
  it('detects / trigger at start of line or after whitespace, ignoring URLs', () => {
    expect(detectSlashTrigger('/', 0, 1)).toEqual({ from: 0, to: 1, query: '' });
    expect(detectSlashTrigger('hello /mer', 10, 20)).toEqual({ from: 16, to: 20, query: 'mer' });
    expect(detectSlashTrigger('https://example.com/path', 0, 24)).toBeNull();
  });

  it('filters commands by trigger and keywords and builds valid snippets', () => {
    const mathHits = filterSlashCommands('math');
    expect(mathHits.some((c) => c.id === 'math')).toBe(true);
    expect(mathHits.some((c) => c.id === 'blockmath')).toBe(true);

    const mermaid = filterSlashCommands('mermaid')[0];
    expect(mermaid?.id).toBe('mermaid');
    const built = mermaid.build();
    expect(built.text).toContain('```mermaid');
    expect(built.cursorOffset).toBeGreaterThan(0);

    const dateCmd = filterSlashCommands('date')[0];
    expect(dateCmd.build().text).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('markdownToc', () => {
  const samplePages: Page[] = [
    {
      id: 'p1',
      width: 794,
      height: 1123,
      template: 'blank',
      lineSpacing: 28,
      bookmarked: true,
      bookmarkTitle: 'Chương 1',
      strokes: [],
      imageBlocks: [],
      textBlocks: [
        {
          id: 'tb1',
          x: 40,
          y: 50,
          width: 400,
          height: 120,
          content: '# **Đại số tuyến tính**\n## Ma trận\n```md\n# Ignored inside fence\n```',
          fontSize: 16,
          color: '#111',
          bgColor: 'transparent',
        },
      ],
    },
    {
      id: 'p2',
      width: 794,
      height: 1123,
      template: 'blank',
      lineSpacing: 28,
      strokes: [],
      imageBlocks: [],
      textBlocks: [
        {
          id: 'tb2',
          x: 40,
          y: 50,
          width: 400,
          height: 100,
          content: '### ==Định thức==',
          fontSize: 16,
          color: '#111',
          bgColor: 'transparent',
        },
      ],
    },
  ];

  it('extracts headings outside code fences and strips inline markdown formatting', () => {
    const headings = extractNotebookHeadings(samplePages);
    expect(headings).toHaveLength(3);
    expect(headings[0]).toMatchObject({ pageId: 'p1', level: 1, text: 'Đại số tuyến tính' });
    expect(headings[1]).toMatchObject({ pageId: 'p1', level: 2, text: 'Ma trận' });
    expect(headings[2]).toMatchObject({ pageId: 'p2', level: 3, text: 'Định thức' });
  });

  it('extracts bookmarked pages', () => {
    const bookmarks = extractNotebookBookmarks(samplePages);
    expect(bookmarks).toEqual([{ pageId: 'p1', pageIndex: 0, title: 'Chương 1' }]);
  });
});

describe('alignmentGuides', () => {
  it('snaps to sibling left edge and page vertical center within threshold', () => {
    const siblings = [{ id: 's1', x: 100, y: 100, width: 200, height: 80 }];
    const res = computeAlignmentGuides(
      { x: 104, y: 240, width: 200, height: 60 },
      siblings,
      800,
      1000,
      6
    );
    expect(res.x).toBe(100);
    expect(res.guides.some((g) => g.orientation === 'vertical' && g.position === 100)).toBe(true);
  });

  it('snaps to page horizontal and vertical centers', () => {
    const res = computeAlignmentGuides(
      { x: 303, y: 472, width: 200, height: 60 },
      [],
      800,
      1000,
      6
    );
    // Center X of 800 is 400 -> x should snap to 300; Center Y of 1000 is 500 -> y should snap to 470
    expect(res.x).toBe(300);
    expect(res.y).toBe(470);
    expect(res.guides).toHaveLength(2);
  });

  it('does not snap when outside threshold', () => {
    const res = computeAlignmentGuides(
      { x: 50, y: 50, width: 100, height: 40 },
      [{ id: 's1', x: 300, y: 300, width: 100, height: 40 }],
      800,
      1000,
      6
    );
    expect(res.x).toBe(50);
    expect(res.y).toBe(50);
    expect(res.guides).toHaveLength(0);
  });
});
