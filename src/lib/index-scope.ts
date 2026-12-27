/**
 * Index-scoped reader for large / bible-typed publications and reading plans.
 * Contents stop at kind-30040 indexes; the pane paints one leaf index at a time.
 */
import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { parseAddress } from './library-scope';
import { memoryFindByAddress, memoryGetEvent, rememberEvents } from './nostr/event-memory';
import { eventAddress, firstTag } from './nostr/verify';
import {
  sectionHeading,
  shortIndexTitle,
  withEditionRoot,
  type TocEntry
} from './publication-load';

const PLAN_D = new Set(['biblestr-plan-bible-in-a-year', 'biblestr-plan-chronological']);

/** Whole-Bible verse counts look like this; day/chapter totals stay under ~400. */
const STALE_VERSE_TOTAL = 1000;

/** Direct nested 30040 children — plans (~365) and other huge roots trip this. */
const LARGE_INDEX_CHILDREN = 50;

/** Cap index warming so a broken tree cannot fan out forever. */
const MAX_WARM_INDEXES = 2_500;

export function hasBibleTypeTag(event: Event): boolean {
  return event.tags.some((t) => t[0] === 'type' && (t[1] ?? '').trim().toLowerCase() === 'bible');
}

export function countDirectPublicationChildren(event: Event): number {
  let n = 0;
  for (const tag of event.tags) {
    if (tag[0] !== 'a' || !tag[1]) continue;
    if (parseAddress(tag[1])?.kind === KIND.PUBLICATION) n += 1;
  }
  return n;
}

/**
 * Reading plans: known d-tags, or a root whose children are almost all `…-day-NNN` indexes.
 */
/** Plan root, day, or day-reading index (`…-day-001` / `…-day-001-r1`). */
export function isReadingPlanIndex(event: Event): boolean {
  if (event.kind !== KIND.PUBLICATION) return false;
  const d = (firstTag(event, 'd') ?? '').trim();
  return PLAN_D.has(d) || isPlanDayD(d) || isPlanReadingD(d);
}

export function isReadingPlanEdition(edition: Event): boolean {
  if (edition.kind !== KIND.PUBLICATION) return false;
  const d = (firstTag(edition, 'd') ?? '').trim();
  if (PLAN_D.has(d)) return true;
  const kids = childAddresses(edition);
  if (kids.length < 30) return false;
  let days = 0;
  for (const coord of kids) {
    const parsed = parseAddress(coord);
    if (parsed?.kind === KIND.PUBLICATION && isPlanDayD(parsed.d)) days += 1;
  }
  return days >= 30 && days / kids.length >= 0.75;
}

/**
 * One-index reader: `type=bible`, reading plans, or roots with a very large nested index fan-out.
 */
export function isIndexScopedEdition(edition: Event): boolean {
  if (edition.kind !== KIND.PUBLICATION) return false;
  if (isReadingPlanEdition(edition)) return true;
  if (hasBibleTypeTag(edition)) return true;
  return countDirectPublicationChildren(edition) >= LARGE_INDEX_CHILDREN;
}

/** Plan day: `…-day-001` (not `…-day-001-r1`). */
export function isPlanDayD(d: string): boolean {
  return /(?:^|-)day-\d+$/i.test(d) && !/-day-\d+-r\d+$/i.test(d);
}

/** Plan reading heading under a day: `…-day-001-r1`. */
export function isPlanReadingD(d: string): boolean {
  return /-day-\d+-r\d+$/i.test(d);
}

function childAddresses(event: Event): string[] {
  const out: string[] = [];
  for (const tag of event.tags) {
    if (tag[0] === 'a' && tag[1]) out.push(tag[1]);
  }
  return out;
}

function lookupAddress(coord: string): Event | null {
  const parsed = parseAddress(coord);
  if (!parsed) return null;
  return memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d);
}

/** Plan day a-tags still missing from session memory (seed holes / cold cache). */
export function missingPlanDayAddresses(edition: Event): string[] {
  if (!isReadingPlanEdition(edition)) return [];
  const out: string[] = [];
  for (const coord of childAddresses(edition)) {
    const parsed = parseAddress(coord);
    if (!parsed || parsed.kind !== KIND.PUBLICATION) continue;
    if (!isPlanDayD(parsed.d)) continue;
    if (!lookupAddress(coord)) out.push(coord);
  }
  return out;
}

function titleForAddress(coord: string, hit: Event | null): string {
  if (hit) return sectionHeading(hit);
  const d = parseAddress(coord)?.d ?? '';
  return d ? shortIndexTitle(d) : 'Untitled';
}

