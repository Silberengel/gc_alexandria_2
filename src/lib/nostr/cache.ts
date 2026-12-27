import type { Event } from 'nostr-tools';
import { CACHE_KINDS, KIND } from '../constants';
import { dTagVariants, normalizeDTag } from '../dtag';
import {
  memoryEventsByKind,
  memoryEventsReferencing,
  memoryFindByAddress,
  memoryForgetByPubkey,
  memoryForgetEvent,
  memoryGetEvent,
  rememberEvents
} from './event-memory';
import { cachedIdentityEvent, clearIdentityCache, isIdentityKind, rememberIdentityEvent } from './identity-cache';
import { getSelectorContext } from './selector';
import { isNewerReplaceable, pruneToLatestReplaceables } from './replaceable';
import { firstTag, ingestEvent, ingestTrustedEvent } from './verify';

const CACHE_NAME = 'alexandria-events-v1';
const META_KEY = 'alexandria-cache-meta';

type CacheMeta = {
  ids: string[];
  bytes: number;
};

function meta(): CacheMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) return JSON.parse(raw) as CacheMeta;
  } catch {
    /* ignore */
  }
  return { ids: [], bytes: 0 };
}

function saveMeta(m: CacheMeta): void {
  localStorage.setItem(META_KEY, JSON.stringify(m));
}

async function openCache(): Promise<Cache> {
  return caches.open(CACHE_NAME);
}

const LANDING_SNAPSHOT_KEY = '/snapshot/landing';
const PUBLICATION_STREAM_PREFIX = '/snapshot/publication-stream/';
const SEARCH_KEYS_META = 'alexandria-search-keys';
const MAX_SEARCH_SNAPSHOTS = 24;
const MAX_PROFILE_PAGE_SNAPSHOTS = 32;
/** Soft cap for one publication stream snapshot (Douay seed is ~38k; KJV ~32k). */
const MAX_PUBLICATION_STREAM_EVENTS = 50_000;

/** Medium-term search result paint — skip relay fan-out while fresh. */
export const SEARCH_SNAPSHOT_TTL_MS = 20 * 60 * 1000;

/** Optional Guides-style chip under a landing shelf heading. */
export type LandingShelfChip = { d: string; title: string; href: string };

export type LandingShelfSnap = {
  id: string;
  title: string;
  events: Event[];
  /** Prefer plain titles — own/guides shelves are not heading links. */
  href?: string;
  /** Bookshelf / guide folder chips (Guides-style). */
  chips?: LandingShelfChip[];
};

export type LandingSnapshot = {
  /** Hex pubkey of the signed-in viewer when this snapshot was saved; null = anonymous. */
  viewerPubkey?: string | null;
  publications: Event[];
  highlights: Event[];
  comments: Event[];
  /** Kind 34259 publication ratings shown on the landing page. */
  ratings?: Event[];
  referenced: Event[];
  shelves?: LandingShelfSnap[];
  labels?: string[];
};

function ingestList(rows: unknown, trusted = false): Event[] {
  if (!Array.isArray(rows)) return [];
  const ingest = trusted ? ingestTrustedEvent : ingestEvent;
  const out: Event[] = [];
  for (const row of rows) {
    const e = ingest(row);
    if (e) out.push(e);
  }
  return out;
}

export async function cacheGetLandingSnapshot(): Promise<LandingSnapshot | null> {
  try {
    const cache = await openCache();
    const absolute =
      typeof location !== 'undefined'
        ? new URL(LANDING_SNAPSHOT_KEY, location.origin).href
        : LANDING_SNAPSHOT_KEY;
    const res = (await cache.match(absolute)) ?? (await cache.match(LANDING_SNAPSHOT_KEY));
    if (!res) return null;
    const raw = (await res.json()) as LandingSnapshot;
    return {
      viewerPubkey:
        raw.viewerPubkey === undefined
          ? undefined
          : raw.viewerPubkey === null
            ? null
            : String(raw.viewerPubkey).toLowerCase(),
      publications: ingestList(raw.publications),
      highlights: ingestList(raw.highlights),
      comments: ingestList(raw.comments),
      ratings: ingestList(raw.ratings),
      referenced: ingestList(raw.referenced),
      shelves: Array.isArray(raw.shelves)
        ? raw.shelves.map((s) => ({
            id: String(s.id),
            title: String(s.title),
            events: ingestList(s.events),
            href: typeof (s as { href?: string }).href === 'string' ? (s as { href: string }).href : undefined
          }))
        : [],
      labels: Array.isArray(raw.labels) ? raw.labels.filter((l): l is string => typeof l === 'string') : []
    };
  } catch {
    return null;
  }
}

