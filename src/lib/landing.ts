import type { Event, Filter } from 'nostr-tools';
import { GITCITADEL_CURATOR_NPUB, KIND } from './constants';
import { GITCITADEL_CURATOR_HEX } from './hex';
import { humanizeTag } from './cover-fallback';
import { landingLabels } from './labels';
import {
  LIBRARY_KIND_TAGS,
  addressPath,
  isLibraryHighlight,
  libraryAddresses,
  newestCommentPerWork,
  newestHighlightPerAddress,
  parseAddress,
  referencedLibraryAddress,
  referencedSectionAddress
} from './library-scope';
import { displayTitle } from './metadata';
import { filterRenderableCatalogEvents, isRenderableCatalogEvent } from './catalog-visibility';
import { filterDeletedEvents, refreshDeletionsFor } from './deletions';
import { followPubkeysFromMetadata } from './mute';
import { deprecatedListD } from './nip51-deprecated-lists';
import { compareReplaceableNewestFirst, pruneToLatestReplaceables, putNewest } from './nostr/replaceable';
import { newestRatingPerPublication, PUBLICATION_RATING_MARKS } from './ratings';
import {
  cacheGetLandingSnapshot,
  cachePutLandingSnapshot,
  cacheScanByKind,
  type LandingShelfSnap,
  type LandingSnapshot
} from './nostr/cache';
import { fetchByAddress, fetchByIds, poolMap } from './nostr/fetch';
import { loadCatalogRecent } from './catalog-hub';
import { guideLibraryRelays } from './starter-guides';
import { mercuryFilter } from './nostr/mercury';
import { relayPool } from './nostr/pool';
import {
  documentStack,
  highlightStack,
  publicationSearchStack,
  socialSearchStack,
  socialStack,
  viewerOutboxStack
} from './nostr/selector';
import { memoryFindByAddress, rememberEvents } from './nostr/event-memory';
import { warmAddress, warmNavEvent } from './nav-warm';
import { isReadingPlanIndex } from './index-scope';
import { eventAddress, firstTag, isTopLevel30040 } from './nostr/verify';
import {
  assignShelves,
  bookshelfChipsFromDirectories,
  isViewerBoundShelfId,
  membershipsFromEvents,
  dedupeLandingShelfEvents,
  isRetiredLandingShelfId,
  SHELF_TITLES,
  topLevelShelfEvents,
  type Membership,
  type Shelf
} from './shelves';
import { highlightFocusQuote, highlightFocusSectionAddress } from './highlight-open';
import { session } from './stores/session';

export type LandingView = LandingSnapshot & {
  subjects: string[];
  shelves: LandingShelfSnap[];
  labels: string[];
  viewerPubkey?: string | null;
};

export { warmAddress, warmNavEvent } from './nav-warm';

/** Race `work` against a timeout without logging after `work` already won. */
function raceWithTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => T,
  warn?: string
): Promise<T> {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (warn) console.warn(warn);
      resolve(onTimeout());
    }, ms);
  });
  return Promise.race([
    work.then((value) => {
      settled = true;
      if (timer) clearTimeout(timer);
      return value;
    }),
    timeout
  ]);
}

const EMPTY_SHELF_PACK: ShelfLabelPack = { shelves: [], labels: [] };

function isEmptyShelfPack(pack: ShelfLabelPack): boolean {
  return !shelvesHaveCovers(pack.shelves) && !pack.labels.length;
}

/**
 * Await a shelf pack with a soft timeout. When the first attempt times out or
 * returns empty, wait once more on the same in-flight work (covers late
 * membership/resolve). Optionally start one fresh attempt if still empty.
 */
export async function raceShelfPackWithEmptyRetry(
  work: Promise<ShelfLabelPack>,
  opts?: {
    timeoutMs?: number;
    label?: string;
    /** Start a new load when the in-flight work also settled empty. */
    fresh?: () => Promise<ShelfLabelPack>;
  }
): Promise<ShelfLabelPack> {
  const ms = opts?.timeoutMs ?? 8_000;
  const label = opts?.label ?? 'shelves';
  let pack = await raceWithTimeout(
    work,
    ms,
    () => EMPTY_SHELF_PACK,
    `[alexandria:landing] ${label} timed out after ${ms}ms`
  );
  if (!isEmptyShelfPack(pack)) return pack;

  // Soft timeout already fired — do not cut the same promise again; wait for it.
  console.info(`[alexandria:landing] ${label} empty — retrying once (await in-flight)`);
  try {
    pack = await work;
  } catch (err) {
    console.warn(`[alexandria:landing] ${label} in-flight retry failed`, err);
    pack = EMPTY_SHELF_PACK;
  }
  if (!isEmptyShelfPack(pack) || !opts?.fresh) return pack;

  console.info(`[alexandria:landing] ${label} still empty — starting one fresh attempt`);
  return raceWithTimeout(
    opts.fresh(),
    ms,
    () => EMPTY_SHELF_PACK,
    `[alexandria:landing] ${label} fresh retry timed out after ${ms}ms`
  );
}

function currentViewerPubkey(): string | null {
  return session.getPubkey()?.toLowerCase() ?? null;
}

function sameViewer(cached: LandingView | LandingSnapshot | null | undefined, viewer: string | null): boolean {
  if (!cached) return false;
  // Legacy snapshots without viewerPubkey are treated as anonymous-only.
  const cachedViewer = cached.viewerPubkey === undefined ? null : cached.viewerPubkey;
  return (cachedViewer ?? null) === (viewer ?? null);
}

function landingHasPaint(view: LandingView | LandingSnapshot): boolean {
  return !!(
    view.publications?.length ||
    view.highlights?.length ||
    view.comments?.length ||
    (view.ratings?.length ?? 0) ||
    (view.shelves ?? []).some((s) => s.events.length) ||
    (view.labels?.length ?? 0)
  );
}

function shelvesHaveCovers(shelves: LandingShelfSnap[] | undefined): boolean {
  return (shelves ?? []).some((s) => s.events.length > 0);
}

/**
 * Persist as soon as we have something to show — do not wait for resolveReferenced.
 * Never replace a snapshot that has shelf covers with a later paint that only has feeds.
 */
function persistLandingSoon(view: LandingView): void {
  if (!landingHasPaint(view)) return;
  void (async () => {
    try {
      const prev = await cacheGetLandingSnapshot();
      const viewer = view.viewerPubkey === undefined ? null : view.viewerPubkey;
      const same = Boolean(prev && sameViewer(prev, viewer));
      // Never merge another identity's mine/follows shelves into this viewer's snapshot.
      const shelves = same
        ? mergeLandingShelves(prev!.shelves ?? [], view.shelves ?? [])
        : (view.shelves ?? []);
      const ratings =
        (view.ratings?.length ?? 0) > 0
          ? view.ratings
          : same
            ? (prev!.ratings ?? view.ratings ?? [])
            : (view.ratings ?? []);
      const labels =
        (view.labels?.length ?? 0) > 0
          ? view.labels
          : same
            ? (prev!.labels ?? view.labels ?? [])
            : (view.labels ?? []);
      await cachePutLandingSnapshot({
        ...view,
        shelves,
        ratings,
        labels
      });
    } catch {
      /* private mode / quota */
    }
  })();
}

export const LANDING_FEED_LIMIT = 10;
/** Keep extra landing rows so the Trust filter can still fill the visible 10. */
export const LANDING_FEED_CANDIDATE_LIMIT = 40;

