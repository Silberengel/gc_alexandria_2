import type { Filter, Event } from 'nostr-tools';
import { BOOKS_API_HTTP, KIND, MERCURY_HTTP, MERCURY_WSS } from '../constants';
import { ingestEvent } from './verify';
import { cachePutMany } from './cache';
import { noteEventSource } from './event-sources';
import { gitcitadelReadsAllowed } from './selector';

/** Mercury indexes only these document kinds: 30023, 30817, 30818, 30040, 30041. */
export const MERCURY_DOCUMENT_KINDS = new Set<number>([
  KIND.LONG_FORM,
  KIND.SPEC,
  KIND.WIKI,
  KIND.PUBLICATION,
  KIND.SECTION
]);

/** True when every `kinds` value is a Mercury document kind (never kindless). */
export function isMercuryDocumentFilter(filter: Filter): boolean {
  return !!filter.kinds?.length && filter.kinds.every((k) => MERCURY_DOCUMENT_KINDS.has(k));
}

/** Drop non-document kinds from a Mercury filter; null means skip the request entirely. */
function documentOnlyFilter(filter: Filter): Filter | null {
  if (!filter.kinds?.length) return null;
  const kinds = filter.kinds.filter((k) => MERCURY_DOCUMENT_KINDS.has(k));
  if (!kinds.length) return null;
  return kinds.length === filter.kinds.length ? filter : { ...filter, kinds };
}

function trimSlash(base: string): string {
  return base.replace(/\/+$/, '');
}

function parseEvents(data: unknown, source = MERCURY_WSS): Event[] {
  if (!data || typeof data !== 'object') return [];
  const rows = Array.isArray(data)
    ? data
    : 'data' in data && Array.isArray((data as { data: unknown }).data)
      ? (data as { data: unknown[] }).data
      : [];
  const out: Event[] = [];
  for (const row of rows) {
    const e = ingestEvent(row);
    if (e) {
      noteEventSource(e.id, source);
      out.push(e);
    }
  }
  return out;
}

/** Mercury /stream and /export are NDJSON rows: `{ pos, kind, d, id, event }` (or a bare event). */
export function parsePublicationStreamNdjson(text: string, source = MERCURY_WSS): Event[] {
  const out: Event[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: unknown;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const wrapped = row as { event?: unknown };
    const candidate = wrapped.event && typeof wrapped.event === 'object' ? wrapped.event : row;
    const e = ingestEvent(candidate);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    noteEventSource(e.id, source);
    out.push(e);
  }
  return out;
}

/**
 * Like {@link parsePublicationStreamNdjson}, but keeps kind-30040 `content` for AsciiDoc export
 * (normal ingest clears publication index bodies).
 */
export function parsePublicationExportNdjson(text: string, source = MERCURY_WSS): Event[] {
  const out: Event[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: unknown;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const wrapped = row as { event?: unknown };
    const candidate = wrapped.event && typeof wrapped.event === 'object' ? wrapped.event : row;
    const e = ingestEvent(candidate);
    if (!e || seen.has(e.id)) continue;
    if (e.kind === KIND.PUBLICATION && candidate && typeof candidate === 'object') {
      const rawContent = (candidate as { content?: unknown }).content;
      if (typeof rawContent === 'string' && rawContent) {
        out.push({ ...e, content: rawContent });
      } else {
        out.push(e);
      }
    } else {
      out.push(e);
    }
    seen.add(e.id);
    noteEventSource(e.id, source);
  }
  return out;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/**
 * Fields that count as a non-empty Mercury typed query.
 * Live publication search uses `title` / `author` / `identifier`; legacy
 * `T` / `N` / `s` / `i` still count so older callers keep working.
 */
const SEARCH_FIELDS = [
  'q',
  'title',
  'author',
  'd',
  'T',
  'N',
  's',
  'i',
  'identifier',
  'language',
  'subject'
] as const;

/** Hard cap so a hung Mercury TCP never blocks landing paint for minutes. */
const MERCURY_FETCH_TIMEOUT_MS = 4_000;
/** Stream page body — keep short so a dead proxy fails over to a-tag walk quickly. */
const MERCURY_STREAM_BODY_TIMEOUT_MS = 8_000;

function searchHasQuery(query: Record<string, unknown>): boolean {
  return SEARCH_FIELDS.some((key) => typeof query[key] === 'string' && String(query[key]).trim().length > 0);
}

function trimQueryField(query: Record<string, unknown>, key: string): string {
  const value = query[key];
  return typeof value === 'string' ? value.trim() : '';
}

function firstQueryField(query: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = trimQueryField(query, key);
    if (value) return value;
  }
  return '';
}

