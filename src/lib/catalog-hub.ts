import type { Event } from 'nostr-tools';
import { AUDIOBOOK_TYPE, isAudiobookPublication } from './audiobook';
import { KIND } from './constants';
import { displayTitle, hasPublicationSection, libraryDocumentPath } from './metadata';
import {
  booksFilter,
  booksPublicationSearch,
  mercuryFilter,
  mercuryPublicationSearch
} from './nostr/mercury';
import { cachedEventsByKind } from './nostr/cache';
import { memoryEventsByKind, rememberEvents } from './nostr/event-memory';
import { relayPool } from './nostr/pool';
import { relayTagSlug } from './nostr/relay-filters';
import { pruneToLatestReplaceables } from './nostr/replaceable';
import { documentStack } from './nostr/selector';
import { firstTag, isTopLevel30040 } from './nostr/verify';
import { dTagVariants, normalizeDTag } from './dtag';

export type CatalogHubKind = typeof KIND.PUBLICATION | typeof KIND.LONG_FORM;
export type CatalogHubGateway = 'catalog' | 'audiobooks';

const CATALOG_RECENT_TTL_MS = 5 * 60 * 1000;

type CatalogRecentSnap = { at: number; fetchLimit: number; events: Event[] };

const recentByKind = new Map<number, CatalogRecentSnap>();
const inflightByKind = new Map<number, Promise<Event[]>>();
let audiobookRecent: CatalogRecentSnap | null = null;
let audiobookInflight: Promise<Event[]> | null = null;

const AUDIOBOOK_TAG_FILTER = {
  kinds: [KIND.PUBLICATION],
  '#t': [AUDIOBOOK_TYPE],
  limit: 100
};

function isCatalogKind(kind: number): kind is CatalogHubKind {
  return kind === KIND.PUBLICATION || kind === KIND.LONG_FORM;
}

function isListingPage(event: Event): boolean {
  if (!isCatalogKind(event.kind)) return false;
  if (!event.content?.trim() && event.kind === KIND.LONG_FORM) return false;
  if (event.kind === KIND.PUBLICATION) {
    // Prefer real editions — nested indexes still appear when they are the only hit.
    return true;
  }
  return !!event.content?.trim() || !!firstTag(event, 'title')?.trim();
}

function mergeCatalog(batches: Event[][], kind: CatalogHubKind): Event[] {
  const merged = pruneToLatestReplaceables(batches.flat().filter((e) => e.kind === kind));
  rememberEvents(merged);
  if (kind === KIND.PUBLICATION) {
    const tops = merged.filter((e) => isTopLevel30040(e, merged));
    return tops.length ? tops : merged;
  }
  return merged;
}

function rankRecent(batches: Event[][], kind: CatalogHubKind, limit: number): Event[] {
  return mergeCatalog(batches, kind)
    .filter(isListingPage)
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, limit);
}

function withMemory(events: Event[], kind: CatalogHubKind, limit: number): Event[] {
  return rankRecent([events, memoryEventsByKind(kind)], kind, limit);
}

/** Test helper — drop in-memory recent TTL caches. */
export function resetCatalogRecentCacheForTests(): void {
  recentByKind.clear();
  inflightByKind.clear();
  audiobookRecent = null;
  audiobookInflight = null;
}

function rankAudiobooks(batches: Event[][], limit: number): Event[] {
  return mergeCatalog(batches, KIND.PUBLICATION)
    .filter(isAudiobookPublication)
    .filter(isListingPage)
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, limit);
}

async function fetchAudiobookCandidates(): Promise<Event[][]> {
  const [cached, relays, mercury, booksTagged, booksSubject] = await Promise.all([
    cachedEventsByKind(KIND.PUBLICATION).catch(() => [] as Event[]),
    relayPool
      .query(documentStack(), [AUDIOBOOK_TAG_FILTER], 4000, 4, undefined, {
        priority: true,
        includeCooling: true
      })
      .catch(() => [] as Event[]),
    mercuryFilter(AUDIOBOOK_TAG_FILTER).catch(() => [] as Event[]),
    booksFilter(AUDIOBOOK_TAG_FILTER).catch(() => [] as Event[]),
    booksPublicationSearch({ subject: AUDIOBOOK_TYPE, limit: 100 }).catch(() => [] as Event[])
  ]);
  return [cached, memoryEventsByKind(KIND.PUBLICATION), relays, mercury, booksTagged, booksSubject];
}