/**
 * Warm pub/wiki pool for membership resolve, subjects, and feeds.
 * (From the network shelf is retired — no Mercury filler row.)
 */
export async function fetchLandingPublicationSeed(): Promise<Event[]> {
  const [mercury, wiki, catalog] = await Promise.allSettled([
    mercuryFilter({ kinds: [KIND.PUBLICATION], limit: 100 }),
    mercuryFilter({ kinds: [KIND.WIKI, KIND.SPEC], limit: 50 }),
    loadCatalogRecent(KIND.PUBLICATION, 100)
  ]);
  return mergeEvents(settled(catalog, []), settled(mercury, []), settled(wiki, []));
}

export function subjectsFromPublications(publications: Event[]): string[] {
  const subjectCounts = new Map<string, number>();
  for (const p of publications) {
    for (const t of p.tags.filter((x) => x[0] === 't' && x[1])) {
      const s = t[1]!.trim().replace(/^#+/u, '').trim();
      if (!s) continue;
      subjectCounts.set(s, (subjectCounts.get(s) ?? 0) + 1);
    }
  }
  return [...subjectCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([t]) => t);
}

export function preferLive<T>(live: T[], cached: T[] | undefined): T[] {
  return live.length ? live : (cached ?? []);
}

function mergeEvents(...lists: Event[][]): Event[] {
  const byId = new Map<string, Event>();
  for (const list of lists) {
    for (const event of list) byId.set(event.id, event);
  }
  return pruneToLatestReplaceables([...byId.values()]);
}

/**
 * Progressive landing paints often replace a full shelf set with a thinner intermediate
 * (e.g. My shelf only). Union shelves/events so the UI does not flicker fewer→more→fewer.
 * Callers should still replace wholesale on identity change or final snapshot.
 * Always re-orders and cross-shelf dedupes via {@link dedupeLandingShelfEvents}.
 * Retired rows (From the network) are dropped.
 */
export function mergeLandingShelves(
  prev: LandingShelfSnap[],
  next: LandingShelfSnap[]
): LandingShelfSnap[] {
  const livePrev = prev.filter((s) => !isRetiredLandingShelfId(s.id));
  const liveNext = next.filter((s) => !isRetiredLandingShelfId(s.id));
  if (!livePrev.length) return dedupeLandingShelfEvents(liveNext);
  if (!liveNext.length) return dedupeLandingShelfEvents(livePrev);
  const prevById = new Map(livePrev.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: LandingShelfSnap[] = [];
  for (const shelf of liveNext) {
    seen.add(shelf.id);
    const older = prevById.get(shelf.id);
    const merged = older ? mergeEvents(older.events, shelf.events) : shelf.events;
    // Progressive packs often omit chips — keep prior guide/mine chips until a
    // later pack ships its own list.
    const chips = shelf.chips?.length ? shelf.chips : older?.chips;
    out.push({
      ...shelf,
      ...(chips?.length ? { chips } : {}),
      // Promote/collapse so interim chapter covers do not stick after a better pack arrives.
      events: topLevelShelfEvents(merged, merged)
    });
  }
  for (const shelf of livePrev) {
    if (seen.has(shelf.id)) continue;
    out.push(shelf);
  }
  return dedupeLandingShelfEvents(out);
}

function settled<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === 'fulfilled' ? result.value : fallback;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const current = out[i]!;
    out[i] = out[j]!;
    out[j] = current;
  }
  return out;
}

function byNewest(a: Event, b: Event): number {
  return compareReplaceableNewestFirst(a, b);
}

/**
 * Fewer than 10: all items, newest first.
 * 10+: pin the 3 newest, shuffle the rest with a UNIX-timestamp seed.
 */
export function orderShelfCovers(events: Event[], unixSeconds: number): Event[] {
  const newest = filterRenderableCatalogEvents(events).sort(byNewest);
  if (newest.length < 10) return newest;
  return [...newest.slice(0, 3), ...shuffle(newest.slice(3), unixSeconds)];
}

/** Frozen for this SPA page load so Home cover order stays stable until a full reload. */
let coverShuffleSeed: number | null = null;

/** Session UNIX seed for {@link orderShelfCovers} (same value until the document reloads). */
export function landingCoverSeed(): number {
  if (coverShuffleSeed == null) coverShuffleSeed = Math.floor(Date.now() / 1000);
  return coverShuffleSeed;
}

export function withSubjects(snap: LandingSnapshot): LandingView {
  // Mercury "recent" pubs often lack t-tags; shelf covers (and wiki/spec in
  // publications) are the reliable source for landing subject chips.
  const subjectKinds = new Set<number>([KIND.PUBLICATION, KIND.WIKI, KIND.SPEC]);
  const fromShelves = (snap.shelves ?? []).flatMap((s) => s.events ?? []);
  const pool = [...(snap.publications ?? []), ...fromShelves].filter((e) =>
    subjectKinds.has(e.kind)
  );
  return {
    ...snap,
    referenced: snap.referenced ?? [],
    shelves: snap.shelves ?? [],
    labels: snap.labels ?? [],
    ratings: snap.ratings ?? [],
    subjects: subjectsFromPublications(pool)
  };
}

export function titleForAddress(coord: string, referenced: Event[]): string {
  if (!coord) return 'Untitled';
  const hit = referenced.find((e) => eventAddress(e) === coord);
  if (hit) return displayTitle(hit);
  const parsed = parseAddress(coord);
  if (parsed?.d) return humanizeTag(parsed.d);
  return 'Untitled';
}

function publicationsListing(coord: string, referenced: Event[]): Event[] {
  return referenced.filter(
    (event) =>
      event.kind === KIND.PUBLICATION && event.tags.some((t) => t[0] === 'a' && t[1] === coord)
  );
}

/** Walk nested 30040 indexes until the top-level edition (same publisher). */
export function topLevelPublicationAddress(coord: string | null, referenced: Event[]): string | null {
  if (!coord) return null;
  const parsed = parseAddress(coord);
  if (!parsed) return null;
  if (parsed.kind === KIND.WIKI || parsed.kind === KIND.SPEC) return coord;

  const pubs = referenced.filter((e) => e.kind === KIND.PUBLICATION);
  let current = coord;
  let currentPk = parsed.pubkey;
  for (let i = 0; i < 5; i++) {
    const parents = publicationsListing(current, referenced);
    if (!parents.length) {
      return parseAddress(current)?.kind === KIND.PUBLICATION ? current : null;
    }
    const sameAuthor = parents.filter((p) => p.pubkey === currentPk);
    const pool = sameAuthor.length ? sameAuthor : parents;
    const top = pool.find((p) => isTopLevel30040(p, pubs)) ?? pool[0]!;
    current = eventAddress(top);
    currentPk = top.pubkey;
    if (!sameAuthor.length || isTopLevel30040(top, pubs)) return current;
  }
  return current;
}

export function displayRefTitle(event: Event, referenced: Event[]): string {
  const section = referencedSectionAddress(event);
  const work = referencedLibraryAddress(event);
  const top =
    topLevelPublicationAddress(section ?? work, referenced) ??
    (work && parseAddress(work)?.kind !== KIND.SECTION ? work : null);

  if (section) {
    const pubTitle = top ? titleForAddress(top, referenced) : '';
    const secTitle = titleForAddress(section, referenced);
    if (pubTitle && secTitle && pubTitle !== secTitle) return `${pubTitle}: ${secTitle}`;
    return pubTitle || secTitle || 'Untitled';
  }
  if (top) return titleForAddress(top, referenced);
  if (work) return titleForAddress(work, referenced);
  return 'Untitled';
}