export async function cachePutLandingSnapshot(snap: LandingSnapshot): Promise<void> {
  try {
    const cache = await openCache();
    const body = JSON.stringify({
      viewerPubkey: snap.viewerPubkey === undefined ? null : snap.viewerPubkey,
      publications: snap.publications.slice(0, 50),
      highlights: snap.highlights.slice(0, 40),
      comments: snap.comments.slice(0, 40),
      ratings: (snap.ratings ?? []).slice(0, 40),
      referenced: (snap.referenced ?? []).slice(0, 80),
      shelves: (snap.shelves ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        events: s.events.slice(0, 50),
        ...(s.href ? { href: s.href } : {})
      })),
      labels: (snap.labels ?? []).slice(0, 25)
    });
    // Absolute URL — some browsers reject relative cache keys.
    const req =
      typeof location !== 'undefined'
        ? new Request(new URL(LANDING_SNAPSHOT_KEY, location.origin).href)
        : LANDING_SNAPSHOT_KEY;
    await cache.put(
      req,
      new Response(body, { headers: { 'Content-Type': 'application/json' } })
    );
    // Also index shelf/cover events so /publication/d/... can open offline / without Mercury.
    const indexed = [
      ...snap.publications,
      ...(snap.referenced ?? []),
      ...(snap.shelves ?? []).flatMap((s) => s.events)
    ];
    void cachePutMany(indexed);
  } catch {
    /* private mode / quota — landing still works from memory this session */
  }
}

function publicationStreamKey(editionAddress: string): string {
  return `${PUBLICATION_STREAM_PREFIX}${encodeURIComponent(editionAddress.toLowerCase())}`;
}

/** Persist a publication's loaded section stream for instant reopen / offline read. */
export async function cachePutPublicationStream(
  editionAddress: string,
  events: Event[],
  opts?: { complete?: boolean; trusted?: boolean; forceComplete?: boolean }
): Promise<void> {
  const addr = editionAddress.trim();
  if (!addr || !events.length) return;
  try {
    const ingest = opts?.trusted ? ingestTrustedEvent : ingestEvent;
    const incomingRaw = events.map((e) => ingest(e)).filter((e): e is Event => !!e);
    const { isEventDeleted } = await import('../deletions');
    const incoming = incomingRaw.filter((event) => !isEventDeleted(event));
    if (!incoming.length) return;

    const existing = await cacheGetPublicationStreamSnapshot(addr);
    const byId = new Map<string, Event>();
    for (const e of existing.events) byId.set(e.id, e);
    for (const e of incoming) byId.set(e.id, e);
    const verified = [...byId.values()].slice(0, MAX_PUBLICATION_STREAM_EVENTS);
    const hasLeaves = verified.some((e) => e.kind !== KIND.PUBLICATION);
    // Never sticky-complete an indexes-only miss — that freezes the reader on empty headings.
    // Reading-plan snapshots are indexes-only by design (`forceComplete`).
    const complete =
      opts?.complete === false
        ? false
        : opts?.forceComplete === true
          ? true
          : hasLeaves && (Boolean(opts?.complete) || existing.complete);

    const cache = await openCache();
    const key = publicationStreamKey(addr);
    const req =
      typeof location !== 'undefined' ? new Request(new URL(key, location.origin).href) : key;
    await cache.put(
      req,
      new Response(JSON.stringify({ address: addr, events: verified, complete }), {
        headers: { 'Content-Type': 'application/json' }
      })
    );
    // Seeded bibles are huge — skip per-event Cache Storage writes (snapshot is enough).
    if (!opts?.trusted) {
      void cachePutMany(verified);
    }
  } catch {
    /* quota / private mode */
  }
}

export type PublicationStreamSnapshot = {
  events: Event[];
  /** True when a full Mercury/relay fill wrote this snapshot (not a warm window). */
  complete: boolean;
};

/** Sections previously streamed for this edition, if any. */
export async function cacheGetPublicationStreamSnapshot(
  editionAddress: string
): Promise<PublicationStreamSnapshot> {
  const addr = editionAddress.trim();
  if (!addr) return { events: [], complete: false };
  try {
    const cache = await openCache();
    const key = publicationStreamKey(addr);
    const absolute =
      typeof location !== 'undefined' ? new URL(key, location.origin).href : key;
    const res = (await cache.match(absolute)) ?? (await cache.match(key));
    if (!res) return { events: [], complete: false };
    const raw = (await res.json()) as { events?: unknown; complete?: unknown };
    // Snapshots we wrote ourselves — trusted ingest avoids re-verifying ~38k sigs.
    const list = ingestList(raw.events, true);
    const { isEventDeleted } = await import('../deletions');
    const kept = list.filter((event) => !isEventDeleted(event));
    if (kept.length) rememberEvents(kept);
    return { events: kept, complete: raw.complete === true && kept.length === list.length };
  } catch {
    return { events: [], complete: false };
  }
}