/**
 * Recent audiobook indexes (`type=audiobook`).
 * Books is queried directly because Mercury `#t` hits can hide Books-only editions.
 */
export async function loadAudiobookRecent(limit = 50): Promise<Event[]> {
  const fetchLimit = Math.max(50, Math.ceil(limit * 1.5));
  if (
    audiobookRecent &&
    Date.now() - audiobookRecent.at < CATALOG_RECENT_TTL_MS &&
    audiobookRecent.fetchLimit >= fetchLimit
  ) {
    return rankAudiobooks([audiobookRecent.events, memoryEventsByKind(KIND.PUBLICATION)], limit);
  }

  if (audiobookInflight) {
    const events = await audiobookInflight;
    return rankAudiobooks([events, memoryEventsByKind(KIND.PUBLICATION)], limit);
  }

  const inflight = (async () => {
    const events = rankAudiobooks(await fetchAudiobookCandidates(), fetchLimit);
    audiobookRecent = { at: Date.now(), fetchLimit, events };
    return events;
  })();
  audiobookInflight = inflight;

  try {
    const events = await inflight;
    return rankAudiobooks([events, memoryEventsByKind(KIND.PUBLICATION)], limit);
  } finally {
    audiobookInflight = null;
  }
}

/**
 * Newest publications (30040) or long-form articles (30023) from cache + document relays.
 */
export async function loadCatalogRecent(kind: CatalogHubKind, limit = 50): Promise<Event[]> {
  if (!isCatalogKind(kind)) return [];
  const fetchLimit = Math.max(50, Math.ceil(limit * 1.5));
  const snap = recentByKind.get(kind);
  if (snap && Date.now() - snap.at < CATALOG_RECENT_TTL_MS && snap.fetchLimit >= fetchLimit) {
    return withMemory(snap.events, kind, limit);
  }

  const existing = inflightByKind.get(kind);
  if (existing) {
    const events = await existing;
    return withMemory(events, kind, limit);
  }

  const inflight = (async () => {
    const filter = { kinds: [kind], limit: fetchLimit };
    const [cached, relayHits] = await Promise.all([
      cachedEventsByKind(kind).catch(() => [] as Event[]),
      relayPool
        .query(documentStack(), [filter], 4000, 4, undefined, {
          priority: true,
          includeCooling: true
        })
        .catch(() => [] as Event[])
    ]);
    const events = rankRecent([cached, relayHits], kind, fetchLimit);
    recentByKind.set(kind, { at: Date.now(), fetchLimit, events });
    return events;
  })();
  inflightByKind.set(kind, inflight);

  try {
    const events = await inflight;
    return withMemory(events, kind, limit);
  } finally {
    inflightByKind.delete(kind);
  }
}

function randomPool(events: Event[], kind: CatalogHubKind): Event[] {
  // Catalog stubs (title/d only, no section a/e tags) are library cards — skip for Random.
  if (kind === KIND.PUBLICATION) return events.filter(hasPublicationSection);
  return events;
}

