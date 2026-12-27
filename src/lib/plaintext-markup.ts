/**
 * Light markup for catalog plaintext bodies (imwald PlaintextMarkup).
 * Single markers only — not CommonMark doubles.
 */

export type PlaintextLineKind = 'normal' | 'quote' | 'greentext';

export type PreparedLine = {
  kind: PlaintextLineKind;
  /** Visible list marker (`• ` / `1. `) or empty. Greentext keeps `>` here. */
  prefix: string;
  body: string;
};

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string };

const BULLET_LINE = /^(\s*)([*\-])\s+(.*)$/;
const ORDERED_LINE = /^(\s*)(\d+)\.\s+(.*)$/;
/** `>` / `> ` / `> body` — bare `>` is an empty quote (relays often strip trailing spaces). */
const QUOTE_LINE = /^(\s*)>\s*(.*)$/;
/** `>greentext` with no space after `>` (4chan-style); checked before quotes. */
const GREENTEXT_LINE = /^(\s*)>(?! )(.+)$/;
const BOLD = /\*([^*\n]+)\*/;
const ITALIC = /_([^_\n]+)_/;

export function prepareLine(line: string): PreparedLine {
  const green = GREENTEXT_LINE.exec(line);
  if (green) {
    return { kind: 'greentext', prefix: `${green[1]}>`, body: green[2] ?? '' };
  }
  const quote = QUOTE_LINE.exec(line);
  if (quote) {
    return { kind: 'quote', prefix: quote[1] ?? '', body: quote[2] ?? '' };
  }
  return { kind: 'normal', prefix: '', body: line };
}

type ListKind = 'ul' | 'ol';

function listKind(line: string): ListKind | null {
  if (BULLET_LINE.test(line)) return 'ul';
  if (ORDERED_LINE.test(line)) return 'ol';
  return null;
}

function asListLine(line: string, kind: ListKind): PreparedLine {
  if (kind === 'ul') {
    const bullet = BULLET_LINE.exec(line);
    return { kind: 'normal', prefix: `${bullet?.[1] ?? ''}• `, body: bullet?.[3] ?? '' };
  }
  const ordered = ORDERED_LINE.exec(line);
  return {
    kind: 'normal',
    prefix: `${ordered?.[1] ?? ''}${ordered?.[2] ?? ''}. `,
    body: ordered?.[3] ?? ''
  };
}

/** A lone `-`, `*`, or `1.` line stays plaintext. A list needs two consecutive entries. */
function applyListMarkers(rawLines: string[], prepared: PreparedLine[]): PreparedLine[] {
  const out = prepared.slice();
  let i = 0;
  while (i < rawLines.length) {
    const kind = prepared[i]?.kind === 'normal' ? listKind(rawLines[i] ?? '') : null;
    if (!kind) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (
      end < rawLines.length &&
      prepared[end]?.kind === 'normal' &&
      listKind(rawLines[end] ?? '') === kind
    ) {
      end += 1;
    }
    if (end - i >= 2) {
      for (let j = i; j < end; j++) out[j] = asListLine(rawLines[j] ?? '', kind);
    }
    i = end;
  }
  return out;
}

export function prepareLines(text: string): PreparedLine[] {
  if (text === '') return [{ kind: 'normal', prefix: '', body: '' }];
  const rawLines = text.split('\n');
  return applyListMarkers(rawLines, rawLines.map(prepareLine));
}

export type PreparedBlock =
  | { kind: 'quote'; lines: PreparedLine[] }
  | { kind: 'line'; line: PreparedLine };

/** Consecutive `>` quote lines become one block; a blank or other line starts a new one. */
export function groupPreparedLines(lines: PreparedLine[]): PreparedBlock[] {
  const out: PreparedBlock[] = [];
  for (const line of lines) {
    if (line.kind === 'quote') {
      const last = out[out.length - 1];
      if (last?.kind === 'quote') last.lines.push(line);
      else out.push({ kind: 'quote', lines: [line] });
    } else {
      out.push({ kind: 'line', line });
    }
  }
  return out;
}

/** Tokenize inline `*bold*` / `_italic_` left-to-right. Unmatched markers stay literal. */
export function tokenizeInline(text: string): InlineToken[] {
  if (!text) return [];
  const out: InlineToken[] = [];
  let i = 0;
  while (i < text.length) {
    const from = text.slice(i);
    const bold = BOLD.exec(from);
    const italic = ITALIC.exec(from);
    let next: RegExpExecArray | null = null;
    let kind: 'bold' | 'italic' = 'bold';
    if (bold && italic) {
      if (bold.index! <= italic.index!) {
        next = bold;
        kind = 'bold';
      } else {
        next = italic;
        kind = 'italic';
      }
    } else if (bold) {
      next = bold;
      kind = 'bold';
    } else if (italic) {
      next = italic;
      kind = 'italic';
    }
    if (!next || next.index == null) {
      out.push({ type: 'text', value: text.slice(i) });
      break;
    }
    const start = i + next.index;
    if (start > i) out.push({ type: 'text', value: text.slice(i, start) });
    out.push({ type: kind, value: next[1] ?? '' });
    i = start + next[0].length;
  }
  return out;
}