/** Drop a publication stream snapshot so the next Read re-walks Mercury/relays. */
export async function cacheClearPublicationStream(editionAddress: string): Promise<void> {
  const addr = editionAddress.trim();
  if (!addr) return;
  try {
    const cache = await openCache();
    const key = publicationStreamKey(addr);
    const absolute =
      typeof location !== 'undefined' ? new URL(key, location.origin).href : key;
    await cache.delete(absolute);
    await cache.delete(key);
  } catch {
    /* private mode / unsupported */
  }
}

/**
 * A finished read of this edition is already in Cache Storage.
 * Callers must paint from this snapshot and not contact Mercury or relays.
 *
 * `complete` is set only when the snapshot contains section text, or when a
 * reading-plan seed force-completes an indexes-only tree. An indexes-only
 * miss stays incomplete, so it is not treated as a finished book. Requiring
 * every event to be kind 30040 would also reject novels and the Douay seed,
 * which store their text as section events.
 */
export async function cacheGetCompletePublication(
  editionAddress: string
): Promise<PublicationStreamSnapshot | null> {
  const snap = await cacheGetPublicationStreamSnapshot(editionAddress);
  if (!snap.complete || !snap.events.length) return null;
  return snap;
}

/** Drop the landing snapshot (viewer-bound shelves/feeds) without wiping the rest of the event cache. */
export async function cacheClearLandingSnapshot(): Promise<void> {
  try {
    const cache = await openCache();
    const req =
      typeof location !== 'undefined'
        ? new URL(LANDING_SNAPSHOT_KEY, location.origin).href
        : LANDING_SNAPSHOT_KEY;
    await cache.delete(req);
    // Legacy relative key from older builds.
    await cache.delete(LANDING_SNAPSHOT_KEY);
  } catch {
    /* private mode / unsupported */
  }
}

function searchSnapshotUrl(key: string): string {
  return `/snapshot/search/${encodeURIComponent(key)}`;
}

function searchKeyList(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_KEYS_META);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((k): k is string => typeof k === 'string');
    }
  } catch {
    /* ignore */
  }
  return [];
}

export type SearchSnapshot = {
  savedAt: number;
  events: Event[];
  /** Hex pubkey of the signed-in viewer when saved; null = anonymous. */
  viewerPubkey?: string | null;
};

const searchMemory = new Map<string, SearchSnapshot>();

function normalizeViewerPubkey(pubkey: string | null | undefined): string | null {
  if (!pubkey) return null;
  const hex = pubkey.trim().toLowerCase();
  return hex || null;
}

function ingestSearchSnapshot(raw: unknown): SearchSnapshot | null {
  if (Array.isArray(raw)) {
    // Legacy bare event list — treat as expired so the next search refreshes.
    return { savedAt: 0, events: ingestList(raw), viewerPubkey: null };
  }
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { savedAt?: unknown; events?: unknown; viewerPubkey?: unknown };
  if (!Array.isArray(obj.events)) return null;
  const savedAt = typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : 0;
  const viewerPubkey =
    obj.viewerPubkey === undefined
      ? undefined
      : obj.viewerPubkey === null
        ? null
        : normalizeViewerPubkey(String(obj.viewerPubkey));
  return { savedAt, events: ingestList(obj.events), viewerPubkey };
}

/** True when the snapshot was saved for this viewer (legacy missing field = anonymous only). */
export function searchSnapshotMatchesViewer(
  snap: SearchSnapshot | null | undefined,
  viewerPubkey?: string | null
): boolean {
  if (!snap) return false;
  const snapViewer = snap.viewerPubkey === undefined ? null : snap.viewerPubkey;
  return (snapViewer ?? null) === normalizeViewerPubkey(viewerPubkey);
}

export function searchSnapshotFresh(
  snap: SearchSnapshot | null | undefined,
  ttlMs?: number,
  viewerPubkey?: string | null
): boolean {
  if (!searchSnapshotMatchesViewer(snap, viewerPubkey)) return false;
  // Empty hits are never "fresh" — a flaky relay round must not block retries for 20m.
  if (!snap!.events.length) return false;
  const ttl = ttlMs ?? SEARCH_SNAPSHOT_TTL_MS;
  return Date.now() - snap!.savedAt < ttl;
}

