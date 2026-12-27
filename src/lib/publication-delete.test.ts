import { describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { deletionDraftMany } from './drafts';
import { ownPublicationDeleteTargets } from './publication-delete';

function ev(partial: Partial<Event> & Pick<Event, 'id' | 'pubkey' | 'kind'>): Event {
  return {
    created_at: 1,
    tags: [],
    content: '',
    sig: 'c'.repeat(128),
    ...partial
  };
}

describe('own publication delete targets', () => {
  it('keeps the index and only chapters authored by the viewer', () => {
    const me = 'a'.repeat(64);
    const other = 'b'.repeat(64);
    const root = ev({
      id: '1'.repeat(64),
      pubkey: me,
      kind: KIND.PUBLICATION,
      tags: [['d', 'book']]
    });
    const mine = ev({
      id: '2'.repeat(64),
      pubkey: me,
      kind: KIND.SECTION,
      tags: [['d', 'ch1']]
    });
    const theirs = ev({
      id: '3'.repeat(64),
      pubkey: other,
      kind: KIND.SECTION,
      tags: [['d', 'ch2']]
    });
    const nested = ev({
      id: '4'.repeat(64),
      pubkey: me,
      kind: KIND.PUBLICATION,
      tags: [['d', 'part']]
    });
    expect(ownPublicationDeleteTargets(root, [mine, theirs, nested, mine], me).map((e) => e.id)).toEqual([
      root.id,
      mine.id,
      nested.id
    ]);
  });

  it('puts an e and a tag on the deletion for each addressable target', () => {
    const me = 'a'.repeat(64);
    const root = ev({
      id: '1'.repeat(64),
      pubkey: me,
      kind: KIND.PUBLICATION,
      tags: [['d', 'book']]
    });
    const section = ev({
      id: '2'.repeat(64),
      pubkey: me,
      kind: KIND.SECTION,
      tags: [['d', 'ch1']]
    });
    const draft = deletionDraftMany([root, section]);
    expect(draft.kind).toBe(KIND.DELETION);
    expect(draft.tags).toContainEqual(['e', root.id]);
    expect(draft.tags).toContainEqual(['a', `30040:${me}:book`]);
    expect(draft.tags).toContainEqual(['e', section.id]);
    expect(draft.tags).toContainEqual(['a', `30041:${me}:ch1`]);
  });
});