/** Live Mercury publication search body (`title` / `author` / `identifier`). */
function mercuryPublicationSearchBody(query: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = { limit: mercurySearchLimit(query) };
  const q = trimQueryField(query, 'q');
  if (q) body.q = q;
  const title = firstQueryField(query, ['title', 'T']);
  if (title) body.title = title;
  const author = firstQueryField(query, ['author', 'N']);
  if (author) body.author = author;
  for (const key of ['language', 'subject', 'd'] as const) {
    const value = trimQueryField(query, key);
    if (value) body[key] = value;
  }
  const identifier = firstQueryField(query, ['identifier', 'i', 's']);
  if (identifier) body.identifier = identifier;
  return body;
}

/** Live Mercury wiki search body (`q` and optional `identifier`). */
function mercuryWikiSearchBody(
  query: Record<string, unknown>,
  q: string
): Record<string, unknown> {
  const body: Record<string, unknown> = { limit: mercurySearchLimit(query) };
  if (q) body.q = q;
  const identifier = firstQueryField(query, ['identifier', 'i', 's']);
  if (identifier) body.identifier = identifier;
  return body;
}

/** Live Mercury section search body (`q` only). */
function mercurySectionSearchBody(query: Record<string, unknown>, q: string): Record<string, unknown> {
  return { q, limit: mercurySearchLimit(query) };
}

function firstHintText(row: { title?: unknown; d?: unknown }): string {
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  if (title) return title;
  return typeof row.d === 'string' ? row.d.trim() : '';
}

function suggestHints(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const rows = Array.isArray((payload as { data?: unknown }).data)
    ? (payload as { data: unknown[] }).data
    : Array.isArray((payload as { suggestions?: unknown }).suggestions)
      ? (payload as { suggestions: unknown[] }).suggestions
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const hint =
      typeof row === 'string'
        ? row.trim()
        : row && typeof row === 'object'
          ? firstHintText(row as { title?: unknown; d?: unknown })
          : '';
    if (!hint || seen.has(hint)) continue;
    seen.add(hint);
    out.push(hint);
  }
  return out;
}

/** After DNS/proxy failures, skip Mercury briefly so Vite and relays are not spammed. */
const COOLDOWN_MS = 30_000;
let unavailableUntil = 0;
let booksUnavailableUntil = 0;

/** Books API indexes publication indexes and sections only. */
const BOOKS_DOCUMENT_KINDS = new Set<number>([KIND.PUBLICATION, KIND.SECTION]);

const BOOKS_PUBLICATION_SEARCH_FIELDS = [
  'q',
  'title',
  'author',
  'language',
  'subject',
  'd',
  'identifier'
] as const;

/** naddrs whose /meta|/toc|/stream returned 404 — do not re-hit for this session. */
const missingPublicationTrees = new Set<string>();

function mercurySkipped(): boolean {
  return Date.now() < unavailableUntil;
}

function markMercuryDown(): void {
  unavailableUntil = Date.now() + COOLDOWN_MS;
}

function booksSkipped(): boolean {
  return Date.now() < booksUnavailableUntil;
}

function markBooksDown(): void {
  booksUnavailableUntil = Date.now() + COOLDOWN_MS;
}

/** Timeouts and caller aborts are expected under load — do not start the outage cooldown. */
function isAbortOrTimeout(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === 'AbortError' || name === 'TimeoutError';
}

function markPublicationTreeMissing(naddr: string): void {
  const key = naddr.trim();
  if (key) missingPublicationTrees.add(key);
}

function publicationTreeMissing(naddr: string): boolean {
  return missingPublicationTrees.has(naddr.trim());
}

