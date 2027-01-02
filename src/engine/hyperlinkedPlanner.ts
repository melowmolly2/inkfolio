import type { Page, PageSize } from '../types/note';
import { PAGE_DIMENSIONS } from '../types/note';

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTHS_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTHS_VI = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
];

/**
 * Generates a 13-page Hyperlinked Annual Planner (1 Year Overview + 12 Monthly pages)
 * connected with native [[NotebookTitle#Page|Label]] wikilinks and page bookmarks
 * (which also export directly into PDF Outlines/Bookmarks).
 */
export function buildHyperlinkedPlannerPages(
  notebookTitle: string,
  year: number,
  pageSize: PageSize,
  lang: string
): Page[] {
  const dim = PAGE_DIMENSIONS[pageSize];
  const isVi = lang === 'vi';
  const safeTitle = notebookTitle.trim() || (isVi ? `Kế hoạch ${year}` : `${year} Planner`);
  const months = isVi ? MONTHS_VI : MONTHS_EN;
  const shortMonths = isVi ? MONTHS_VI.map((_, i) => `T${i + 1}`) : MONTHS_SHORT_EN;

  const pages: Page[] = [];

  // Page 1: Year Overview with 12 clickable month wikilinks
  const row1 = shortMonths
    .slice(0, 4)
    .map((label, idx) => `[[${safeTitle}#${idx + 2}|${label}]]`)
    .join('  ·  ');
  const row2 = shortMonths
    .slice(4, 8)
    .map((label, idx) => `[[${safeTitle}#${idx + 6}|${label}]]`)
    .join('  ·  ');
  const row3 = shortMonths
    .slice(8, 12)
    .map((label, idx) => `[[${safeTitle}#${idx + 10}|${label}]]`)
    .join('  ·  ');

  const overviewMd = isVi
    ? `# Tổng quan năm ${year}\n\n${row1}\n\n${row2}\n\n${row3}\n\n### Mục tiêu trọng tâm\n- [ ] Mục tiêu 1\n- [ ] Mục tiêu 2\n- [ ] Mục tiêu 3`
    : `# ${year} Year Overview\n\n${row1}\n\n${row2}\n\n${row3}\n\n### Annual Goals\n- [ ] Goal 1\n- [ ] Goal 2\n- [ ] Goal 3`;

  pages.push({
    id: `page-${crypto.randomUUID()}`,
    width: dim.width,
    height: dim.height,
    template: 'dot',
    lineSpacing: 28,
    bookmarked: true,
    strokes: [],
    textBlocks: [
      {
        id: `tb-${crypto.randomUUID()}`,
        x: 48,
        y: 44,
        width: Math.max(360, dim.width - 96),
        height: 300,
        content: overviewMd,
        fontSize: 15,
        color: '#18181b',
        bgColor: 'transparent',
      },
    ],
    imageBlocks: [],
  });

  // Pages 2..13: 12 Monthly Planner pages with top wikilink navigation bar
  for (let m = 0; m < 12; m++) {
    const pageNum = m + 2;
    const monthLabel = `${months[m]} ${year}`;
    const navParts = [
      `[[${safeTitle}#1|${isVi ? '← Tổng quan' : '← Overview'}]]`,
    ];
    if (m > 0) {
      navParts.push(`[[${safeTitle}#${pageNum - 1}|← ${shortMonths[m - 1]}]]`);
    }
    if (m < 11) {
      navParts.push(`[[${safeTitle}#${pageNum + 1}|${shortMonths[m + 1]} →]]`);
    }

    const monthMd = isVi
      ? `${navParts.join('  ·  ')}\n\n## ${monthLabel}\n- [ ] Ưu tiên 1\n- [ ] Ưu tiên 2\n- [ ] Ưu tiên 3`
      : `${navParts.join('  ·  ')}\n\n## ${monthLabel}\n- [ ] Top Priority 1\n- [ ] Top Priority 2\n- [ ] Top Priority 3`;

    pages.push({
      id: `page-${crypto.randomUUID()}`,
      width: dim.width,
      height: dim.height,
      template: 'weekly',
      lineSpacing: 28,
      bookmarked: true,
      strokes: [],
      textBlocks: [
        {
          id: `tb-${crypto.randomUUID()}`,
          x: 44,
          y: 36,
          width: Math.max(360, dim.width - 88),
          height: 175,
          content: monthMd,
          fontSize: 14,
          color: '#18181b',
          bgColor: 'transparent',
        },
      ],
      imageBlocks: [],
    });
  }

  return pages;
}