/**
 * Contents for scoped editions: kind-30040 only.
 * Plans stop at days; Douay includes testament / book / chapter indexes.
 */
export function buildIndexScopedToc(edition: Event): TocEntry[] {
  const plan = isReadingPlanEdition(edition);
  const entries: TocEntry[] = [];
  const seen = new Set<string>();

  function walk(node: Event, depth: number, parentPos: number, sibling: number): void {
    const addr = eventAddress(node);
    const key = addr.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const d = firstTag(node, 'd') ?? '';
    if (plan && depth > 0 && !isPlanDayD(d)) return;

    const pos = depth === 0 ? -1000 : parentPos + (sibling + 1) * Math.pow(10, -3 * depth);
    entries.push({
      pos,
      title: sectionHeading(node),
      address: addr,
      id: node.id,
      depth,
      index: true,
      root: depth === 0,
      kind: KIND.PUBLICATION,
      event: node
    });

    if (plan && depth >= 1) return;

    let n = 0;
    for (const childAddr of childAddresses(node)) {
      const parsed = parseAddress(childAddr);
      if (!parsed || parsed.kind !== KIND.PUBLICATION) continue;
      if (plan && depth === 0 && !isPlanDayD(parsed.d)) continue;
      if (plan && depth >= 1) continue;
      const hit = lookupAddress(childAddr);
      if (hit) {
        walk(hit, depth + 1, pos, n);
      } else {
        const placeholderKey = childAddr.toLowerCase();
        if (seen.has(placeholderKey)) continue;
        seen.add(placeholderKey);
        entries.push({
          pos: pos + (n + 1) * Math.pow(10, -3 * (depth + 1)),
          title: titleForAddress(childAddr, null),
          address: childAddr,
          depth: depth + 1,
          index: true,
          kind: KIND.PUBLICATION
        });
      }
      n += 1;
    }
  }

  walk(edition, 0, 0, 0);
  return withEditionRoot(
    edition,
    entries.filter((e) => !e.root).sort((a, b) => a.pos - b.pos || a.depth - b.depth)
  );
}

/** True when this index has at least one direct non-30040 child (preface, verse, …). */
export function indexHasDirectLeaves(event: Event): boolean {
  if (event.kind !== KIND.PUBLICATION) return false;
  for (const coord of childAddresses(event)) {
    const parsed = parseAddress(coord);
    if (parsed && parsed.kind !== KIND.PUBLICATION) return true;
  }
  return false;
}

/**
 * Nested 30040 children of an index, for an in-pane contents list.
 * Prefer {@link indexPaneFlow} when leaves and nested indexes must stay interleaved.
 */
export function nestedIndexToc(index: Event): TocEntry[] {
  return indexPaneFlow(index)
    .filter((item): item is { kind: 'index'; entry: TocEntry } => item.kind === 'index')
    .map((item) => item.entry);
}

export type IndexPaneChild =
  | { kind: 'leaf'; address: string; event: Event | null }
  | { kind: 'index'; entry: TocEntry };

/**
 * Direct children of an index in a-tag order.
 * Non-30040 leaves are content; nested 30040s are subchapter links.
 */
export function indexPaneFlow(index: Event): IndexPaneChild[] {
  const out: IndexPaneChild[] = [];
  let n = 0;
  for (const childAddr of childAddresses(index)) {
    const parsed = parseAddress(childAddr);
    if (!parsed) continue;
    const hit = lookupAddress(childAddr);
    if (parsed.kind === KIND.PUBLICATION) {
      out.push({
        kind: 'index',
        entry: {
          pos: n,
          title: titleForAddress(childAddr, hit),
          address: childAddr,
          id: hit?.id,
          depth: 1,
          index: true,
          kind: KIND.PUBLICATION,
          event: hit ?? undefined
        }
      });
    } else {
      out.push({ kind: 'leaf', address: childAddr, event: hit });
    }
    n += 1;
  }
  return out;
}

/** True when this index paints non-30040 leaves directly (no nested 30040 children). */
export function isLeafIndex(event: Event): boolean {
  if (event.kind !== KIND.PUBLICATION) return false;
  let hasLeaf = false;
  let hasPub = false;
  for (const coord of childAddresses(event)) {
    const parsed = parseAddress(coord);
    if (!parsed) continue;
    if (parsed.kind === KIND.PUBLICATION) hasPub = true;
    else hasLeaf = true;
  }
  return hasLeaf && !hasPub;
}

/**
 * A bible chapter (or other leaf index) opened as its own edition.
 * The scoped reader normally keeps the root as a cover and paints nested leaves;
 * a leaf root has no nested 30040, so the edition itself is the paint unit.
 */
