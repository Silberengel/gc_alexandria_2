import { nip19, type Event } from 'nostr-tools';
import {
  bibleBookFromEventCode,
  formatBibleReferenceParts,
  type BibleNaming
} from './bible-reference';
import { KIND, LIBRARY_GC_PUBLISHING_PUBKEY, MERCURY_WSS, SOCIAL_RELAYS } from './constants';
import type { DouayBook } from './douay-canon';
import { firstTag } from './nostr/verify';

/** Shipped reading-plan d-tags — keep in sync with index-scope PLAN_D. */
const READING_PLAN_D = new Set([
  'biblestr-plan-bible-in-a-year',
  'biblestr-plan-chronological'
]);

/** Kind-30041 sections published as bible verses (`type` = bible). */
export function isBibleSection(event: Event): boolean {
  if (event.kind !== KIND.SECTION) return false;
  return event.tags.some((t) => t[0] === 'type' && (t[1] ?? '').trim().toLowerCase() === 'bible');
}

/** Edition or loaded sections look like a bible — show the verse-styling toggle. */
export function offersVerseStyling(
  event: Event | null | undefined,
  sections: Event[] = []
): boolean {
  if (event) {
    const type = (firstTag(event, 'type') ?? '').trim().toLowerCase();
    if (type === 'bible') return true;
    if (event.tags.some((t) => t[0] === 'C' && (t[1] ?? '').trim().toLowerCase() === 'bible')) {
      return true;
    }
    // Chronological / bible-in-a-year roots host bible leaves; show the control
    // before those verses are painted into the pane.
    const d = (firstTag(event, 'd') ?? '').trim();
    if (event.kind === KIND.PUBLICATION && READING_PLAN_D.has(d)) return true;
  }
  return sections.some(isBibleSection);
}

export type BibleDisplay =
  | { kind: 'verse'; chapter: string; verse: string; label: string }
  | { kind: 'heading'; title: string };

/**
 * Verse/preface body, then an optional Challoner note after the first blank line
 * (same convention as biblestr `splitVerse`).
 */
export function splitChallonerNote(content: string): { text: string; note: string } {
  const parts = (content ?? '').split(/\n\s*\n/);
  const text = (parts.shift() ?? '').trim();
  const note = parts.join('\n\n').trim();
  return { text, note };
}

/** Verses and preface/preamble sections host Challoner notes; indexes/contents do not. */
export function hostsChallonerNote(display: BibleDisplay): boolean {
  if (display.kind === 'verse') return true;
  return /^(preface|preamble)\b/i.test(display.title.trim());
}

/** Chapter/book preamble body is italic in the Challoner edition (see biblestr). */
export function isPreambleHeading(display: BibleDisplay): boolean {
  return display.kind === 'heading' && /^preamble\b/i.test(display.title.trim());
}

/**
 * Body text plus optional italic Challoner note. Index/contents headings keep
 * multi-paragraph content as normal text (blank lines are not notes).
 */
export function bibleContentParts(
  content: string,
  display: BibleDisplay
): { text: string; note: string } {
  if (!hostsChallonerNote(display)) {
    return { text: (content ?? '').trim(), note: '' };
  }
  return splitChallonerNote(content);
}

/** How to show a bible-typed section in the reading pane. */
export function bibleDisplay(event: Event): BibleDisplay {
  const title = (firstTag(event, 'title') ?? '').trim();
  const c = (firstTag(event, 'c') ?? '').trim();
  const s = (firstTag(event, 's') ?? '').trim();
  // Douay chapter arguments use c=N with s=preamble (not a verse number).
  if (c && s && !/^preamble$/i.test(s) && /^\d+$/.test(s)) {
    return { kind: 'verse', chapter: c, verse: s, label: `${c}:${s}` };
  }
  const m = title.match(/^(\d+)\s*:\s*(\d+)\s*$/);
  if (m) return { kind: 'verse', chapter: m[1]!, verse: m[2]!, label: `${m[1]}:${m[2]}` };
  if (/^preamble$/i.test(s) || /^preamble$/i.test(title)) {
    return { kind: 'heading', title: title || 'Preamble' };
  }
  return { kind: 'heading', title: title || 'Section' };
}

export type ReaderGroup =
  | { kind: 'bible'; verses: Event[] }
  | { kind: 'block'; event: Event };

