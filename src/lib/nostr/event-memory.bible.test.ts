import { beforeEach, describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY } from '../constants';
import {
  memoryFindBibleChapter,
  memoryFindByAddress,
  rememberEvents,
  resetEventMemoryForTests
} from './event-memory';

function chapter(opts: { id: string; d: string; book: string; chapter: number }): Event {
  return {
    id: opts.id.padEnd(64, 'a').slice(0, 64),
    pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
    created_at: 1,
    kind: KIND.PUBLICATION,
    tags: [
      ['d', opts.d],
      ['title', `${opts.book} ${opts.chapter}`],
      ['type', 'bible'],
      ['T', opts.book],
      ['c', String(opts.chapter)],
      ['a', `${KIND.SECTION}:${LIBRARY_GC_PUBLISHING_PUBKEY}:${opts.d}-1`]
    ],
    content: '',
    sig: 'b'.repeat(128)
  };
}

describe('memoryFindBibleChapter', () => {
  beforeEach(() => {
    resetEventMemoryForTests();
  });

  it('keeps Douay and KJV chapters apart', () => {
    rememberEvents([
      chapter({ id: '1', d: 'bible-nt-john-ch-3', book: 'john', chapter: 3 }),
      chapter({ id: '2', d: 'kjv-john-3', book: 'john', chapter: 3 })
    ]);
    expect(memoryFindBibleChapter(LIBRARY_GC_PUBLISHING_PUBKEY, 'john', 3, 'douay')?.tags[0]?.[1]).toBe(
      'bible-nt-john-ch-3'
    );
    expect(memoryFindBibleChapter(LIBRARY_GC_PUBLISHING_PUBKEY, 'john', 3, 'kjv')?.tags[0]?.[1]).toBe(
      'kjv-john-3'
    );
  });

  it('keeps the newer bible root even when an older copy has more children', () => {
    const older: Event = {
      id: 'a'.repeat(64),
      pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
      created_at: 1,
      kind: KIND.PUBLICATION,
      tags: [
        ['d', 'kjv-bible'],
        ['title', 'Older KJV'],
        ['a', `${KIND.PUBLICATION}:${LIBRARY_GC_PUBLISHING_PUBKEY}:kjv-bible-genesis`],
        ['a', `${KIND.PUBLICATION}:${LIBRARY_GC_PUBLISHING_PUBKEY}:kjv-bible-exodus`]
      ],
      content: '',
      sig: 'b'.repeat(128)
    };
    const newer: Event = {
      ...older,
      id: 'c'.repeat(64),
      created_at: 2,
      tags: [
        ['d', 'kjv-bible'],
        ['title', 'King James Bible'],
        ['a', `${KIND.PUBLICATION}:${LIBRARY_GC_PUBLISHING_PUBKEY}:kjv-old-testament`]
      ]
    };
    rememberEvents([older, newer]);
    expect(memoryFindByAddress(KIND.PUBLICATION, LIBRARY_GC_PUBLISHING_PUBKEY, 'kjv-bible')?.id).toBe(
      newer.id
    );
  });
});
