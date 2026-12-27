import { describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY } from './constants';
import {
  bibleContentParts,
  bibleDisplay,
  biblePassageHref,
  biblePassageLabel,
  groupBibleEmbedBlocks,
  groupReaderSections,
  hostsChallonerNote,
  isBibleSection,
  isBibleVerseEvent,
  isPreambleHeading,
  offersVerseStyling,
  splitChallonerNote
} from './bible-verse';

function section(over: Partial<Event> & { tags?: string[][] }): Event {
  return {
    id: over.id ?? 'a'.repeat(64),
    pubkey: over.pubkey ?? 'b'.repeat(64),
    created_at: 1,
    kind: over.kind ?? KIND.SECTION,
    tags: over.tags ?? [],
    content: over.content ?? '',
    sig: 'c'.repeat(128)
  };
}

describe('isBibleSection', () => {
  it('matches type=bible on kind 30041', () => {
    expect(isBibleSection(section({ tags: [['type', 'bible'], ['title', '1:1']] }))).toBe(true);
    expect(isBibleSection(section({ tags: [['type', 'Bible']] }))).toBe(true);
    expect(isBibleSection(section({ tags: [['type', 'essay']] }))).toBe(false);
    expect(isBibleSection(section({ kind: KIND.PUBLICATION, tags: [['type', 'bible']] }))).toBe(
      false
    );
  });
});

describe('bibleDisplay', () => {
  it('prefers c/s tags', () => {
    expect(
      bibleDisplay(
        section({
          tags: [
            ['type', 'bible'],
            ['title', '1:1'],
            ['c', '1'],
            ['s', '1']
          ]
        })
      )
    ).toEqual({ kind: 'verse', chapter: '1', verse: '1', label: '1:1' });
  });

  it('parses title when c/s are absent', () => {
    expect(bibleDisplay(section({ tags: [['type', 'bible'], ['title', '12:3']] }))).toEqual({
      kind: 'verse',
      chapter: '12',
      verse: '3',
      label: '12:3'
    });
  });

  it('treats preamble-style titles as headings', () => {
    expect(bibleDisplay(section({ tags: [['type', 'bible'], ['title', 'Preamble']] }))).toEqual({
      kind: 'heading',
      title: 'Preamble'
    });
  });

  it('treats c/s preamble tags as headings, not verses', () => {
    expect(
      bibleDisplay(
        section({
          tags: [
            ['type', 'bible'],
            ['title', 'Preamble'],
            ['c', '1'],
            ['s', 'preamble']
          ],
          content: 'God createth Heaven and Earth.'
        })
      )
    ).toEqual({ kind: 'heading', title: 'Preamble' });
  });
});

describe('splitChallonerNote', () => {
  it('splits body and Challoner note on the first blank line', () => {
    expect(splitChallonerNote('In the beginning.\n\n[1] Challoner: note.')).toEqual({
      text: 'In the beginning.',
      note: '[1] Challoner: note.'
    });
    expect(splitChallonerNote('Only verse text.')).toEqual({
      text: 'Only verse text.',
      note: ''
    });
    expect(splitChallonerNote('Body.\n\nNote one.\n\nNote two.')).toEqual({
      text: 'Body.',
      note: 'Note one.\n\nNote two.'
    });
  });
});

describe('bibleContentParts', () => {
  it('keeps index/contents multi-paragraph text unsplit', () => {
    const body = 'THE OLD TESTAMENT\n\nBook 01 Genesis\n\nBook 02 Exodus';
    expect(bibleContentParts(body, { kind: 'heading', title: 'INDEX' })).toEqual({
      text: body,
      note: ''
    });
    expect(hostsChallonerNote({ kind: 'heading', title: 'INDEX' })).toBe(false);
    expect(isPreambleHeading({ kind: 'heading', title: 'Preamble' })).toBe(true);
    expect(isPreambleHeading({ kind: 'heading', title: 'Preface' })).toBe(false);
  });

  it('splits verses and preface/preamble headings', () => {
    const body = 'Preface body.\n\nChalloner note.';
    expect(bibleContentParts(body, { kind: 'heading', title: 'Preface' })).toEqual({
      text: 'Preface body.',
      note: 'Challoner note.'
    });
    expect(
      bibleContentParts('In the beginning.\n\n[1] Note.', {
        kind: 'verse',
        chapter: '1',
        verse: '1',
        label: '1:1'
      })
    ).toEqual({ text: 'In the beginning.', note: '[1] Note.' });
  });
});

