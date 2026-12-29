import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('mercury unavailable cooldown', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns empty and skips further calls for a cooldown window', async () => {
    vi.useFakeTimers();
    const { mercuryFilter, isMercuryUnavailable } = await import('./mercury');
    const first = await mercuryFilter({ kinds: [30040], limit: 1 });
    expect(first).toEqual([]);
    expect(isMercuryUnavailable()).toBe(true);
    // Mercury fails, then the Books API fallback is tried.
    expect(fetch).toHaveBeenCalledTimes(2);

    const second = await mercuryFilter({ kinds: [30040], limit: 1 });
    expect(second).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(30_000);
    await mercuryFilter({ kinds: [30040], limit: 1 });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('skips HTTP when the filter has no document kinds', async () => {
    const { mercuryFilter } = await import('./mercury');
    expect(await mercuryFilter({ ids: ['a'.repeat(64)], limit: 1 })).toEqual([]);
    expect(await mercuryFilter({ kinds: [1985, 1111, 10003], limit: 10 })).toEqual([]);
    expect(await mercuryFilter({ authors: ['b'.repeat(64)], limit: 10 })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not start cooldown on AbortError or TimeoutError', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw abort;
      })
    );
    const { mercuryFilter, isMercuryUnavailable } = await import('./mercury');
    expect(await mercuryFilter({ kinds: [30040], limit: 1 })).toEqual([]);
    expect(isMercuryUnavailable()).toBe(false);
    // Abort does not cool Mercury down; the publication filter still tries the Books API.
    expect(fetch).toHaveBeenCalledTimes(2);
    await mercuryFilter({ kinds: [30040], limit: 1 });
    expect(fetch).toHaveBeenCalledTimes(4);

    vi.resetModules();
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeout;
      })
    );
    const mercury = await import('./mercury');
    expect(await mercury.mercuryFilter({ kinds: [30023], limit: 1 })).toEqual([]);
    expect(mercury.isMercuryUnavailable()).toBe(false);
  });

  it('strips non-document kinds before HTTP', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }))
    );
    const { mercuryFilter } = await import('./mercury');
    await mercuryFilter({ kinds: [30040, 30045, 1], limit: 10 });
    const mercuryCall = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => !String(c[0]).includes('decentnewsroom.com')
    );
    expect(mercuryCall).toBeTruthy();
    const body = JSON.parse(mercuryCall?.[1]?.body as string);
    expect(body.kinds).toEqual([30040]);
  });
});

describe('mercury HTTP 500 cooldown', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('treats filter 500 like an outage and skips further calls', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(' Internal Server Error', { status: 500 }))
    );
    const { mercuryFilter, isMercuryUnavailable } = await import('./mercury');
    const first = await mercuryFilter({ kinds: [30023], limit: 1 });
    expect(first).toEqual([]);
    expect(isMercuryUnavailable()).toBe(true);
    // Long-form is Mercury-only, so a 500 does not call the Books API.
    expect(fetch).toHaveBeenCalledTimes(1);
    await mercuryFilter({ kinds: [30023], limit: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('mercury publication 404 cache', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Not Found', { status: 404 }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not re-request meta/toc/stream for an naddr that 404d', async () => {
    const { mercuryPublicationMeta, mercuryPublicationToc, mercuryPublicationStream } =
      await import('./mercury');
    const naddr = 'naddr1qqtest';
    await expect(mercuryPublicationMeta(naddr)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    await expect(mercuryPublicationToc(naddr)).resolves.toBeNull();
    await expect(mercuryPublicationStream(naddr)).resolves.toEqual([]);
    // toc/stream short-circuit on the 404 cache from meta — no further HTTP.
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('mercuryPublicationStream paging', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('invokes onPage as soon as the first page arrives', async () => {
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools');
    const { mercuryPublicationStream, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    const sk = generateSecretKey();
    const a = finalizeEvent(
      { kind: 30041, created_at: 1, tags: [['d', 'ch1']], content: 'one' },
      sk
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          JSON.stringify({ pos: 0, kind: 30041, d: 'ch1', id: a.id, event: a }) + '\n',
          { status: 200 }
        );
      })
    );
    const pages: string[][] = [];
    const all = await mercuryPublicationStream('naddr1qq', undefined, undefined, (page) => {
      pages.push(page.map((e) => e.id));
    });
    expect(pages).toEqual([[a.id]]);
    expect(all.map((e) => e.id)).toEqual([a.id]);
  });
});

describe('mercury typed search body', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps clamped limit and trimmed q (spread cannot undo validation)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }))
    );
    const { mercuryWikiSearch, mercurySectionSearch, mercuryPublicationSearch, resetMercuryClientState } =
      await import('./mercury');
    resetMercuryClientState();

    await mercuryWikiSearch({ q: '  ab  ', title: 'Ab', limit: 500 });
    await mercurySectionSearch({ q: '  abcd  ', d: 'ch1', limit: 999 });
    await mercuryPublicationSearch({ title: 'Monte', limit: 250 });
    await mercuryWikiSearch({ q: 'x', d: 'solo' });

    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const mercuryCalls = fetchMock.mock.calls.filter((c) => !String(c[0]).includes('decentnewsroom.com'));
    expect(mercuryCalls).toHaveLength(3);
    const bodies = mercuryCalls.map((c) =>
      JSON.parse(String((c[1] as RequestInit | undefined)?.body))
    );
    expect(bodies[0]).toEqual({ q: 'ab', limit: 100 });
    expect(bodies[1]).toEqual({ q: 'abcd', limit: 100 });
    expect(bodies[2]).toEqual({ title: 'Monte', limit: 100 });
  });
});