/** True when Mercury /meta|/toc|/stream already 404'd this naddr this session. */
export function isMercuryPublicationMissing(naddr: string): boolean {
  return publicationTreeMissing(naddr);
}

/** Test helper — clear session cooldowns and 404 cache. */
export function resetMercuryClientState(): void {
  unavailableUntil = 0;
  booksUnavailableUntil = 0;
  missingPublicationTrees.clear();
  mercuryChain = Promise.resolve();
  booksChain = Promise.resolve();
}

let mercuryChain: Promise<unknown> = Promise.resolve();
let booksChain: Promise<unknown> = Promise.resolve();

async function mercuryRequest(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response | null> {
  if (!gitcitadelReadsAllowed()) return null;
  if (mercurySkipped()) return null;
  const run = mercuryChain.then(() => mercuryRequestOnce(path, init), () => mercuryRequestOnce(path, init));
  mercuryChain = run.then(() => undefined, () => undefined);
  return run;
}

async function mercuryRequestOnce(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response | null> {
  if (!gitcitadelReadsAllowed()) return null;
  if (mercurySkipped()) return null;
  const timeoutMs = init?.timeoutMs ?? MERCURY_FETCH_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const { timeoutMs: _omit, ...fetchInit } = init ?? {};
  const signal =
    fetchInit.signal != null ? AbortSignal.any([fetchInit.signal, timeout]) : timeout;
  try {
    const res = await fetch(`${trimSlash(MERCURY_HTTP)}${path}`, { ...fetchInit, signal });
    // Proxy DNS/outages often surface as 5xx rather than a thrown fetch error.
    if (res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) {
      markMercuryDown();
      return null;
    }
    return res;
  } catch (err) {
    if (!isAbortOrTimeout(err)) markMercuryDown();
    return null;
  }
}

function booksFallbackPath(path: string): string | null {
  if (path === '/api/events/filter') return '/events/filter';
  if (path === '/api/publications/search') return '/publications/search';
  if (path === '/api/publications/sections/search') return '/publications/sections/search';
  return null;
}

function mercuryStatusAllowsFallback(res: Response | null): boolean {
  if (!res) return true;
  return res.status === 429 || res.status >= 500;
}

function booksFilterBody(body: Record<string, unknown>): Record<string, unknown> | null {
  const kinds = Array.isArray(body.kinds)
    ? body.kinds.filter((k): k is number => typeof k === 'number' && BOOKS_DOCUMENT_KINDS.has(k))
    : [];
  if (!kinds.length) return null;
  return { ...body, kinds };
}

function booksPublicationSearchBody(body: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = { limit: mercurySearchLimit(body) };
  for (const key of BOOKS_PUBLICATION_SEARCH_FIELDS) {
    const value = body[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  if (!out.identifier) {
    const legacy = typeof body.i === 'string' ? body.i : typeof body.s === 'string' ? body.s : '';
    if (legacy.trim()) out.identifier = legacy.trim();
  }
  // Live Books title matching drops exact full titles and title+q pairs; `q` finds those books.
  if (typeof out.title === 'string') {
    if (!out.q) out.q = out.title;
    delete out.title;
  }
  const hasQuery = BOOKS_PUBLICATION_SEARCH_FIELDS.some(
    (key) => key !== 'title' && typeof out[key] === 'string' && String(out[key]).length > 0
  );
  return hasQuery ? out : null;
}

function booksSectionSearchBody(body: Record<string, unknown>): Record<string, unknown> | null {
  const q = typeof body.q === 'string' ? body.q.trim() : '';
  if (q.length < 4) return null;
  return { q, limit: mercurySearchLimit(body) };
}

function booksRequestBody(path: string, init?: RequestInit): string | null {
  if (typeof init?.body !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(init.body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const body = parsed as Record<string, unknown>;
  const adapted =
    path === '/api/events/filter'
      ? booksFilterBody(body)
      : path === '/api/publications/search'
        ? booksPublicationSearchBody(body)
        : booksSectionSearchBody(body);
  return adapted ? JSON.stringify(adapted) : null;
}

async function booksRequestOnce(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response | null> {
  if (!gitcitadelReadsAllowed()) return null;
  if (booksSkipped()) return null;
  const fallbackPath = booksFallbackPath(path);
  const body = booksRequestBody(path, init);
  if (!fallbackPath || body == null) return null;
  const timeoutMs = init?.timeoutMs ?? MERCURY_FETCH_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal =
    init?.signal != null ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    const res = await fetch(`${trimSlash(BOOKS_API_HTTP)}${fallbackPath}`, {
      method: init?.method ?? 'POST',
      headers: init?.headers ?? JSON_HEADERS,
      body,
      signal
    });
    if (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) {
      markBooksDown();
      return null;
    }
    return res;
  } catch (err) {
    if (!isAbortOrTimeout(err)) markBooksDown();
    return null;
  }
}

async function booksRequest(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response | null> {
  const run = booksChain.then(() => booksRequestOnce(path, init), () => booksRequestOnce(path, init));
  booksChain = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Mercury first. On outage, timeout, or cooldown, the overlapping publication
 * routes fall back to the Books API. A successful Mercury hit is kept.
 */
async function catalogRequest(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<{ res: Response; source: string } | null> {
  if (init?.signal?.aborted) return null;
  let mercuryRes: Response | null = null;
  if (!mercurySkipped()) {
    mercuryRes = await mercuryRequest(path, init);
    if (mercuryRes?.ok) return { res: mercuryRes, source: MERCURY_WSS };
    if (mercuryRes && !mercuryStatusAllowsFallback(mercuryRes)) {
      return { res: mercuryRes, source: MERCURY_WSS };
    }
  }
  if (init?.signal?.aborted) return null;
  if (!booksFallbackPath(path)) {
    return mercuryRes ? { res: mercuryRes, source: MERCURY_WSS } : null;
  }
  const booksRes = await booksRequest(path, init);
  if (!booksRes) return mercuryRes ? { res: mercuryRes, source: MERCURY_WSS } : null;
  return { res: booksRes, source: BOOKS_API_HTTP };
}

/**
 * Parse a catalog response. An empty Mercury list still asks the Books API,
 * which sometimes carries publications Mercury does not.
 */
async function catalogEvents(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Event[]> {
  const hit = await catalogRequest(path, init);
  if (!hit?.res.ok) return [];
  let events: Event[] = [];
  try {
    events = parseEvents(await hit.res.json(), hit.source);
  } catch {
    events = [];
  }
  if (events.length || hit.source !== MERCURY_WSS || !booksFallbackPath(path)) return events;
  if (init?.signal?.aborted) return [];
  const booksRes = await booksRequest(path, init);
  if (!booksRes?.ok) return [];
  try {
    return parseEvents(await booksRes.json(), BOOKS_API_HTTP);
  } catch {
    return [];
  }
}

export function isMercuryUnavailable(): boolean {
  return mercurySkipped();
}

function filterRequestBody(scoped: Filter): Record<string, unknown> {
  const body: Record<string, unknown> = { limit: Math.min(100, scoped.limit ?? 100) };
  if (scoped.ids?.length) body.ids = scoped.ids.map((id) => id.toLowerCase());
  if (scoped.authors?.length) body.authors = scoped.authors.map((a) => a.toLowerCase());
  if (scoped.kinds?.length) body.kinds = scoped.kinds;
  if (scoped.since != null) body.since = scoped.since;
  if (scoped.until != null) body.until = scoped.until;
  for (const key of Object.keys(scoped)) {
    if (key.length === 2 && key.startsWith('#')) {
      const v = (scoped as Record<string, unknown>)[key];
      if (Array.isArray(v) && v.length) body[key] = v;
    }
  }
  return body;
}

export async function mercuryFilter(filter: Filter): Promise<Event[]> {
  const scoped = documentOnlyFilter(filter);
  if (!scoped) return [];
  try {
    const events = await catalogEvents('/api/events/filter', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(filterRequestBody(scoped))
    });
    void cachePutMany(events).catch(() => {});
    return events;
  } catch {
    return [];
  }
}

/**
 * Books API filter. Used when Mercury hits would hide Books-only publications
 * (for example `#t=audiobook` Open Library stubs).
 */
export async function booksFilter(filter: Filter): Promise<Event[]> {
  const scoped = documentOnlyFilter(filter);
  if (!scoped) return [];
  try {
    const res = await booksRequest('/api/events/filter', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(filterRequestBody(scoped))
    });
    if (!res?.ok) return [];
    const events = parseEvents(await res.json(), BOOKS_API_HTTP);
    void cachePutMany(events).catch(() => {});
    return events;
  } catch {
    return [];
  }
}

/** Clamp Mercury typed-search `limit` (API max 100). */
function mercurySearchLimit(query: Record<string, unknown>): number {
  return Math.min(100, Number(query.limit) || 100);
}

export async function mercuryPublicationSearch(query: Record<string, unknown>): Promise<Event[]> {
  if (!searchHasQuery(query)) return [];
  return catalogEvents('/api/publications/search', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(mercuryPublicationSearchBody(query))
  });
}

/** Books API publication search, even when Mercury already returned other hits. */
export async function booksPublicationSearch(query: Record<string, unknown>): Promise<Event[]> {
  try {
    const res = await booksRequest('/api/publications/search', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(mercuryPublicationSearchBody(query))
    });
    if (!res?.ok) return [];
    const events = parseEvents(await res.json(), BOOKS_API_HTTP);
    void cachePutMany(events).catch(() => {});
    return events;
  } catch {
    return [];
  }
}

/**
 * Mercury `/api/wiki/search` requires `q` (min 2), unless `identifier` is set.
 * Title/`d`/`T`/`s`/`i` are not request fields; wiki `q` already searches those tags.
 */
export async function mercuryWikiSearch(query: Record<string, unknown>): Promise<Event[]> {
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  const identifier = firstQueryField(query, ['identifier', 'i', 's']);
  if (q.length < 2 && identifier.length < 2) return [];
  const res = await mercuryRequest('/api/wiki/search', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(mercuryWikiSearchBody(query, q.length >= 2 ? q : ''))
  });
  if (!res?.ok) return [];
  try {
    return parseEvents(await res.json());
  } catch {
    return [];
  }
}

/**
 * Mercury `/api/publications/sections/search` requires `q` (min 4).
 * Extra metadata fields are ignored by the live API.
 */
export async function mercurySectionSearch(query: Record<string, unknown>): Promise<Event[]> {
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q.length < 4) return [];
  return catalogEvents('/api/publications/sections/search', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(mercurySectionSearchBody(query, q))
  });
}

export async function mercurySuggest(q: string): Promise<string[]> {
  const res = await mercuryRequest('/api/suggest', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ q, limit: 10 })
  });
  if (!res?.ok) return [];
  try {
    return suggestHints(await res.json());
  } catch {
    return [];
  }
}