export async function pickRandomCatalogPage(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): Promise<Event | null> {
  if (gateway === 'audiobooks') {
    const snap = audiobookRecent;
    const fromRecent = randomPool(
      snap
        ? rankAudiobooks([snap.events, memoryEventsByKind(KIND.PUBLICATION)], snap.events.length)
        : [],
      KIND.PUBLICATION
    );
    if (fromRecent.length) {
      return fromRecent[Math.floor(Math.random() * fromRecent.length)] ?? null;
    }
    const list = randomPool(await loadAudiobookRecent(120), KIND.PUBLICATION);
    if (!list.length) return null;
    return list[Math.floor(Math.random() * list.length)] ?? null;
  }
  const snap = recentByKind.get(kind);
  const fromRecent = randomPool(
    snap ? withMemory(snap.events, kind, snap.events.length) : [],
    kind
  );
  if (fromRecent.length) {
    return fromRecent[Math.floor(Math.random() * fromRecent.length)] ?? null;
  }
  // Pull a wider recent set so stubs do not empty the random pool.
  const list = randomPool(await loadCatalogRecent(kind, 120), kind);
  if (!list.length) return null;
  return list[Math.floor(Math.random() * list.length)] ?? null;
}

/** Title / d-tag / body match (normalized d + title substring, like wiki hub). */
export function catalogMatchesQuery(event: Event, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  const raw = q.toLowerCase();
  const needle = normalizeDTag(q) || raw;
  const title = displayTitle(event);
  const titleLower = title.toLowerCase();
  if (titleLower.includes(raw)) return true;
  const titleNorm = normalizeDTag(title);
  if (titleNorm && needle && titleNorm.includes(needle)) return true;
  const d = normalizeDTag(firstTag(event, 'd') ?? '') || (firstTag(event, 'd') ?? '').toLowerCase();
  if (d && needle && (d === needle || d.includes(needle))) return true;
  const body = (event.content ?? '').toLowerCase();
  return body.includes(raw);
}

/**
 * Title / d-tag / body search for a single catalog kind.
 * Exact `#d` / `#title` / `#T` alone miss substring titles — also scan memory/cache,
 * relay NIP-50, Mercury bare `q` (publications), and Mercury `#d`/`#T` filters.
 */
export async function searchCatalogHub(
  kind: CatalogHubKind,
  query: string,
  limit = 40
): Promise<Event[]> {
  const q = query.trim();
  if (!q || !isCatalogKind(kind)) return [];
  const slug = normalizeDTag(q);
  const variants = dTagVariants(slug || q);
  const titleSlug = relayTagSlug(q);
  const dValues = variants.length ? variants : [slug || q];
  const dFilter = { kinds: [kind], '#d': dValues, limit };
  const titleFilter = { kinds: [kind], '#title': [q], limit };
  const tFilter = titleSlug ? { kinds: [kind], '#T': [titleSlug], limit } : null;
  const searchFilter = { kinds: [kind], search: q, limit };

  const batches: Promise<Event[]>[] = [
    Promise.resolve(memoryEventsByKind(kind)),
    cachedEventsByKind(kind).catch(() => [] as Event[]),
    relayPool
      .query(documentStack(), [dFilter], 4000, 4, undefined, {
        priority: true,
        includeCooling: true
      })
      .catch(() => [] as Event[]),
    relayPool
      .query(documentStack(), [titleFilter], 4000, 4, undefined, {
        priority: true,
        includeCooling: true
      })
      .catch(() => [] as Event[]),
    relayPool
      .query(documentStack(), [searchFilter], 4000, 4, undefined, {
        priority: true,
        includeCooling: true
      })
      .catch(() => [] as Event[]),
    mercuryFilter(dFilter).catch(() => [] as Event[])
  ];
  if (tFilter) {
    batches.push(
      relayPool
        .query(documentStack(), [tFilter], 4000, 4, undefined, {
          priority: true,
          includeCooling: true
        })
        .catch(() => [] as Event[]),
      mercuryFilter(tFilter).catch(() => [] as Event[])
    );
  }
  if (kind === KIND.PUBLICATION && q.length >= 2) {
    batches.push(
      mercuryPublicationSearch({ q, title: q, limit }).catch(() => [] as Event[]),
      mercuryPublicationSearch({ q, d: slug || q, limit }).catch(() => [] as Event[]),
      // Bare `q` finds substring title hits; catalogMatchesQuery keeps body hits too.
      mercuryPublicationSearch({ q, limit }).catch(() => [] as Event[])
    );
  }

  const settled = await Promise.all(batches);
  return mergeCatalog(settled, kind)
    .filter((e) => catalogMatchesQuery(e, q))
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, limit);
}