/** Collapse consecutive bible verse sections into flowing prose groups. */
export function groupReaderSections(list: Event[]): ReaderGroup[] {
  const out: ReaderGroup[] = [];
  for (const ev of list) {
    if (isBibleSection(ev)) {
      const last = out[out.length - 1];
      if (last?.kind === 'bible') last.verses.push(ev);
      else out.push({ kind: 'bible', verses: [ev] });
    } else {
      out.push({ kind: 'block', event: ev });
    }
  }
  return out;
}

const KJV_D_PREFIX = 'kjv-';
/** King James Bible root d-tag from GC Publishing. */
export const KJV_EDITION_D = 'kjv-bible';
const TITLE_VERSE = /^(\d+)\s*:\s*(\d+)\s*$/;
const NADDR_RELAY_HINTS = [
  MERCURY_WSS,
  ...SOCIAL_RELAYS.filter((url) => /theforest/i.test(url))
];

export const BIBLE_QUOTE_MAX_VERSES = 80;

/** Kind-30041 bible verse from GC Publishing (Douay or KJV). */
export function isBibleVerseEvent(event: Event): boolean {
  if (event.kind !== KIND.SECTION) return false;
  if (event.pubkey.toLowerCase() !== LIBRARY_GC_PUBLISHING_PUBKEY.toLowerCase()) return false;
  const verse = bibleVerseNumber(event);
  if (verse == null || verse < 1) return false;
  const bibleCollection = event.tags.some(
    (t) => t[0] === 'C' && (t[1] ?? '').trim().toLowerCase() === 'bible'
  );
  return bibleCollection || isBibleSection(event);
}

export function bibleVerseEdition(event: Event): BibleNaming | null {
  if (!isBibleVerseEvent(event)) return null;
  const d = (firstTag(event, 'd') ?? '').trim();
  return d.toLowerCase().startsWith(KJV_D_PREFIX) ? 'kjv' : 'douay';
}

export function bibleVerseMatchesEdition(event: Event, naming: BibleNaming): boolean {
  return bibleVerseEdition(event) === naming;
}

export function kjvVerseDTag(book: DouayBook, chapter: number, verse: number): string {
  return `kjv-${book.code}-${chapter}-${verse}`;
}

