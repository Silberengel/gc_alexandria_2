/**
 * On-demand local seeds for Douay, King James, and reading plans.
 * Loaded only when the user opens a matching edition — never on boot.
 */
import type { Event } from 'nostr-tools';
import { KJV_EDITION_D } from '../bible-verse';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY } from '../constants';
import { DOUAY_EDITION_D } from '../douay-canon';
import { parseAddress } from '../library-scope';
import {
  cacheGetPublicationStreamSnapshot,
  cachePutPublicationStream
} from './cache';
import { memoryFindByAddress, rememberEvents } from './event-memory';
import { eventAddress, firstTag, ingestTrustedEvent } from './verify';

const MANIFEST_URL = '/seeds/manifest.json';
const BATCH = 250;
/** Let the UI breathe — 0ms still pegs a core verifying/parsing JSONL. */
const YIELD_MS = 16;
const LOG = '[alexandria:seeds]';

export type SeedManifest = {
  version: number;
  /** Unix seconds. Included in seed URLs so a re-export is not stuck in cache. */
  generated_at?: number;
  editions?: Record<
    string,
    { address?: string; d?: string; shards: string[]; event_count?: number }
  >;
  plans?: Record<
    string,
    { address?: string; d?: string; shards: string[]; depends_on?: string[] }
  >;
};

/** edition address / d → manifest.version already ingested this session */
const loaded = new Map<string, number>();
/** One ingest per edition so the info page and Read do not parse the shards twice. */
const inflightLoads = new Map<string, Promise<Event[] | null>>();
let manifestPromise: Promise<SeedManifest | null> | null = null;

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, YIELD_MS));
}

async function loadManifest(_signal?: AbortSignal): Promise<SeedManifest | null> {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        // Do not tie the shared manifest fetch to a Read AbortSignal — one cancelled
        // navigation would permanently cache null and force every later plan/bible
        // open onto the slow relay index-warm path.
        const res = await fetch(MANIFEST_URL);
        if (!res.ok) return null;
        return (await res.json()) as SeedManifest;
      } catch {
        return null;
      }
    })();
  }
  try {
    const manifest = await manifestPromise;
    if (!manifest) manifestPromise = null; // allow retry after a failed first attempt
    return manifest;
  } catch {
    manifestPromise = null;
    return null;
  }
}

/** Reset cached manifest (tests). */
export function resetSeedLoadState(): void {
  loaded.clear();
  inflightLoads.clear();
  manifestPromise = null;
}

function editionKey(edition: Event): string {
  return eventAddress(edition).toLowerCase();
}

function matchSeedTarget(
  edition: Event,
  manifest: SeedManifest
): { kind: 'edition' | 'plan'; id: string } | null {
  const d = (firstTag(edition, 'd') ?? '').trim();
  const addr = eventAddress(edition).toLowerCase();

  for (const [id, row] of Object.entries(manifest.editions ?? {})) {
    if ((row.d && row.d === d) || (row.address && row.address.toLowerCase() === addr)) {
      return { kind: 'edition', id };
    }
  }
  for (const [id, row] of Object.entries(manifest.plans ?? {})) {
    if ((row.d && row.d === d) || (row.address && row.address.toLowerCase() === addr)) {
      return { kind: 'plan', id };
    }
  }
  return null;
}

function editionSeedStub(d: string): Event {
  return {
    id: '',
    pubkey: LIBRARY_GC_PUBLISHING_PUBKEY,
    created_at: 0,
    kind: KIND.PUBLICATION,
    tags: [['d', d]],
    content: '',
    sig: ''
  };
}

/**
 * Ingest the bundled Douay shards so compose can resolve DRB citations from memory.
 * Safe to call when the reader already loaded the edition — the in-flight map coalesces.
 */
export async function loadDouayEditionSeeds(
  opts?: { signal?: AbortSignal }
): Promise<Event[] | null> {
  return loadSeedsForEdition(editionSeedStub(DOUAY_EDITION_D), opts);
}

/**
 * Ingest the bundled KJV shards so compose can resolve KJV citations from memory.
 * Safe to call when the reader already loaded the edition — the in-flight map coalesces.
 */
export async function loadKjvEditionSeeds(
  opts?: { signal?: AbortSignal }
): Promise<Event[] | null> {
  return loadSeedsForEdition(editionSeedStub(KJV_EDITION_D), opts);
}

