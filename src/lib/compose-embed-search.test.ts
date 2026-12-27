import { describe, expect, it } from 'vitest';
import type { Event } from 'nostr-tools';
import { searchEmbeddableEvents } from './compose-embed-search';
import { KIND } from './constants';
import { rememberEvents, resetEventMemoryForTests } from './nostr/event-memory';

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

describe('searchEmbeddableEvents', () => {
  it('returns reply-thread candidates when the query is blank', async () => {
    resetEventMemoryForTests();
    const note = ev({ id: '11'.repeat(32), kind: KIND.TEXT_NOTE, content: 'hello' });
    const reaction = ev({ id: '22'.repeat(32), kind: KIND.REACTION, content: '+' });
    rememberEvents([note, reaction]);
    const hits = await searchEmbeddableEvents('', undefined, { candidates: [note, reaction] });
    expect(hits[0]?.id).toBe(note.id);
    expect(hits.map((event) => event.id)).not.toContain(reaction.id);
    resetEventMemoryForTests();
  });
});