describe('offersVerseStyling', () => {
  it('matches edition type/C tags or loaded bible sections', () => {
    expect(offersVerseStyling(section({ kind: KIND.PUBLICATION, tags: [['type', 'bible']] }))).toBe(
      true
    );
    expect(offersVerseStyling(section({ kind: KIND.PUBLICATION, tags: [['C', 'bible']] }))).toBe(
      true
    );
    expect(offersVerseStyling(section({ kind: KIND.PUBLICATION, tags: [['type', 'essay']] }))).toBe(
      false
    );
    expect(
      offersVerseStyling(section({ kind: KIND.PUBLICATION, tags: [['type', 'essay']] }), [
        section({ tags: [['type', 'bible'], ['title', '1:1']] })
      ])
    ).toBe(true);
  });

  it('matches known reading-plan publications (30040) before verses are painted', () => {
    // Plans are KIND.PUBLICATION roots (seeds use 30040:…:biblestr-plan-…), not SECTION.
    expect(KIND.PUBLICATION).toBe(30040);
    expect(KIND.SECTION).toBe(30041);
    expect(
      offersVerseStyling(
        section({
          kind: KIND.PUBLICATION,
          tags: [['d', 'biblestr-plan-chronological'], ['title', 'Chronological']]
        })
      )
    ).toBe(true);
  });
});

describe('groupReaderSections', () => {
  it('collapses consecutive bible verses and keeps indexes as blocks', () => {
    const index = section({
      id: '1'.repeat(64),
      kind: 30040,
      tags: [['d', 'exodus'], ['title', 'Exodus']]
    });
    const v1 = section({
      id: '2'.repeat(64),
      tags: [
        ['type', 'bible'],
        ['title', '1:1'],
        ['c', '1'],
        ['s', '1']
      ],
      content: 'one'
    });
    const v2 = section({
      id: '3'.repeat(64),
      tags: [
        ['type', 'bible'],
        ['title', '1:2'],
        ['c', '1'],
        ['s', '2']
      ],
      content: 'two'
    });
    const groups = groupReaderSections([index, v1, v2]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual({ kind: 'block', event: index });
    expect(groups[1]?.kind).toBe('bible');
    if (groups[1]?.kind === 'bible') expect(groups[1].verses.map((e) => e.id)).toEqual([v1.id, v2.id]);
  });
});

describe('isBibleVerseEvent', () => {
  it('matches GC Publishing bible verses and labels a run', () => {
    const v1 = section({
      id: '1'.repeat(64),
      pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
      tags: [
        ['d', 'bible-douay-john-2-2'],
        ['type', 'bible'],
        ['C', 'bible'],
        ['T', 'john'],
        ['c', '2'],
        ['s', '2'],
        ['title', '2:2']
      ]
    });
    const v2 = section({
      id: '2'.repeat(64),
      pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
      tags: [
        ['d', 'bible-douay-john-2-3'],
        ['type', 'bible'],
        ['C', 'bible'],
        ['T', 'john'],
        ['c', '2'],
        ['s', '3'],
        ['title', '2:3']
      ]
    });
    expect(isBibleVerseEvent(v1)).toBe(true);
    expect(isBibleVerseEvent(section({ tags: [['type', 'bible'], ['s', '1']] }))).toBe(false);
    expect(biblePassageLabel([v1, v2])).toBe('John 2:2–3');
    expect(biblePassageHref([v1, v2])).toBe('#/john/2?verses=2-3');
    const grouped = groupBibleEmbedBlocks(
      [
        { type: 'ref', index: 0 },
        { type: 'ref', index: 1 }
      ],
      (block) => (block.index === 0 ? v1 : block.index === 1 ? v2 : null)
    );
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ type: 'bible' });
  });

  it('opens a King James passage on the /kjv chapter path', () => {
    const v = section({
      id: '4'.repeat(64),
      pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
      tags: [
        ['d', 'kjv-acts-6-9'],
        ['type', 'bible'],
        ['C', 'bible'],
        ['T', 'acts'],
        ['c', '6'],
        ['s', '9'],
        ['title', '6:9']
      ]
    });
    expect(biblePassageHref([v])).toBe('#/kjv/acts/6?verse=9');
  });
});