export function bibleVerseNumber(event: Event): number | null {
  const s = (firstTag(event, 's') ?? '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  return titleVerseParts(event)?.verse ?? null;
}

export function bibleVerseChapter(event: Event): number | null {
  const titled = titleVerseParts(event)?.chapter;
  if (titled != null) return titled;
  const c = (firstTag(event, 'c') ?? '').trim();
  return /^\d+$/.test(c) ? Number(c) : null;
}

export function bibleVerseBook(event: Event): DouayBook | null {
  for (const tag of event.tags) {
    if ((tag[0] !== 'T' && tag[0] !== 't') || !tag[1]) continue;
    const book = bibleBookFromEventCode(tag[1]);
    if (book) return book;
  }
  return null;
}

export function bibleEditionLabel(naming: BibleNaming): string {
  return naming === 'kjv' ? 'King James Version' : 'Douay-Rheims';
}

export function bibleVerseReferenceLabel(event: Event): string | null {
  const book = bibleVerseBook(event);
  if (!book) return (firstTag(event, 'title') ?? '').trim() || null;
  const chapter = bibleVerseChapter(event);
  if (chapter == null) return bibleBookDisplayFallback(book, event);
  const verse = bibleVerseNumber(event);
  const naming = bibleVerseEdition(event) ?? 'douay';
  return formatBibleReferenceParts(book, chapter, verse, verse, naming);
}

function bibleBookDisplayFallback(book: DouayBook, event: Event): string {
  const naming = bibleVerseEdition(event) ?? 'douay';
  return formatBibleReferenceParts(book, 1, null, null, naming).replace(/ 1$/, '') || book.name;
}

/**
 * Canonical reader path for a passage card: Douay `/acts/6?verses=9-10` or
 * KJV `/kjv/acts/6?verses=9-10`. Null when the run is not one book chapter.
 */
export function biblePassageHref(events: Event[]): string | null {
  if (!events.length) return null;
  const first = events[0]!;
  const naming = bibleVerseEdition(first);
  const book = bibleVerseBook(first);
  const chapter = bibleVerseChapter(first);
  if (!naming || !book || chapter == null) return null;
  const numbers = events
    .map(bibleVerseNumber)
    .filter((n): n is number => n != null && n > 0);
  if (!numbers.length) return null;
  for (const event of events) {
    if (bibleVerseEdition(event) !== naming) return null;
    if (bibleVerseBook(event)?.code !== book.code) return null;
    if (bibleVerseChapter(event) !== chapter) return null;
  }
  const start = Math.min(...numbers);
  const end = Math.max(...numbers);
  const base = naming === 'kjv' ? `/kjv/${book.slug}/${chapter}` : `/${book.slug}/${chapter}`;
  const qs = start === end ? `verse=${start}` : `verses=${start}-${end}`;
  return `#${base}?${qs}`;
}

export function biblePassageLabel(events: Event[]): string | null {
  if (!events.length) return null;
  const naming = bibleVerseEdition(events[0]!) ?? 'douay';
  const ranges: string[] = [];
  let runStart = events[0]!;
  let previous = events[0]!;
  const flush = (endEvent: Event) => {
    const book = bibleVerseBook(runStart);
    const chapter = bibleVerseChapter(runStart);
    if (!book || chapter == null) return;
    ranges.push(
      formatBibleReferenceParts(
        book,
        chapter,
        bibleVerseNumber(runStart),
        bibleVerseNumber(endEvent),
        naming
      )
    );
  };
  for (const event of events.slice(1)) {
    const contiguous =
      bibleVerseBook(previous)?.code === bibleVerseBook(event)?.code &&
      bibleVerseChapter(previous) === bibleVerseChapter(event) &&
      bibleVerseEdition(previous) === bibleVerseEdition(event) &&
      (bibleVerseNumber(previous) ?? -1) + 1 === bibleVerseNumber(event);
    if (!contiguous) {
      flush(previous);
      runStart = event;
    }
    previous = event;
  }
  flush(previous);
  return ranges.join(', ') || bibleVerseReferenceLabel(events[0]!);
}

export function sameBiblePassage(left: Event, right: Event): boolean {
  return (
    bibleVerseBook(left)?.code === bibleVerseBook(right)?.code &&
    bibleVerseChapter(left) === bibleVerseChapter(right) &&
    bibleVerseEdition(left) === bibleVerseEdition(right)
  );
}

export function bibleVerseNaddr(event: Event): string | null {
  const d = (firstTag(event, 'd') ?? '').trim();
  if (!d) return null;
  try {
    return nip19.naddrEncode({
      kind: event.kind,
      pubkey: event.pubkey,
      identifier: d,
      relays: NADDR_RELAY_HINTS
    });
  } catch {
    return null;
  }
}

export function bibleNaddrBlock(naddrs: string[]): string {
  return naddrs
    .map((naddr) => {
      const bare = naddr.replace(/^nostr:/i, '');
      return bare ? `nostr:${bare}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

export function appendBibleNaddrs(content: string, naddrs: string[]): string {
  const block = bibleNaddrBlock(naddrs);
  if (!block) return content;
  if (!content.trim()) return block;
  if (content.includes(block)) return content;
  return `${content.trimEnd()}\n\n${block}`;
}

function isBlankEmbedGlue(block: { type: string; html?: string; parts?: Array<{ type: string; text?: string }> }): boolean {
  if (block.type === 'html') return !(block.html ?? '').replace(/<[^>]+>/g, '').trim();
  if (block.type === 'flow') {
    return (block.parts ?? []).every((part) => part.type !== 'text' || !(part.text ?? '').trim());
  }
  return false;
}

function titleVerseParts(event: Event): { chapter: number; verse: number } | null {
  const title = (firstTag(event, 'title') ?? '').trim();
  const match = TITLE_VERSE.exec(title);
  if (!match) return null;
  return { chapter: Number(match[1]), verse: Number(match[2]) };
}

export type BibleEmbedBlock<T> =
  | T
  | { type: 'bible'; verses: Event[]; firstIndex: number };

/** Collapse consecutive bible-verse embed cards into one passage. */
export function groupBibleEmbedBlocks<T extends { type: string; index?: number; html?: string }>(
  blocks: T[],
  verseAt: (block: T) => Event | null
): Array<BibleEmbedBlock<T>> {
  const out: Array<BibleEmbedBlock<T>> = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i]!;
    const first = verseAt(block);
    if (!first) {
      out.push(block);
      i += 1;
      continue;
    }
    const verses = [first];
    let j = i + 1;
    while (j < blocks.length) {
      const next = blocks[j]!;
      if (isBlankEmbedGlue(next)) {
        j += 1;
        continue;
      }
      const verse = verseAt(next);
      if (!verse || !sameBiblePassage(verses[verses.length - 1]!, verse)) break;
      verses.push(verse);
      j += 1;
    }
    const firstIndex = typeof block.index === 'number' ? block.index : i;
    out.push({ type: 'bible', verses, firstIndex });
    i = j;
  }
  return out;
}