export function publisherForAddress(coord: string, referenced: Event[]): string {
  const hit = referenced.find((e) => eventAddress(e) === coord);
  if (hit) return hit.pubkey;
  return parseAddress(coord)?.pubkey ?? '';
}

/**
 * Seed event-memory before SPA nav so Publication/Wiki paint without a relay round-trip.
 * Prefer resolved `referenced` hits; also re-assert any matching address already in memory (shelves).
 */
export function warmLandingRef(event: Event, referenced: Event[]): void {
  const work = referencedLibraryAddress(event);
  const section = referencedSectionAddress(event);
  const top = topLevelPublicationAddress(section ?? work, referenced);
  const coords = [top, work, section].filter((c): c is string => !!c);
  const hits = referenced.filter((e) => coords.includes(eventAddress(e)));
  const fromMem: Event[] = [];
  for (const coord of coords) {
    const hit = warmAddress(coord);
    if (hit) fromMem.push(hit);
  }
  const pooled = [...hits, ...fromMem, event];
  rememberEvents(pooled);
  const paint =
    (top && pooled.find((e) => eventAddress(e) === top)) ||
    (work && pooled.find((e) => eventAddress(e) === work)) ||
    pooled.find((e) => e.kind === KIND.PUBLICATION) ||
    null;
  if (paint) warmNavEvent(paint);
}

/**
 * Library work a landing interaction opens, when that event is present and renderable.
 * Address-only a-tags (orphans) return null so we do not link to missing pages.
 */
export function landingRefTarget(event: Event, referenced: Event[]): Event | null {
  const work = referencedLibraryAddress(event);
  const section = referencedSectionAddress(event);
  const top = topLevelPublicationAddress(section ?? work, referenced);
  const coord = top ?? work;
  if (!coord) return null;
  const parsed = parseAddress(coord);
  // Section coordinates map to /publication/… and 404 without a real edition.
  if (!parsed || parsed.kind === KIND.SECTION) return null;
  const hit = referenced.find((e) => eventAddress(e) === coord);
  if (!hit || !isRenderableCatalogEvent(hit)) return null;
  return hit;
}

export function landingRefHasRenderableTarget(event: Event, referenced: Event[]): boolean {
  return landingRefTarget(event, referenced) != null;
}

/** Path to the work page top (no deep-link query). */
export function pathForRef(event: Event, referenced: Event[]): string | null {
  const target = landingRefTarget(event, referenced);
  return target ? addressPath(eventAddress(target)) : null;
}

