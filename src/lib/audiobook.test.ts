import { describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { isAudiobookPublication } from './audiobook';

function ev(over: Partial<Event> = {}): Event {
  return {
    id: over.id ?? '1'.repeat(64),
    pubkey: over.pubkey ?? 'a'.repeat(64),
    created_at: over.created_at ?? 10,
    kind: over.kind ?? KIND.PUBLICATION,
    tags: over.tags ?? [['d', 'librivox-1095'], ['title', 'Meditations']],
    content: over.content ?? '',
    sig: over.sig ?? 'b'.repeat(128)
  };
}

describe('isAudiobookPublication', () => {
  it('matches type=audiobook regardless of case', () => {
    expect(
      isAudiobookPublication(
        ev({ tags: [['d', 'librivox-1095'], ['type', 'Audiobook'], ['title', 'Meditations']] })
      )
    ).toBe(true);
  });

  it('rejects untyped catalog stubs that only carry t=audiobook', () => {
    expect(
      isAudiobookPublication(ev({ tags: [['d', 'opa-ol1520491w'], ['t', 'audiobook']] }))
    ).toBe(false);
  });

  it('rejects a typed book that only mentions audiobooks in t-tags', () => {
    expect(
      isAudiobookPublication(
        ev({
          tags: [
            ['d', 'read-on-audiobooks'],
            ['type', 'book'],
            ['t', 'audiobook']
          ]
        })
      )
    ).toBe(false);
  });

  it('rejects ordinary publications and other kinds', () => {
    expect(isAudiobookPublication(ev({ tags: [['d', 'monte'], ['type', 'book']] }))).toBe(false);
    expect(
      isAudiobookPublication(ev({ kind: KIND.SECTION, tags: [['type', 'audiobook']] }))
    ).toBe(false);
  });
});