/** True when a snapshot still belongs in the search cache (non-empty and within TTL). */
export function searchSnapshotCacheable(
  snap: SearchSnapshot | null | undefined,
  ttlMs?: number
): boolean {
  if (!snap?.events.length) return false;
  const ttl = ttlMs ?? SEARCH_SNAPSHOT_TTL_MS;
  return Date.now() - snap.savedAt < ttl;
}

export async function cacheDeleteSearchSnapshot(key: string): Promise<void> {
  searchMemory.delete(key);
  try {
    const kept = searchKeyList().filter((k) => k !== key);
    localStorage.setItem(SEARCH_KEYS_META, JSON.stringify(kept));
  } catch {
    /* ignore */
  }
  try {
    const cache = await openCache();
    await cache.delete(searchSnapshotUrl(key));
  } catch {
    /* private mode / unsupported */
  }
}

export async function cacheGetSearchSnapshot(key: string): Promise<SearchSnapshot | null> {
  const mem = searchMemory.get(key);
  if (mem) {
    if (!searchSnapshotCacheable(mem)) {
      void cacheDeleteSearchSnapshot(key);
      return null;
    }
    return {
      savedAt: mem.savedAt,
      events: [...mem.events],
      viewerPubkey: mem.viewerPubkey
    };
  }
  try {
    const cache = await openCache();
    const res = await cache.match(searchSnapshotUrl(key));
    if (!res) return null;
    const snap = ingestSearchSnapshot(await res.json());
    if (!snap || !searchSnapshotCacheable(snap)) {
      void cacheDeleteSearchSnapshot(key);
      return null;
    }
    searchMemory.set(key, snap);
    return { savedAt: snap.savedAt, events: [...snap.events], viewerPubkey: snap.viewerPubkey };
  } catch {
    return null;
  }
}

export async function cachePutSearchSnapshot(
  key: string,
  events: Event[],
  viewerPubkey?: string | null
): Promise<void> {
  // Never persist empty misses — they used to soft-paint forever-ish and block useful retries.
  if (!events.length) {
    await cacheDeleteSearchSnapshot(key);
    return;
  }
  const snap: SearchSnapshot = {
    savedAt: Date.now(),
    events: events.slice(0, 100),
    viewerPubkey: normalizeViewerPubkey(viewerPubkey)
  };
  searchMemory.set(key, snap);
  try {
    const cache = await openCache();
    const body = JSON.stringify(snap);
    await cache.put(
      searchSnapshotUrl(key),
      new Response(body, { headers: { 'Content-Type': 'application/json' } })
    );
    const keys = [key, ...searchKeyList().filter((k) => k !== key)];
    const dropped = keys.slice(MAX_SEARCH_SNAPSHOTS);
    const kept = keys.slice(0, MAX_SEARCH_SNAPSHOTS);
    localStorage.setItem(SEARCH_KEYS_META, JSON.stringify(kept));
    await Promise.all(dropped.map((k) => cache.delete(searchSnapshotUrl(k))));
    for (const k of dropped) searchMemory.delete(k);
  } catch {
    /* private mode / quota — memory still helps this session */
  }
}

/** Medium-term profile page paint (produced / interacted / queue). */
export const PROFILE_PAGE_SNAPSHOT_TTL_MS = 30 * 60 * 1000;

export type ProfilePageSnapshot = {
  pubkey: string;
  savedAt: number;
  profile: Event | null;
  produced: Event[];
  interacted: Event[];
  /** publication id → interaction marks */
  marksByWork: Record<string, string[]>;
  statusEvents: Event[];
  paymentEvents: Event[];
  readingEntries: Array<{
    a: string;
    pos: number;
    total: number;
    sectionId?: string;
    updated?: number;
  }>;
  readingEditions: Event[];
  /** Displayed profile pinboard slips (pins and/or latest OPs). */
  pinnedNotes: Event[];
  /** True when the cached board includes at least one kind-10001 pin. */
  pinboardHasPins?: boolean;
  readCount: number;
};

const PROFILE_PAGE_PREFIX = '/snapshot/profile-page/';
const profilePageMemory = new Map<string, ProfilePageSnapshot>();

function profilePageKey(pubkey: string): string {
  return `${PROFILE_PAGE_PREFIX}${pubkey.trim().toLowerCase()}`;
}

