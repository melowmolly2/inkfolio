import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildAnkiApkgBytes, computeTapeCropRect } from '../ankiApkg';

// Minimal valid 1x1 transparent PNG bytes
const TINY_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 11, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]);

describe('ankiApkg exporter', () => {
  it('computes padded context crop clamped inside page bounds', () => {
    const crop = computeTapeCropRect(794, 1123, {
      id: 't1',
      x: 20,
      y: 30,
      width: 100,
      height: 40,
      color: '#f59e0b',
    });
    expect(crop.x).toBe(0);
    expect(crop.y).toBe(0);
    expect(crop.width).toBeGreaterThanOrEqual(420);
    expect(crop.height).toBeGreaterThanOrEqual(260);
    expect(crop.x + crop.width).toBeLessThanOrEqual(794);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1123);

    const full = computeTapeCropRect(
      794,
      1123,
      { id: 't2', x: 50, y: 50, width: 100, height: 40, color: '#000' },
      true
    );
    expect(full).toEqual({ x: 0, y: 0, width: 794, height: 1123 });
  });

  it('builds a valid Anki 2.1 .apkg archive with collection.anki2 and media', async () => {
    const bytes = await buildAnkiApkgBytes(
      'Vật lý đại cương',
      [
        {
          id: 'p1_t1',
          pageLabel: 'Vật lý đại cương — p.1 (1/2)',
          questionPng: TINY_PNG,
          answerPng: TINY_PNG,
          questionFilename: 'inkfolio_phys_p1_t1_q.png',
          answerFilename: 'inkfolio_phys_p1_t1_a.png',
          tags: ['inkfolio', 'physics'],
        },
        {
          id: 'p1_t2',
          pageLabel: 'Vật lý đại cương — p.1 (2/2)',
          questionPng: TINY_PNG,
          answerPng: TINY_PNG,
          questionFilename: 'inkfolio_phys_p1_t2_q.png',
          answerFilename: 'inkfolio_phys_p1_t2_a.png',
          tags: ['inkfolio', 'physics'],
        },
      ],
      1_700_000_000
    );

    expect(bytes.length).toBeGreaterThan(1000);

    const unzipped = unzipSync(bytes);
    expect(unzipped['collection.anki2']).toBeDefined();
    expect(unzipped['media']).toBeDefined();

    const mediaJson = JSON.parse(new TextDecoder().decode(unzipped['media'])) as Record<
      string,
      string
    >;
    expect(Object.keys(mediaJson)).toEqual(['0', '1', '2', '3']);
    expect(mediaJson['0']).toBe('inkfolio_phys_p1_t1_q.png');
    expect(mediaJson['1']).toBe('inkfolio_phys_p1_t1_a.png');
    expect(unzipped['0']).toEqual(TINY_PNG);
    expect(unzipped['3']).toEqual(TINY_PNG);

    // Open the embedded SQLite database and verify Anki tables & row counts
    const initSqlJs = (await import('sql.js')).default;
    const SQL = await initSqlJs();
    const db = new SQL.Database(unzipped['collection.anki2']);
    try {
      const noteCount = db.exec('SELECT COUNT(*) FROM notes')[0].values[0][0];
      const cardCount = db.exec('SELECT COUNT(*) FROM cards')[0].values[0][0];
      expect(noteCount).toBe(2);
      expect(cardCount).toBe(2);

      const decksRaw = db.exec('SELECT decks FROM col')[0].values[0][0] as string;
      const decks = JSON.parse(decksRaw) as Record<string, { name: string }>;
      expect(Object.values(decks).some((d) => d.name === 'Vật lý đại cương')).toBe(true);

      const flds = db.exec('SELECT flds FROM notes ORDER BY id ASC')[0].values[0][0] as string;
      expect(flds).toContain('<img src="inkfolio_phys_p1_t1_q.png" />');
      expect(flds).toContain('<img src="inkfolio_phys_p1_t1_a.png" />');
    } finally {
      db.close();
    }
  });
});