export function isLeafScopedEdition(edition: Event): boolean {
  return isIndexScopedEdition(edition) && !isReadingPlanEdition(edition) && isLeafIndex(edition);
}

/**
 * Leaf indexes in contents order (plan days, or Douay chapters / preface leaves).
 * Days that only point at reading indexes still count once their reading has verses in memory,
 * or when the day itself is the selected unit (always for plans).
 */
export function listLeafIndexes(edition: Event, toc: TocEntry[]): Event[] {
  if (isLeafScopedEdition(edition)) return [edition];
  const plan = isReadingPlanEdition(edition);
  const out: Event[] = [];
  for (const entry of toc) {
    if (!entry.index || entry.root || !entry.address) continue;
    if (plan) {
      const d = parseAddress(entry.address)?.d ?? '';
      if (!isPlanDayD(d)) continue;
      const hit = entry.event ?? lookupAddress(entry.address);
      if (hit) out.push(hit);
      continue;
    }
    const hit = entry.event ?? lookupAddress(entry.address);
    if (!hit) continue;
    if (isLeafIndex(hit)) out.push(hit);
  }
  return out;
}

/**
 * Index to paint for a ToC / deep-link target.
 * Non-leaf bible indexes (testament, book) open themselves — prefaces stay visible —
 * instead of drilling to the first chapter leaf.
 */
export function resolvePaintIndex(target: Event, edition: Event, toc: TocEntry[]): Event | null {
  // Edition root is the cover — not the first day/chapter.
  // A leaf chapter opened as the edition paints itself (verses live on the root).
  if (
    target.id === edition.id ||
    eventAddress(target).toLowerCase() === eventAddress(edition).toLowerCase()
  ) {
    return isLeafScopedEdition(edition) ? edition : null;
  }
  if (isReadingPlanEdition(edition)) {
    const d = firstTag(target, 'd') ?? '';
    if (isPlanDayD(d)) return target;
    if (isPlanReadingD(d)) {
      // Climb: reading → day via memory walk of TOC days' children.
      for (const leaf of listLeafIndexes(edition, toc)) {
        if (childAddresses(leaf).some((a) => a.toLowerCase() === eventAddress(target).toLowerCase())) {
          return leaf;
        }
      }
    }
    // A verse belongs to a day reading; paint that day, not the lone verse.
    if (target.kind === KIND.SECTION) {
      const targetAddr = eventAddress(target).toLowerCase();
      for (const leaf of listLeafIndexes(edition, toc)) {
        for (const childAddr of childAddresses(leaf)) {
          if (childAddr.toLowerCase() === targetAddr) return leaf;
          const hit = lookupAddress(childAddr);
          if (!hit) continue;
          if (childAddresses(hit).some((a) => a.toLowerCase() === targetAddr)) return leaf;
        }
      }
    }
    return target;
  }
  if (target.kind === KIND.PUBLICATION) return target;
  // Verse / section under a chapter: paint the enclosing leaf index.
  const targetAddr = eventAddress(target).toLowerCase();
  const targetId = target.id.toLowerCase();
  for (const leaf of listLeafIndexes(edition, toc)) {
    if (childAddresses(leaf).some((a) => a.toLowerCase() === targetAddr)) return leaf;
    for (const childAddr of childAddresses(leaf)) {
      const hit = lookupAddress(childAddr);
      if (!hit) continue;
      if (hit.id.toLowerCase() === targetId) return leaf;
      if (
        hit.kind === KIND.PUBLICATION &&
        childAddresses(hit).some((a) => a.toLowerCase() === targetAddr)
      ) {
        return leaf;
      }
    }
  }
  return null;
}

/**
 * Full subtree of an index in a-tag order: nested 30040 headings plus every
 * descendant leaf. Used when the reader expands the current level.
 */
export function collectExpandedIndexPaintEvents(index: Event): Event[] {
  const out: Event[] = [];
  const seen = new Set<string>();

  function walk(node: Event): void {
    const id = node.id.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    out.push(node);
    for (const childAddr of childAddresses(node)) {
      const hit = lookupAddress(childAddr);
      if (!hit) continue;
      if (hit.kind === KIND.PUBLICATION) walk(hit);
      else if (!seen.has(hit.id.toLowerCase())) {
        seen.add(hit.id.toLowerCase());
        out.push(hit);
      }
    }
  }

  walk(index);
  return out;
}