function touchProfilePageMemory(pk: string, snap: ProfilePageSnapshot): void {
  if (profilePageMemory.has(pk)) profilePageMemory.delete(pk);
  profilePageMemory.set(pk, snap);
  while (profilePageMemory.size > MAX_PROFILE_PAGE_SNAPSHOTS) {
    const oldest = profilePageMemory.keys().next().value;
    if (oldest == null) break;
    profilePageMemory.delete(oldest);
  }
}

function cloneProfilePageSnapshot(snap: ProfilePageSnapshot): ProfilePageSnapshot {
  return {
    ...snap,
    produced: [...snap.produced],
    interacted: [...snap.interacted],
    marksByWork: { ...snap.marksByWork },
    statusEvents: [...snap.statusEvents],
    paymentEvents: [...snap.paymentEvents],
    readingEntries: snap.readingEntries.map((e) => ({ ...e })),
    readingEditions: [...snap.readingEditions],
    pinnedNotes: [...(snap.pinnedNotes ?? [])],
    pinboardHasPins: snap.pinboardHasPins
  };
}

export function profilePageSnapshotFresh(
  snap: ProfilePageSnapshot | null | undefined,
  ttlMs = PROFILE_PAGE_SNAPSHOT_TTL_MS
): boolean {
  if (!snap?.savedAt) return false;
  return Date.now() - snap.savedAt < ttlMs;
}

/** Sync session peek — same-tab revisit without waiting on Cache Storage. */
export function peekProfilePageSnapshot(pubkey: string): ProfilePageSnapshot | null {
  const pk = pubkey.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pk)) return null;
  const mem = profilePageMemory.get(pk);
  if (!mem) return null;
  touchProfilePageMemory(pk, mem);
  return mem;
}

export async function cacheGetProfilePageSnapshot(
  pubkey: string
): Promise<ProfilePageSnapshot | null> {
  const pk = pubkey.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pk)) return null;
  const mem = profilePageMemory.get(pk);
  if (mem) {
    touchProfilePageMemory(pk, mem);
    return cloneProfilePageSnapshot(mem);
  }
  try {
    const cache = await openCache();
    const key = profilePageKey(pk);
    const absolute =
      typeof location !== 'undefined' ? new URL(key, location.origin).href : key;
    const res = (await cache.match(absolute)) ?? (await cache.match(key));
    if (!res) return null;
    const raw = (await res.json()) as Partial<ProfilePageSnapshot>;
    if ((raw.pubkey ?? '').toLowerCase() !== pk) return null;
    const snap: ProfilePageSnapshot = {
      pubkey: pk,
      savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0,
      profile: raw.profile ? ingestTrustedEvent(raw.profile) : null,
      produced: ingestList(raw.produced, true),
      interacted: ingestList(raw.interacted, true),
      marksByWork:
        raw.marksByWork && typeof raw.marksByWork === 'object'
          ? (raw.marksByWork as Record<string, string[]>)
          : {},
      statusEvents: ingestList(raw.statusEvents, true),
      paymentEvents: ingestList(raw.paymentEvents, true),
      readingEntries: Array.isArray(raw.readingEntries)
        ? raw.readingEntries.filter(
            (e): e is ProfilePageSnapshot['readingEntries'][number] =>
              !!e && typeof e === 'object' && typeof (e as { a?: string }).a === 'string'
          )
        : [],
      readingEditions: ingestList(raw.readingEditions, true),
      pinnedNotes: ingestList(raw.pinnedNotes, true),
      pinboardHasPins: raw.pinboardHasPins === true,
      readCount: typeof raw.readCount === 'number' ? raw.readCount : 0
    };
    touchProfilePageMemory(pk, snap);
    rememberEvents([
      ...(snap.profile ? [snap.profile] : []),
      ...snap.produced,
      ...snap.interacted,
      ...snap.statusEvents,
      ...snap.paymentEvents,
      ...snap.readingEditions,
      ...snap.pinnedNotes
    ]);
    if (snap.profile) rememberIdentityEvent(snap.profile);
    for (const event of snap.paymentEvents) rememberIdentityEvent(event);
    const mappedProfile = cachedIdentityEvent(KIND.METADATA, pk);
    const mappedPay = cachedIdentityEvent(KIND.PAYMENT, pk);
    if (mappedProfile) snap.profile = mappedProfile;
    if (mappedPay) snap.paymentEvents = [mappedPay];
    return cloneProfilePageSnapshot(snap);
  } catch {
    return null;
  }
}