/** Path that opens/scrolls to this highlight, review, or comment on the work page. */
export function focusHrefForRef(event: Event, referenced: Event[]): string | null {
  const path = pathForRef(event, referenced);
  if (!path) return null;
  const params = new URLSearchParams();
  if (event.kind === KIND.COMMENT || event.kind === KIND.TEXT_NOTE) {
    params.set('comment', event.id.toLowerCase());
  } else if (event.kind === KIND.RATING) {
    params.set('rating', event.id.toLowerCase());
  } else if (event.kind === KIND.HIGHLIGHT) {
    const section = highlightFocusSectionAddress(event);
    if (section) params.set('section', section);
    const q = highlightFocusQuote(event);
    if (q) params.set('quote', q);
    params.set('read', '1');
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function fetchParentsOfAddresses(addrs: string[]): Promise<Event[]> {
  const unique = [...new Set(addrs.map((a) => a.trim()).filter(Boolean))].slice(0, 40);
  if (!unique.length) return [];
  const filter: Filter = { kinds: [KIND.PUBLICATION], '#a': unique, limit: 80 };
  let hits = await mercuryFilter(filter);
  if (!hits.length) {
    try {
      hits = await relayPool.query(documentStack(), [filter], 4_000, 3);
    } catch {
      hits = [];
    }
  }
  return hits.filter((e) => e.kind === KIND.PUBLICATION);
}

/**
 * Pull containing indexes into `byAddr` so nested chapters can promote to editions.
 * A few hops cover bible-style trees (chapter → book → testament → bible).
 */
async function enrichPublicationParents(byAddr: Map<string, Event>, hops = 3): Promise<void> {
  for (let hop = 0; hop < hops; hop++) {
    const addrs = [...byAddr.keys()];
    if (!addrs.length) break;
    const parents = await fetchParentsOfAddresses(addrs);
    let added = 0;
    for (const parent of parents) {
      const addr = eventAddress(parent);
      const prev = byAddr.get(addr);
      putNewest(byAddr, addr, parent);
      if (!prev) added += 1;
    }
    if (!added) break;
  }
  rememberEvents([...byAddr.values()]);
}

/** Resolve Mercury/cache pubs to top-level edition covers (fetch parents when needed). */
export async function resolveTopLevelShelfEvents(
  events: Event[],
  opts?: { excludePubkeys?: Set<string> }
): Promise<Event[]> {
  const exclude = opts?.excludePubkeys;
  const pubs = events.filter((e) => {
    if (e.kind !== KIND.PUBLICATION) return false;
    if (exclude?.has(e.pubkey.toLowerCase())) return false;
    return true;
  });
  if (!pubs.length) return [];
  const byAddr = new Map<string, Event>();
  for (const e of pubs) putNewest(byAddr, eventAddress(e), e);
  await enrichPublicationParents(byAddr);
  const pool = [...byAddr.values()];
  // Only confirmed roots in this pool — nested chapters whose parents never arrived stay out.
  return topLevelShelfEvents(pubs, pool).filter((e) => isTopLevel30040(e, pool));
}

/** Top-level (or outermost known) 30040 that contains `childAddr` via nested `a` tags. */
export async function fetchContainingPublication(
  childAddr: string,
  hops = 0
): Promise<Event | null> {
  const chain = await fetchSuperindexes(childAddr, hops);
  return chain.length ? chain[chain.length - 1]! : null;
}


function dedupeSuperindexPaths(paths: Event[][]): Event[][] {
  const seen = new Set<string>();
  const out: Event[][] = [];
  for (const path of paths) {
    const key = path.map((event) => eventAddress(event).toLowerCase()).join('>');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(path);
  }
  return out;
}

/**
 * Every containing path for `childAddr`, each outermost → nearest parent.
 * A 30040 or 30041 listed by more than one index yields one trail per path.
 */
export function collectSuperindexPaths(
  childAddr: string,
  parentsByChild: Map<string, Event[]>,
  maxHops = 8,
  maxPaths = 16
): Event[][] {
  const start = childAddr.trim().toLowerCase();
  if (!start) return [];
  const paths: Event[][] = [];

  const walk = (
    addr: string,
    trailNearestFirst: Event[],
    seen: Set<string>,
    hop: number
  ): void => {
    if (paths.length >= maxPaths) return;
    const parents = (parentsByChild.get(addr) ?? []).filter((parent) => {
      const parentAddr = eventAddress(parent).toLowerCase();
      return parentAddr !== addr && !seen.has(parentAddr);
    });
    if (!parents.length || hop >= maxHops) {
      if (trailNearestFirst.length) paths.push([...trailNearestFirst].reverse());
      return;
    }
    for (const parent of parents) {
      const parentAddr = eventAddress(parent).toLowerCase();
      const nextSeen = new Set(seen);
      nextSeen.add(parentAddr);
      walk(parentAddr, [...trailNearestFirst, parent], nextSeen, hop + 1);
    }
  };

  walk(start, [], new Set([start]), 0);
  return dedupeSuperindexPaths(paths);
}

async function fetchDirectSuperindexes(childAddr: string): Promise<Event[]> {
  const current = childAddr.trim();
  if (!current) return [];
  const parsed = parseAddress(current);
  if (!parsed || (parsed.kind !== KIND.SECTION && parsed.kind !== KIND.PUBLICATION)) {
    return [];
  }
  const filter: Filter = { kinds: [KIND.PUBLICATION], '#a': [current], limit: 20 };
  let hits = await mercuryFilter(filter);
  if (!hits.length) hits = await relayPool.query(documentStack(), [filter]);
  return hits.filter((event) => eventAddress(event).toLowerCase() !== current.toLowerCase());
}

/** All containing paths for a 30040 or 30041, each outermost → nearest. */
export async function fetchSuperindexPaths(childAddr: string, startHop = 0): Promise<Event[][]> {
  const start = childAddr.trim();
  if (!start) return [];
  const parentsByChild = new Map<string, Event[]>();
  const seen = new Set<string>([start.toLowerCase()]);
  let frontier = [start];

  for (let hop = startHop; hop < startHop + 8 && frontier.length; hop++) {
    const next: string[] = [];
    for (const addr of frontier) {
      const parents = await fetchDirectSuperindexes(addr);
      parentsByChild.set(addr.toLowerCase(), parents);
      for (const parent of parents) {
        const parentAddr = eventAddress(parent);
        const key = parentAddr.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(parentAddr);
      }
    }
    frontier = next;
  }
  return collectSuperindexPaths(start, parentsByChild);
}

/**
 * When a verse sits in both a bible chapter and a reading-plan day, walk the
 * bible first so inbound verse links open Douay / KJV rather than a plan.
 */
export function preferCanonicalContainingParents(parents: Event[]): Event[] {
  return [...parents].sort((a, b) => containingParentRank(a) - containingParentRank(b));
}

function containingParentRank(event: Event): number {
  if (isReadingPlanIndex(event)) return 1;
  const d = (firstTag(event, 'd') ?? '').trim().toLowerCase();
  if (d.startsWith('biblestr-plan-')) return 1;
  return 0;
}

/**
 * Indexes that contain `childAddr` via an `a`-tag, nearest parent first
 * (e.g. Numbers ch. 7 → Book of Numbers → Old Testament → …).
 */
export async function fetchSuperindexes(childAddr: string, startHop = 0): Promise<Event[]> {
  const chain: Event[] = [];
  const seen = new Set<string>([childAddr.trim().toLowerCase()]);
  let current = childAddr.trim();
  if (!current) return chain;

  for (let hop = startHop; hop < startHop + 8; hop++) {
    const parsed = parseAddress(current);
    if (!parsed || (parsed.kind !== KIND.SECTION && parsed.kind !== KIND.PUBLICATION)) {
      break;
    }
    const filter: Filter = { kinds: [KIND.PUBLICATION], '#a': [current], limit: 20 };
    let hits = await mercuryFilter(filter);
    if (!hits.length) hits = await relayPool.query(documentStack(), [filter]);
    const parents = hits.filter((event) => {
      const addr = eventAddress(event).toLowerCase();
      return addr !== current.toLowerCase() && !seen.has(addr);
    });
    if (!parents.length) break;

    const sameAuthor = preferCanonicalContainingParents(
      parents.filter((p) => p.pubkey.toLowerCase() === parsed.pubkey)
    );
    if (!sameAuthor.length) {
      // Different publisher — surface direct containers and stop (match prior walker).
      for (const p of parents) {
        const addr = eventAddress(p).toLowerCase();
        if (seen.has(addr)) continue;
        seen.add(addr);
        chain.push(p);
      }
      break;
    }

    for (const p of sameAuthor) {
      const addr = eventAddress(p).toLowerCase();
      if (seen.has(addr)) continue;
      seen.add(addr);
      chain.push(p);
    }
    current = eventAddress(sameAuthor[0]!);
  }
  return chain;
}

export async function resolveReferenced(events: Event[], known: Event[]): Promise<Event[]> {
  const needed = new Set<string>();
  for (const event of events) {
    for (const addr of libraryAddresses(event)) needed.add(addr);
  }
  const byAddr = new Map<string, Event>();
  for (const event of known) putNewest(byAddr, eventAddress(event), event);

  const missing = [...needed].filter((addr) => !byAddr.has(addr)).slice(0, 40);
  if (missing.length) {
    const fetched = await poolMap(missing, 3, fetchByAddress);
    for (const event of fetched) {
      if (event) putNewest(byAddr, eventAddress(event), event);
    }
  }

  const children = [...needed].filter((addr) => {
    const parsed = parseAddress(addr);
    return parsed && (parsed.kind === KIND.SECTION || parsed.kind === KIND.PUBLICATION);
  });
  const parents = await poolMap(children.slice(0, 12), 2, fetchContainingPublication);
  for (const event of parents) {
    if (!event) continue;
    putNewest(byAddr, eventAddress(event), event);
    needed.add(eventAddress(event));
  }

  return [...needed].flatMap((addr) => {
    const event = byAddr.get(addr);
    return event ? [event] : [];
  });
}

const COMMENT_FILTERS: Filter[] = [
  { kinds: [KIND.COMMENT], '#K': LIBRARY_KIND_TAGS, limit: 100 },
  { kinds: [KIND.COMMENT], '#k': LIBRARY_KIND_TAGS, limit: 100 }
];

const HIGHLIGHT_FILTERS: Filter[] = [
  { kinds: [KIND.HIGHLIGHT], '#k': LIBRARY_KIND_TAGS, limit: 100 },
  { kinds: [KIND.HIGHLIGHT], '#K': LIBRARY_KIND_TAGS, limit: 100 }
];

const RATING_FILTERS: Filter[] = [
  { kinds: [KIND.RATING], '#k': [String(KIND.PUBLICATION)], limit: 100 },
  { kinds: [KIND.RATING], '#K': [String(KIND.PUBLICATION)], limit: 100 },
  { kinds: [KIND.RATING], '#m': [...PUBLICATION_RATING_MARKS], limit: 100 }
];

const LANDING_FEED_FILTERS: Filter[] = [
  ...COMMENT_FILTERS,
  ...HIGHLIGHT_FILTERS,
  ...RATING_FILTERS
];

function landingRatings(...lists: Event[][]): Event[] {
  return newestRatingPerPublication(mergeEvents(...lists)).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
}

function dedupeRelayUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of urls) {
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

/**
 * One combined REQ for comments/highlights/ratings so we do not fill all three
 * pool slots before shelves can run. When the first tranche of hosts is dead
 * (common: theforest / citadel / nostr.land), markRelayFailed cools them and a
 * second pass reaches sovbit / wine / pipe / personal relays.
 */
async function queryLandingFeeds(): Promise<{
  comments: Event[];
  highlights: Event[];
  ratings: Event[];
}> {
  const relays = dedupeRelayUrls([
    ...highlightStack(),
    ...socialStack(),
    ...socialSearchStack()
  ]);
  const run = (includeCooling: boolean): Promise<Event[]> =>
    relayPool.query(relays, LANDING_FEED_FILTERS, 6_000, 6, undefined, {
      priority: true,
      includeCooling
    });

  let batch = await run(false);
  if (!batch.length) {
    console.info('[alexandria:landing] feed query empty — retrying next relay tranche');
    batch = await run(false);
  }
  if (!batch.length) {
    console.info('[alexandria:landing] feed query still empty — retrying cooled relays');
    batch = await run(true);
  }

  const comments: Event[] = [];
  const highlights: Event[] = [];
  const ratings: Event[] = [];
  for (const event of batch) {
    if (event.kind === KIND.COMMENT) comments.push(event);
    else if (event.kind === KIND.HIGHLIGHT) highlights.push(event);
    else if (event.kind === KIND.RATING) ratings.push(event);
  }
  console.info('[alexandria:landing] feed query', {
    comments: comments.length,
    highlights: highlights.length,
    ratings: ratings.length,
    relaysTried: Math.min(6, relays.length)
  });
  return { comments, highlights, ratings };
}

async function fillShelfPublicationsLocally(
  missingAddrs: string[],
  byAddr: Map<string, Event>
): Promise<void> {
  // Fast local only — never O(n) Cache Storage scans per address (that hung My shelf).
  let landing: LandingSnapshot | null = null;
  try {
    landing = await cacheGetLandingSnapshot();
  } catch {
    landing = null;
  }
  const landingPool: Event[] = [];
  if (landing) {
    landingPool.push(...(landing.publications ?? []));
    landingPool.push(...(landing.referenced ?? []));
    for (const shelf of landing.shelves ?? []) landingPool.push(...shelf.events);
  }
  for (const addr of missingAddrs) {
    if (byAddr.has(addr)) continue;
    const parsed = parseAddress(addr);
    if (!parsed || parsed.kind !== KIND.PUBLICATION) continue;
    if (!parsed.d?.trim()) continue;
    let event = memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d);
    if (!event) {
      for (const e of landingPool) {
        if (e.kind !== KIND.PUBLICATION) continue;
        if (eventAddress(e) === addr) {
          event = e;
          break;
        }
      }
    }
    if (event?.kind === KIND.PUBLICATION) putNewest(byAddr, addr, event);
  }
}

async function resolveShelfPublications(
  memberships: Membership[],
  known: Event[],
  opts?: {
    networkBudgetMs?: number;
    maxAddrs?: number;
    maxGroups?: number;
  }
): Promise<Map<string, Event>> {
  const byAddr = new Map<string, Event>();
  for (const event of known) {
    if (event.kind === KIND.PUBLICATION) putNewest(byAddr, eventAddress(event), event);
  }

  const maxAddrs = opts?.maxAddrs ?? 48;
  const maxGroups = opts?.maxGroups ?? 4;
  const networkBudgetMs = opts?.networkBudgetMs ?? 6_000;
  const curator = GITCITADEL_CURATOR_HEX;

  // Reserve address slots for curator memberships — viewer bookmarks alone
  // used to fill maxAddrs and leave Guides without enough covers to scroll.
  const curatorMissing: string[] = [];
  const otherMissing: string[] = [];
  const seenMissing = new Set<string>();
  for (const m of memberships) {
    if (!m.address || byAddr.has(m.address) || seenMissing.has(m.address)) continue;
    seenMissing.add(m.address);
    if (m.author === curator) curatorMissing.push(m.address);
    else otherMissing.push(m.address);
  }
  // Guides often list many folder pubs — keep most of the budget for the curator.
  const curatorReserve = Math.min(36, Math.max(16, Math.floor((maxAddrs * 2) / 3)));
  const curatorTake = curatorMissing.slice(0, curatorReserve);
  const missingAddrs = [
    ...curatorTake,
    ...otherMissing.slice(0, Math.max(0, maxAddrs - curatorTake.length))
  ];

  await fillShelfPublicationsLocally(missingAddrs, byAddr);

  const stillMissing = missingAddrs.filter((addr) => !byAddr.has(addr));
  const localHits = missingAddrs.length - stillMissing.length;
  const localHitRate = missingAddrs.length ? localHits / missingAddrs.length : 1;

  async function resolveMembershipIds(): Promise<void> {
    const missingIds = [...new Set(memberships.flatMap((m) => (m.eventId ? [m.eventId] : [])))];
    if (!missingIds.length) return;
    try {
      const byId = new Map(
        (await Promise.race([
          fetchByIds(missingIds.slice(0, 12), 2),
          new Promise<Event[]>((resolve) => setTimeout(() => resolve([]), 2500))
        ])).map((e) => [e.id, e])
      );
      for (const membership of memberships) {
        if (membership.address) continue;
        if (!membership.eventId) continue;
        const event = byId.get(membership.eventId);
        if (event?.kind === KIND.PUBLICATION) {
          membership.address = eventAddress(event);
          putNewest(byAddr, membership.address, event);
        }
      }
    } catch {
      /* id resolve soft-fail */
    }
  }

  // Warm snapshot already covered address memberships — skip Mercury/WS gap-fill.
  if (!stillMissing.length) {
    await resolveMembershipIds();
    return byAddr;
  }
  // High local hit rate: fewer author groups so we do not starve the pool.
  const effectiveMaxGroups =
    localHitRate >= 0.75 ? Math.min(2, maxGroups) : maxGroups;

  const run = async (): Promise<void> => {
    type AuthorGroup = { pubkey: string; ds: string[]; curator: boolean };
    const groups = new Map<string, AuthorGroup>();
    for (const addr of stillMissing) {
      if (byAddr.has(addr)) continue;
      const parsed = parseAddress(addr);
      if (!parsed || parsed.kind !== KIND.PUBLICATION) continue;
      if (!parsed.d?.trim()) continue;
      const g =
        groups.get(parsed.pubkey) ?? {
          pubkey: parsed.pubkey,
          ds: [],
          curator: false
        };
      if (!g.ds.includes(parsed.d)) g.ds.push(parsed.d);
      if (curatorTake.includes(addr)) g.curator = true;
      groups.set(parsed.pubkey, g);
    }

    // Prefer curator publication authors so maxGroups cannot drop those covers.
    const orderedGroups = [...groups.values()].sort((a, b) => Number(b.curator) - Number(a.curator));

    await poolMap(orderedGroups.slice(0, effectiveMaxGroups), 2, async (group) => {
      const dValues = group.ds.slice(0, 24);
      if (!dValues.length) return;
      const filter = {
        kinds: [KIND.PUBLICATION],
        authors: [group.pubkey],
        '#d': dValues,
        limit: Math.min(100, dValues.length)
      };
      try {
        for (const event of await mercuryFilter(filter)) {
          if (event.kind === KIND.PUBLICATION) putNewest(byAddr, eventAddress(event), event);
        }
      } catch {
        /* mercury soft-fail */
      }
      const still = dValues.filter((d) => !byAddr.has(`${KIND.PUBLICATION}:${group.pubkey}:${d}`));
      if (!still.length) return;
      const relays = publicationSearchStack();
      try {
        const ws = await relayPool.query(
          relays,
          [{ kinds: [KIND.PUBLICATION], authors: [group.pubkey], '#d': still, limit: still.length }],
          2500,
          5,
          undefined,
          { priority: true, includeCooling: true }
        );
        for (const event of ws) {
          if (event.kind === KIND.PUBLICATION) putNewest(byAddr, eventAddress(event), event);
        }
      } catch {
        /* relay soft-fail */
      }
    });

    await resolveMembershipIds();
  };

  await raceWithTimeout(
    run(),
    networkBudgetMs,
    () => undefined,
    `[alexandria:landing] resolveShelfPublications budget exhausted ${networkBudgetMs}`
  );

  return byAddr;
}

type ShelfMembershipPack = {
  liveLabels: Event[];
  liveBookmarks: Event[];
  liveDirs: Event[];
};

const EMPTY_MEMBERSHIP: ShelfMembershipPack = {
  liveLabels: [],
  liveBookmarks: [],
  liveDirs: []
};

/** Labels/bookmarks/directories for landing shelves — started in parallel with feed queries. */
async function fetchShelfMembershipEvents(): Promise<ShelfMembershipPack> {
  const social = socialStack();
  const document = documentStack();
  const outbox = viewerOutboxStack();
  const curator = GITCITADEL_CURATOR_HEX;
  const viewer = session.getPubkey();
  // Do NOT fetch unscoped bookmarks — a few fat 10003s expand into tens of thousands of
  // memberships and starve cover resolve / rate-limit personal outboxes.
  const navOpts = { priority: true, includeCooling: true } as const;
  const [socialLabels, socialCuratorLabels] = await Promise.allSettled([
    relayPool.query(social, [{ kinds: [KIND.LABEL], limit: 40 }], 2500, 4, undefined, navOpts),
    relayPool.query(
      social,
      [{ kinds: [KIND.LABEL], authors: [curator], limit: 80 }],
      2500,
      4,
      undefined,
      navOpts
    )
  ]);
  // Curator directories are required for From the guides covers. An unscoped
  // limit:40 sample often misses them while chips still paint from starter-guides.
  const [dirWs, curatorDirs, myBookmarks, myDirs, myOutboxLists] = await Promise.allSettled([
    relayPool.query(
      document,
      [{ kinds: [KIND.DIRECTORY], limit: 40 }],
      2500,
      4,
      undefined,
      navOpts
    ),
    relayPool.query(
      guideLibraryRelays(),
      [{ kinds: [KIND.DIRECTORY], authors: [curator], limit: 80 }],
      4_000,
      4,
      undefined,
      navOpts
    ),
    viewer
      ? relayPool.query(
          social,
          [
            {
              kinds: [KIND.BOOKMARK, KIND.DEPRECATED_CATEGORIZED_LIST],
              authors: [viewer],
              limit: 5
            }
          ],
          2500,
          4,
          undefined,
          navOpts
        )
      : Promise.resolve([] as Event[]),
    viewer
      ? relayPool.query(
          document,
          [{ kinds: [KIND.DIRECTORY], authors: [viewer], limit: 40 }],
          2500,
          4,
          undefined,
          navOpts
        )
      : Promise.resolve([] as Event[]),
    viewer
      ? relayPool.query(
          outbox,
          [
            {
              kinds: [KIND.BOOKMARK, KIND.DEPRECATED_CATEGORIZED_LIST, KIND.DIRECTORY, KIND.LABEL],
              authors: [viewer],
              limit: 40
            }
          ],
          3000,
          2,
          undefined,
          navOpts
        )
      : Promise.resolve([] as Event[])
  ]);
  const outboxEvents = settled(myOutboxLists, []);
  return {
    liveLabels: mergeEvents(
      settled(socialLabels, []),
      settled(socialCuratorLabels, []),
      outboxEvents.filter((e) => e.kind === KIND.LABEL)
    ),
    liveBookmarks: mergeEvents(
      settled(myBookmarks, []),
      outboxEvents.filter(
        (e) => e.kind === KIND.BOOKMARK || deprecatedListD(e) === 'bookmark'
      )
    ),
    liveDirs: mergeEvents(
      settled(dirWs, []),
      settled(curatorDirs, []),
      settled(myDirs, []),
      outboxEvents.filter((e) => e.kind === KIND.DIRECTORY)
    )
  };
}

/** Prefer the viewer's lists, curator, then follows — drop the long tail before resolve. */
function prioritizeMemberships(
  memberships: Membership[],
  viewer: string | null,
  follows: Set<string>,
  limit: number
): Membership[] {
  const rank = (author: string): number => {
    if (viewer && author === viewer) return 0;
    if (author === GITCITADEL_CURATOR_HEX) return 1;
    if (follows.has(author)) return 2;
    return 3;
  };
  return [...memberships]
    .sort((a, b) => {
      const d = rank(a.author) - rank(b.author);
      if (d !== 0) return d;
      return b.created_at - a.created_at;
    })
    .slice(0, limit);
}

type ShelfLabelPack = { shelves: LandingShelfSnap[]; labels: string[] };

function buildShelfSnaps(
  memberships: Membership[],
  publications: Map<string, Event>,
  viewer: string | null,
  follows: Set<string>,
  liveDirs: Event[],
  mineDirs: Event[],
  viewerNpub: string
): LandingShelfSnap[] {
  const shelves: Shelf[] = assignShelves(memberships, publications, viewer, follows);
  const dirs = pruneToLatestReplaceables(mergeEvents(liveDirs, mineDirs));
  const mineChips =
    viewer && viewerNpub ? bookshelfChipsFromDirectories(dirs, viewer, viewerNpub) : [];
  const guideChips = bookshelfChipsFromDirectories(
    dirs,
    GITCITADEL_CURATOR_HEX,
    GITCITADEL_CURATOR_NPUB
  );
  return dedupeLandingShelfEvents(
    shelves.map((s) => ({
      id: s.id,
      title: s.title,
      events: s.events,
      // Own / guides headings stay plain text; chips link into each bookshelf.
      ...(s.id === 'mine' && mineChips.length ? { chips: mineChips } : {}),
      ...(s.id === 'guides' && guideChips.length ? { chips: guideChips } : {})
    }))
  );
}

async function loadShelvesAndLabels(
  knownPubs: Event[],
  cached?: LandingView | null,
  membership?: ShelfMembershipPack,
  opts?: {
    viewerOnly?: boolean;
    /** Progressive rematch after parent enrichment (does not delay the first return). */
    onProgress?: (pack: ShelfLabelPack) => void;
  }
): Promise<ShelfLabelPack> {
  const viewerOnly = opts?.viewerOnly === true;
  // Signed-in: wait briefly for login lists so "My shelf" is not skipped on the first paint.
  // Viewer-only fold already has metadata — never block here.
  const viewerEarly = session.getPubkey();
  if (!viewerOnly && viewerEarly && !session.getMetadata().length) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        unsub();
        clearTimeout(timer);
        resolve();
      };
      const unsub = session.metadata.subscribe((events) => {
        if (events.length) finish();
      });
      const timer = setTimeout(finish, 4_000);
      if (session.getMetadata().length) finish();
    });
  }

  const mine = session.getMetadata();
  const pack = membership ?? (viewerOnly ? EMPTY_MEMBERSHIP : await fetchShelfMembershipEvents());
  const { liveLabels, liveBookmarks, liveDirs } = pack;
  const mineDirs = mine.filter((e) => e.kind === KIND.DIRECTORY);
  // Tombstone directories before membership/chips so deleted bookshelves do not resurface.
  try {
    await refreshDeletionsFor(mergeEvents(liveDirs, mineDirs));
  } catch {
    /* deletions optional */
  }
  const liveDirsOk = filterDeletedEvents(liveDirs);
  const mineDirsOk = filterDeletedEvents(mineDirs);
  // For My-shelf fold: prefer bookmarks + directories so 12 labels do not explode author lookups.
  const mineForMembership = viewerOnly
    ? mine.filter(
        (e) =>
          e.kind === KIND.BOOKMARK ||
          deprecatedListD(e) === 'bookmark' ||
          e.kind === KIND.DIRECTORY ||
          e.kind === KIND.LABEL
      )
    : mine;
  const combined = filterDeletedEvents(
    pruneToLatestReplaceables(
      mergeEvents(liveLabels, liveBookmarks, liveDirsOk, mineForMembership)
    )
  );
  const viewer = session.getPubkey();
  const follows = followPubkeysFromMetadata(mine);
  const memberships = prioritizeMemberships(
    membershipsFromEvents(combined),
    viewer,
    follows,
    viewerOnly ? 80 : 400
  );
  const publications = await resolveShelfPublications(
    memberships,
    [...knownPubs, ...(cached?.shelves ?? []).flatMap((s) => s.events)],
    {
      ...(viewerOnly
        ? { networkBudgetMs: 5_000, maxAddrs: 36, maxGroups: 6 }
        : { networkBudgetMs: 8_000, maxAddrs: 48, maxGroups: 6 })
    }
  );
  // Deletions only — parent hops run in the background so the 8s outer race can win.
  try {
    await refreshDeletionsFor([...publications.values()]);
  } catch {
    /* deletions optional */
  }
  for (const [addr, event] of [...publications]) {
    if (!isRenderableCatalogEvent(event)) publications.delete(addr);
  }
  const labels = landingLabels(liveLabels.length ? liveLabels : combined);
  let viewerNpub = '';
  if (viewer) {
    try {
      const { nip19 } = await import('nostr-tools');
      viewerNpub = nip19.npubEncode(viewer);
    } catch {
      viewerNpub = '';
    }
  }
  const shelfSnaps = buildShelfSnaps(
    memberships,
    publications,
    viewer,
    follows,
    liveDirsOk,
    mineDirsOk,
    viewerNpub
  );
  console.info('[alexandria:landing] loadShelvesAndLabels', {
    viewer: viewer?.slice(0, 8) ?? null,
    viewerOnly,
    memberships: memberships.length,
    resolvedPubs: publications.size,
    mineMeta: mine.length,
    liveBookmarks: liveBookmarks.length,
    liveDirs: liveDirs.length,
    shelves: shelfSnaps.map((s) => `${s.id}:${s.events.length}`).join(', ')
  });
  const first: ShelfLabelPack = { shelves: shelfSnaps, labels };

  // Parent enrichment can take longer than the outer race — rematch covers when it finishes.
  if (opts?.onProgress && publications.size) {
    const pubsCopy = new Map(publications);
    void (async () => {
      try {
        await enrichPublicationParents(pubsCopy);
        for (const [addr, event] of [...pubsCopy]) {
          if (!isRenderableCatalogEvent(event)) pubsCopy.delete(addr);
        }
        const enriched = buildShelfSnaps(
          memberships,
          pubsCopy,
          viewer,
          follows,
          liveDirsOk,
          mineDirsOk,
          viewerNpub
        );
        opts.onProgress?.({ shelves: enriched, labels });
      } catch {
        /* enrichment optional */
      }
    })();
  }

  return first;
}

