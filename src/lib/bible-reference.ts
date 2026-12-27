/**
 * Bible citation parser for compose: Douay-Rheims by default, KJV with a prefix.
 * Book codes match `T` tags on kind-30041 verse events.
 */
import { DOUAY_BOOKS, douayBookByCode, douayBookBySlug, type DouayBook } from './douay-canon';

export type BibleNaming = 'douay' | 'kjv';

export type BiblePassage = {
  book: DouayBook;
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
};

export type ParsedBibleCitation = {
  passages: BiblePassage[];
  naming: BibleNaming;
};

const KJV_PREFIX = /^kjv\b[:\s]*/i;
const DRB_PREFIX = /^drb\b[:\s]*/i;
const FULL =
  /^(.+?)(?:\s+|:\s*)(\d+)\s*(?::\s*(\d+)([a-z])?(?:\s*[-–—]\s*(\d+)([a-z])?)?)?$/i;
const CHAPTER_RANGE = /^(.+?)(?:\s+|:\s*)(\d+)\s*[-–—]\s*(\d+)$/i;
const CHAPTER_VERSES = /^(\d+)\s*:\s*(\d+)([a-z])?(?:\s*[-–—]\s*(\d+)([a-z])?)?$/i;
const VERSES_ONLY = /^(\d+)([a-z])?(?:\s*[-–—]\s*(\d+)([a-z])?)?$/i;

/** Protestant display names and chapter counts. `null` chapters = outside the KJV canon. */
const KJV_BOOK: Record<string, { name: string; chapters: number | null }> = {
  joshua: { name: 'Joshua', chapters: 24 },
  '1-samuel': { name: '1 Samuel', chapters: 31 },
  '2-samuel': { name: '2 Samuel', chapters: 24 },
  '1-kings': { name: '1 Kings', chapters: 22 },
  '2-kings': { name: '2 Kings', chapters: 25 },
  '1-chronicles': { name: '1 Chronicles', chapters: 29 },
  '2-chronicles': { name: '2 Chronicles', chapters: 36 },
  ezra: { name: 'Ezra', chapters: 10 },
  nehemiah: { name: 'Nehemiah', chapters: 13 },
  tobit: { name: 'Tobit', chapters: null },
  judith: { name: 'Judith', chapters: null },
  esther: { name: 'Esther', chapters: 10 },
  'song-of-solomon': { name: 'Song of Solomon', chapters: 8 },
  wisdom: { name: 'Wisdom', chapters: null },
  sirach: { name: 'Sirach', chapters: null },
  isaiah: { name: 'Isaiah', chapters: 66 },
  jeremiah: { name: 'Jeremiah', chapters: 52 },
  baruch: { name: 'Baruch', chapters: null },
  ezekiel: { name: 'Ezekiel', chapters: 48 },
  daniel: { name: 'Daniel', chapters: 12 },
  hosea: { name: 'Hosea', chapters: 14 },
  obadiah: { name: 'Obadiah', chapters: 1 },
  jonah: { name: 'Jonah', chapters: 4 },
  micah: { name: 'Micah', chapters: 7 },
  habakkuk: { name: 'Habakkuk', chapters: 3 },
  zephaniah: { name: 'Zephaniah', chapters: 3 },
  haggai: { name: 'Haggai', chapters: 2 },
  zechariah: { name: 'Zechariah', chapters: 14 },
  malachi: { name: 'Malachi', chapters: 4 },
  '1-maccabees': { name: '1 Maccabees', chapters: null },
  '2-maccabees': { name: '2 Maccabees', chapters: null },
  revelation: { name: 'Revelation', chapters: 22 }
};

export function normalizeBibleName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function bibleBookDisplayName(book: DouayBook, naming: BibleNaming): string {
  if (naming === 'kjv') return KJV_BOOK[book.slug]?.name ?? book.name;
  return book.name;
}

export function bibleBookChapterCount(book: DouayBook, naming: BibleNaming): number | null {
  if (naming === 'kjv') {
    const row = KJV_BOOK[book.slug];
    if (row) return row.chapters;
    return book.chapters;
  }
  return book.chapters;
}

