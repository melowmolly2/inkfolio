export interface SlashCommandItem {
  id: string;
  trigger: string;
  labelVi: string;
  labelEn: string;
  hintVi: string;
  hintEn: string;
  keywords: string[];
  /** Returns snippet text and cursor offset relative to snippet start. */
  build: () => { text: string; cursorOffset: number };
}

function formatTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'h1',
    trigger: 'h1',
    labelVi: 'Tiêu đề 1',
    labelEn: 'Heading 1',
    hintVi: '# Tiêu đề lớn',
    hintEn: '# Large heading',
    keywords: ['heading', 'title', 'tieu de', 'h1'],
    build: () => ({ text: '# ', cursorOffset: 2 }),
  },
  {
    id: 'h2',
    trigger: 'h2',
    labelVi: 'Tiêu đề 2',
    labelEn: 'Heading 2',
    hintVi: '## Tiêu đề mục',
    hintEn: '## Section heading',
    keywords: ['heading', 'section', 'tieu de', 'h2'],
    build: () => ({ text: '## ', cursorOffset: 3 }),
  },
  {
    id: 'h3',
    trigger: 'h3',
    labelVi: 'Tiêu đề 3',
    labelEn: 'Heading 3',
    hintVi: '### Tiêu đề phụ',
    hintEn: '### Subheading',
    keywords: ['heading', 'sub', 'tieu de', 'h3'],
    build: () => ({ text: '### ', cursorOffset: 4 }),
  },
  {
    id: 'math',
    trigger: 'math',
    labelVi: 'Công thức nội dòng',
    labelEn: 'Inline Math (LaTeX)',
    hintVi: '$x^2 + y^2 = r^2$',
    hintEn: '$x^2 + y^2 = r^2$',
    keywords: ['latex', 'formula', 'toan', 'cong thuc', 'math'],
    build: () => ({ text: '$$', cursorOffset: 1 }),
  },
  {
    id: 'blockmath',
    trigger: 'blockmath',
    labelVi: 'Khối công thức',
    labelEn: 'Math Block (LaTeX)',
    hintVi: '$$\\int_a^b f(x)\\,dx$$',
    hintEn: '$$\\int_a^b f(x)\\,dx$$',
    keywords: ['latex', 'equation', 'block', 'toan', 'cong thuc', 'blockmath'],
    build: () => ({ text: '$$\n\n$$', cursorOffset: 3 }),
  },
  {
    id: 'mermaid',
    trigger: 'mermaid',
    labelVi: 'Sơ đồ Mermaid',
    labelEn: 'Mermaid Diagram',
    hintVi: 'Flowchart / biểu đồ',
    hintEn: 'Flowchart / diagram',
    keywords: ['diagram', 'chart', 'graph', 'flowchart', 'so do', 'mermaid'],
    build: () => {
      const text = '```mermaid\ngraph TD\n  A[Start] --> B[End]\n```';
      return { text, cursorOffset: '```mermaid\ngraph TD\n  '.length };
    },
  },
  {
    id: 'todo',
    trigger: 'todo',
    labelVi: 'Danh sách công việc',
    labelEn: 'Checklist / To-do',
    hintVi: '- [ ] Việc cần làm',
    hintEn: '- [ ] Task item',
    keywords: ['checkbox', 'task', 'checklist', 'viec', 'todo'],
    build: () => ({ text: '- [ ] ', cursorOffset: 6 }),
  },
  {
    id: 'table',
    trigger: 'table',
    labelVi: 'Bảng Markdown',
    labelEn: 'Markdown Table',
    hintVi: 'Bảng 2 cột cơ bản',
    hintEn: '2-column table',
    keywords: ['bang', 'grid', 'columns', 'table'],
    build: () => {
      const text = '| Cột 1 | Cột 2 |\n| --- | --- |\n|  |  |';
      return { text, cursorOffset: 2 };
    },
  },
  {
    id: 'callout',
    trigger: 'callout',
    labelVi: 'Trích dẫn / Ghi chú nổi bật',
    labelEn: 'Quote / Callout',
    hintVi: '> Ghi chú quan trọng',
    hintEn: '> Important note',
    keywords: ['quote', 'note', 'ghi chu', 'callout'],
    build: () => ({ text: '> ', cursorOffset: 2 }),
  },
  {
    id: 'code',
    trigger: 'code',
    labelVi: 'Khối mã nguồn',
    labelEn: 'Code Block',
    hintVi: '```code```',
    hintEn: '```code```',
    keywords: ['snippet', 'program', 'ma nguon', 'code'],
    build: () => ({ text: '```\n\n```', cursorOffset: 4 }),
  },
  {
    id: 'date',
    trigger: 'date',
    labelVi: 'Ngày hôm nay',
    labelEn: 'Today Date',
    hintVi: 'Chèn YYYY-MM-DD',
    hintEn: 'Insert YYYY-MM-DD',
    keywords: ['today', 'ngay', 'time', 'date'],
    build: () => {
      const d = formatTodayIso();
      return { text: d, cursorOffset: d.length };
    },
  },
  {
    id: 'hr',
    trigger: 'hr',
    labelVi: 'Đường phân cách',
    labelEn: 'Divider Line',
    hintVi: '---',
    hintEn: '---',
    keywords: ['divider', 'line', 'separator', 'phan cach', 'hr'],
    build: () => ({ text: '---\n', cursorOffset: 4 }),
  },
];

export interface SlashTriggerMatch {
  from: number;
  to: number;
  query: string;
}

/**
 * Detects an active `/query` token right before `cursorPos` on the current line.
 * Only triggers when `/` is at the beginning of a line or preceded by whitespace.
 */
export function detectSlashTrigger(lineText: string, lineFrom: number, cursorPos: number): SlashTriggerMatch | null {
  const offset = cursorPos - lineFrom;
  if (offset < 1 || offset > lineText.length) return null;
  const before = lineText.slice(0, offset);
  const match = /(?:^|\s)\/([a-zA-Z0-9_-]{0,16})$/.exec(before);
  if (!match) return null;
  const query = match[1];
  const slashIndex = offset - query.length - 1;
  return {
    from: lineFrom + slashIndex,
    to: cursorPos,
    query,
  };
}

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter(
    (item) =>
      item.trigger.includes(q) ||
      item.labelEn.toLowerCase().includes(q) ||
      item.labelVi.toLowerCase().includes(q) ||
      item.keywords.some((k) => k.includes(q))
  );
}