/**
 * Rebuild shelves from the signed-in viewer's login lists (bookmarks / labels / 30045).
 * Used after metadata arrives so "My shelf" does not wait on a full landing refresh.
 */
export async function loadViewerShelves(
  knownPubs: Event[] = [],
  onProgress?: (pack: ShelfLabelPack) => void
): Promise<ShelfLabelPack> {
  return loadShelvesAndLabels(knownPubs, null, EMPTY_MEMBERSHIP, {
    viewerOnly: true,
    onProgress
  });
}

/** Skip a second full landing relay refresh within this window. */
const LANDING_LIVE_TTL_MS = 5 * 60 * 1000;

/**
 * SPA-session memory: Home was painted for this viewer+lists. Survives route unmount
 * so Booklists → Home can skip a second refreshLanding (pool stampede).
 */
let warmLandingVisit: { viewer: string | null; metaKey: string; at: number } | null = null;

export function recordWarmLandingVisit(viewer: string | null, metaKey: string): void {
  // Empty metaKey is valid: signed-in viewers may have metadata with no list kinds
  // (no bookmarks / labels / directories / contacts). Treat that fingerprint like any other.
  warmLandingVisit = { viewer: viewer?.toLowerCase() ?? null, metaKey, at: Date.now() };
}

export function clearWarmLandingVisit(): void {
  warmLandingVisit = null;
}

