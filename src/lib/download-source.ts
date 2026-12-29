import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { displayTitle } from './metadata';
import { resolveMarkup, type MarkupFormat } from './markup';
import { parseKind0 } from './profile-fields';

function safeDownloadBase(title: string, fallback: string): string {
  const safe = title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[\W_]+|[\W_]+$/g, '');
  return (safe || fallback).slice(0, 80);
}

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Publication, wiki, spec, and long-form pages show a Details download icon. */
export function showsDetailsDownloadButton(kind: number): boolean {
  return (
    kind === KIND.PUBLICATION ||
    kind === KIND.WIKI ||
    kind === KIND.SPEC ||
    kind === KIND.LONG_FORM ||
    kind === KIND.DJOT
  );
}

/** Kinds that offer a single-body source download in page/reader menus. */
export function canDownloadEventSource(event: Event): boolean {
  if (
    event.kind === KIND.WIKI ||
    event.kind === KIND.SPEC ||
    event.kind === KIND.LONG_FORM ||
    event.kind === KIND.DJOT ||
    event.kind === KIND.SECTION
  ) {
    return Boolean(event.content?.trim());
  }
  // Publication indexes may carry a short body; empty indexes use assembled export instead.
  if (event.kind === KIND.PUBLICATION) return Boolean(event.content?.trim());
  return false;
}

/** File extension from resolved markup — djot/markdown → `.md`, AsciiDoc → `.adoc`. */
export function sourceFileExtension(format: MarkupFormat): 'adoc' | 'md' | 'txt' {
  if (format === 'asciidoc') return 'adoc';
  if (format === 'djot') return 'md';
  return 'txt';
}

export function sourceDownloadFilename(event: Event): string {
  const format = resolveMarkup(event.kind, event.content ?? '', event.tags);
  const ext = sourceFileExtension(format);
  const title = displayTitle(event) || 'document';
  return `${safeDownloadBase(title, 'document')}.${ext}`;
}

export function eventJsonFilename(event: Event): string {
  const id = (event.id ?? '').slice(0, 12);
  const fallback = `event-${id || 'download'}`;
  const title =
    event.kind === KIND.METADATA
      ? parseKind0(event).title
      : displayTitle(event) || '';
  const named = title && title !== 'Untitled' ? title : fallback;
  return `${safeDownloadBase(named, fallback)}.json`;
}

/** Trigger a browser download of the event body with a markup-aware extension. */
export function downloadEventSourceFile(event: Event): { filename: string } {
  const content = event.content ?? '';
  if (!content.trim()) {
    throw new Error('This item has no downloadable source text.');
  }
  const filename = sourceDownloadFilename(event);
  triggerDownload(filename, new Blob([content], { type: 'text/plain;charset=utf-8' }));
  return { filename };
}

/** Trigger a browser download of the signed event as JSON. */
export function downloadEventJsonFile(event: Event): { filename: string } {
  const filename = eventJsonFilename(event);
  triggerDownload(
    filename,
    new Blob([`${JSON.stringify(event, null, 2)}\n`], { type: 'application/json;charset=utf-8' })
  );
  return { filename };
}

/**
 * Details-menu download: document body when that source exists, otherwise the
 * signed event JSON (notes, profiles, and other kinds).
 */
export function downloadDetailsEventFile(event: Event): { filename: string } {
  if (canDownloadEventSource(event)) return downloadEventSourceFile(event);
  return downloadEventJsonFile(event);
}
