import { describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import {
  readerFocusQuote,
  readerShareLocation,
  readerShareUrl,
  searchListingFocusQuote,
  withReaderQuote
} from './reader-share-url';

const PK = '3e1ad0f3a5d3c12245db7788546c43ade3d97c6e046c594f6017cd6cd4164690';

function ev(over: Partial<Event> & { tags: string[][] }): Event {
  return {
    id: (over.id ?? 'a'.repeat(64)).toLowerCase(),
    pubkey: (over.pubkey ?? PK).toLowerCase(),
    created_at: 1,
    kind: over.kind ?? 30041,
    tags: over.tags,
    content: over.content ?? '',
    sig: 'c'.repeat(128)
  };
}

describe('readerShareUrl', () => {
  const edition = ev({
    kind: 30040,
    tags: [
      ['d', 'bible-the-bible-douay-rheims-version'],
      ['title', 'Douay-Rheims Bible']
    ]
  });

  it('uses Biblestr-shaped paths for Douay verses', () => {
    const verse = ev({
      tags: [
        ['d', 'luke-9-46'],
        ['type', 'bible'],
        ['T', 'luke'],
        ['c', '9'],
        ['s', '46']
      ]
    });
    expect(readerShareUrl(edition, verse)).toMatch(/\/luke\/9\?verse=46$/);
  });

  it('uses Biblestr-shaped paths for Douay chapter indexes', () => {
    const chapter = ev({
      kind: 30040,
      tags: [
        ['d', 'bible-nt-luke-ch-9'],
        ['title', 'Luke Chapter 9'],
        ['T', 'luke'],
        ['c', '9']
      ]
    });
    expect(readerShareUrl(edition, chapter)).toMatch(/\/luke\/9$/);
  });

  it('uses /kjv paths for King James verses and chapters', () => {
    const kjv = ev({
      kind: 30040,
      tags: [
        ['d', 'kjv-bible'],
        ['title', 'King James Bible']
      ]
    });
    const verse = ev({
      tags: [
        ['d', 'kjv-john-3-16'],
        ['type', 'bible'],
        ['T', 'john'],
        ['c', '3'],
        ['s', '16']
      ]
    });
    expect(readerShareUrl(kjv, verse)).toMatch(/\/kjv\/john\/3\?verse=16$/);
    const chapter = ev({
      kind: 30040,
      tags: [
        ['d', 'kjv-john-3'],
        ['title', 'John 3'],
        ['T', 'john'],
        ['c', '3']
      ]
    });
    expect(readerShareUrl(kjv, chapter)).toMatch(/\/kjv\/john\/3$/);
  });

  it('uses publication section deep links for prefaces', () => {
    const preface = ev({
      tags: [
        ['d', 'genesis-preface'],
        ['type', 'bible'],
        ['title', 'Preface'],
        ['T', 'genesis']
      ]
    });
    const url = readerShareUrl(edition, preface);
    expect(url).toContain('/#/publication/d/bible-the-bible-douay-rheims-version/');
    expect(url).toContain('read=1');
    expect(url).toContain('section=30041%3Anpub1');
    const loc = readerShareLocation(edition, preface);
    expect(loc.startsWith('/publication/d/bible-the-bible-douay-rheims-version/')).toBe(true);
    expect(loc).toContain('read=1');
    expect(loc).toContain('section=30041%3Anpub1');
  });

  it('withReaderQuote appends a trimmed search snippet', () => {
    expect(readerFocusQuote('  hello   world  ')).toBe('hello world');
    const loc = withReaderQuote('/publication/d/x/p/npub1abc?read=1&section=a', 'found text');
    expect(loc).toContain('quote=found+text');
    expect(loc).toContain('read=1');
    const section = ev({
      tags: [
        ['d', 'chapter-iii'],
        ['title', 'III: A Disappointment']
      ]
    });
    expect(
      readerShareLocation(edition, section, { quote: 'on the whole, sublime' })
    ).toContain('quote=on+the+whole%2C+sublime');
  });

  it('searchListingFocusQuote skips publication indexes and title-only hits', () => {
    expect(searchListingFocusQuote(edition, 'Great Expectations')).toBe('');
    const sectionHit = ev({
      kind: 30041,
      content: 'It was the best of times. Great Expectations followed.',
      tags: [['d', 'ch-1'], ['title', 'I']]
    });
    expect(searchListingFocusQuote(sectionHit, 'Great Expectations')).toBe('Great Expectations');
    const titleOnlyWiki = ev({
      kind: 30818,
      content: 'A stub about Dickens.',
      tags: [['d', 'great-expectations'], ['title', 'Great Expectations']]
    });
    expect(searchListingFocusQuote(titleOnlyWiki, 'Great Expectations')).toBe('');
  });
});
