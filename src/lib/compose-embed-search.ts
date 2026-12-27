/**
 * Find events to embed from compose or a reply form.
 */
import { nip19, type Event, type Filter } from 'nostr-tools';
import { fetchBrainstormNip50Events } from './brainstorm-search';
import {
  EMBED_SEARCH_KINDS,
  embedReferenceLine,
  normalizeEmbedSearchKinds
} from './compose-embed';
import { KIND } from './constants';
import { filterDeletedEvents } from './deletions';
import { hexPubkey, npubFromInput } from './metadata';
import { filterMuted } from './mute';
import { cacheScanByKind, cacheScanText } from './nostr/cache';
import { memoryEventsMatching, rememberEvents } from './nostr/event-memory';
import { fetchByAddress, fetchById } from './nostr/fetch';
import { mercuryPublicationSearch, mercurySectionSearch, mercuryWikiSearch } from './nostr/mercury';
import { relayPool } from './nostr/pool';
import { pruneToLatestReplaceables } from './nostr/replaceable';
import { documentStack, socialStack } from './nostr/selector';
import { exactEventQuery } from './search';

const HEX64 = /^[0-9a-f]{64}$/i;
const SEARCH_LIMIT = 40;

function stripNostr(raw: string): string {
  return raw.trim().replace(/^(?:nostr:)+/i, '');
}

function mergeEvents(events: Event[], preserveOrder = false): Event[] {
  const byId = new Map<string, Event>();
  for (const event of events) {
    if (!event?.id) continue;
    byId.set(event.id.toLowerCase(), event);
  }
  const unique = pruneToLatestReplaceables([...byId.values()]);
  if (!preserveOrder) {
    return unique.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  }
  const keep = new Set(unique.map((event) => event.id.toLowerCase()));
  const seen = new Set<string>();
  const ordered: Event[] = [];
  for (const event of events) {
    const id = event?.id?.toLowerCase();
    if (!id || !keep.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(event);
  }
  return ordered;
}

function visibleEmbeds(
  events: Event[],
  kinds: readonly number[],
  ignoreKind: boolean,
  preserveOrder = false
): Event[] {
  const kindSet = new Set(kinds);
  return filterMuted(filterDeletedEvents(mergeEvents(events, preserveOrder))).filter((event) => {
    if (!embedReferenceLine(event)) return false;
    return ignoreKind || kindSet.has(event.kind);
  });
}

async function cacheOrEmpty(load: () => Promise<Event[]>): Promise<Event[]> {
  try {
    return await load();
  } catch {
    return [];
  }
}

async function lookupExact(query: string): Promise<Event[]> {
  const token = stripNostr(query);
  const exact = exactEventQuery(token);
  if (exact === 'hex') {
    const hit = await fetchById(token);
    return hit ? [hit] : [];
  }
  if (exact === 'coord') {
    const hit = await fetchByAddress(token);
    return hit ? [hit] : [];
  }
  if (exact === 'note' || exact === 'nevent' || exact === 'naddr') {
    try {
      const decoded = nip19.decode(token);
      if (decoded.type === 'note' || decoded.type === 'nevent') {
        const id = decoded.type === 'note' ? decoded.data : decoded.data.id;
        const author = decoded.type === 'nevent' ? decoded.data.author : undefined;
        const hints = decoded.type === 'nevent' ? decoded.data.relays : undefined;
        const hit = await fetchById(id, { hintRelays: hints, authorPubkey: author });
        return hit ? [hit] : [];
      }
      if (decoded.type === 'naddr') {
        const { kind, pubkey, identifier, relays } = decoded.data;
        const hit = await fetchByAddress(`${kind}:${pubkey}:${identifier}`, { hintRelays: relays });
        return hit ? [hit] : [];
      }
    } catch {
      return [];
    }
  }
  return [];
}

async function notesByAuthor(pubkey: string, kinds: number[]): Promise<Event[]> {
  const filter: Filter = { authors: [pubkey], kinds, limit: SEARCH_LIMIT };
  const relays = [...new Set([...socialStack(), ...documentStack()])];
  const remote = await relayPool.query(relays, [filter], 6_000, 4);
  rememberEvents(remote);
  const cached = memoryEventsMatching(
    (event) => event.pubkey.toLowerCase() === pubkey && kinds.includes(event.kind)
  );
  return [...cached, ...remote];
}

async function searchByText(query: string, kinds: number[]): Promise<Event[]> {
  const tasks: Promise<Event[]>[] = [
    fetchBrainstormNip50Events({ query, kinds, limit: SEARCH_LIMIT }),
    cacheOrEmpty(() => cacheScanText(query, SEARCH_LIMIT))
  ];
  if (kinds.includes(KIND.PUBLICATION)) {
    tasks.push(mercuryPublicationSearch({ q: query, limit: SEARCH_LIMIT }));
  }
  if (kinds.includes(KIND.SECTION)) {
    tasks.push(mercurySectionSearch({ q: query, limit: SEARCH_LIMIT }));
  }
  if (kinds.includes(KIND.WIKI)) {
    tasks.push(mercuryWikiSearch({ q: query, limit: SEARCH_LIMIT }));
  }
  const batches = await Promise.all(tasks);
  const hits = batches.flat();
  rememberEvents(hits);
  return hits;
}

async function recentEmbeds(kinds: number[]): Promise<Event[]> {
  const memory = memoryEventsMatching((event) => kinds.includes(event.kind));
  const cached = (
    await Promise.all(kinds.map((kind) => cacheOrEmpty(() => cacheScanByKind(kind, 20))))
  ).flat();
  return [...memory, ...cached];
}

export async function searchEmbeddableEvents(
  query: string,
  kinds?: readonly number[],
  opts?: { candidates?: Event[] }
): Promise<Event[]> {
  const searchKinds = normalizeEmbedSearchKinds(kinds);
  const trimmed = query.trim();
  const candidates = opts?.candidates ?? [];

  if (!trimmed) {
    const thread = visibleEmbeds(candidates, EMBED_SEARCH_KINDS, false, true);
    const recent = visibleEmbeds(await recentEmbeds(searchKinds), searchKinds, false);
    const seen = new Set(thread.map((event) => event.id.toLowerCase()));
    return [...thread, ...recent.filter((event) => !seen.has(event.id.toLowerCase()))];
  }

  const token = stripNostr(trimmed);
  if (exactEventQuery(token) || HEX64.test(token)) {
    return visibleEmbeds(await lookupExact(token), searchKinds, true);
  }

  const author = hexPubkey(token) ?? (npubFromInput(token) ? hexPubkey(npubFromInput(token)!) : null);
  if (author) {
    return visibleEmbeds(await notesByAuthor(author, searchKinds), searchKinds, false);
  }

  return visibleEmbeds(await searchByText(trimmed, searchKinds), searchKinds, false);
}