export async function cachePutProfilePageSnapshot(snap: ProfilePageSnapshot): Promise<void> {
  const pk = snap.pubkey.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pk)) return;
  const body: ProfilePageSnapshot = {
    pubkey: pk,
    savedAt: snap.savedAt || Date.now(),
    profile: snap.profile,
    produced: snap.produced.slice(0, 120),
    interacted: snap.interacted.slice(0, 120),
    marksByWork: snap.marksByWork,
    statusEvents: snap.statusEvents.slice(0, 10),
    paymentEvents: snap.paymentEvents.slice(0, 20),
    readingEntries: snap.readingEntries.slice(0, 40),
    readingEditions: snap.readingEditions.slice(0, 40),
    pinnedNotes: (snap.pinnedNotes ?? []).slice(0, 5),
    pinboardHasPins: snap.pinboardHasPins === true,
    readCount: snap.readCount
  };
  if (body.profile) rememberIdentityEvent(body.profile);
  for (const event of body.paymentEvents) rememberIdentityEvent(event);
  const profile = cachedIdentityEvent(KIND.METADATA, pk) ?? body.profile;
  const payment = cachedIdentityEvent(KIND.PAYMENT, pk);
  const view: ProfilePageSnapshot = {
    ...body,
    profile,
    paymentEvents: payment ? [payment] : body.paymentEvents
  };
  touchProfilePageMemory(pk, view);
  try {
    const cache = await openCache();
    const key = profilePageKey(pk);
    const req =
      typeof location !== 'undefined' ? new Request(new URL(key, location.origin).href) : key;
    await cache.put(
      req,
      new Response(JSON.stringify({ ...view, profile: null, paymentEvents: [] }), {
        headers: { 'Content-Type': 'application/json' }
      })
    );
    void cachePutMany([
      ...body.produced,
      ...body.interacted,
      ...body.readingEditions,
      ...body.pinnedNotes
    ]);
  } catch {
    /* quota / private mode — memory still helps this session */
  }
}

const SOCIAL_INDEX_KEY = 'alexandria-social-index';
const SOCIAL_INDEX_KINDS = new Set<number>([
  KIND.TEXT_NOTE,
  KIND.REACTION,
  KIND.COMMENT,
  KIND.DJOT,
  KIND.PICTURE,
  KIND.VIDEO,
  KIND.LONG_FORM,
  KIND.PUBLICATION,
  KIND.WIKI,
  KIND.SPEC,
  KIND.HIGHLIGHT,
  KIND.ZAP,
  KIND.REPOST,
  KIND.GENERIC_REPOST,
  KIND.RATING
]);
const SOCIAL_KIND_CAP = 200;
const SOCIAL_TARGET_CAP = 80;
const SOCIAL_TARGET_KEYS = 400;

type SocialIndex = {
  byKind: Record<string, string[]>;
  byTarget: Record<string, string[]>;
};

function emptySocialIndex(): SocialIndex {
  return { byKind: {}, byTarget: {} };
}

function readSocialIndex(): SocialIndex {
  try {
    const raw = localStorage.getItem(SOCIAL_INDEX_KEY);
    if (!raw) return emptySocialIndex();
    const parsed = JSON.parse(raw) as SocialIndex;
    if (!parsed || typeof parsed !== 'object') return emptySocialIndex();
    return {
      byKind: parsed.byKind && typeof parsed.byKind === 'object' ? parsed.byKind : {},
      byTarget: parsed.byTarget && typeof parsed.byTarget === 'object' ? parsed.byTarget : {}
    };
  } catch {
    return emptySocialIndex();
  }
}

function pushCapped(list: string[] | undefined, id: string, cap: number): string[] {
  const next = (list ?? []).filter((item) => item !== id);
  next.push(id);
  return next.length > cap ? next.slice(next.length - cap) : next;
}

function noteSocialIndex(event: Event): void {
  if (!SOCIAL_INDEX_KINDS.has(event.kind) || typeof localStorage === 'undefined') return;
  const index = readSocialIndex();
  const id = event.id.toLowerCase();
  const kindKey = String(event.kind);
  index.byKind[kindKey] = pushCapped(index.byKind[kindKey], id, SOCIAL_KIND_CAP);
  for (const tag of event.tags) {
    if (tag[0] !== 'e' && tag[0] !== 'E' && tag[0] !== 'q') continue;
    const target = tag[1]?.trim().toLowerCase() ?? '';
    if (!/^[0-9a-f]{64}$/.test(target)) continue;
    index.byTarget[target] = pushCapped(index.byTarget[target], id, SOCIAL_TARGET_CAP);
  }
  const keys = Object.keys(index.byTarget);
  if (keys.length > SOCIAL_TARGET_KEYS) {
    for (const key of keys.slice(0, keys.length - SOCIAL_TARGET_KEYS)) delete index.byTarget[key];
  }
  try {
    localStorage.setItem(SOCIAL_INDEX_KEY, JSON.stringify(index));
  } catch {
    /* quota */
  }
}