/** Addresses still missing from memory for an expanded paint of this index. */
export function missingExpandedPaintAddresses(index: Event): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();

  function walk(node: Event): void {
    const id = node.id.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    for (const childAddr of childAddresses(node)) {
      const key = childAddr.toLowerCase();
      const hit = lookupAddress(childAddr);
      if (!hit) {
        if (!seen.has(key)) {
          seen.add(key);
          missing.push(childAddr);
        }
        continue;
      }
      if (hit.kind === KIND.PUBLICATION) walk(hit);
    }
  }

  walk(index);
  return missing;
}

/**
 * Pane contents for one paint target.
 * Leaf indexes: heading + nested reading indexes + verse sections.
 * Intermediate bible indexes (testament / book): the index itself + direct 30041
 * children (preface / preamble), without descending into nested book/chapter trees.
 * Plan days keep the nested reading → verse fan-out.
 */
export function collectIndexPaintEvents(index: Event): Event[] {
  const out: Event[] = [];
  const seen = new Set<string>();

  function push(ev: Event): void {
    const id = ev.id.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    out.push(ev);
  }

  push(index);
  const planDay = isPlanDayD(firstTag(index, 'd') ?? '');
  if (!isLeafIndex(index) && !planDay) {
    // Intermediate indexes: direct non-30040 leaves in a-tag order.
    // Nested 30040s stay out of this list and render as in-pane links.
    for (const childAddr of childAddresses(index)) {
      const hit = lookupAddress(childAddr);
      if (hit && hit.kind !== KIND.PUBLICATION) push(hit);
    }
    return out;
  }
  // Non-30040 leaves before nested indexes (tag order may list a 30040 ahead of leaves).
  const leafHits: Event[] = [];
  const indexHits: Event[] = [];
  for (const childAddr of childAddresses(index)) {
    const hit = lookupAddress(childAddr);
    if (!hit) continue;
    if (hit.kind === KIND.PUBLICATION) indexHits.push(hit);
    else leafHits.push(hit);
  }
  for (const hit of [...leafHits, ...indexHits]) {
    push(hit);
    if (hit.kind === KIND.PUBLICATION) {
      const nestedLeaves: Event[] = [];
      const nestedIndexes: Event[] = [];
      for (const nested of childAddresses(hit)) {
        const leaf = lookupAddress(nested);
        if (!leaf) continue;
        if (leaf.kind === KIND.PUBLICATION) nestedIndexes.push(leaf);
        else nestedLeaves.push(leaf);
      }
      for (const leaf of [...nestedLeaves, ...nestedIndexes]) push(leaf);
    }
  }
  return out;
}

/**
 * Seeded editions already have chapter text in local shards.
 * Any other index-scoped edition has to fetch missing leaf sections from relays.
 * Index warming only loads kind-30040 nodes, whose content is empty.
 */
export function scopedPaintNeedsRelaySections(hasLocalSeeds: boolean): boolean {
  return !hasLocalSeeds;
}

/** Addresses still missing from memory for a full paint of this index. */
export function missingPaintAddresses(index: Event): string[] {
  const missing: string[] = [];
  const planDay = isPlanDayD(firstTag(index, 'd') ?? '');
  if (!isLeafIndex(index) && !planDay) {
    for (const childAddr of childAddresses(index)) {
      const parsed = parseAddress(childAddr);
      if (!parsed) continue;
      if (parsed.kind === KIND.PUBLICATION) {
        if (!lookupAddress(childAddr)) missing.push(childAddr);
        continue;
      }
      if (!lookupAddress(childAddr)) missing.push(childAddr);
    }
    return missing;
  }
  for (const childAddr of childAddresses(index)) {
    const hit = lookupAddress(childAddr);
    if (!hit) {
      missing.push(childAddr);
      continue;
    }
    if (hit.kind === KIND.PUBLICATION) {
      for (const nested of childAddresses(hit)) {
        if (!lookupAddress(nested)) missing.push(nested);
      }
    }
  }
  return missing;
}

export type ScopedProgress = {
  /** 0-based index among leaf indexes. */
  pos: number;
  total: number;
  sectionId: string;
  index: Event;
};

export function scopedProgressForIndex(
  edition: Event,
  toc: TocEntry[],
  index: Event
): ScopedProgress | null {
  const leaves = listLeafIndexes(edition, toc);
  if (!leaves.length) return null;
  const pos = leaves.findIndex((e) => e.id.toLowerCase() === index.id.toLowerCase());
  if (pos < 0) return null;
  return { pos, total: leaves.length, sectionId: index.id, index };
}

/**
 * Pick the index to open: saved day/chapter/testament when valid, else the first leaf.
 * Ignores old whole-Bible verse positions.
 */
