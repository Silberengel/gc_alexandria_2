/**
 * Absolute share URLs for reader panes (Douay Biblestr paths when possible).
 */
import type { Event } from 'nostr-tools';
import { bibleBookChapterCount } from './bible-reference';
import { KJV_EDITION_D } from './bible-verse';
import { KIND } from './constants';
import { DOUAY_EDITION_D, douayBookByCode } from './douay-canon';
import { readableEventAddress } from './library-scope';
import { publicationPath } from './metadata';
import { eventAddress, firstTag } from './nostr/verify';

function originBase(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

function douayBookFromTags(event: Event) {
  for (const tag of event.tags) {
    if (tag[0] !== 'T' || !tag[1]) continue;
    const book = douayBookByCode(tag[1]);
    if (book) return book;
  }
  return null;
}

/** Normalize a search/highlight snippet for `?quote=` (matches Publication focus). */
export function readerFocusQuote(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * Search-result `?quote=` for a card/row: only when the hit looks like an in-document
 * full-text match. Publication indexes (30040) never get it — title/catalog hits should
 * open the edition page, not jump the reader to the same-named phrase.
 */
export function searchListingFocusQuote(
  event: Event,
  quote: string | null | undefined
): string {
  const q = readerFocusQuote(quote);
  if (!q) return '';
  if (event.kind === KIND.PUBLICATION) return '';
  const needle = q.toLowerCase();
  const content = (event.content ?? '').replace(/\s+/g, ' ').toLowerCase();
  return content.includes(needle) ? q : '';
}

/** Append or replace `quote` on a SPA location (`/path` or `/path?a=1`). */
export function withReaderQuote(location: string, quote: string | null | undefined): string {
  const q = readerFocusQuote(quote);
  if (!q || !location) return location;
  const hash = location.startsWith('#');
  const raw = hash ? location.slice(1) : location;
  const qi = raw.indexOf('?');
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const params = new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '');
  params.set('quote', q);
  const next = `${path}?${params}`;
  return hash ? `#${next}` : next;
}

function editionD(edition: Event): string {
  return (firstTag(edition, 'd') ?? '').trim();
}

function isDouayEdition(edition: Event): boolean {
  return editionD(edition) === DOUAY_EDITION_D;
}

function isKjvEdition(edition: Event): boolean {
  const d = editionD(edition);
  return d === KJV_EDITION_D || d.toLowerCase().startsWith('kjv-');
}

/**
 * SPA location (path + query) that opens `target` inside `edition`'s reader.
 * Douay verses/chapters → `/luke/9?verse=…`; KJV → `/kjv/john/3?verse=16`;
 * else `/publication/…?read=1&section=…`.
 * Section coords use `kind:npub:d` for readable share URLs.
 */
export function readerShareLocation(
  edition: Event,
  target: Event,
  opts?: { quote?: string | null }
): string {
  const c = (firstTag(target, 'c') ?? '').trim();
  const s = (firstTag(target, 's') ?? '').trim();
  const book = douayBookFromTags(target);

  if (book && c && /^\d+$/.test(c) && isDouayEdition(edition)) {
    if (/^\d+$/.test(s)) {
      return withReaderQuote(`/${book.slug}/${c}?verse=${s}`, opts?.quote);
    }
    if (target.kind === 30040 && !s) {
      return withReaderQuote(`/${book.slug}/${c}`, opts?.quote);
    }
  }

  if (
    book &&
    c &&
    /^\d+$/.test(c) &&
    isKjvEdition(edition) &&
    bibleBookChapterCount(book, 'kjv') != null
  ) {
    if (/^\d+$/.test(s)) {
      return withReaderQuote(`/kjv/${book.slug}/${c}?verse=${s}`, opts?.quote);
    }
    if (target.kind === 30040 && !s) {
      return withReaderQuote(`/kjv/${book.slug}/${c}`, opts?.quote);
    }
  }

  const path = publicationPath(edition);
  const addr = readableEventAddress(target) || eventAddress(target);
  const q = new URLSearchParams();
  q.set('read', '1');
  q.set('section', addr || target.id);
  if (book && c && /^\d+$/.test(c)) {
    q.set('book', book.slug);
    q.set('chapter', c);
  }
  return withReaderQuote(`${path}?${q}`, opts?.quote);
}

/**
 * Link that reopens the edition on this index/section/verse.
 * Douay chapters/verses use `/luke/9` / `/luke/9?verse=46`; KJV uses
 * `/kjv/john/3` / `/kjv/john/3?verse=16`; everything else uses
 * `#/publication/...?read=1&section=…`.
 */
export function readerShareUrl(
  edition: Event,
  target: Event,
  opts?: { quote?: string | null }
): string {
  const origin = originBase();
  const loc = readerShareLocation(edition, target, opts);
  if (
    loc.startsWith('/publication/') ||
    loc.startsWith('/wiki/') ||
    loc.startsWith('/spec/')
  ) {
    return `${origin}/#${loc}`;
  }
  return `${origin}${loc}`;
}
