import { describe, it, expect } from 'vitest';
import {
  MAX_CUSTOM_PAPER_TEMPLATES,
  sanitizeCustomTemplateName,
} from '../customPaperTemplate';

describe('customPaperTemplate helpers', () => {
  it('strips file extensions and trims long names cleanly', () => {
    expect(sanitizeCustomTemplateName('Cornell-Grid-2027.png')).toBe('Cornell-Grid-2027');
    expect(sanitizeCustomTemplateName('my.music.sheet.pdf')).toBe('my.music.sheet');
    expect(sanitizeCustomTemplateName('   .png', 'Fallback')).toBe('Fallback');
    expect(sanitizeCustomTemplateName('a'.repeat(80) + '.jpg').length).toBe(48);
  });

  it('defines a sane positive template cap', () => {
    expect(MAX_CUSTOM_PAPER_TEMPLATES).toBeGreaterThanOrEqual(10);
  });
});