export function isWarmLandingRevisit(
  viewer: string | null,
  metaKey: string,
  cached: LandingView | null | undefined
): boolean {
  if (!warmLandingVisit) return false;
  if (Date.now() - warmLandingVisit.at > LANDING_LIVE_TTL_MS) {
    warmLandingVisit = null;
    return false;
  }
  const nowViewer = viewer?.toLowerCase() ?? null;
  if (warmLandingVisit.viewer !== nowViewer) return false;
  const shelves = cached?.shelves ?? [];
  // Shelves-only cache must not skip refresh — otherwise Ratings/Highlights never
  // appear after a warm revisit that recorded before feeds resolved.
  const hasFeeds =
    (cached?.highlights?.length ?? 0) > 0 ||
    (cached?.comments?.length ?? 0) > 0 ||
    (cached?.ratings?.length ?? 0) > 0;
  if (!hasFeeds) return false;
  if (nowViewer) {
    // Do not treat empty metaKey as "missing" — it is a real fingerprint.
    if (warmLandingVisit.metaKey !== metaKey) return false;
    return shelves.some((s) => isViewerBoundShelfId(s.id) && s.events.length > 0);
  }
  return shelves.some((s) => s.events.length > 0);
}

export async function loadCachedLanding(): Promise<LandingView | null> {
  const viewer = currentViewerPubkey();
  const snap = await cacheGetLandingSnapshot();
  const snapForViewer = sameViewer(snap, viewer)
    ? snap
    : snap
      ? {
          ...snap,
          viewerPubkey: viewer,
          // Never reuse another identity's mine/follows/folder shelves.
          shelves: (snap.shelves ?? []).filter((s) => !isViewerBoundShelfId(s.id))
        }
      : null;

  if (
    snapForViewer &&
    (snapForViewer.publications.length ||
      snapForViewer.highlights.length ||
      snapForViewer.comments.length ||
      (snapForViewer.ratings?.length ?? 0) ||
      (snapForViewer.shelves ?? []).some((s) => s.events.length) ||
      (snapForViewer.labels?.length ?? 0))
  ) {
    return withSubjects({
      ...snapForViewer,
      viewerPubkey: viewer,
      highlights: newestHighlightPerAddress(snapForViewer.highlights).slice(
        0,
        LANDING_FEED_CANDIDATE_LIMIT
      ),
      comments: newestCommentPerWork(snapForViewer.comments).slice(0, LANDING_FEED_CANDIDATE_LIMIT),
      ratings: landingRatings(snapForViewer.ratings ?? []),
      shelves: snapForViewer.shelves ?? [],
      labels: snapForViewer.labels ?? []
    });
  }

  const [publications, rawHighlights, rawComments, rawRatings] = await Promise.all([
    cacheScanByKind(KIND.PUBLICATION, 50),
    cacheScanByKind(KIND.HIGHLIGHT, 100),
    cacheScanByKind(KIND.COMMENT, 100),
    cacheScanByKind(KIND.RATING, 100)
  ]);
  if (!publications.length && !rawHighlights.length && !rawComments.length && !rawRatings.length) {
    return null;
  }

  const highlights = newestHighlightPerAddress(rawHighlights).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  const comments = newestCommentPerWork(rawComments).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  const ratings = landingRatings(rawRatings);
  // Never await resolveReferenced here — it contends for relay slots and delayed first paint
  // by minutes on cold IndexedDB. Titles hydrate on the live refresh path.
  return withSubjects({
    viewerPubkey: viewer,
    publications,
    highlights,
    comments,
    ratings,
    referenced: snapForViewer?.referenced ?? [],
    shelves: [],
    labels: snapForViewer?.labels ?? []
  });
}