export function pickScopedOpenIndex(
  edition: Event,
  toc: TocEntry[],
  opts?: { pos?: number; sectionId?: string; queueTotal?: number }
): Event | null {
  const leaves = listLeafIndexes(edition, toc);
  if (!leaves.length) return null;

  const stale =
    (opts?.queueTotal != null && opts.queueTotal >= STALE_VERSE_TOTAL) ||
    (opts?.pos != null && opts.pos >= STALE_VERSE_TOTAL);

  if (!stale && opts?.sectionId) {
    const sid = opts.sectionId.toLowerCase();
    const editionRoot =
      sid === edition.id.toLowerCase() || sid === eventAddress(edition).toLowerCase();
    // Resume after "Go to top" stores the edition id — that is not a leaf pick.
    if (!editionRoot) {
      const byId =
        memoryGetEvent(opts.sectionId) ??
        (/^\d+:[0-9a-f]{64}:/i.test(opts.sectionId) ? lookupAddress(opts.sectionId) : null);
      if (byId) {
        const resolved = resolvePaintIndex(byId, edition, toc);
        if (resolved) return resolved;
      }
      const byLeaf = leaves.find((l) => l.id.toLowerCase() === sid);
      if (byLeaf) return byLeaf;
      const byToc = toc.find(
        (e) =>
          (e.id ?? '').toLowerCase() === sid || (e.address ?? '').toLowerCase() === sid
      );
      if (byToc?.event) {
        const resolved = resolvePaintIndex(byToc.event, edition, toc);
        if (resolved) return resolved;
      }
    }
  }

  if (!stale && opts?.pos != null && Number.isFinite(opts.pos)) {
    const i = Math.floor(opts.pos);
    if (i >= 0 && i < leaves.length) return leaves[i] ?? leaves[0] ?? null;
    // Past the end: clamp only when the leaf list looks complete (matches queue total).
    // Mid-warm (10 of 334 days) must not snap to the last loaded day.
    if (
      opts.queueTotal != null &&
      opts.queueTotal > 0 &&
      opts.queueTotal < STALE_VERSE_TOTAL &&
      leaves.length >= opts.queueTotal
    ) {
      return leaves[leaves.length - 1] ?? leaves[0] ?? null;
    }
  }

  return leaves[0] ?? null;
}

/**
 * Fetch nested kind-30040 indexes only (not verses) so the contents tree can deepen
 * for editions without local seed shards (e.g. Quran on relays/Mercury).
 */
export async function warmIndexTree(
  edition: Event,
  fetchAddr: (coord: string) => Promise<Event | null>,
  opts?: { signal?: AbortSignal; onIndex?: () => void; maxIndexes?: number }
): Promise<number> {
  const max = opts?.maxIndexes ?? MAX_WARM_INDEXES;
  const signal = opts?.signal;
  const seen = new Set<string>();
  const queue: string[] = [];
  let loaded = 0;
  const title = firstTag(edition, 'title') ?? firstTag(edition, 'd') ?? edition.id.slice(0, 8);
  const t0 = performance.now();
  console.info('[alexandria:index-warm] start', { title, max });

  const enqueue = (coord: string): void => {
    const key = coord.toLowerCase();
    if (seen.has(key)) return;
    const parsed = parseAddress(coord);
    if (!parsed || parsed.kind !== KIND.PUBLICATION) return;
    seen.add(key);
    queue.push(coord);
  };

  for (const coord of childAddresses(edition)) enqueue(coord);

  while (queue.length && loaded < max) {
    if (signal?.aborted) break;
    const coord = queue.shift()!;
    let hit = lookupAddress(coord);
    if (!hit) {
      hit = await fetchAddr(coord);
      if (hit) rememberEvents([hit]);
    }
    if (!hit || hit.kind !== KIND.PUBLICATION) continue;
    loaded += 1;
    if (loaded === 1 || loaded % 25 === 0) {
      console.info('[alexandria:index-warm] progress', {
        title,
        loaded,
        queued: queue.length,
        ms: Math.round(performance.now() - t0)
      });
    }
    opts?.onIndex?.();
    // Plans: do not walk into reading headings under days.
    if (isReadingPlanEdition(edition)) {
      const d = firstTag(hit, 'd') ?? '';
      if (isPlanDayD(d)) continue;
    }
    for (const child of childAddresses(hit)) enqueue(child);
  }

  console.info('[alexandria:index-warm] done', {
    title,
    loaded,
    aborted: Boolean(signal?.aborted),
    ms: Math.round(performance.now() - t0)
  });
  return loaded;
}