export async function mercuryPublicationMeta(
  naddr: string,
  signal?: AbortSignal
): Promise<Record<string, unknown> | null> {
  if (publicationTreeMissing(naddr)) return null;
  const encoded = encodeURIComponent(naddr);
  const res = await mercuryRequest(`/api/publications/${encoded}/meta`, { signal });
  if (res?.status === 404) {
    markPublicationTreeMissing(naddr);
    return null;
  }
  if (!res?.ok) return null;
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function mercuryPublicationToc(naddr: string, signal?: AbortSignal): Promise<unknown[] | null> {
  if (publicationTreeMissing(naddr)) return null;
  const encoded = encodeURIComponent(naddr);
  const res = await mercuryRequest(`/api/publications/${encoded}/toc`, { signal });
  if (res?.status === 404) {
    markPublicationTreeMissing(naddr);
    return null;
  }
  if (!res?.ok) return null;
  try {
    const data = await res.json();
    return Array.isArray(data) ? data : (data as { toc?: unknown[] }).toc ?? null;
  } catch {
    return null;
  }
}

export async function mercuryPublicationStream(
  naddr: string,
  pos?: number,
  signal?: AbortSignal,
  onPage?: (page: Event[]) => void,
  opts?: { maxEvents?: number }
): Promise<Event[]> {
  if (publicationTreeMissing(naddr)) return [];
  const encoded = encodeURIComponent(naddr);
  const pageSize = 200;
  const maxEvents = opts?.maxEvents ?? Infinity;
  let from = pos != null && Number.isFinite(pos) ? Math.max(0, Math.floor(pos)) : 0;
  const out: Event[] = [];
  const seen = new Set<string>();
  let pageFailures = 0;

  for (;;) {
    if (signal?.aborted) break;
    if (out.length >= maxEvents) break;
    const path = `/api/publications/${encoded}/stream?from=${from}&limit=${pageSize}`;
    const res = await mercuryRequest(path, { signal, timeoutMs: MERCURY_STREAM_BODY_TIMEOUT_MS });
    if (res?.status === 404) {
      markPublicationTreeMissing(naddr);
      break;
    }
    if (!res?.ok) {
      pageFailures += 1;
      // Dead/hung Mercury: fail over to a-tag walk immediately on the first page.
      // Later pages may retry once (partial Bible streams), but from=0 must not sit
      // through 2 × body timeouts before the reader walks relays.
      if (from === 0 || pageFailures >= 2) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 200 * pageFailures));
      continue;
    }
    let page: Event[] = [];
    try {
      // Body read can hang even after headers; race a timeout so one stuck page
      // cannot block the reader forever — but allow long Bible pages.
      const text = await Promise.race([
        res.text(),
        new Promise<string>((_, reject) => {
          const t = setTimeout(
            () => reject(new Error('mercury stream body timeout')),
            MERCURY_STREAM_BODY_TIMEOUT_MS
          );
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(new Error('aborted'));
            },
            { once: true }
          );
        })
      ]);
      // Prefer NDJSON (current Mercury). Fall back to a JSON array of events/wrappers.
      page = parsePublicationStreamNdjson(text);
      if (!page.length) {
        try {
          const data = JSON.parse(text) as unknown;
          const rows = Array.isArray(data)
            ? data
            : data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)
              ? ((data as { data: unknown[] }).data)
              : [];
          for (const row of rows) {
            if (!row || typeof row !== 'object') continue;
            const wrapped = row as { event?: unknown };
            const candidate = wrapped.event && typeof wrapped.event === 'object' ? wrapped.event : row;
            const e = ingestEvent(candidate);
            if (e) page.push(e);
          }
        } catch {
          page = [];
        }
      }
    } catch {
      pageFailures += 1;
      if (from === 0 || pageFailures >= 2) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 200 * pageFailures));
      continue;
    }
    if (!page.length) break;
    pageFailures = 0;
    const fresh: Event[] = [];
    for (const e of page) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
      fresh.push(e);
      if (out.length >= maxEvents) break;
    }
    if (fresh.length) onPage?.(fresh);
    if (out.length >= maxEvents) break;
    if (page.length < pageSize) break;
    from += page.length;
    // Let the UI flush progressive adopts between Mercury pages (Bible-sized streams).
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  if (out.length) {
    // Chunk cache writes so a 30k-event Bible does not freeze the tab in one put.
    const CHUNK = 250;
    for (let i = 0; i < out.length; i += CHUNK) {
      void cachePutMany(out.slice(i, i + CHUNK)).catch(() => {});
      if (i + CHUNK < out.length) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
  }
  return out;
}

/** GET /api/publications/:naddr/export — full flattened tree for EPUB/PDF/AsciiDoc. */
export async function mercuryPublicationExport(
  naddr: string,
  signal?: AbortSignal
): Promise<Event[]> {
  if (publicationTreeMissing(naddr)) return [];
  const encoded = encodeURIComponent(naddr.trim());
  const res = await mercuryRequest(`/api/publications/${encoded}/export`, {
    signal,
    timeoutMs: 120_000,
    headers: { Accept: 'application/x-ndjson, application/json' }
  });
  if (res?.status === 404) {
    markPublicationTreeMissing(naddr);
    return [];
  }
  if (!res?.ok) return [];
  try {
    const text = await res.text();
    const events = parsePublicationExportNdjson(text);
    if (events.length) {
      const CHUNK = 250;
      for (let i = 0; i < events.length; i += CHUNK) {
        void cachePutMany(events.slice(i, i + CHUNK)).catch(() => {});
      }
    }
    return events;
  } catch {
    return [];
  }
}
