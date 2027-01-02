import { describe, expect, it } from 'vitest';
import { buildHyperlinkedPlannerPages } from '../hyperlinkedPlanner';
import { extractWikilinks } from '../wikilinks';

describe('hyperlinkedPlanner', () => {
  it('builds a 13-page annual planner with bookmarks and valid wikilinks between overview and months', () => {
    const pages = buildHyperlinkedPlannerPages('2027 Planner', 2027, 'a4', 'en');
    expect(pages).toHaveLength(13);
    expect(pages[0].bookmarked).toBe(true);
    expect(pages[1].bookmarked).toBe(true);
    expect(pages[12].bookmarked).toBe(true);

    // Overview page must link to all 12 month pages (#2 .. #13)
    const overviewLinks = extractWikilinks(pages[0].textBlocks[0].content);
    expect(overviewLinks).toHaveLength(12);
    expect(overviewLinks[0]).toMatchObject({
      targetNotebook: '2027 Planner',
      targetPage: '2',
      alias: 'Jan',
    });
    expect(overviewLinks[11]).toMatchObject({
      targetNotebook: '2027 Planner',
      targetPage: '13',
      alias: 'Dec',
    });

    // Middle month (June = index 6, pageNumber 7) has Overview + May + July links
    const juneLinks = extractWikilinks(pages[6].textBlocks[0].content);
    expect(juneLinks.map((l) => l.targetPage)).toEqual(['1', '6', '8']);
  });

  it('localizes headings and bookmarks for Vietnamese', () => {
    const pages = buildHyperlinkedPlannerPages('Kế hoạch 2027', 2027, 'a4', 'vi');
    expect(pages[0].bookmarked).toBe(true);
    expect(pages[0].textBlocks[0].content).toContain('# Tổng quan năm 2027');
    expect(pages[1].textBlocks[0].content).toContain('← Tổng quan');
  });
});
