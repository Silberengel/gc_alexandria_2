import type { Event } from 'nostr-tools';
import {
  convertAsciiDocViaServer,
  isAsciiDoctorServerConfigured
} from './asciidoctor-server-client';
import { KIND } from './constants';
import { fetchByAddresses, fetchByIds } from './nostr/fetch';
import { mercuryPublicationExport } from './nostr/mercury';
import {
  assemblePublicationAsciidoc,
  indexPublicationEvents,
  orderedPublicationRefsFromIndex,
  type AssembledPublicationAsciidoc
} from './publication-asciidoc-assembler';
import { eventAddress } from './nostr/verify';
import { naddrFor } from './publication-load';

export type PublicationDownloadFormat = 'adoc' | 'epub' | 'pdf';

export { isAsciiDoctorServerConfigured };

function safeFilename(title: string, extension: string): string {
  const safe = title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[\W_]+|[\W_]+$/g, '');
  const base = (safe || 'publication').slice(0, 80);
  return `${base}.${extension}`;
}

/**
 * Chrome treats `application/pdf` blob URLs as inline documents. After the
 * async Asciidoctor conversion the click is no longer a user gesture, so the
 * PDF viewer saves the blob UUID instead of `a.download`. An opaque type
 * forces a normal file download that keeps the publication filename.
 */
export function blobForBrowserDownload(filename: string, blob: Blob): Blob {
  if (filename.toLowerCase().endsWith('.pdf') || blob.type === 'application/pdf') {
    return new Blob([blob], { type: 'application/octet-stream' });
  }
  return blob;
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blobForBrowserDownload(filename, blob));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function assembleFromEvents(rootIndex: Event, events: Event[]): AssembledPublicationAsciidoc {
  const fetched = new Map<string, Event>();
  indexPublicationEvents(fetched, [rootIndex, ...events]);
  const eventsByAddress = new Map<string, Event>();
  const seenIds = new Set<string>();
  for (const ev of fetched.values()) {
    if (seenIds.has(ev.id)) continue;
    seenIds.add(ev.id);
    const addr = eventAddress(ev);
    if (addr) eventsByAddress.set(addr, ev);
  }
  const assembled = assemblePublicationAsciidoc(rootIndex, fetched, eventsByAddress);
  if (!assembled.content.trim()) {
    throw new Error('Publication has no exportable content.');
  }
  return assembled;
}

function addressKey(coordinate: string): string {
  return coordinate.trim().toLowerCase();
}

function uniqueNestedEvents(root: Event, events: Event[]): Event[] {
  const out: Event[] = [];
  const seen = new Set<string>([root.id.toLowerCase()]);
  for (const event of events) {
    const id = event.id?.toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(event);
  }
  return out;
}

/**
 * Fill any a/e refs still missing after Mercury `/export` or the page corpus.
 * Nested 30040s are required to reach subchapters; a flat 30041 list is not enough.
 */
async function completePublicationTree(root: Event, known: Event[]): Promise<Event[]> {
  const out = uniqueNestedEvents(root, known);
  const haveIds = new Set<string>([root.id.toLowerCase(), ...out.map((e) => e.id.toLowerCase())]);
  const haveAddrs = new Set<string>([
    eventAddress(root).toLowerCase(),
    ...out.map((e) => eventAddress(e).toLowerCase())
  ]);

  for (let depth = 0; depth < 8; depth++) {
    const indexes = [root, ...out.filter((e) => e.kind === KIND.PUBLICATION)];
    const addrs: string[] = [];
    const ids: string[] = [];
    const requestedAddrs = new Set<string>();
    const requestedIds = new Set<string>();
    for (const index of indexes) {
      for (const ref of orderedPublicationRefsFromIndex(index)) {
        if (ref.type === 'a') {
          const key = addressKey(ref.coordinate);
          if (haveAddrs.has(key) || requestedAddrs.has(key)) continue;
          requestedAddrs.add(key);
          addrs.push(ref.coordinate);
        } else {
          const id = ref.eventId.trim().toLowerCase();
          if (!id || haveIds.has(id) || requestedIds.has(id)) continue;
          requestedIds.add(id);
          ids.push(id);
        }
      }
    }
    if (!addrs.length && !ids.length) break;
    const [byAddr, byId] = await Promise.all([
      addrs.length ? fetchByAddresses(addrs, 4) : Promise.resolve([] as Event[]),
      ids.length ? fetchByIds(ids) : Promise.resolve([] as Event[])
    ]);
    let added = 0;
    for (const event of [...byAddr, ...byId]) {
      const id = event.id.toLowerCase();
      if (haveIds.has(id) || id === root.id.toLowerCase()) continue;
      haveIds.add(id);
      haveAddrs.add(eventAddress(event).toLowerCase());
      out.push(event);
      added += 1;
    }
    if (!added) break;
  }

  return out;
}

/**
 * Prefer Mercury `/export`, then already-loaded page events, then an a/e walk.
 * Always complete missing nested indexes so subchapters are not dropped.
 */
export async function collectPublicationEventsForExport(
  root: Event,
  seedEvents: Event[] = []
): Promise<Event[]> {
  let collected: Event[] = [];
  try {
    const naddr = naddrFor(root);
    const fromMercury = await mercuryPublicationExport(naddr);
    collected = fromMercury.filter((e) => e.id !== root.id);
  } catch {
    // fall through
  }

  if (!collected.length) {
    collected = seedEvents.filter((e) => e.id !== root.id);
  } else if (seedEvents.length) {
    collected = uniqueNestedEvents(root, [...collected, ...seedEvents]);
  }

  return completePublicationTree(root, collected);
}

async function downloadAssembled(
  assembled: AssembledPublicationAsciidoc,
  format: PublicationDownloadFormat
): Promise<{ filename: string }> {
  if (format === 'adoc') {
    const blob = new Blob([assembled.content], { type: 'text/plain;charset=utf-8' });
    const filename = safeFilename(assembled.title, 'adoc');
    downloadBlob(filename, blob);
    return { filename };
  }

  if (!isAsciiDoctorServerConfigured()) {
    throw new Error('Publication export server is not configured.');
  }

  const serverFormat = format === 'epub' ? 'epub3' : 'pdf';
  // Cover is already in the AsciiDoc (`:front-cover-image:` + title page). Passing
  // `image` again makes the AsciiDoctor sidecar inject a duplicate on the title page.
  const converted = await convertAsciiDocViaServer(
    serverFormat,
    assembled.content,
    assembled.title,
    assembled.author,
    null
  );
  const filename = safeFilename(assembled.title, converted.extension);
  downloadBlob(filename, converted.blob);
  return { filename };
}

/**
 * Assemble a publication tree into one AsciiDoc book (same pipeline as download export).
 * Used by compose Copy/Replace → AsciiDoc splitter.
 */
export async function assemblePublicationDocument(
  root: Event,
  seedEvents: Event[] = []
): Promise<AssembledPublicationAsciidoc> {
  const nested = await collectPublicationEventsForExport(root, seedEvents);
  if (nested.length === 0 && !orderedPublicationRefsFromIndex(root).length) {
    throw new Error('Publication has no nested reading content.');
  }
  if (nested.length === 0) {
    throw new Error('Publication export unavailable — could not load sections.');
  }
  return assembleFromEvents(root, nested);
}

export async function exportPublicationDownload(
  root: Event,
  format: PublicationDownloadFormat,
  seedEvents: Event[] = []
): Promise<{ filename: string }> {
  const assembled = await assemblePublicationDocument(root, seedEvents);
  return downloadAssembled(assembled, format);
}
