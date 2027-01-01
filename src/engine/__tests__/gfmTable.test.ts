import { describe, expect, it } from 'vitest';
import {
  addTableColumn,
  addTableRow,
  deleteTableColumn,
  deleteTableRow,
  parseGfmTable,
  serializeGfmTable,
  splitGfmTableRow,
  updateTableCell,
} from '../gfmTable';

describe('gfmTable parser & editor helpers', () => {
  it('splits cells while preserving escaped pipes and pipes inside inline code', () => {
    const cells = splitGfmTableRow('| `a | b` | foo \\| bar | **bold** |');
    expect(cells).toEqual(['`a | b`', 'foo \\| bar', '**bold**']);
  });

  it('parses and round-trips alignments, headers, and rows cleanly', () => {
    const raw = [
      '| Loại Router | Vai trò | Độ ưu tiên |',
      '| :--- | :---: | ---: |',
      '| **Internal Router** | Nằm trong `Local Area` | 1 |',
      '| **ABR** | Biên giữa Area 0 | 2 |',
    ].join('\n');

    const parsed = parseGfmTable(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.headers).toEqual(['Loại Router', 'Vai trò', 'Độ ưu tiên']);
    expect(parsed!.alignments).toEqual(['left', 'center', 'right']);
    expect(parsed!.rows).toHaveLength(2);

    const out = serializeGfmTable(parsed!);
    expect(out).toBe(
      [
        '| Loại Router | Vai trò | Độ ưu tiên |',
        '| :--- | :---: | ---: |',
        '| **Internal Router** | Nằm trong `Local Area` | 1 |',
        '| **ABR** | Biên giữa Area 0 | 2 |',
      ].join('\n')
    );
  });

  it('updates header/body cells and adds/deletes rows & columns safely', () => {
    const base = parseGfmTable('| A | B |\n| --- | --- |\n| 1 | 2 |')!;
    const edited = updateTableCell(updateTableCell(base, -1, 0, 'Col A'), 0, 1, '**20**');
    expect(edited.headers[0]).toBe('Col A');
    expect(edited.rows[0][1]).toBe('**20**');

    const withRow = addTableRow(edited);
    expect(withRow.rows).toHaveLength(2);
    expect(withRow.rows[1]).toEqual(['', '']);

    const withCol = addTableColumn(withRow, undefined, 'C');
    expect(withCol.headers).toEqual(['Col A', 'B', 'C']);
    expect(withCol.rows[0]).toHaveLength(3);

    const afterDelCol = deleteTableColumn(withCol, 1);
    expect(afterDelCol.headers).toEqual(['Col A', 'C']);

    const afterDelRow = deleteTableRow(afterDelCol, 1);
    expect(afterDelRow.rows).toHaveLength(1);

    // Cannot delete the last remaining column
    const singleCol = deleteTableColumn(afterDelRow, 1);
    expect(singleCol.headers).toEqual(['Col A']);
    expect(deleteTableColumn(singleCol, 0).headers).toEqual(['Col A']);
  });
});