async function eventsForIds(ids: string[]): Promise<Event[]> {
  const out: Event[] = [];
  await Promise.all(
    ids.map(async (id) => {
      const mem = memoryGetEvent(id);
      if (mem) {
        out.push(mem);
        return;
      }
      try {
        const stored = await cacheGetEvent(id);
        if (stored) out.push(stored);
      } catch {
        /* private mode */
      }
    })
  );
  if (out.length) rememberEvents(out);
  return out;
}

function dedupeEvents(events: Event[]): Event[] {
  const byId = new Map<string, Event>();
  for (const event of events) {
    if (event?.id) byId.set(event.id.toLowerCase(), event);
  }
  return [...byId.values()];
}

/** Kind 1 notes, comments, reactions, and other feed posts already stored. */
export async function cachedEventsByKind(kind: number): Promise<Event[]> {
  const index = readSocialIndex();
  const stored = await eventsForIds(index.byKind[String(kind)] ?? []);
  return dedupeEvents([...memoryEventsByKind(kind), ...stored]);
}

/** Replies, comments, and reactions already stored against this event id. */
export async function cachedEventsReferencing(targetId: string): Promise<Event[]> {
  const id = targetId.toLowerCase();
  const index = readSocialIndex();
  const stored = await eventsForIds(index.byTarget[id] ?? []);
  return dedupeEvents([...memoryEventsReferencing(id), ...stored]);
}

async function deletedEvent(event: Event | null): Promise<boolean> {
  if (!event) return false;
  const { isEventDeleted } = await import('../deletions');
  return isEventDeleted(event);
}

export async function cacheGetEvent(id: string): Promise<Event | null> {
  const cache = await openCache();
  const res = await cache.match(`/event/${id.toLowerCase()}`);
  if (!res) return null;
  try {
    const event = ingestEvent(await res.json());
    if (event && (await deletedEvent(event))) {
      await cacheDeleteEvent(event.id);
      return null;
    }
    return event;
  } catch {
    return null;
  }
}

export async function cachePutEvent(event: Event): Promise<void> {
  const verified = ingestEvent(event);
  if (!verified) return;
  if (isIdentityKind(verified.kind)) {
    rememberEvents([verified]);
    // Contact and mute lists are large, so other people's stay out of the map.
    // The viewer's own lists are stored whenever a newer copy arrives, including
    // after the login load has finished.
    const viewerList = verified.kind === KIND.CONTACT_LIST || verified.kind === KIND.MUTE;
    const viewer = getSelectorContext().viewerPubkey.trim().toLowerCase();
    if (!viewerList || (viewer && verified.pubkey.toLowerCase() === viewer)) {
      rememberIdentityEvent(verified);
    }
    return;
  }
  if (!CACHE_KINDS.includes(verified.kind as (typeof CACHE_KINDS)[number])) return;
  if (await deletedEvent(verified)) {
    await cacheDeleteEvent(verified.id);
    return;
  }
  rememberEvents([verified]);
  const cache = await openCache();
  const body = JSON.stringify(verified);
  await cache.put(
    `/event/${verified.id}`,
    new Response(body, { headers: { 'Content-Type': 'application/json' } })
  );
  noteSocialIndex(verified);
  const m = meta();
  if (!m.ids.includes(verified.id)) {
    m.ids.push(verified.id);
    m.bytes += body.length;
    saveMeta(m);
  }
}

export async function cachePutMany(events: Event[]): Promise<void> {
  await Promise.all(events.map((e) => cachePutEvent(e)));
}

export async function cacheDeleteEvent(id: string): Promise<void> {
  const cache = await openCache();
  const key = `/event/${id.toLowerCase()}`;
  const res = await cache.match(key);
  if (!res) return;
  const bodyLen = (await res.clone().text()).length;
  await cache.delete(key);
  const m = meta();
  m.ids = m.ids.filter((x) => x !== id.toLowerCase());
  m.bytes = Math.max(0, m.bytes - bodyLen);
  saveMeta(m);
}

/** Scrub one event from Cache Storage + session memory (hide / unmute heal). */
export async function scrubCachedEvent(id: string): Promise<void> {
  memoryForgetEvent(id);
  await cacheDeleteEvent(id);
}