export async function refreshLanding(
  cached: LandingView | null,
  onUpdate?: (view: LandingView) => void
): Promise<LandingView> {
  const viewer = currentViewerPubkey();
  const cacheOk = sameViewer(cached, viewer);

  // Membership + social feeds are WSS only — Mercury indexes document kinds only.
  const membershipPromise = fetchShelfMembershipEvents();
  // One priority feed query (not three parallel REQs) so shelf resolve keeps pool slots.
  const feedWsPromise = queryLandingFeeds();

  // Mercury newest is capped at 100/page and currently flooded with biblestr day
  // indexes — page with until + merge a large document-relay recent set.
  const publications = preferLive(
    await fetchLandingPublicationSeed(),
    cacheOk ? cached?.publications : undefined
  );

  // When the viewer identity changed, still seed curated shelves + feeds from cache so the
  // first paint does not blank a landing that already had covers (Home applies onUpdate live).
  const curatedCachedShelves = (cached?.shelves ?? []).filter(
    (s) => !isViewerBoundShelfId(s.id) && !isRetiredLandingShelfId(s.id)
  );
  let comments = newestCommentPerWork(
    cacheOk || cached ? (cached?.comments ?? []) : []
  ).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  let highlights = newestHighlightPerAddress(
    cacheOk || cached ? (cached?.highlights ?? []) : []
  ).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  let ratings = landingRatings(cacheOk || cached ? (cached?.ratings ?? []) : []);
  // Re-collapse cached covers — older snapshots often stored every bible chapter.
  const cachedShelves = (cacheOk ? (cached?.shelves ?? []) : curatedCachedShelves)
    .filter((s) => !isRetiredLandingShelfId(s.id))
    .map((s) => ({
      ...s,
      events: topLevelShelfEvents(s.events, s.events)
    }));
  let shelves = cachedShelves;
  let labels = cacheOk ? (cached?.labels ?? []) : [];
  let referenced = cacheOk || cached ? (cached?.referenced ?? []) : [];

  const paint = (partial: LandingView): void => {
    // Never push a totally empty snapshot — that wiped a warm Home paint on identity change.
    if (!landingHasPaint(partial)) return;
    onUpdate?.(partial);
    persistLandingSoon(partial);
  };

  const snapshot = (): LandingView =>
    withSubjects({
      viewerPubkey: viewer,
      publications,
      comments,
      highlights,
      ratings,
      referenced,
      shelves,
      labels
    });

  paint(snapshot());

  const applyShelfPack = (pack: ShelfLabelPack): void => {
    if (!shelvesHaveCovers(pack.shelves) && !pack.labels.length) return;
    if (shelvesHaveCovers(pack.shelves)) shelves = mergeLandingShelves(shelves, pack.shelves);
    if (pack.labels.length) labels = pack.labels;
    paint(snapshot());
  };

  // Resolve shelves as soon as membership returns — do not wait on slow social feed queries.
  // Single shelf resolve path (not a parallel minePack) so we do not saturate the relay pool.
  // onProgress rematches after background parent enrichment (first return skips that hop).
  const shelvesPromise = membershipPromise.then((membership) =>
    loadShelvesAndLabels(publications, cacheOk ? cached : null, membership, {
      onProgress: applyShelfPack
    })
  );
  void shelvesPromise.then(applyShelfPack);

  const feedWs = await feedWsPromise;

  comments = newestCommentPerWork(
    mergeEvents(feedWs.comments, cacheOk ? (cached?.comments ?? []) : [])
  ).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  highlights = newestHighlightPerAddress(
    mergeEvents(feedWs.highlights, cacheOk ? (cached?.highlights ?? []) : [])
  ).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  ratings = landingRatings(feedWs.ratings, cacheOk ? (cached?.ratings ?? []) : []);
  paint(snapshot());

  // Hydrate work titles as soon as feeds arrive — do not wait on the 8s shelf race
  // (that delay left Ratings/Highlights filtered out of the UI until targets resolved).
  const hydrateRefs = (): void => {
    void resolveReferenced(
      [...highlights, ...comments, ...ratings],
      [
        ...publications,
        ...(cacheOk ? (cached?.referenced ?? []) : []),
        ...shelves.flatMap((s) => s.events)
      ]
    ).then((refs) => {
      if (!refs.length) return;
      referenced = refs;
      paint(snapshot());
    });
  };
  hydrateRefs();

  // Never block Home forever on shelf author lookups — race and paint whatever we have.
  // Soft empty timeouts used to clear busy with blank shelves; retry the in-flight
  // work once before giving up (covers late membership / resolve).
  const shelfPack = await raceShelfPackWithEmptyRetry(shelvesPromise, {
    timeoutMs: 8_000,
    label: 'shelvesPromise'
  });
  if (shelvesHaveCovers(shelfPack.shelves)) {
    shelves = mergeLandingShelves(shelves, shelfPack.shelves);
  }
  if (shelfPack.labels.length) labels = shelfPack.labels;
  paint(snapshot());
  // Re-hydrate with any newly resolved shelf editions as known parents.
  hydrateRefs();

  const view = snapshot();
  paint(view);
  return view;
}

