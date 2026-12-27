/**
 * King James deep links: `/kjv/john/3?verse=16`.
 * Opens the GC Publishing KJV edition and marks the verse span.
 */
import { type Event } from 'nostr-tools';
import { bibleBookChapterCount } from './bible-reference';
import { KJV_EDITION_D } from './bible-verse';
import { LIBRARY_GC_PUBLISHING_PUBKEY } from './constants';
import { douayBookBySlug, type DouayBook } from './douay-canon';
import { DOUAY_NPUB, parseVerseQuery, type DouayPassageFocus } from './douay-passage';
import { memoryFindBibleChapter } from './nostr/event-memory';

export type KjvPassageFocus = DouayPassageFocus;

export const KJV_AUTHOR = LIBRARY_GC_PUBLISHING_PUBKEY;
export const KJV_NPUB = DOUAY_NPUB;

function kjvBookBySlug(slug: string): DouayBook | null {
  const book = douayBookBySlug(slug);
  if (!book) return null;
  if (bibleBookChapterCount(book, 'kjv') == null) return null;
  return book;
}

/** Path `/kjv/john/3` (optional leading slash; ignores query). */
export function parseKjvPath(pathname: string): { book: DouayBook; chapter: number } | null {
  const raw = (pathname.split('?')[0] || '/').trim() || '/';
  const parts = raw.replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts.length !== 3 || (parts[0] ?? '').toLowerCase() !== 'kjv') return null;
  const book = kjvBookBySlug(parts[1] ?? '');
  if (!book) return null;
  const chapter = Number(parts[2]);
  const chapters = bibleBookChapterCount(book, 'kjv');
  if (!Number.isInteger(chapter) || chapters == null || chapter < 1 || chapter > chapters) {
    return null;
  }
  return { book, chapter };
}

export function isKjvPassagePath(pathname: string): boolean {
  return parseKjvPath(pathname) != null;
}

export function parseKjvPassage(
  pathname: string,
  search: string | URLSearchParams = ''
): KjvPassageFocus | null {
  const path = parseKjvPath(pathname);
  if (!path) return null;
  return { ...path, verses: parseVerseQuery(search) };
}

/** Hash SPA path for a KJV passage. */
export function kjvPassageHashPath(focus: KjvPassageFocus): string {
  const base = `/kjv/${focus.book.slug}/${focus.chapter}`;
  if (!focus.verses) return base;
  const { start, end } = focus.verses;
  const qs = start === end ? `verse=${start}` : `verses=${start}-${end}`;
  return `${base}?${qs}`;
}

/** Publication reader URL with book/chapter(/verses) for resolution after seeds load. */
export function kjvPassagePublicationPath(focus: KjvPassageFocus): string {
  const q = new URLSearchParams();
  q.set('read', '1');
  q.set('book', focus.book.slug);
  q.set('chapter', String(focus.chapter));
  if (focus.verses) {
    const { start, end } = focus.verses;
    if (start === end) q.set('verse', String(start));
    else q.set('verses', `${start}-${end}`);
  }
  return `/publication/d/${encodeURIComponent(KJV_EDITION_D)}/p/${KJV_NPUB}?${q}`;
}

/** KJV chapter index from session memory (after seed ingest). */
export function findKjvChapterIndex(bookCode: string, chapter: number): Event | null {
  return memoryFindBibleChapter(KJV_AUTHOR, bookCode, chapter, 'kjv');
}

export { KJV_EDITION_D };