const douayNames = buildNameMap(false);
const kjvNames = buildNameMap(true);

function buildNameMap(protestant: boolean): Map<string, DouayBook> {
  const map = new Map<string, DouayBook>();
  for (const book of DOUAY_BOOKS) {
    map.set(normalizeBibleName(book.name), book);
    for (const alias of book.aliases) map.set(normalizeBibleName(alias), book);
    const slugName = normalizeBibleName(book.slug.replace(/-/g, ' '));
    if (!map.has(slugName)) map.set(slugName, book);
  }
  if (!protestant) return map;
  const kjv = new Map<string, DouayBook>();
  for (const book of DOUAY_BOOKS) {
    kjv.set(normalizeBibleName(bibleBookDisplayName(book, 'kjv')), book);
    const slugName = normalizeBibleName(book.slug.replace(/-/g, ' '));
    if (!kjv.has(slugName)) kjv.set(slugName, book);
  }
  const kings1 = douayBookBySlug('1-kings');
  const kings2 = douayBookBySlug('2-kings');
  if (kings1) {
    for (const alias of ['1 kgs', '1kgs', '1 kg', '1kg', 'i kings']) {
      kjv.set(normalizeBibleName(alias), kings1);
    }
  }
  if (kings2) {
    for (const alias of ['2 kgs', '2kgs', '2 kg', '2kg', 'ii kings']) {
      kjv.set(normalizeBibleName(alias), kings2);
    }
  }
  for (const [key, book] of map) {
    if (!kjv.has(key)) kjv.set(key, book);
  }
  return kjv;
}

export function findBibleBook(input: string, naming: BibleNaming = 'douay'): DouayBook | null {
  const key = normalizeBibleName(input);
  if (!key) return null;
  const book = (naming === 'kjv' ? kjvNames : douayNames).get(key) ?? null;
  if (!book) return null;
  if (naming === 'kjv' && bibleBookChapterCount(book, 'kjv') == null) return null;
  return book;
}

export function bibleBookFromEventCode(code: string): DouayBook | null {
  const trimmed = (code ?? '').trim();
  if (!trimmed) return null;
  return douayBookByCode(trimmed) ?? findBibleBook(trimmed.replace(/-/g, ' '), 'douay');
}

export function parseBibleReference(
  input: string,
  naming: BibleNaming = 'douay'
): BiblePassage | null {
  const text = input.trim().replace(/\s+/g, ' ');
  if (!text) return null;
  const match = FULL.exec(text);
  if (!match) {
    const book = findBibleBook(text, naming);
    if (!book) return null;
    return { book, chapter: 1, verseStart: null, verseEnd: null };
  }
  const book = findBibleBook(match[1] ?? '', naming);
  if (!book) return null;
  const chapter = Number(match[2]);
  const chapters = bibleBookChapterCount(book, naming);
  if (!Number.isInteger(chapter) || chapters == null || chapter < 1 || chapter > chapters) {
    return null;
  }
  const verseStart = match[3] ? Number(match[3]) : null;
  let verseEnd = match[5] ? Number(match[5]) : verseStart;
  if (verseStart != null && verseEnd != null && verseEnd < verseStart) verseEnd = verseStart;
  return {
    book,
    chapter,
    verseStart: Number.isInteger(verseStart) ? verseStart : null,
    verseEnd: Number.isInteger(verseEnd) ? verseEnd : null
  };
}

/**
 * One reference, or several separated by commas or semicolons.
 * A later piece can omit the book (`4:2-8`) or the book and chapter (`18-21`).
 * A leading `DRB` selects Douay-Rheims. A leading `KJV` switches to the
 * King James Version, Protestant book names, and Hebrew psalm numbers.
 * With no prefix, Douay-Rheims is used.
 */
export function parseBibleCitation(input: string): ParsedBibleCitation | null {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;
  const naming: BibleNaming = KJV_PREFIX.test(trimmed) ? 'kjv' : 'douay';
  const body = KJV_PREFIX.test(trimmed)
    ? trimmed.replace(KJV_PREFIX, '').trim()
    : DRB_PREFIX.test(trimmed)
      ? trimmed.replace(DRB_PREFIX, '').trim()
      : trimmed;
  const passages = parseBiblePassages(body, naming);
  if (!passages) return null;
  return { passages, naming };
}