/**
 * After the viewer publishes a highlight, fold it into the landing snapshot so Home
 * shows it without waiting on Mercury/relay refresh.
 */
export async function ingestLocalLandingHighlight(
  highlight: Event,
  work?: Event | null
): Promise<void> {
  if (!isLibraryHighlight(highlight)) return;
  const viewer = currentViewerPubkey();
  let snap: LandingSnapshot | null = null;
  try {
    snap = await cacheGetLandingSnapshot();
  } catch {
    snap = null;
  }
  if (snap && !sameViewer(snap, viewer)) {
    snap = {
      viewerPubkey: viewer,
      publications: snap.publications ?? [],
      highlights: [],
      comments: snap.comments ?? [],
      ratings: snap.ratings ?? [],
      referenced: snap.referenced ?? [],
      shelves: (snap.shelves ?? []).filter((s) => !isViewerBoundShelfId(s.id)),
      labels: []
    };
  }
  const base: LandingSnapshot = snap ?? {
    viewerPubkey: viewer,
    publications: [],
    highlights: [],
    comments: [],
    ratings: [],
    referenced: [],
    shelves: [],
    labels: []
  };
  const highlights = newestHighlightPerAddress(
    mergeEvents([highlight], base.highlights ?? [])
  ).slice(0, LANDING_FEED_CANDIDATE_LIMIT);
  const referenced = [...(base.referenced ?? [])];
  if (work?.id) {
    const byId = new Map(referenced.map((e) => [e.id, e]));
    byId.set(work.id, work);
    // Section highlight titles need the parent edition in `referenced`.
    referenced.length = 0;
    referenced.push(...byId.values());
  }
  const view = withSubjects({
    ...base,
    viewerPubkey: viewer,
    highlights,
    referenced
  });
  await cachePutLandingSnapshot(view);
}