/** Scrub every cached event by author (kind 10000 `p` mute). */
export async function scrubCachedAuthor(pubkey: string): Promise<number> {
  const pk = pubkey.trim().toLowerCase();
  if (!pk) return 0;
  const forgotten = memoryForgetByPubkey(pk);
  const cache = await openCache();
  const m = meta();
  const keep: string[] = [];
  let removed = 0;
  for (const id of m.ids) {
    const res = await cache.match(`/event/${id}`);
    if (!res) continue;
    try {
      const raw = (await res.json()) as { pubkey?: string };
      if ((raw.pubkey ?? '').toLowerCase() === pk) {
        const bodyLen = (await res.clone().text()).length;
        await cache.delete(`/event/${id}`);
        m.bytes = Math.max(0, m.bytes - bodyLen);
        removed += 1;
        continue;
      }
    } catch {
      /* keep */
    }
    keep.push(id);
  }
  m.ids = keep;
  saveMeta(m);
  return forgotten + removed;
}

export async function cacheScanText(q: string, limit = 100): Promise<Event[]> {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  const cache = await openCache();
  const m = meta();
  const out: Event[] = [];
  for (const id of [...m.ids].reverse()) {
    if (out.length >= limit) break;
    const res = await cache.match(`/event/${id}`);
    if (!res) continue;
    const e = ingestEvent(await res.json());
    if (!e) continue;
    const hay = `${e.content}\n${e.tags.flat().join('\n')}`.toLowerCase();
    if (hay.includes(needle)) out.push(e);
  }
  return pruneToLatestReplaceables(out);
}

export async function cacheScanByKind(kind: number, limit = 100): Promise<Event[]> {
  const cache = await openCache();
  const m = meta();
  const out: Event[] = [];
  for (const id of [...m.ids].reverse()) {
    if (out.length >= limit) break;
    const res = await cache.match(`/event/${id}`);
    if (!res) continue;
    const e = ingestEvent(await res.json());
    if (e && e.kind === kind) out.push(e);
  }
  return pruneToLatestReplaceables(out);
}

/** Newest cached replaceable/addressable event for kind + author + d (NIP-01 #d variants). */
export async function cacheFindByAddress(
  kind: number,
  pubkey: string,
  d: string,
  opts?: { deep?: boolean }
): Promise<Event | null> {
  const pk = pubkey.toLowerCase();
  const wanted = new Set(dTagVariants(d));
  const normalized = normalizeDTag(d);
  if (normalized) wanted.add(normalized);
  if (d.trim()) wanted.add(d.trim());

  const { isEventDeleted } = await import('../deletions');
  let best: Event | null = memoryFindByAddress(kind, pk, d);
  const consider = (e: Event | null) => {
    if (!e || e.kind !== kind || e.pubkey !== pk) return;
    if (isEventDeleted(e)) return;
    const ed = firstTag(e, 'd') ?? '';
    if (!wanted.has(ed) && !wanted.has(normalizeDTag(ed))) return;
    if (!best || isNewerReplaceable(e, best)) best = e;
  };

  // Memory already has shelf/search hits — skip the slow Cache Storage scan when present.
  if (best && isEventDeleted(best)) best = null;
  if (best) return best;

  // Landing snapshot is small and already hydrated for the home feed — check before O(n) id scan.
  const landing = await cacheGetLandingSnapshot();
  if (landing) {
    for (const e of landing.publications) consider(e);
    for (const e of landing.referenced ?? []) consider(e);
    for (const shelf of landing.shelves ?? []) for (const e of shelf.events) consider(e);
  }
  if (best) return best;

  // Default: skip the full Cache Storage walk — it blocks wiki/nav for seconds on a warm cache.
  if (!opts?.deep) return null;

  const cache = await openCache();
  const m = meta();
  for (const id of [...m.ids].reverse()) {
    const res = await cache.match(`/event/${id}`);
    if (!res) continue;
    consider(ingestEvent(await res.json()));
  }

  return best;
}

export function cacheSizeHuman(): string {
  const m = meta();
  if (m.bytes < 1024) return `${m.bytes} B`;
  if (m.bytes < 1024 * 1024) return `${(m.bytes / 1024).toFixed(1)} KB`;
  return `${(m.bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function clearEventCache(): Promise<void> {
  await caches.delete(CACHE_NAME);
  try {
    await caches.delete('alexandria-images-v1');
  } catch {
    /* ignore */
  }
  localStorage.removeItem(META_KEY);
  localStorage.removeItem(SEARCH_KEYS_META);
  clearIdentityCache();
  searchMemory.clear();
  profilePageMemory.clear();
  try {
    localStorage.removeItem('alexandria-profile-thumbs');
  } catch {
    /* ignore */
  }
}
