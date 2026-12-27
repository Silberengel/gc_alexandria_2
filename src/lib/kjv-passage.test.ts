import { describe, expect, it } from 'vitest';
import {
  isKjvPassagePath,
  kjvPassageHashPath,
  kjvPassagePublicationPath,
  parseKjvPassage,
  parseKjvPath
} from './kjv-passage';

describe('parseKjvPath', () => {
  it('accepts Protestant book/chapter paths', () => {
    expect(parseKjvPath('/kjv/john/3')?.book.slug).toBe('john');
    expect(parseKjvPath('/kjv/john/3')?.chapter).toBe(3);
    expect(parseKjvPath('kjv/1-samuel/1')?.book.code).toBe('1-samuel');
    expect(isKjvPassagePath('/kjv/luke/9')).toBe(true);
  });

  it('rejects Douay paths, deuterocanon, and out-of-range chapters', () => {
    expect(parseKjvPath('/luke/9')).toBeNull();
    expect(parseKjvPath('/kjv/tobit/1')).toBeNull();
    expect(parseKjvPath('/kjv/john/99')).toBeNull();
    expect(parseKjvPath('/kjv/john')).toBeNull();
    expect(isKjvPassagePath('/settings')).toBe(false);
  });
});

describe('parseKjvPassage', () => {
  it('combines path and verse query', () => {
    const focus = parseKjvPassage('/kjv/john/3', '?verse=16');
    expect(focus?.book.slug).toBe('john');
    expect(focus?.chapter).toBe(3);
    expect(focus?.verses).toEqual({ start: 16, end: 16 });
    expect(kjvPassageHashPath(focus!)).toBe('/kjv/john/3?verse=16');
    expect(kjvPassagePublicationPath(focus!)).toContain('kjv-bible');
    expect(kjvPassagePublicationPath(focus!)).toContain('book=john');
    expect(kjvPassagePublicationPath(focus!)).toContain('chapter=3');
    expect(kjvPassagePublicationPath(focus!)).toContain('verse=16');
    expect(kjvPassagePublicationPath(focus!)).toContain('read=1');
  });
});