/** True when this edition is covered by /seeds (caller must not relay-warm it). */
export async function editionHasLocalSeeds(edition: Event): Promise<boolean> {
  const manifest = await loadManifest();
  if (!manifest) return false;
  return matchSeedTarget(edition, manifest) != null;
}

function seedUrl(path: string, manifest: SeedManifest): string {
  const base = path.startsWith('/') ? path : `/seeds/${path}`;
  const stamp = manifest.generated_at ?? manifest.version;
  return `${base}?v=${manifest.version}.${stamp}`;
}

function eventFromLine(line: string): Event | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    // Bundled seeds are trusted — skip secp verify (that was melting the CPU).
    return ingestTrustedEvent(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

function snapshotReady(
  snap: { complete: boolean; events: Event[] },
  opts?: { allowIndexOnly?: boolean }
): boolean {
  if (!snap.complete || !snap.events.length) return false;
  if (opts?.allowIndexOnly) return true;
  return snap.events.some((event) => event.kind !== KIND.PUBLICATION);
}

/** Plan day indexes present in a snapshot (excludes reading headings `…-rN`). */
function countPlanDayEvents(events: Event[]): number {
  let n = 0;
  for (const event of events) {
    if (event.kind !== KIND.PUBLICATION) continue;
    const d = firstTag(event, 'd') ?? '';
    if (/(?:^|-)day-\d+$/i.test(d) && !/-day-\d+-r\d+$/i.test(d)) n += 1;
  }
  return n;
}

/** Root a-tag day count — used to reject truncated plan snapshots (e.g. days 91–365 only). */
function expectedPlanDaysFromRoot(events: Event[], planD: string): number {
  const root = events.find((e) => (firstTag(e, 'd') ?? '') === planD);
  if (!root) return 0;
  let n = 0;
  for (const tag of root.tags) {
    if (tag[0] !== 'a' || !tag[1]) continue;
    const d = tag[1].split(':').slice(2).join(':');
    if (/(?:^|-)day-\d+$/i.test(d) && !/-day-\d+-r\d+$/i.test(d)) n += 1;
  }
  return n;
}

function planSnapshotCoversAllDays(
  snap: { events: Event[] },
  planD: string
): boolean {
  const expected = expectedPlanDaysFromRoot(snap.events, planD);
  if (expected < 30) return true; // can't judge — keep cache
  return countPlanDayEvents(snap.events) >= expected;
}

/**
 * Read a seed response as it arrives. Verse text starts well before a shard
 * ends, so the reader can paint while the rest of the file is still downloading
 * into the HTTP / service-worker cache.
 */
async function streamJsonl(
  res: Response,
  signal: AbortSignal | undefined,
  onBatch?: (batch: Event[]) => void
): Promise<Event[]> {
  const accepted: Event[] = [];
  const batch: Event[] = [];

  const flush = async (): Promise<void> => {
    if (!batch.length) return;
    const chunk = batch.splice(0, batch.length);
    rememberEvents(chunk);
    // Do not cachePutMany each batch — that is O(n) Cache Storage writes and
    // pegs the disk. The publication-stream snapshot at the end is enough.
    onBatch?.(chunk);
    accepted.push(...chunk);
    await yieldToUi();
  };

  const takeLine = async (line: string): Promise<void> => {
    const event = eventFromLine(line);
    if (!event) return;
    batch.push(event);
    if (batch.length >= BATCH) await flush();
  };

  if (!res.body) {
    const text = await res.text();
    for (const line of text.split(/\r?\n/)) {
      if (signal?.aborted) break;
      await takeLine(line);
    }
    await flush();
    return accepted;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      buf += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        await takeLine(line);
        if (signal?.aborted) break;
        nl = buf.indexOf('\n');
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  if (!signal?.aborted && buf.trim()) await takeLine(buf);
  await flush();
  return accepted;
}

function openSeed(path: string, manifest: SeedManifest, signal?: AbortSignal): Promise<Response | null> {
  return fetch(seedUrl(path, manifest), { signal })
    .then((res) => (res.ok ? res : null))
    .catch(() => null);
}

async function streamShardPaths(
  paths: string[],
  manifest: SeedManifest,
  signal: AbortSignal | undefined,
  onBatch: ((batch: Event[]) => void) | undefined,
  label: string
): Promise<{ events: Event[]; missingShard: boolean }> {
  const inflight: Promise<Response | null>[] = [];
  const start = (index: number): void => {
    const path = paths[index];
    if (path) inflight[index] = openSeed(path, manifest, signal);
  };
  // Prefetch at most one shard ahead — two parallel parse pipes fought the fan.
  start(0);

  const all: Event[] = [];
  let missingShard = false;
  const t0 = performance.now();
  for (let i = 0; i < paths.length; i += 1) {
    if (signal?.aborted) break;
    start(i + 1);
    const path = paths[i]!;
    const res = await inflight[i];
    if (!res) {
      console.info(LOG, 'shard missing', { label, shard: i + 1, of: paths.length, path });
      missingShard = true;
      continue;
    }
    const events = await streamJsonl(res, signal, onBatch);
    all.push(...events);
    console.info(LOG, 'shard cached', {
      label,
      shard: i + 1,
      of: paths.length,
      path,
      events: events.length,
      total: all.length,
      ms: Math.round(performance.now() - t0)
    });
  }
  return { events: all, missingShard };
}

/** True when this bible's own index is already in session memory, not merely flagged. */
function bibleTextResident(address: string): boolean {
  const parsed = parseAddress(address);
  if (!parsed) return false;
  return memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) != null;
}

async function ensurePlanDependencies(
  dependsOn: string[],
  manifest: SeedManifest,
  signal: AbortSignal | undefined,
  onBatch: ((batch: Event[]) => void) | undefined,
  title: string,
  t0: number
): Promise<void> {
  for (const dep of dependsOn) {
    if (signal?.aborted) break;
    const editionRow = manifest.editions?.[dep];
    if (!editionRow?.shards?.length || !editionRow.address) continue;

    const depKey = editionRow.address.toLowerCase();
    // Same-tab Douay open (or a prior plan) already ingested verses — do not re-stream.
    // The flag alone is not enough: a catalog card can sit in memory while the
    // verse text was never stored, and a plan day would then render empty.
    if (loaded.get(depKey) === manifest.version && bibleTextResident(editionRow.address)) {
      console.info(LOG, 'dependency already loaded', {
        title,
        dep,
        ms: Math.round(performance.now() - t0)
      });
      continue;
    }
    loaded.delete(depKey);

    const depSnap = await cacheGetPublicationStreamSnapshot(editionRow.address);
    if (snapshotReady(depSnap)) {
      console.info(LOG, 'dependency cache hit', {
        title,
        dep,
        events: depSnap.events.length,
        ms: Math.round(performance.now() - t0)
      });
      rememberEvents(depSnap.events);
      onBatch?.(depSnap.events);
      loaded.set(depKey, manifest.version);
      continue;
    }

    console.info(LOG, 'dependency load start', {
      title,
      dep,
      shards: editionRow.shards.length
    });
    const { events: depEvents, missingShard } = await streamShardPaths(
      editionRow.shards,
      manifest,
      signal,
      onBatch,
      `${title} → ${dep}`
    );
    if (signal?.aborted) break;
    if (!missingShard && depEvents.length) {
      await cachePutPublicationStream(editionRow.address, depEvents, {
        complete: true,
        trusted: true
      });
      loaded.set(depKey, manifest.version);
    }
  }
}

/**
 * If this edition is Douay, King James, or a known reading plan, fetch the scoped seed shards,
 * ingest them, and persist a complete publication-stream snapshot for the opened edition.
 * Returns the events that belong to the opened edition's stream (all ingested for that load),
 * or null when this edition has no seed (caller continues to Mercury/relays).
 */
export async function loadSeedsForEdition(
  edition: Event,
  opts?: { signal?: AbortSignal; onBatch?: (batch: Event[]) => void }
): Promise<Event[] | null> {
  const manifest = await loadManifest();
  if (!manifest || opts?.signal?.aborted) return null;
  if (!matchSeedTarget(edition, manifest)) return null;

  const key = editionKey(edition);
  const existing = inflightLoads.get(key);
  if (existing) {
    const events = await existing;
    if (opts?.signal?.aborted) return events;
    if (events?.length) {
      rememberEvents(events);
      opts?.onBatch?.(events);
    }
    return events;
  }

  const run = ingestSeedsForEdition(edition, opts);
  inflightLoads.set(key, run);
  try {
    return await run;
  } finally {
    inflightLoads.delete(key);
  }
}

async function ingestSeedsForEdition(
  edition: Event,
  opts?: { signal?: AbortSignal; onBatch?: (batch: Event[]) => void }
): Promise<Event[] | null> {
  const signal = opts?.signal;
  const onBatch = opts?.onBatch;
  const title = firstTag(edition, 'title') ?? firstTag(edition, 'd') ?? edition.id.slice(0, 8);
  const t0 = performance.now();
  const manifest = await loadManifest();
  if (!manifest || signal?.aborted) return null;

  const target = matchSeedTarget(edition, manifest);
  if (!target) return null;

  const key = editionKey(edition);
  const editionAddr = eventAddress(edition);

  // Prefer the parsed Cache Storage snapshot on every open — not only when this
  // tab already streamed shards (the in-memory `loaded` map dies on refresh).
  {
    const snap = await cacheGetPublicationStreamSnapshot(editionAddr);
    const planOk =
      target.kind !== 'plan' || planSnapshotCoversAllDays(snap, firstTag(edition, 'd') ?? target.id);
    if (snapshotReady(snap, { allowIndexOnly: target.kind === 'plan' }) && planOk) {
      // Plans: Douay verses first — otherwise a cold day open paints headings with no text.
      if (target.kind === 'plan') {
        const row = manifest.plans?.[target.id];
        if (row?.depends_on?.length) {
          await ensurePlanDependencies(row.depends_on, manifest, signal, onBatch, title, t0);
        }
      }
      if (signal?.aborted) return null;
      loaded.set(key, manifest.version);
      console.info(LOG, 'cache hit', {
        title,
        kind: target.kind,
        id: target.id,
        events: snap.events.length,
        ms: Math.round(performance.now() - t0)
      });
      rememberEvents(snap.events);
      onBatch?.(snap.events);
      return snap.events;
    }
    if (target.kind === 'plan' && snap.events.length && !planOk) {
      console.info(LOG, 'plan snapshot incomplete — reloading shards', {
        title,
        daysInSnap: countPlanDayEvents(snap.events),
        expectedDays: expectedPlanDaysFromRoot(snap.events, firstTag(edition, 'd') ?? target.id)
      });
    }
    if (loaded.get(key) === manifest.version) {
      loaded.delete(key);
    }
  }

  if (target.kind === 'edition') {
    const row = manifest.editions?.[target.id];
    if (!row?.shards?.length) return null;

    console.info(LOG, 'background load start', {
      title,
      kind: target.kind,
      id: target.id,
      shards: row.shards.length
    });

    const { events, missingShard } = await streamShardPaths(
      row.shards,
      manifest,
      signal,
      onBatch,
      title
    );
    if (signal?.aborted) return events.length ? events : null;
    if (missingShard || !events.length) {
      console.info(LOG, 'incomplete — keeping partial memory, no relay warm', {
        title,
        missingShard,
        events: events.length,
        ms: Math.round(performance.now() - t0)
      });
      return events.length ? events : null;
    }
    await cachePutPublicationStream(editionAddr, events, { complete: true, trusted: true });
    loaded.set(key, manifest.version);
    console.info(LOG, 'background load done — snapshot in Cache Storage', {
      title,
      events: events.length,
      ms: Math.round(performance.now() - t0)
    });
    return events;
  }

  // Reading plan: Douay (depends_on) first, then the small plan index shard.
  const row = manifest.plans?.[target.id];
  if (!row?.shards?.length) return null;

  console.info(LOG, 'background load start', {
    title,
    kind: target.kind,
    id: target.id,
    shards: row.shards.length,
    dependsOn: row.depends_on ?? []
  });

  await ensurePlanDependencies(row.depends_on ?? [], manifest, signal, onBatch, title, t0);
  if (signal?.aborted) return null;

  const { events: planEvents, missingShard: planMissing } = await streamShardPaths(
    row.shards,
    manifest,
    signal,
    onBatch,
    title
  );
  if (signal?.aborted) return planEvents.length ? planEvents : null;
  if (planMissing || !planEvents.length) {
    console.info(LOG, 'plan shard incomplete', {
      title,
      events: planEvents.length,
      ms: Math.round(performance.now() - t0)
    });
    return planEvents.length ? planEvents : null;
  }

  rememberEvents(planEvents);
  onBatch?.(planEvents);

  // Plan snapshot is day indexes; verses live in the Douay dependency snapshot.
  await cachePutPublicationStream(editionAddr, planEvents, {
    complete: true,
    trusted: true,
    forceComplete: true
  });
  loaded.set(key, manifest.version);
  console.info(LOG, 'background load done — plan snapshot ready', {
    title,
    events: planEvents.length,
    ms: Math.round(performance.now() - t0)
  });
  return planEvents;
}
