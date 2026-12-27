import { describe, expect, it } from 'vitest';
import { nip19, type Event } from 'nostr-tools';
import {
  appendEmbedReference,
  embedReferenceLine,
  normalizeEmbedSearchKinds
} from './compose-embed';
import { KIND } from './constants';

function ev(over: Partial<Event> & { tags?: string[][] }): Event {
  return {
    id: (over.id ?? 'a'.repeat(64)).toLowerCase(),
    pubkey: (over.pubkey ?? 'b'.repeat(64)).toLowerCase(),
    created_at: over.created_at ?? 1,
    kind: over.kind ?? 1,
    tags: over.tags ?? [],
    content: over.content ?? '',
    sig: over.sig ?? 'c'.repeat(128)
  };
}

describe('compose embed references', () => {
  it('encodes a note as nostr:nevent and a publication as nostr:naddr', () => {
    const note = ev({ id: '11'.repeat(32), kind: KIND.TEXT_NOTE });
    const book = ev({
      id: '22'.repeat(32),
      kind: KIND.PUBLICATION,
      tags: [['d', 'iliad']]
    });
    expect(embedReferenceLine(note)).toBe(
      `nostr:${nip19.neventEncode({ id: note.id, author: note.pubkey, kind: note.kind })}`
    );
    expect(embedReferenceLine(book)).toBe(
      `nostr:${nip19.naddrEncode({
        kind: book.kind,
        pubkey: book.pubkey,
        identifier: 'iliad'
      })}`
    );
  });

  it('appends the citation on its own line and skips a duplicate', () => {
    const note = ev({ id: '11'.repeat(32) });
    const ref = embedReferenceLine(note)!;
    expect(appendEmbedReference('', note)).toBe(ref);
    expect(appendEmbedReference('See this:', note)).toBe(`See this:\n\n${ref}`);
    expect(appendEmbedReference(`See this:\n\n${ref}`, note)).toBe(`See this:\n\n${ref}`);
  });

  it('falls back to the default note kinds when the filter is empty', () => {
    expect(normalizeEmbedSearchKinds([])).toEqual([KIND.TEXT_NOTE, KIND.DJOT, KIND.COMMENT]);
    expect(normalizeEmbedSearchKinds([KIND.WIKI, 9999])).toEqual([KIND.WIKI]);
  });
});
