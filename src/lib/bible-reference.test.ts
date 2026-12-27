import { describe, expect, it } from 'vitest';
import {
  formatBiblePassages,
  parseBibleCitation,
  parseBiblePassages,
  parseBibleReference,
  parseBibleSearchQuery
} from './bible-reference';
import { appendBibleNaddrs } from './bible-verse';

describe('parseBiblePassages', () => {
  it('reads a multi-book citation', () => {
    const passages = parseBiblePassages('John 2:2-4, Acts 1:10-13');
    expect(passages).toHaveLength(2);
    expect(passages![0]).toMatchObject({
      chapter: 2,
      verseStart: 2,
      verseEnd: 4
    });
    expect(passages![0]!.book.code).toBe('john');
    expect(passages![1]!.book.code).toBe('acts');
    expect(passages![1]).toMatchObject({ chapter: 1, verseStart: 10, verseEnd: 13 });
    expect(formatBiblePassages(passages!)).toBe('John 2:2–4, Acts 1:10–13');
  });

  it('allows omitted book and chapter', () => {
    const passages = parseBiblePassages('John 2:2-4, 8, 3:16');
    expect(passages).toHaveLength(3);
    expect(passages![1]).toMatchObject({ chapter: 2, verseStart: 8, verseEnd: 8 });
    expect(passages![2]).toMatchObject({ chapter: 3, verseStart: 16, verseEnd: 16 });
  });

  it('accepts Douay aliases', () => {
    const kings = parseBibleReference('4 Kings 2');
    expect(kings?.book.code).toBe('2-kings');
    expect(kings?.chapter).toBe(2);
    expect(kings?.verseStart).toBeNull();
  });
});

describe('parseBibleSearchQuery', () => {
  it('requires a chapter or verse number', () => {
    expect(parseBibleSearchQuery('John')).toBeNull();
    expect(parseBibleSearchQuery('John 2:2-4, Acts 1:10-13')).not.toBeNull();
  });
});

describe('parseBibleCitation', () => {
  it('uses Protestant book names for KJV', () => {
    const citation = parseBibleCitation('KJV 1 Kings 2:2-12');
    expect(citation?.naming).toBe('kjv');
    expect(citation?.passages[0]?.book.code).toBe('1-kings');
    expect(citation?.passages[0]).toMatchObject({ chapter: 2, verseStart: 2, verseEnd: 12 });
    expect(formatBiblePassages(citation!.passages, citation!.naming)).toBe('1 Kings 2:2–12');
    expect(parseBibleReference('1 Kings 2')?.book.code).toBe('1-samuel');
    expect(parseBibleCitation('KJB 1 Kings 2:2-12')).toBeNull();
  });

  it('defaults to Douay and accepts a DRB prefix', () => {
    const prefixed = parseBibleCitation('DRB 1 Kings 2:2-12');
    expect(prefixed?.naming).toBe('douay');
    expect(prefixed?.passages[0]?.book.code).toBe('1-samuel');
    expect(formatBiblePassages(prefixed!.passages, prefixed!.naming)).toBe('1 Kings 2:2–12');

    const unprefixed = parseBibleCitation('1 Kings 2:2-12');
    expect(unprefixed?.naming).toBe('douay');
    expect(unprefixed?.passages[0]?.book.code).toBe('1-samuel');

    const psalm = parseBibleCitation('DRB Psalm 23:1');
    expect(psalm?.naming).toBe('douay');
    expect(psalm?.passages[0]?.chapter).toBe(23);
    expect(parseBibleCitation('DRB Tobit 1:1')).not.toBeNull();
    expect(parseBibleCitation('DRB Daniel 13:1')).not.toBeNull();
  });

  it('accepts KJV colon chapter ranges', () => {
    const citation = parseBibleCitation('KJV 1 Kings:2-4');
    expect(citation?.passages.map((p) => p.chapter)).toEqual([2, 3, 4]);
    expect(citation?.passages[0]?.book.code).toBe('1-kings');
  });

  it('keeps Hebrew psalm numbers for KJV', () => {
    const citation = parseBibleCitation('KJV Psalm 23:1');
    expect(citation?.passages[0]?.chapter).toBe(23);
    expect(citation?.passages[0]?.verseStart).toBe(1);
    expect(formatBiblePassages(citation!.passages, citation!.naming)).toBe('Psalms 23:1');
  });

  it('rejects deuterocanon and extra chapters for KJV', () => {
    expect(parseBibleCitation('KJV Tobit 1:1')).toBeNull();
    expect(parseBibleCitation('KJV Wisdom 1:1')).toBeNull();
    expect(parseBibleCitation('KJV Daniel 13:1')).toBeNull();
    expect(parseBibleCitation('KJV Esther 11:1')).toBeNull();
    expect(parseBibleCitation('Daniel 13:1')).not.toBeNull();
    expect(parseBibleCitation('Esther 11:1')).not.toBeNull();
  });
});

describe('appendBibleNaddrs', () => {
  it('puts naddrs on their own lines', () => {
    expect(appendBibleNaddrs('See this:', ['naddr1one', 'nostr:naddr1two'])).toBe(
      'See this:\n\nnostr:naddr1one\nnostr:naddr1two'
    );
  });
});