export function parseBiblePassages(
  input: string,
  naming: BibleNaming = 'douay'
): BiblePassage[] | null {
  const parts = input
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const passages: BiblePassage[] = [];
  let book: DouayBook | null = null;
  let chapter: number | null = null;
  for (const part of parts) {
    const parsed = parsePiece(part, book, chapter, naming);
    if (!parsed) return null;
    passages.push(...parsed);
    const last = parsed[parsed.length - 1]!;
    book = last.book;
    chapter = last.chapter;
  }
  return passages;
}

export function formatBiblePassages(
  passages: BiblePassage[],
  naming: BibleNaming = 'douay'
): string {
  return passages.map((p) => formatBibleReference(p, naming)).join(', ');
}

export function formatBibleReference(
  passage: BiblePassage,
  naming: BibleNaming = 'douay'
): string {
  return formatBibleReferenceParts(
    passage.book,
    passage.chapter,
    passage.verseStart,
    passage.verseEnd,
    naming
  );
}

export function formatBibleReferenceParts(
  book: DouayBook,
  chapter: number,
  verseStart: number | null = null,
  verseEnd: number | null = null,
  naming: BibleNaming = 'douay'
): string {
  const name = bibleBookDisplayName(book, naming);
  if (verseStart == null) return `${name} ${chapter}`;
  if (verseEnd == null || verseEnd === verseStart) return `${name} ${chapter}:${verseStart}`;
  return `${name} ${chapter}:${verseStart}–${verseEnd}`;
}

function parsePiece(
  part: string,
  previousBook: DouayBook | null,
  previousChapter: number | null,
  naming: BibleNaming
): BiblePassage[] | null {
  const range = parseChapterRange(part, naming);
  if (range) return range;
  const single = parseBibleReference(part, naming);
  if (single) return [single];
  const chapterVerses = CHAPTER_VERSES.exec(part);
  if (chapterVerses) {
    if (!previousBook) return null;
    const chapter = Number(chapterVerses[1]);
    const chapters = bibleBookChapterCount(previousBook, naming);
    if (!Number.isInteger(chapter) || chapters == null || chapter < 1 || chapter > chapters) {
      return null;
    }
    const verseStart = Number(chapterVerses[2]);
    let verseEnd = chapterVerses[4] ? Number(chapterVerses[4]) : verseStart;
    if (verseEnd < verseStart) verseEnd = verseStart;
    return [{ book: previousBook, chapter, verseStart, verseEnd }];
  }
  const versesOnly = VERSES_ONLY.exec(part);
  if (versesOnly) {
    if (!previousBook || previousChapter == null) return null;
    const verseStart = Number(versesOnly[1]);
    let verseEnd = versesOnly[3] ? Number(versesOnly[3]) : verseStart;
    if (verseEnd < verseStart) verseEnd = verseStart;
    return [{ book: previousBook, chapter: previousChapter, verseStart, verseEnd }];
  }
  return null;
}

function parseChapterRange(part: string, naming: BibleNaming): BiblePassage[] | null {
  const match = CHAPTER_RANGE.exec(part);
  if (!match) return null;
  const book = findBibleBook(match[1] ?? '', naming);
  if (!book) return null;
  const from = Number(match[2]);
  const to = Number(match[3]);
  const chapters = bibleBookChapterCount(book, naming);
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    chapters == null ||
    from < 1 ||
    to < from ||
    to > chapters
  ) {
    return null;
  }
  const out: BiblePassage[] = [];
  for (let chapter = from; chapter <= to; chapter++) {
    out.push({ book, chapter, verseStart: null, verseEnd: null });
  }
  return out;
}

/** A search query is a Bible citation only when it includes a chapter or verse number. */
export function parseBibleSearchQuery(query: string): ParsedBibleCitation | null {
  const trimmed = query.trim();
  if (![...trimmed].some((ch) => ch >= '0' && ch <= '9')) return null;
  return parseBibleCitation(trimmed);
}
