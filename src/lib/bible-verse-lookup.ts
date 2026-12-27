/**
 * Resolve DRB / KJV citations to kind-30041 verse events for compose inserts.
 */
import type { Event, Filter } from 'nostr-tools';
import {
  formatBiblePassages,
  type BibleNaming,
  type BiblePassage,
  type ParsedBibleCitation
} from './bible-reference';
import {
  BIBLE_QUOTE_MAX_VERSES,
  bibleVerseBook,
  bibleVerseChapter,
  bibleVerseMatchesEdition,
  bibleVerseNaddr,
  bibleVerseNumber,
  isBibleVerseEvent,
  kjvVerseDTag
} from './bible-verse';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY } from './constants';
import { memoryEventsMatching, rememberEvents } from './nostr/event-memory';
import { mercuryFilter } from './nostr/mercury';
import { relayPool } from './nostr/pool';
import { loadDouayEditionSeeds, loadKjvEditionSeeds } from './nostr/seed-load';
import { documentStack } from './nostr/selector';
import { firstTag } from './nostr/verify';

const MERCURY_S_BATCH = 25;
const MERCURY_CHAPTER_LIMIT = 100;
const RELAY_CHAPTER_LIMIT = 100;
const RELAY_TIMEOUT_MS = 8_000;
const CHAPTER_VERSE_SCAN_LIMIT = 176;
const EDITION_LIMIT_FACTOR = 2;

export type BibleSearchHit = {
  label: string;
  verses: Event[];
  naddrs: string[];
};

export type BibleLookupResult =
  | { ok: true; hit: BibleSearchHit }
  | { ok: false; message: string };

export async function resolveBibleCitation(
  citation: ParsedBibleCitation
): Promise<BibleLookupResult> {
  if (!citation.passages.length) {
    return { ok: false, message: 'No Bible reference to look up' };
  }
  const verses: Event[] = [];
  for (const passage of citation.passages) {
    const found = await resolvePassage(passage, citation.naming);
    if (!found.length) {
      return {
        ok: false,
        message: `No verses found for ${formatBiblePassages([passage], citation.naming)}`
      };
    }
    verses.push(...found);
  }
  if (verses.length > BIBLE_QUOTE_MAX_VERSES) {
    return {
      ok: false,
      message: `That citation is too long to embed (max ${BIBLE_QUOTE_MAX_VERSES} verses)`
    };
  }
  const naddrs = verses.map(bibleVerseNaddr).filter((n): n is string => !!n);
  if (naddrs.length !== verses.length) {
    return { ok: false, message: 'Could not encode verse references' };
  }
  return {
    ok: true,
    hit: {
      label: formatBiblePassages(citation.passages, citation.naming),
      verses,
      naddrs
    }
  };
}

async function resolvePassage(passage: BiblePassage, naming: BibleNaming): Promise<Event[]> {
  const wanted = verseNumbers(passage);
  const collected = new Map<string, Event>();
  absorb(collected, scanMemory(passage, wanted, naming), naming);
  if (wanted == null || missing(collected, passage, wanted, naming).length) {
    absorb(collected, await queryMercury(passage, wanted, true, naming), naming);
  }
  if (wanted == null || missing(collected, passage, wanted, naming).length) {
    absorb(collected, await queryRelays(passage, wanted, true, naming), naming);
  }
  const stillMissing = missing(collected, passage, wanted, naming);
  if (stillMissing.length || (wanted == null && collected.size === 0)) {
    absorb(
      collected,
      await queryMercury(passage, wanted ?? stillMissing, false, naming),
      naming
    );
    absorb(
      collected,
      await queryRelays(passage, wanted ?? stillMissing, false, naming),
      naming
    );
  }
  if (missing(collected, passage, wanted, naming).length || (wanted == null && !orderedVerses(collected, passage, wanted, naming).length)) {
    try {
      if (naming === 'kjv') await loadKjvEditionSeeds();
      else await loadDouayEditionSeeds();
    } catch {
      /* seeds optional */
    }
    absorb(collected, scanMemory(passage, wanted, naming), naming);
  }
  if (wanted == null) {
    await absorbChapterByVerseBatches(collected, passage, naming);
  }
  const ordered = orderedVerses(collected, passage, wanted, naming);
  rememberEvents(ordered);
  const numbers = ordered.map(bibleVerseNumber).filter((n): n is number => n != null);
  if (wanted && new Set(numbers).size !== new Set(wanted).size) return [];
  if (wanted && wanted.some((n) => !numbers.includes(n))) return [];
  if (wanted == null && !isCompleteChapter(numbers)) return [];
  return ordered;
}

function verseNumbers(passage: BiblePassage): number[] | null {
  if (passage.verseStart == null) return null;
  const end = passage.verseEnd ?? passage.verseStart;
  const out: number[] = [];
  for (let n = passage.verseStart; n <= end; n++) out.push(n);
  return out;
}

function missing(
  collected: Map<string, Event>,
  passage: BiblePassage,
  wanted: number[] | null,
  naming: BibleNaming
): number[] {
  if (!wanted) return [];
  const have = new Set(
    [...collected.values()]
      .filter((event) => matchesPassage(event, passage, wanted, naming))
      .map(bibleVerseNumber)
      .filter((n): n is number => n != null)
  );
  return wanted.filter((n) => !have.has(n));
}

