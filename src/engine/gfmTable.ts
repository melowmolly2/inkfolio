export type TableAlignment = 'left' | 'center' | 'right' | 'none';

export interface ParsedGfmTable {
  headers: string[];
  alignments: TableAlignment[];
  rows: string[][];
}

/**
 * Splits a single GFM table row into trimmed cell strings, respecting escaped pipes (`\|`)
 * and pipes inside inline code spans (`` `a|b` ``).
 */
export function splitGfmTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let codeTicks = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && !inCode && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '\\|';
      i++;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < trimmed.length && trimmed[i + run] === '`') run++;
      if (!inCode) {
        inCode = true;
        codeTicks = run;
      } else if (run === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      current += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignmentCell(cell: string): TableAlignment {
  const t = cell.trim();
  const left = t.startsWith(':');
  const right = t.endsWith(':');
  if (left && right) return 'center';
  if (left) return 'left';
  if (right) return 'right';
  return 'none';
}

function formatAlignmentCell(align: TableAlignment): string {
  switch (align) {
    case 'left':
      return ':---';
    case 'center':
      return ':---:';
    case 'right':
      return '---:';
    default:
      return '---';
  }
}

export function parseGfmTable(raw: string): ParsedGfmTable | null {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) return null;

  const rawHeaders = splitGfmTableRow(lines[0]);
  const rawAligns = splitGfmTableRow(lines[1]);
  const rawRows = lines.slice(2).map(splitGfmTableRow);

  const colCount = Math.max(
    1,
    rawHeaders.length,
    rawAligns.length,
    ...rawRows.map((r) => r.length)
  );

  const pad = (arr: string[]) => {
    const out = arr.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  const alignments: TableAlignment[] = [];
  for (let c = 0; c < colCount; c++) {
    alignments.push(c < rawAligns.length ? parseAlignmentCell(rawAligns[c]) : 'none');
  }

  return {
    headers: pad(rawHeaders),
    alignments,
    rows: rawRows.map(pad),
  };
}

/**
 * Escapes unescaped pipe characters (`|`) outside inline code spans so editing a cell
 * with `|` never splits a GFM table into extra columns.
 */
function escapePipesOutsideCode(value: string): string {
  let out = '';
  let inCode = false;
  let codeTicks = 0;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\' && !inCode && i + 1 < value.length && value[i + 1] === '|') {
      out += '\\|';
      i++;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (i + run < value.length && value[i + run] === '`') run++;
      if (!inCode) {
        inCode = true;
        codeTicks = run;
      } else if (run === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      out += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && !inCode) {
      out += '\\|';
      continue;
    }
    out += ch;
  }
  return out;
}

function sanitizeCellForMarkdown(value: string): string {
  return escapePipesOutsideCode(value.replace(/\r\n?/g, '\n').replace(/\n/g, '<br>')).trim();
}

export function serializeGfmTable(table: ParsedGfmTable): string {
  const colCount = Math.max(1, table.headers.length);
  const headers = table.headers.slice(0, colCount).map(sanitizeCellForMarkdown);
  while (headers.length < colCount) headers.push('');

  const aligns: TableAlignment[] = [];
  for (let c = 0; c < colCount; c++) {
    aligns.push(table.alignments[c] ?? 'none');
  }

  const lines: string[] = [
    `| ${headers.join(' | ')} |`,
    `| ${aligns.map(formatAlignmentCell).join(' | ')} |`,
  ];

  for (const row of table.rows) {
    const cells = row.slice(0, colCount).map(sanitizeCellForMarkdown);
    while (cells.length < colCount) cells.push('');
    lines.push(`| ${cells.join(' | ')} |`);
  }

  return lines.join('\n');
}

/**
 * Updates a cell value. Use `rowIdx = -1` for header cells, `0..n-1` for body rows.
 */
export function updateTableCell(
  table: ParsedGfmTable,
  rowIdx: number,
  colIdx: number,
  value: string
): ParsedGfmTable {
  if (colIdx < 0 || colIdx >= table.headers.length) return table;
  if (rowIdx === -1) {
    const headers = [...table.headers];
    headers[colIdx] = value;
    return { ...table, headers };
  }
  if (rowIdx < 0 || rowIdx >= table.rows.length) return table;
  const rows = table.rows.map((r, idx) =>
    idx === rowIdx ? r.map((cell, c) => (c === colIdx ? value : cell)) : r
  );
  return { ...table, rows };
}

export function addTableRow(table: ParsedGfmTable, atIndex?: number): ParsedGfmTable {
  const emptyRow = Array.from({ length: table.headers.length }, () => '');
  const rows = [...table.rows];
  const idx =
    atIndex === undefined ? rows.length : Math.max(0, Math.min(rows.length, atIndex));
  rows.splice(idx, 0, emptyRow);
  return { ...table, rows };
}

export function deleteTableRow(table: ParsedGfmTable, rowIdx: number): ParsedGfmTable {
  if (table.rows.length === 0 || rowIdx < 0 || rowIdx >= table.rows.length) return table;
  const rows = table.rows.filter((_, idx) => idx !== rowIdx);
  return { ...table, rows };
}

export function addTableColumn(
  table: ParsedGfmTable,
  atIndex?: number,
  headerLabel = ''
): ParsedGfmTable {
  const idx =
    atIndex === undefined
      ? table.headers.length
      : Math.max(0, Math.min(table.headers.length, atIndex));
  const headers = [...table.headers];
  headers.splice(idx, 0, headerLabel);
  const alignments = [...table.alignments];
  alignments.splice(idx, 0, 'none');
  const rows = table.rows.map((r) => {
    const next = [...r];
    next.splice(idx, 0, '');
    return next;
  });
  return { headers, alignments, rows };
}

export function deleteTableColumn(table: ParsedGfmTable, colIdx: number): ParsedGfmTable {
  if (table.headers.length <= 1 || colIdx < 0 || colIdx >= table.headers.length) return table;
  const headers = table.headers.filter((_, c) => c !== colIdx);
  const alignments = table.alignments.filter((_, c) => c !== colIdx);
  const rows = table.rows.map((r) => r.filter((_, c) => c !== colIdx));
  return { headers, alignments, rows };
}