/** Title search restricted to audiobook indexes. Always asks the Books API. */
export async function searchAudiobookHub(query: string, limit = 40): Promise<Event[]> {
  const q = query.trim();
  if (!q) return [];
  const [catalogHits, tagged, booksHits, booksSubject, recent] = await Promise.all([
    searchCatalogHub(KIND.PUBLICATION, q, Math.max(limit, 40)),
    fetchAudiobookCandidates(),
    q.length >= 2
      ? booksPublicationSearch({ q, limit: 100 }).catch(() => [] as Event[])
      : Promise.resolve([] as Event[]),
    booksPublicationSearch({ subject: AUDIOBOOK_TYPE, limit: 100 }).catch(() => [] as Event[]),
    loadAudiobookRecent(100)
  ]);
  return rankAudiobooks([catalogHits, ...tagged, booksHits, booksSubject, recent], limit * 2)
    .filter((e) => catalogMatchesQuery(e, q))
    .slice(0, limit);
}

export function catalogHubResultHref(event: Event): string {
  return `#${libraryDocumentPath(event)}`;
}

export function catalogHubResultLabel(event: Event): string {
  return displayTitle(event);
}

export function catalogHubKindLabel(event: Event): string {
  if (event.kind === KIND.LONG_FORM) return 'Article';
  if (isAudiobookPublication(event)) return 'Audiobook';
  return 'Publication';
}

export function catalogHubDTag(event: Event): string {
  return firstTag(event, 'd')?.trim() || '';
}

export function catalogHubSearchPath(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return '/audiobooks/search';
  return kind === KIND.LONG_FORM ? '/articles/search' : '/publications/search';
}

export function catalogHubHomePath(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return '/audiobooks';
  return kind === KIND.LONG_FORM ? '/articles' : '/publications';
}

/** Hub listing URL with optional `from=` audience (the hub default is omitted). */
export function catalogHubListingHref(
  kind: CatalogHubKind,
  opts: { from?: string | null; gateway?: CatalogHubGateway } = {}
): string {
  const gateway = opts.gateway ?? 'catalog';
  const base = catalogHubHomePath(kind, gateway);
  const q = new URLSearchParams();
  const from = (opts.from ?? '').trim().toLowerCase();
  const defaultFrom = gateway === 'audiobooks' ? 'all' : 'trusted';
  if (from && from !== defaultFrom) q.set('from', from);
  const qs = q.toString();
  return qs ? `#${base}?${qs}` : `#${base}`;
}

export function catalogHubTitle(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return 'Audiobooks';
  return kind === KIND.LONG_FORM ? 'Articles' : 'Publications';
}

export function catalogHubTagline(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') {
    return 'Listen to audiobook editions — search a title, browse recent recordings, or open a random work.';
  }
  return kind === KIND.LONG_FORM
    ? 'Read long-form notes (kind 30023) — search a topic, browse recent posts, or open a random article.'
    : 'Read publication indexes (kind 30040) — search a title, browse recent editions, or open a random work.';
}

export function catalogHubSearchPlaceholder(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return 'Search audiobooks…';
  return kind === KIND.LONG_FORM ? 'Search articles…' : 'Search publications…';
}

export function catalogHubSingular(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return 'audiobook';
  return kind === KIND.LONG_FORM ? 'article' : 'publication';
}

/** Compose deep-link for a new document of this hub kind. */
export function catalogHubComposeHref(kind: CatalogHubKind): string {
  return `#/compose?kind=${kind}`;
}

/** Button label: Create New Publication / Create New Article. */
export function catalogHubCreateLabel(
  kind: CatalogHubKind,
  gateway: CatalogHubGateway = 'catalog'
): string {
  if (gateway === 'audiobooks') return 'Create New Publication';
  return kind === KIND.LONG_FORM ? 'Create New Article' : 'Create New Publication';
}