function matchesPassage(
  event: Event,
  passage: BiblePassage,
  wanted: number[] | null,
  naming: BibleNaming
): boolean {
  if (!bibleVerseMatchesEdition(event, naming)) return false;
  const book = bibleVerseBook(event);
  if (!book || book.code !== passage.book.code) return false;
  const chapter = bibleVerseChapter(event);
  if (chapter !== passage.chapter) return false;
  const verse = bibleVerseNumber(event);
  if (verse == null) return false;
  return wanted == null || wanted.includes(verse);
}

function isCompleteChapter(numbers: number[]): boolean {
  if (!numbers.length || numbers[0] !== 1) return false;
  return numbers.every((n, i) => i === 0 || n === numbers[i - 1]! + 1);
}

function orderedVerses(
  collected: Map<string, Event>,
  passage: BiblePassage,
  wanted: number[] | null,
  naming: BibleNaming
): Event[] {
  const seen = new Set<number>();
  return [...collected.values()]
    .filter((event) => bibleVerseMatchesEdition(event, naming))
    .filter((event) => matchesPassage(event, passage, wanted, naming))
    .sort((a, b) => {
      const av = bibleVerseNumber(a) ?? Number.MAX_VALUE;
      const bv = bibleVerseNumber(b) ?? Number.MAX_VALUE;
      if (av !== bv) return av - bv;
      return a.created_at - b.created_at;
    })
    .filter((event) => {
      const n = bibleVerseNumber(event);
      if (n == null || seen.has(n)) return false;
      seen.add(n);
      return true;
    });
}

async function absorbChapterByVerseBatches(
  collected: Map<string, Event>,
  passage: BiblePassage,
  naming: BibleNaming
): Promise<void> {
  let start = 1;
  while (start <= CHAPTER_VERSE_SCAN_LIMIT) {
    const batch: number[] = [];
    for (let n = start; n < start + MERCURY_S_BATCH; n++) batch.push(n);
    const before = collected.size;
    absorb(collected, await queryMercury(passage, batch, true, naming), naming);
    if (missing(collected, passage, batch, naming).length) {
      absorb(collected, await queryRelays(passage, batch, true, naming), naming);
    }
    if (missing(collected, passage, batch, naming).length) {
      absorb(collected, await queryMercury(passage, batch, false, naming), naming);
      absorb(collected, await queryRelays(passage, batch, false, naming), naming);
    }
    const gained = [...collected.values()].filter((event) =>
      matchesPassage(event, passage, batch, naming)
    ).length;
    if (gained === 0 && collected.size === before) break;
    if (gained < batch.length) break;
    start += MERCURY_S_BATCH;
  }
}

function scanMemory(
  passage: BiblePassage,
  verses: number[] | null,
  naming: BibleNaming
): Event[] {
  return memoryEventsMatching(
    (event) => isBibleVerseEvent(event) && matchesPassage(event, passage, verses, naming)
  );
}

async function queryMercury(
  passage: BiblePassage,
  verses: number[] | null,
  chapterTag: boolean,
  naming: BibleNaming
): Promise<Event[]> {
  const batches = verses?.length ? chunk(verses, MERCURY_S_BATCH) : [null];
  const out: Event[] = [];
  for (const batch of batches) {
    const filter: Filter = {
      kinds: [KIND.SECTION],
      authors: [LIBRARY_GC_PUBLISHING_PUBKEY]
    };
    if (naming === 'kjv' && batch) {
      filter['#d'] = batch.map((verse) => kjvVerseDTag(passage.book, passage.chapter, verse));
      filter.limit = Math.max(1, batch.length);
    } else {
      filter['#T'] = [passage.book.code];
      if (chapterTag) filter['#c'] = [String(passage.chapter)];
      if (batch) {
        filter['#s'] = batch.map(String);
        filter.limit = chapterTag
          ? Math.max(1, batch.length) * EDITION_LIMIT_FACTOR
          : MERCURY_CHAPTER_LIMIT;
      } else {
        filter.limit = MERCURY_CHAPTER_LIMIT;
      }
    }
    try {
      out.push(...(await mercuryFilter(filter)));
    } catch {
      /* Mercury optional */
    }
  }
  return out;
}

async function queryRelays(
  passage: BiblePassage,
  verses: number[] | null,
  chapterTag: boolean,
  naming: BibleNaming
): Promise<Event[]> {
  const filter: Filter =
    naming === 'kjv' && verses
      ? {
          kinds: [KIND.SECTION],
          authors: [LIBRARY_GC_PUBLISHING_PUBKEY],
          '#d': verses.map((verse) => kjvVerseDTag(passage.book, passage.chapter, verse)),
          limit: Math.max(1, verses.length)
        }
      : {
          kinds: [KIND.SECTION],
          authors: [LIBRARY_GC_PUBLISHING_PUBKEY],
          '#T': [passage.book.code],
          ...(chapterTag ? { '#c': [String(passage.chapter)] } : {}),
          ...(verses ? { '#s': verses.map(String) } : {}),
          limit:
            verses && chapterTag
              ? Math.max(1, verses.length) * EDITION_LIMIT_FACTOR
              : RELAY_CHAPTER_LIMIT
        };
  try {
    return await relayPool.query(documentStack(), [filter], RELAY_TIMEOUT_MS);
  } catch {
    return [];
  }
}

function absorb(into: Map<string, Event>, events: Event[], naming: BibleNaming): void {
  for (const event of events) {
    if (!bibleVerseMatchesEdition(event, naming)) continue;
    const key = (firstTag(event, 'd') ?? '').trim() || event.id;
    const previous = into.get(key);
    if (!previous || event.created_at >= previous.created_at) into.set(key, event);
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