describe('Books API fallback', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses a Books API array when Mercury filter is down', async () => {
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools');
    const event = finalizeEvent(
      { kind: 30040, created_at: 1, tags: [['d', 'pg1'], ['title', 'Book']], content: '' },
      generateSecretKey()
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('decentnewsroom.com')) {
          return new Response(JSON.stringify([event]), { status: 200 });
        }
        return new Response('down', { status: 503 });
      })
    );
    const { mercuryFilter, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    const hits = await mercuryFilter({ kinds: [30040], '#d': ['pg1'], limit: 1 });
    expect(hits.map((e) => e.id)).toEqual([event.id]);
    const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/mercury/api/events/filter') || u.includes('/api/events/filter'))).toBe(
      true
    );
    expect(urls.some((u) => u.includes('decentnewsroom.com/books/api/events/filter'))).toBe(true);
  });

  it('asks the Books API when Mercury returns an empty list', async () => {
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools');
    const event = finalizeEvent(
      { kind: 30040, created_at: 1, tags: [['d', 'only-on-books'], ['title', 'Other book']], content: '' },
      generateSecretKey()
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('decentnewsroom.com')) {
          return new Response(JSON.stringify([event]), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );
    const { mercuryFilter, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    const hits = await mercuryFilter({ kinds: [30040], '#d': ['only-on-books'], limit: 1 });
    expect(hits.map((e) => e.id)).toEqual([event.id]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps Mercury hits and does not ask the Books API', async () => {
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools');
    const event = finalizeEvent(
      { kind: 30040, created_at: 1, tags: [['d', 'on-mercury'], ['title', 'Mercury book']], content: '' },
      generateSecretKey()
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: [event] }), { status: 200 }))
    );
    const { mercuryFilter, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    const hits = await mercuryFilter({ kinds: [30040], limit: 1 });
    expect(hits.map((e) => e.id)).toEqual([event.id]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rewrites publication search for the Books API after a Mercury timeout', async () => {
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('decentnewsroom.com')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        throw timeout;
      })
    );
    const { mercuryPublicationSearch, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    await mercuryPublicationSearch({ q: 'Domestic medicine', title: 'Domestic medicine', T: 'book', limit: 5 });
    const booksCall = (fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
      String(c[0]).includes('decentnewsroom.com/books/api/publications/search')
    );
    expect(booksCall).toBeTruthy();
    expect(JSON.parse(String((booksCall?.[1] as RequestInit).body))).toEqual({
      limit: 5,
      q: 'Domestic medicine'
    });
  });

  it('lets booksFilter read the Books API even when Mercury already has hits', async () => {
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools');
    const event = finalizeEvent(
      {
        kind: 30040,
        created_at: 1,
        tags: [
          ['d', 'librivox-1095'],
          ['title', 'Meditations'],
          ['type', 'audiobook'],
          ['t', 'audiobook']
        ],
        content: ''
      },
      generateSecretKey()
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('decentnewsroom.com')) {
          return new Response(JSON.stringify([event]), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );
    const { booksFilter, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    const hits = await booksFilter({ kinds: [30040], '#t': ['audiobook'], limit: 10 });
    expect(hits.map((e) => e.id)).toEqual([event.id]);
    const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual(['https://decentnewsroom.com/books/api/events/filter']);
  });
});

describe('parsePublicationStreamNdjson', () => {
  it('unwraps NDJSON publication stream rows in pos order', async () => {
    const { finalizeEvent, generateSecretKey, getPublicKey } = await import('nostr-tools');
    const { parsePublicationStreamNdjson } = await import('./mercury');
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const a = finalizeEvent(
      { kind: 30041, created_at: 1, tags: [['d', 'ch1']], content: 'one' },
      sk
    );
    const b = finalizeEvent(
      { kind: 30023, created_at: 1, tags: [['d', 'ch2']], content: 'two' },
      sk
    );
    expect(a.pubkey).toBe(pk);
    const text = [
      JSON.stringify({ pos: 0, kind: 30041, d: 'ch1', id: a.id, event: a }),
      JSON.stringify({ pos: 1, kind: 30023, d: 'ch2', id: b.id, event: b })
    ].join('\n');
    const events = parsePublicationStreamNdjson(text);
    expect(events.map((e) => e.id)).toEqual([a.id, b.id]);
    expect(events[1]?.kind).toBe(30023);
  });
});

describe('mercurySuggest', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads titles from the live { data: hint[] } payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: [
                { title: 'Monte Cristo', d: 'monte-cristo' },
                { title: '', d: 'count-of-monte-cristo' }
              ]
            }),
            { status: 200 }
          )
      )
    );
    const { mercurySuggest, resetMercuryClientState } = await import('./mercury');
    resetMercuryClientState();
    expect(await mercurySuggest('monte')).toEqual(['Monte Cristo', 'count-of-monte-cristo']);
  });
});
