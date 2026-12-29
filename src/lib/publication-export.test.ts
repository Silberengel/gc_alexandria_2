import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Event } from 'nostr-tools';
import { KIND } from './constants';

vi.mock('./nostr/mercury', () => ({
  mercuryPublicationExport: vi.fn(async () => [])
}));

vi.mock('./nostr/fetch', () => ({
  fetchByAddresses: vi.fn(async (addrs: string[]) =>
    addrs.map((coordinate) => {
      const [kindRaw, pubkey, ...dParts] = coordinate.split(':');
      return ev({
        kind: Number(kindRaw),
        pubkey: pubkey!,
        tags: [
          ['d', dParts.join(':')],
          ['title', dParts.join(':') || 'Section']
        ],
        content: `Body for ${dParts.join(':')}.`
      });
    })
  ),
  fetchByIds: vi.fn(async () => [])
}));

import { fetchByAddresses } from './nostr/fetch';
import { mercuryPublicationExport } from './nostr/mercury';
import {
  assemblePublicationDocument,
  blobForBrowserDownload,
  collectPublicationEventsForExport
} from './publication-export';

const pk = 'a'.repeat(64);

afterEach(() => {
  vi.mocked(mercuryPublicationExport).mockReset();
  vi.mocked(mercuryPublicationExport).mockResolvedValue([]);
  vi.mocked(fetchByAddresses).mockReset();
  vi.mocked(fetchByAddresses).mockImplementation(async (addrs: string[]) =>
    addrs.map((coordinate) => {
      const [kindRaw, pubkey, ...dParts] = coordinate.split(':');
      return ev({
        kind: Number(kindRaw),
        pubkey: pubkey!,
        tags: [
          ['d', dParts.join(':')],
          ['title', dParts.join(':') || 'Section']
        ],
        content: `Body for ${dParts.join(':')}.`
      });
    })
  );
});

function ev(over: Partial<Event> & { tags?: string[][] }): Event {
  return {
    id: (over.id ?? 'b'.repeat(64)).toLowerCase(),
    pubkey: (over.pubkey ?? pk).toLowerCase(),
    created_at: over.created_at ?? 1,
    kind: over.kind ?? KIND.PUBLICATION,
    tags: over.tags ?? [],
    content: over.content ?? '',
    sig: over.sig ?? 'c'.repeat(128)
  };
}

describe('assemblePublicationDocument', () => {
  it('walks section a-tags into one AsciiDoc book', async () => {
    const root = ev({
      id: '1'.repeat(64),
      tags: [
        ['d', 'my-book'],
        ['title', 'My Book'],
        ['a', `30041:${pk}:chapter-one`]
      ]
    });
    const assembled = await assemblePublicationDocument(root);
    expect(assembled.title).toBe('My Book');
    expect(assembled.content).toContain('= My Book');
    expect(assembled.content).toContain('== chapter-one');
    expect(assembled.content).toContain('Body for chapter-one.');
  });

  it('fills nested 30040 indexes when Mercury export only returns top-level sections', async () => {
    const mansionCoord = `30040:${pk}:first-mansions`;
    const chapterCoord = `30041:${pk}:chapter-i`;
    const root = ev({
      id: '1'.repeat(64),
      tags: [
        ['d', 'interior-castle'],
        ['title', 'Interior Castle'],
        ['a', `30041:${pk}:title-page`],
        ['a', mansionCoord]
      ]
    });
    const titlePage = ev({
      id: '2'.repeat(64),
      kind: KIND.SECTION,
      tags: [
        ['d', 'title-page'],
        ['title', 'Title Page']
      ],
      content: 'Front matter.'
    });
    const mansion = ev({
      id: '3'.repeat(64),
      tags: [
        ['d', 'first-mansions'],
        ['title', 'The First Mansions'],
        ['a', chapterCoord]
      ]
    });
    const chapter = ev({
      id: '4'.repeat(64),
      kind: KIND.SECTION,
      tags: [
        ['d', 'chapter-i'],
        ['title', 'Chapter I']
      ],
      content: 'Let us consider that our soul is like a castle.'
    });

    vi.mocked(mercuryPublicationExport).mockResolvedValueOnce([titlePage, chapter]);
    vi.mocked(fetchByAddresses).mockImplementation(async (addrs: string[]) =>
      addrs.flatMap((coordinate) => {
        if (coordinate === mansionCoord) return [mansion];
        if (coordinate === chapterCoord) return [chapter];
        if (coordinate === `30041:${pk}:title-page`) return [titlePage];
        return [];
      })
    );

    const assembled = await assemblePublicationDocument(root);
    expect(assembled.content).toContain('== Title Page');
    expect(assembled.content).toContain('== The First Mansions');
    expect(assembled.content).toContain('=== Chapter I');
    expect(assembled.content).toContain('Let us consider that our soul is like a castle.');
    expect(fetchByAddresses).toHaveBeenCalled();
  });

  it('treats trimmed address keys as already loaded during tree completion', async () => {
    const root = ev({
      id: '1'.repeat(64),
      tags: [
        ['d', 'my-book'],
        ['title', 'My Book'],
        ['a', `30041:${pk}:chapter-one `]
      ]
    });
    const chapter = ev({
      id: '2'.repeat(64),
      kind: KIND.SECTION,
      tags: [
        ['d', 'chapter-one '],
        ['title', 'Chapter One']
      ],
      content: 'Already loaded.'
    });

    const events = await collectPublicationEventsForExport(root, [chapter]);
    expect(events.map((event) => event.id)).toEqual([chapter.id]);
    expect(fetchByAddresses).not.toHaveBeenCalled();
  });
});

describe('blobForBrowserDownload', () => {
  it('marks PDF blobs as opaque downloads so the title filename is kept', () => {
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    expect(blobForBrowserDownload('My_Book.pdf', pdf).type).toBe('application/octet-stream');
    const epub = new Blob(['EPUB'], { type: 'application/epub+zip' });
    expect(blobForBrowserDownload('My_Book.epub', epub).type).toBe('application/epub+zip');
  });
});
