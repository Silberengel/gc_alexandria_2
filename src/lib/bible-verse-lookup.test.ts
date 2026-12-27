import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY } from './constants';
import { parseBibleCitation } from './bible-reference';
import { rememberEvents, resetEventMemoryForTests } from './nostr/event-memory';

vi.mock('./nostr/mercury', () => ({
  mercuryFilter: vi.fn(async () => [])
}));
vi.mock('./nostr/pool', () => ({
  relayPool: { query: vi.fn(async () => []) }
}));
vi.mock('./nostr/seed-load', () => ({
  loadDouayEditionSeeds: vi.fn(async () => null),
  loadKjvEditionSeeds: vi.fn(async () => null)
}));

import { resolveBibleCitation } from './bible-verse-lookup';

function verse(opts: {
  id: string;
  d: string;
  book: string;
  chapter: number;
  verse: number;
  content: string;
  created_at?: number;
}): Event {
  return {
    id: opts.id.padEnd(64, 'a').slice(0, 64),
    pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
    created_at: opts.created_at ?? 1,
    kind: KIND.SECTION,
    tags: [
      ['d', opts.d],
      ['title', `${opts.chapter}:${opts.verse}`],
      ['type', 'bible'],
      ['C', 'bible'],
      ['T', opts.book],
      ['c', String(opts.chapter)],
      ['s', String(opts.verse)]
    ],
    content: opts.content,
    sig: 'b'.repeat(128)
  };
}

describe('resolveBibleCitation', () => {
  beforeEach(() => {
    resetEventMemoryForTests();
  });

  it('resolves Douay verses already in memory', async () => {
    rememberEvents([
      verse({
        id: '1',
        d: 'bible-douay-john-2-2',
        book: 'john',
        chapter: 2,
        verse: 2,
        content: 'And Jesus also was invited.'
      }),
      verse({
        id: '2',
        d: 'bible-douay-john-2-3',
        book: 'john',
        chapter: 2,
        verse: 3,
        content: 'And the wine failing.'
      })
    ]);
    const citation = parseBibleCitation('John 2:2-3')!;
    const result = await resolveBibleCitation(citation);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.hit.label).toBe('John 2:2–3');
    expect(result.hit.verses).toHaveLength(2);
    expect(result.hit.naddrs).toHaveLength(2);
    expect(result.hit.naddrs[0]).toMatch(/^naddr1/);
  });

  it('keeps KJV and Douay editions apart', async () => {
    rememberEvents([
      verse({
        id: '3',
        d: 'kjv-john-3-16',
        book: 'john',
        chapter: 3,
        verse: 16,
        content: 'For God so loved the world.'
      }),
      verse({
        id: '4',
        d: 'bible-douay-john-3-16',
        book: 'john',
        chapter: 3,
        verse: 16,
        content: 'For God so loved the world, as to give his only begotten Son.'
      })
    ]);
    const kjv = await resolveBibleCitation(parseBibleCitation('KJV John 3:16')!);
    const drb = await resolveBibleCitation(parseBibleCitation('DRB John 3:16')!);
    expect(kjv.ok && kjv.hit.verses[0]?.content).toContain('For God so loved the world.');
    expect(drb.ok && drb.hit.verses[0]?.content).toContain('only begotten Son');
  });

  it('keeps the NIP-01 winner when verse copies share created_at', async () => {
    const low = verse({
      id: 'a',
      d: 'bible-douay-john-1-1',
      book: 'john',
      chapter: 1,
      verse: 1,
      content: 'In the beginning was the Word.',
      created_at: 10
    });
    const high = verse({
      id: 'f',
      d: 'bible-douay-john-1-1',
      book: 'john',
      chapter: 1,
      verse: 1,
      content: 'In the beginning was the Word (later copy).',
      created_at: 10
    });
    const citation = parseBibleCitation('John 1:1')!;

    rememberEvents([high, low]);
    const first = await resolveBibleCitation(citation);
    expect(first.ok && first.hit.verses[0]?.id).toBe(low.id);

    resetEventMemoryForTests();
    rememberEvents([low, high]);
    const second = await resolveBibleCitation(citation);
    expect(second.ok && second.hit.verses[0]?.id).toBe(low.id);
  });

  it('prefers a newer verse copy over an older one', async () => {
    rememberEvents([
      verse({
        id: 'a',
        d: 'bible-douay-john-1-1',
        book: 'john',
        chapter: 1,
        verse: 1,
        content: 'Older wording.',
        created_at: 10
      }),
      verse({
        id: 'f',
        d: 'bible-douay-john-1-1',
        book: 'john',
        chapter: 1,
        verse: 1,
        content: 'Newer wording.',
        created_at: 20
      })
    ]);
    const result = await resolveBibleCitation(parseBibleCitation('John 1:1')!);
    expect(result.ok && result.hit.verses[0]?.content).toBe('Newer wording.');
  });
});
