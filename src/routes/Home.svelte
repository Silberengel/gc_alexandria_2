<script lang="ts">
  import { onMount } from 'svelte';
  import Cover from '$lib/components/Cover.svelte';
  import LandingRefRow from '$lib/components/LandingRefRow.svelte';
  import LandingRatingRow from '$lib/components/LandingRatingRow.svelte';
  import ListingViewToggle from '$lib/components/ListingViewToggle.svelte';
  import EventsTable from '$lib/components/EventsTable.svelte';
  import { LISTING_PAGE_SIZE_FULL } from '$lib/listing-table';
  import {
    LANDING_FEED_LIMIT,
    clearWarmLandingVisit,
    isWarmLandingRevisit,
    landingCoverSeed,
    loadCachedLanding,
    loadViewerShelves,
    mergeLandingShelves,
    orderShelfCovers,
    raceShelfPackWithEmptyRetry,
    recordWarmLandingVisit,
    refreshLanding,
    subjectsFromPublications,
    type LandingView
  } from '$lib/landing';
  import { warmNavEvent } from '$lib/nav-warm';
  import ShelfTrack from '$lib/components/ShelfTrack.svelte';
  import { publicationPath } from '$lib/metadata';
  import { session } from '$lib/stores/session';
  import { listingDensity } from '$lib/stores/listing-density';
  import { get } from 'svelte/store';
  import { muteState, filterMuted, followPubkeysFromMetadata } from '$lib/mute';
  import { trust } from '$lib/stores/trust';
  import { trustedAssertions } from '$lib/trusted-assertions';
  import { ensureFollowsOfFollows } from '$lib/follows-of-follows';
  import {
    currentFeedTrustContext,
    feedAuthorPubkeys,
    feedTrustScoresReady,
    filterEventsByFeedTrust
  } from '$lib/feed/trust';
  import { deletionRevision, isAddressDeleted } from '$lib/deletions';
  import { rememberEvents } from '$lib/nostr/event-memory';
  import {
    bookshelfChipsFromDirectories,
    guideCoverTrackCount,
    isRetiredLandingShelfId,
    isViewerBoundShelfId,
    orderLandingShelves,
    dedupeLandingShelfEvents,
    SHELF_TITLES
  } from '$lib/shelves';
  import { coverImageUrl } from '$lib/cover';
  import { coverAuthor, coverTitle } from '$lib/cover-fallback';
  import { prefetchImages } from '$lib/image-cache';
  import { link } from 'svelte-spa-router';
  import { nip19, type Event } from 'nostr-tools';
  import { cachePutEvent, type LandingShelfSnap } from '$lib/nostr/cache';
  import { KIND } from '$lib/constants';
  import { GITCITADEL_CURATOR_HEX } from '$lib/hex';
  import {
    defaultStarterGuideChips,
    loadStarterGuideChips,
    type StarterGuideChip
  } from '$lib/starter-guides';
  import { viewerReadingEntries } from '$lib/viewer-reading-queue';
  import { readingPrefs } from '$lib/stores/reading-prefs';
  import {
    activeReadingEntries,
    findQueueEntry,
    readingProgressPercent,
    waitingReadingEntries,
    type ReadingQueueEntry
  } from '$lib/reading-queue';
  import { warmReadingQueueCache } from '$lib/reading-queue-cache';
  import { fetchByAddress } from '$lib/nostr/fetch';
  import { eventAddress } from '$lib/nostr/verify';
  import LandingFollowsReading from '$lib/components/LandingFollowsReading.svelte';

  const LOG = '[alexandria:landing]';

  let comments = $state<Event[]>([]);
  let highlights = $state<Event[]>([]);
  let ratings = $state<Event[]>([]);
  let referenced = $state<Event[]>([]);
  let subjects = $state<string[]>([]);
  let shelves = $state<LandingShelfSnap[]>([]);
  let labels = $state<string[]>([]);
  let guideChips = $state<StarterGuideChip[]>(defaultStarterGuideChips());
  /** Viewer's kind-30045 directories from session metadata — mine chip list. */
  let viewerDirectories = $state<Event[]>([]);
  let landingBusy = $state(true);
  let landingStatus = $state('Starting…');
  let shelfBusy = $state(false);
  /** Stable for this SPA session (module seed) so covers reshuffle only on full reload. */
  const shelfSeed = landingCoverSeed();
  /** Resolved edition events for the viewer's reading queue (Reading now shelf). */
  let readingEditions = $state<Map<string, Event>>(new Map());

  const readingQueue = $derived($viewerReadingEntries);
  const readingShelfEntries = $derived([
    ...activeReadingEntries(readingQueue, $readingPrefs.concurrent),
    ...waitingReadingEntries(readingQueue, $readingPrefs.concurrent)
  ]);

  const readingNowShelf = $derived.by((): LandingShelfSnap | null => {
    if (!$session.pubkey) return null;
    const events: Event[] = [];
    const seen = new Set<string>();
    for (const entry of readingShelfEntries) {
      const hit = readingEditions.get(entry.a);
      if (!hit) continue;
      const key = eventAddress(hit) || hit.id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(hit);
    }
    if (!events.length) return null;
    return { id: 'reading-now', title: 'Reading now', events };
  });

  /** Curator guide chips — signed-out "From the guides" when shelf chips are empty. */
  const visibleGuides = $derived.by(() => {
    void $deletionRevision;
    return guideChips.filter(
      (chip) => !isAddressDeleted(KIND.DIRECTORY, GITCITADEL_CURATOR_HEX, chip.d)
    );
  });

  /** Own bookshelf folder chips under "From your bookshelves". */
  const viewerBookshelfChips = $derived.by(() => {
    void $deletionRevision;
    const pk = ($session.pubkey ?? '').toLowerCase();
    if (!pk) return [];
    let npub = '';
    try {
      npub = nip19.npubEncode(pk);
    } catch {
      return [];
    }
    return bookshelfChipsFromDirectories(viewerDirectories, pk, npub).filter(
      (chip) => !isAddressDeleted(KIND.DIRECTORY, pk, chip.d)
    );
  });

  /** Split curator covers into scrollable "From the guides" rows (chips on the first). */
  function splitGuideCoverRows(
    covers: Event[],
    count: number,
    chips: { d: string; title: string; href: string }[]
  ): LandingShelfSnap[] {
    if (!covers.length) {
      return chips.length
        ? [{ id: 'guides', title: SHELF_TITLES.guides, events: [], chips }]
        : [];
    }
    // Prefer one dense/scrollable track while membership is still resolving.
    const chunks = guideCoverTrackCount(covers.length, count);
    const rows: LandingShelfSnap[] = [];
    const size = Math.ceil(covers.length / chunks);
    for (let i = 0; i < chunks; i++) {
      const slice = covers.slice(i * size, (i + 1) * size);
      if (!slice.length) break;
      rows.push({
        id: i === 0 ? 'guides' : `guides-${i + 1}`,
        title: SHELF_TITLES.guides,
        events: slice,
        ...(i === 0 && chips.length ? { chips } : {})
      });
    }
    return rows;
  }

  /**
   * Signed-in: mine → follows → From the guides (×1, or more if mine/follows empty).
   * Signed-out: From the guides ×3.
   * Multiple guides tracks share one heading; Booklists renders after guides.
   */
  const visibleShelves = $derived.by(() => {
    void $deletionRevision;
    const signedIn = !!$session.pubkey;
    const rows: LandingShelfSnap[] = [
      ...(readingNowShelf ? [readingNowShelf] : []),
      ...shelves
        .filter((s) => !isRetiredLandingShelfId(s.id))
        .map((s) => {
          if ((s.id === 'mine' || s.id === 'guides') && s.chips?.length) {
            const owner =
              s.id === 'guides'
                ? GITCITADEL_CURATOR_HEX
                : ($session.pubkey ?? '').toLowerCase();
            if (!owner) return s;
            const nextChips = s.chips.filter(
              (chip) => !isAddressDeleted(KIND.DIRECTORY, owner, chip.d)
            );
            return nextChips.length === s.chips.length ? s : { ...s, chips: nextChips };
          }
          return s;
        })
    ];

    // Own bookshelf chips — prefer shelf pack, else session directories.
    let mine = rows.find((s) => s.id === 'mine');
    const mineChipsForRow =
      mine?.chips?.length ? mine.chips : viewerBookshelfChips;
    if (mine && !(mine.chips?.length) && mineChipsForRow.length) {
      mine = { ...mine, chips: mineChipsForRow };
    } else if (!mine && mineChipsForRow.length) {
      mine = {
        id: 'mine',
        title: SHELF_TITLES.mine,
        events: [],
        chips: mineChipsForRow
      };
    }

    let guides = rows.find((s) => s.id === 'guides');
    // Chips always — prefer shelf pack, else curator starter chips (defaults until live).
    const guideChipsForRow =
      guides?.chips?.length ? guides.chips : visibleGuides;
    if (!guides) {
      guides = {
        id: 'guides',
        title: SHELF_TITLES.guides,
        events: [],
        chips: guideChipsForRow
      };
    } else if (!(guides.chips?.length)) {
      guides = { ...guides, chips: guideChipsForRow };
    }

    const withoutGuides = rows.filter(
      (s) =>
        s.id !== 'guides' &&
        !String(s.id).startsWith('guides-') &&
        s.id !== 'mine'
    );
    const withMine = mine ? [...withoutGuides, mine] : withoutGuides;
    const base = signedIn
      ? withMine.filter(
          (s) =>
            s.id === 'reading-now' ||
            s.id === 'mine' ||
            s.id === 'follows' ||
            s.id.startsWith('folder:')
        )
      : withMine.filter((s) => s.id === 'reading-now');

    const hasMine = base.some((s) => s.id === 'mine' && (s.events?.length ?? 0) > 0);
    const hasFollows = base.some((s) => s.id === 'follows' && (s.events?.length ?? 0) > 0);
    // Signed-out always 3 guides rows; signed-in starts at 1 and adds one per missing personal row.
    let guideRowCount = signedIn ? 1 : 3;
    if (signedIn) {
      if (!hasMine) guideRowCount += 1;
      if (!hasFollows) guideRowCount += 1;
    }

    // Guide covers lose only to your own shelves (assign/dedupe already give
    // guides priority over follows on overlap).
    const upperCoverKeys = new Set<string>();
    for (const s of base) {
      if (s.id !== 'mine' && s.id !== 'reading-now' && !s.id.startsWith('folder:')) continue;
      for (const event of s.events ?? []) {
        upperCoverKeys.add(eventAddress(event) || event.id.toLowerCase());
      }
    }
    const guideCovers = (guides.events ?? []).filter((event) => {
      const key = eventAddress(event) || event.id.toLowerCase();
      return !upperCoverKeys.has(key);
    });

    const guideRows = splitGuideCoverRows(guideCovers, guideRowCount, guideChipsForRow);

    return dedupeLandingShelfEvents(
      orderLandingShelves(
        [...base, ...guideRows].filter(
          (s) =>
            (s.events?.length ?? 0) > 0 ||
            (s.chips?.length ?? 0) > 0 ||
            s.id === 'guides'
        )
      )
    );
  });
  const hasViewerShelves = $derived(
    visibleShelves.some((s) => isViewerBoundShelfId(s.id))
  );
  /**
   * Paint feed rows immediately — do not wait for resolveReferenced.
   * Rows without a resolved work still show excerpt/title; links hydrate when
   * `referenced` arrives (LandingRefRow already falls back to a plain span).
   */
  let trustScoreTick = $state(0);
  let trustFofTick = $state(0);
  const landingTrustPool = $derived([...highlights, ...comments, ...ratings]);
  const feedTrustCtx = $derived.by(() => {
    void trustScoreTick;
    void trustFofTick;
    void $trust;
    void $session.pubkey;
    return currentFeedTrustContext();
  });
  const feedTrustReady = $derived.by(() => {
    void trustScoreTick;
    return feedTrustScoresReady(landingTrustPool, feedTrustCtx);
  });
  const visibleHighlights = $derived(
    filterEventsByFeedTrust(filterMuted(highlights, $muteState), feedTrustCtx, feedTrustReady).slice(
      0,
      LANDING_FEED_LIMIT
    )
  );
  const visibleComments = $derived(
    filterEventsByFeedTrust(filterMuted(comments, $muteState), feedTrustCtx, feedTrustReady).slice(
      0,
      LANDING_FEED_LIMIT
    )
  );
  const visibleRatings = $derived(
    filterEventsByFeedTrust(filterMuted(ratings, $muteState), feedTrustCtx, feedTrustReady).slice(
      0,
      LANDING_FEED_LIMIT
    )
  );

  $effect(() => {
    return trustedAssertions.subscribe(() => {
      trustScoreTick = trustedAssertions.getScoreVersion();
    });
  });

  $effect(() => {
    if (!$trust.enabled) return;
    const authors = feedAuthorPubkeys(landingTrustPool);
    if (!authors.length) return;
    const viewer = $session.pubkey;
    let cancelled = false;
    void trustedAssertions
      .resolveProvider(viewer)
      .then(() => trustedAssertions.requestScoresAndWait(authors))
      .then(() => {
        if (!cancelled) trustScoreTick = trustedAssertions.getScoreVersion();
      })
      .catch(() => {
        /* scores optional */
      });
    void ensureFollowsOfFollows(viewer, followPubkeysFromMetadata(session.getMetadata()))
      .then(() => {
        if (!cancelled) trustFofTick += 1;
      })
      .catch(() => {
        /* FoF optional */
      });
    return () => {
      cancelled = true;
    };
  });
  /** Prefer t-tags on painted shelf covers — Mercury recent pubs often have none. */
  const visibleSubjects = $derived.by(() => {
    const fromShelves = subjectsFromPublications(
      shelves
        .flatMap((s) => s.events ?? [])
        .filter(
          (e) =>
            e.kind === KIND.PUBLICATION || e.kind === KIND.WIKI || e.kind === KIND.SPEC
        )
    );
    return fromShelves.length ? fromShelves : subjects;
  });
  const visibleLabels = $derived(labels);
  /** Busy spinner only until something paints — do not hold it for session.loading after shelves. */
  const landingHasPaintedContent = $derived(
    visibleShelves.length > 0 ||
      visibleGuides.length > 0 ||
      visibleLabels.length > 0 ||
      visibleRatings.length > 0 ||
      visibleHighlights.length > 0 ||
      visibleComments.length > 0
  );
  const showLandingSpinner = $derived(
    !landingHasPaintedContent && (landingBusy || shelfBusy || $session.loading)
  );

  function shelfCoverEvents(shelf: LandingShelfSnap): Event[] {
    // Keep reading-queue order; other shelves still shuffle for variety.
    if (shelf.id === 'reading-now') return shelf.events;
    return orderShelfCovers(shelf.events, shelfSeed);
  }

  function continueReadingHref(entry: ReadingQueueEntry, edition: Event): string {
    const base = `#${publicationPath(edition)}`;
    const q = new URLSearchParams();
    q.set('read', '1');
    const sid = (entry.sectionId ?? '').trim();
    if (sid) q.set('section', sid);
    if (Number.isFinite(entry.pos) && entry.pos >= 0) q.set('pos', String(Math.floor(entry.pos)));
    return `${base}?${q.toString()}`;
  }

  function shelfCoverHref(shelf: LandingShelfSnap, pub: Event): string {
    if (shelf.id === 'reading-now') {
      const entry = findQueueEntry(readingQueue, eventAddress(pub));
      if (entry) return continueReadingHref(entry, pub);
    }
    return `#${publicationPath(pub)}`;
  }

  /**
   * Search URL for a landing shelf heading.
   * Own bookshelves / guides use plain labels + chips — never a heading link.
   */
  function shelfHeadingHref(shelf: LandingShelfSnap): string | null {
    if (shelf.id === 'mine' || shelf.id === 'guides' || shelf.id.startsWith('guides-'))
      return null;
    if (shelf.href) {
      return shelf.href.startsWith('#') ? shelf.href : `#${shelf.href}`;
    }
    const pk = $session.pubkey;
    if (!pk) return null;
    let npub = '';
    try {
      npub = nip19.npubEncode(pk);
    } catch {
      return null;
    }
    if (shelf.id === 'reading-now') {
      return `#/search?queue=${encodeURIComponent(npub)}`;
    }
    return null;
  }

  function shelfChips(shelf: LandingShelfSnap): { d: string; title: string; href: string }[] {
    void $deletionRevision;
    const raw =
      shelf.chips?.length
        ? shelf.chips
        : shelf.id === 'guides' && visibleGuides.length
          ? visibleGuides
          : shelf.id === 'mine' && viewerBookshelfChips.length
            ? viewerBookshelfChips
            : [];
    if (!raw.length) return [];
    const owner =
      shelf.id === 'guides' || shelf.id.startsWith('guides-')
        ? GITCITADEL_CURATOR_HEX
        : shelf.id === 'mine'
          ? ($session.pubkey ?? '').toLowerCase()
          : '';
    if (!owner) return raw;
    return raw.filter((chip) => !isAddressDeleted(KIND.DIRECTORY, owner, chip.d));
  }

  function isGuidesShelfId(id: string): boolean {
    return id === 'guides' || id.startsWith('guides-');
  }

  type ShelfBlock =
    | { kind: 'single'; shelf: LandingShelfSnap }
    | { kind: 'guides'; shelves: LandingShelfSnap[] };

  /** Group consecutive guides cover tracks under one heading. */
  const shelfBlocks = $derived.by((): ShelfBlock[] => {
    const out: ShelfBlock[] = [];
    let guidesBuf: LandingShelfSnap[] = [];
    const flushGuides = () => {
      if (!guidesBuf.length) return;
      out.push({ kind: 'guides', shelves: guidesBuf });
      guidesBuf = [];
    };
    for (const shelf of visibleShelves) {
      if (isGuidesShelfId(shelf.id)) {
        guidesBuf.push(shelf);
        continue;
      }
      flushGuides();
      out.push({ kind: 'single', shelf });
    }
    flushGuides();
    return out;
  });

  /** All shelf publications in priority order, deduped — used by table view. */
  const allShelfEvents = $derived.by(() => {
    const seen = new Set<string>();
    const out: Event[] = [];
    for (const shelf of visibleShelves) {
      for (const event of shelfCoverEvents(shelf)) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        out.push(event);
      }
    }
    return out;
  });

  let loadInFlight = false;
  let loadAgain = false;
  let mergeInFlight = false;
  let mergeAgain = false;
  /**
   * Metadata id-key for which My shelf was last successfully folded.
   * `null` = never folded this session; `''` = folded when the viewer had no
   * bookmark/label/directory/contact events (empty fingerprint is still valid).
   */
  let lastFoldedMetaKey: string | null = null;

  $effect(() => {
    if (!$session.pubkey) return;
    const queue = readingShelfEntries;
    let cancelled = false;
    for (const entry of queue) {
      if (readingEditions.has(entry.a)) continue;
      const addr = entry.a;
      void (async () => {
        const hit = await fetchByAddress(addr);
        if (cancelled || !hit) return;
        if (!readingShelfEntries.some((e) => e.a === addr)) return;
        rememberEvents([hit]);
        void cachePutEvent(hit);
        readingEditions = new Map(readingEditions).set(addr, hit);
      })();
    }
    // Heavy seed Cache Storage (e.g. Chronological Bible) waits until landing/merge idle
    // (see maybeWarmReadingQueue from load/merge finally).
    maybeWarmReadingQueue();
    return () => {
      cancelled = true;
    };
  });

  function apply(view: LandingView, replaceShelves = false): void {
    // Progressive onUpdate paints must not clobber warm content with empty arrays.
    if (view.comments.length || replaceShelves) comments = view.comments;
    if (view.highlights.length || replaceShelves) highlights = view.highlights;
    if ((view.ratings?.length ?? 0) || replaceShelves) ratings = view.ratings ?? [];
    if ((view.referenced?.length ?? 0) || replaceShelves) referenced = view.referenced ?? [];
    if (view.subjects.length || replaceShelves) subjects = view.subjects;
    const nextShelves = view.shelves ?? [];
    const nextHasCovers = nextShelves.some((s) => s.events.length);
    // Never wipe painted covers with an empty final pack (relay starvation used to do that).
    if (nextHasCovers || !shelves.some((s) => s.events.length)) {
      shelves = mergeLandingShelves(shelves, nextShelves);
    }
    if (view.labels?.length || replaceShelves) labels = view.labels ?? [];
    rememberEvents([
      ...view.publications,
      ...(view.referenced ?? []),
      ...(view.shelves ?? []).flatMap((s) => s.events),
      ...(view.ratings ?? [])
    ]);
    const coverUrls = [
      ...(view.shelves ?? []).flatMap((s) => s.events),
      ...(view.publications ?? [])
    ]
      .map((e) => coverImageUrl(e))
      .filter((u): u is string => !!u);
    prefetchImages(coverUrls);
    markViewerShelvesFoldedIfReady();
  }

  /** Drop identity-bound rows and label chips while the next load runs. */
  function clearIdentityShelves(): void {
    shelves = shelves.filter(
      (s) => !isViewerBoundShelfId(s.id) && !isRetiredLandingShelfId(s.id)
    );
    // Labels can include the previous viewer's 1985s via session metadata — clear until reload.
    labels = [];
    viewerDirectories = [];
    lastFoldedMetaKey = null;
    clearWarmLandingVisit();
  }

  function shelfMetaKey(events: Event[]): string {
    return events
      .filter(
        (e) =>
          e.kind === KIND.CONTACT_LIST ||
          e.kind === KIND.BOOKMARK ||
          e.kind === KIND.LABEL ||
          e.kind === KIND.DIRECTORY
      )
      .map((e) => e.id)
      .sort()
      .join(',');
  }

  function hasViewerBoundCovers(rows: LandingShelfSnap[] = shelves): boolean {
    return rows.some((s) => isViewerBoundShelfId(s.id) && s.events.length);
  }

  /** Cache/refresh already painted My shelf — skip a redundant merge fold for this metadata. */
  function markViewerShelvesFoldedIfReady(): void {
    if (!hasViewerBoundCovers()) return;
    const meta = session.getMetadata();
    if (!meta.length) return;
    // Empty key is valid when metadata has no list kinds — still mark folded.
    lastFoldedMetaKey = shelfMetaKey(meta);
  }

  function maybeWarmReadingQueue(): void {
    if (loadInFlight || mergeInFlight) return;
    if (!session.getPubkey()) return;
    warmReadingQueueCache(readingShelfEntries);
  }

  async function mergeViewerShelves(): Promise<void> {
    // Claim the mutex first so overlapping metadata + loading callbacks cannot dual-start.
    if (mergeInFlight) {
      mergeAgain = true;
      console.info(LOG, 'mergeViewerShelves coalesced');
      return;
    }
    // Do not compete with refreshLanding for relay slots — that stalled every page.
    // Never compete with refreshLanding for pool slots — parallel merge stampeded
    // resolveShelfPublications and left social feed REQs on dead first-tranche hosts.
    if (loadInFlight) {
      mergeAgain = true;
      console.info(LOG, 'mergeViewerShelves deferred until landing idle');
      return;
    }
    const pk = session.getPubkey();
    const meta = session.getMetadata();
    if (!pk) {
      console.info(LOG, 'mergeViewerShelves skip: not signed in');
      return;
    }
    if (!meta.length) {
      console.info(LOG, 'mergeViewerShelves skip: metadata empty (login lists not ready)');
      landingStatus = 'Waiting for your login lists…';
      return;
    }
    const foldKey = shelfMetaKey(meta);
    if (
      lastFoldedMetaKey !== null &&
      foldKey === lastFoldedMetaKey &&
      hasViewerBoundCovers()
    ) {
      console.info(LOG, 'mergeViewerShelves skip: My shelf already folded for this metadata');
      return;
    }
    mergeInFlight = true;
    const kindCounts: Record<string, number> = {};
    for (const e of meta) {
      const k = String(e.kind);
      kindCounts[k] = (kindCounts[k] ?? 0) + 1;
    }
    console.info(LOG, 'mergeViewerShelves start', {
      pubkey: pk.slice(0, 8),
      metaEvents: meta.length,
      bookmarks: kindCounts[String(KIND.BOOKMARK)] ?? 0,
      labels: kindCounts[String(KIND.LABEL)] ?? 0,
      directories: kindCounts[String(KIND.DIRECTORY)] ?? 0,
      kindCounts
    });
    shelfBusy = true;
    landingStatus = 'Loading your shelves…';
    try {
      const known = [
        ...shelves.flatMap((s) => s.events),
        ...ratings,
        ...highlights,
        ...comments
      ];
      const onProgress = (progress: { shelves: LandingShelfSnap[]; labels: string[] }) => {
        // Parent-enrichment rematch after the first fold — keep progressive paint.
        if (!progress.shelves.some((s) => s.events.length) && !progress.labels.length) return;
        shelves = mergeLandingShelves(shelves, progress.shelves);
        if (progress.labels.length) labels = progress.labels;
        if (hasViewerBoundCovers()) {
          lastFoldedMetaKey = foldKey;
          landingStatus = 'Your shelves are ready';
        }
      };
      const work = loadViewerShelves(known, onProgress);
      // Soft empty timeouts used to leave My shelf blank with no second chance.
      const pack = await raceShelfPackWithEmptyRetry(work, {
        timeoutMs: 8_000,
        label: 'mergeViewerShelves',
        fresh: () => loadViewerShelves(known, onProgress)
      });
      const summary = pack.shelves.map((s) => `${s.id}:${s.events.length}`).join(', ') || '(none)';
      console.info(LOG, 'mergeViewerShelves result', {
        shelfRows: summary,
        labelChips: pack.labels.length
      });
      const packEmpty = !pack.shelves.some((s) => s.events.length) && !pack.labels.length;
      if (packEmpty) {
        // Soft race often returns empty while cache/refresh already painted My shelf.
        if (hasViewerBoundCovers()) {
          lastFoldedMetaKey = foldKey;
          recordWarmLandingVisit(pk, foldKey);
          landingStatus = 'Your shelves are ready';
          console.info(LOG, 'mergeViewerShelves kept cached shelves (empty race result)');
          return;
        }
        landingStatus = 'No personal shelf lists found on relays yet';
        return;
      }
      shelves = mergeLandingShelves(shelves, pack.shelves);
      if (pack.labels.length) labels = pack.labels;
      rememberEvents(pack.shelves.flatMap((s) => s.events));
      prefetchImages(
        pack.shelves
          .flatMap((s) => s.events)
          .map((e) => coverImageUrl(e))
          .filter((u): u is string => !!u)
      );
      if (pack.shelves.some((s) => isViewerBoundShelfId(s.id) && s.events.length)) {
        lastFoldedMetaKey = foldKey;
        recordWarmLandingVisit(pk, foldKey);
        landingStatus = 'Your shelves are ready';
      } else if (hasViewerBoundCovers()) {
        lastFoldedMetaKey = foldKey;
        recordWarmLandingVisit(pk, foldKey);
        landingStatus = 'Your shelves are ready';
      } else {
        landingStatus = 'Shelves updated (no My shelf covers resolved yet)';
      }
    } catch (err) {
      console.warn(LOG, 'mergeViewerShelves failed', err);
      landingStatus = 'Could not load your shelves (see console)';
    } finally {
      mergeInFlight = false;
      shelfBusy = false;
      maybeWarmReadingQueue();
      if (mergeAgain && !loadInFlight) {
        mergeAgain = false;
        // Trailing rematch is only needed when My shelf never painted.
        if (!hasViewerBoundCovers()) void mergeViewerShelves();
        else console.info(LOG, 'mergeViewerShelves skip trailing rematch (My shelf already painted)');
      }
    }
  }

  async function loadLanding(): Promise<void> {
    // Coalesce overlapping loads (login pubkey + metadata + loading flag) into a trailing
    // reload — but never abandon an in-flight refresh's progressive shelf paints mid-way
    // by bumping a generation counter (that left the UI on ratings-only forever).
    if (loadInFlight) {
      loadAgain = true;
      console.info(LOG, 'loadLanding coalesced (already in flight)');
      return;
    }
    loadInFlight = true;
    loadAgain = false;
    landingBusy = true;
    const identity = session.getPubkey();
    const replaceFromCache = shelves.length === 0;
    console.info(LOG, 'loadLanding start', { identity: identity?.slice(0, 8) ?? null });
    // Guides first (top of page): already painted from defaults; refine in parallel.
    void loadStarterGuideChips()
      .then((chips) => {
        if (session.getPubkey() !== identity) return;
        if (chips.length) guideChips = chips;
      })
      .catch(() => {});
    try {
      landingStatus = 'Loading cached landing…';
      const cached = await loadCachedLanding();
      console.info(LOG, 'cache', {
        hit: !!cached,
        shelves: cached?.shelves?.map((s) => `${s.id}:${s.events.length}`).join(', ') ?? ''
      });
      if (cached) {
        apply(cached, replaceFromCache);
        // Unblock the hero as soon as cache has covers — refresh continues below.
        if ((cached.shelves ?? []).some((s) => s.events.length)) landingBusy = false;
      }
      const metaKey = shelfMetaKey(session.getMetadata());
      // Same SPA session, same lists, cache still has My shelf — do not re-stampede relays
      // (Booklists → Home remount used to start a second full refreshLanding).
      if (isWarmLandingRevisit(identity, metaKey, cached)) {
        console.info(LOG, 'warm revisit — skip refreshLanding', {
          identity: identity?.slice(0, 8) ?? null,
          metaEvents: metaKey ? metaKey.split(',').length : 0
        });
        markViewerShelvesFoldedIfReady();
        recordWarmLandingVisit(identity, metaKey);
        landingStatus = '';
        return;
      }
      landingStatus = 'Refreshing shelves and feeds…';
      const live = await refreshLanding(cached, (view) => {
        // Drop updates only when the viewer identity changed under us.
        if (session.getPubkey() !== identity) return;
        apply(view, false);
        // Progressive shelf/feed paints should clear the busy hero without waiting
        // for the full refreshLanding promise to settle.
        if ((view.shelves ?? []).some((s) => s.events.length) || view.highlights.length) {
          landingBusy = false;
        }
      });
      console.info(LOG, 'refreshLanding done', {
        shelves: live.shelves.map((s) => `${s.id}:${s.events.length}`).join(', '),
        highlights: live.highlights?.length ?? 0,
        comments: live.comments?.length ?? 0,
        ratings: live.ratings?.length ?? 0
      });
      if (session.getPubkey() === identity) apply(live, true);
      markViewerShelvesFoldedIfReady();
      const hasFeeds =
        highlights.length > 0 || comments.length > 0 || ratings.length > 0;
      if (
        hasFeeds &&
        (hasViewerBoundCovers() || (!identity && shelves.some((s) => s.events.length)))
      ) {
        recordWarmLandingVisit(identity, shelfMetaKey(session.getMetadata()));
      }
      landingStatus = '';
    } catch (err) {
      console.warn(LOG, 'loadLanding failed', err);
      landingStatus = 'Landing refresh failed (see console)';
    } finally {
      loadInFlight = false;
      landingBusy = false;
      // Fold My shelf only when still missing — cache/refresh often already painted it.
      // Clear coalesced merge requests so a deferred merge during landing does not re-stampede.
      if (session.getPubkey() && !hasViewerBoundCovers()) {
        mergeAgain = false;
        void mergeViewerShelves();
      } else if (session.getPubkey()) {
        mergeAgain = false;
        markViewerShelvesFoldedIfReady();
        console.info(LOG, 'mergeViewerShelves skip after landing (My shelf already painted)');
      }
      maybeWarmReadingQueue();
      if (loadAgain) {
        loadAgain = false;
        void loadLanding();
      }
    }
  }

  onMount(() => {
    // Seed so the initial session.subscribe callback does not double-fetch.
    let lastPk: string | null | undefined = get(session).pubkey;
    let lastMetaKey: string | undefined;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    function scheduleLoad(): void {
      if (debounce) clearTimeout(debounce);
      // Coalesce sign-in (pubkey change) into one refresh.
      debounce = setTimeout(() => {
        debounce = null;
        void loadLanding();
      }, 400);
    }

    // Paint from Cache API immediately — do not wait on session debounce / relays.
    void loadLanding();

    const unsubSession = session.subscribe(($s) => {
      if ($s.pubkey === lastPk) return;
      lastPk = $s.pubkey;
      lastMetaKey = undefined;
      if (!$s.pubkey) viewerDirectories = [];
      clearIdentityShelves();
      scheduleLoad();
    });
    const unsubMeta = session.metadata.subscribe((events) => {
      const pk = session.getPubkey();
      viewerDirectories = pk
        ? events.filter((e) => e.kind === KIND.DIRECTORY)
        : [];
      if (!pk) {
        lastMetaKey = undefined;
        return;
      }
      const key = events
        .filter(
          (e) =>
            e.kind === KIND.CONTACT_LIST ||
            e.kind === KIND.BOOKMARK ||
            e.kind === KIND.LABEL ||
            e.kind === KIND.DIRECTORY
        )
        .map((e) => e.id)
        .sort()
        .join(',');
      if (key === lastMetaKey) return;
      lastMetaKey = key;
      console.info(LOG, 'metadata changed — folding shelves', {
        keyEvents: key ? key.split(',').length : 0,
        sessionLoading: get(session).loading
      });
      // Fold My shelf from login lists only — do NOT scheduleLoad here.
      if (key) void mergeViewerShelves();
    });
    let wasLoading = get(session).loading;
    const unsubLoading = session.subscribe(($s) => {
      if (wasLoading && !$s.loading && $s.pubkey) {
        console.info(LOG, 'session loading finished — folding shelves');
        void mergeViewerShelves();
      }
      wasLoading = $s.loading;
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      unsubSession();
      unsubMeta();
      unsubLoading();
    };
  });
</script>


<main class="shell shell-wide landing-page">
  <header class="landing-hero">
    <div class="landing-hero-media">
      <img src="/screenshots/old_books.jpg" alt="" />
    </div>
    <div class="landing-hero-copy">
      <p class="landing-hero-eyebrow">GitCitadel</p>
      <h1>Library of Alexandria</h1>
      <p class="landing-hero-lede muted">
        A calm shelf of publications, reviews, and quotes from the Nostr library.
      </p>
      <div class="landing-hero-footer">
        {#if showLandingSpinner || landingStatus}
          <p class="loading-hint landing-status landing-hero-status" class:landing-status-busy={showLandingSpinner}>
            {#if showLandingSpinner}
              <span class="landing-status-dot" aria-hidden="true"></span>
            {/if}
            {#if $session.loading && !landingHasPaintedContent}
              Signing in and fetching your lists…
            {:else if landingStatus}
              {landingStatus}
            {:else if $session.loading}
              Updating your lists…
            {:else}
              Loading library…
            {/if}
          </p>
        {:else if $session.pubkey && !hasViewerShelves}
          <p class="muted landing-status landing-hero-status">
            Signed in, but your bookshelves did not load. Open the browser console and filter for
            <code>alexandria:landing</code>.
          </p>
        {:else}
          <span class="landing-hero-status-spacer" aria-hidden="true"></span>
        {/if}
      </div>
    </div>
  </header>

  {#snippet booklistsSection()}
    {#if visibleLabels.length}
      <section class="landing-section landing-booklists">
        <div class="landing-section-heading">
          <h2 class="section-title">Booklists</h2>
          <a class="landing-browse-link" href="#/booklists" use:link>Browse the booklists</a>
        </div>
        <nav class="guide-links guide-links-clamp" aria-label="Booklists">
          {#each visibleLabels as label, i}
            {#if i > 0}<span class="guide-links-sep" aria-hidden="true">·</span>{/if}
            <a href={`#/search?label=${encodeURIComponent(label)}`} use:link>{label}</a>
          {/each}
        </nav>
      </section>
    {/if}
  {/snippet}

  {#if visibleShelves.length}
    <div class="listing-toolbar">
      <ListingViewToggle label="Shelves" />
    </div>
  {/if}

  {#snippet shelfCoverTrack(shelf: LandingShelfSnap)}
    {#if shelfCoverEvents(shelf).length}
      <ShelfTrack>
        <div class="shelf-bar">
          {#each shelfCoverEvents(shelf).slice(0, LISTING_PAGE_SIZE_FULL) as pub (pub.id)}
            {@const tipTitle = coverTitle(pub)}
            {@const tipAuthor = coverAuthor(pub)}
            {@const tip = tipAuthor ? `${tipTitle} — ${tipAuthor}` : tipTitle}
            <a
              class="cover"
              href={shelfCoverHref(shelf, pub)}
              use:link
              title={tip}
              aria-label={tip}
              onpointerdown={() => warmNavEvent(pub)}
              onclick={() => warmNavEvent(pub)}
            >
              <Cover event={pub} captionOnHover />
            </a>
          {/each}
        </div>
      </ShelfTrack>
    {/if}
  {/snippet}

  {#if $listingDensity === 'table'}
    {#if allShelfEvents.length}
      <EventsTable events={allShelfEvents} />
    {/if}
    {@render booklistsSection()}
  {:else}
    {#each shelfBlocks as block, blockIndex (block.kind === 'guides' ? 'guides' : block.shelf.id)}
      {#if block.kind === 'guides'}
        {@const lead = block.shelves[0]!}
        {@const chips = shelfChips(lead)}
        <section class="landing-section landing-shelf landing-shelf-guides">
          <div class="shelf-heading">
            <h2 class="section-title">{SHELF_TITLES.guides}</h2>
          </div>
          <p class="landing-section-hint">GitCitadel Publishing’s bookshelves</p>
          <nav class="guide-links landing-shelf-chips" aria-label="Guides">
            {#each chips as chip, i (chip.d)}
              {#if i > 0}<span class="guide-links-sep" aria-hidden="true">·</span>{/if}
              <a href={chip.href.startsWith('#') ? chip.href : `#${chip.href}`} use:link
                >{chip.title}</a
              >
            {/each}
            {#if chips.length}
              <span class="guide-links-sep" aria-hidden="true">·</span>
            {/if}
            <a
              class="guide-links-external"
              href="https://biblestr.imwald.eu/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <img class="guide-links-icon" src="/biblestr-icon.png" alt="" width="16" height="16" />
              Biblestr
            </a>
          </nav>
          {#each block.shelves as guideShelf (guideShelf.id)}
            {@render shelfCoverTrack(guideShelf)}
          {/each}
        </section>
        {#if blockIndex === shelfBlocks.length - 1}
          {@render booklistsSection()}
        {/if}
      {:else}
        {@const shelf = block.shelf}
        {@const headingHref = shelfHeadingHref(shelf)}
        {@const chips = shelfChips(shelf)}
        {#if shelf.id === 'reading-now'}
          <div class="landing-reading-row">
            <section class="landing-section landing-shelf landing-shelf-reading">
              <div class="shelf-heading">
                <h2 class="section-title">
                  {#if headingHref}
                    <a href={headingHref} use:link>{shelf.title}</a>
                  {:else}
                    {shelf.title}
                  {/if}
                </h2>
              </div>
              <ShelfTrack class="shelf-track-reading">
                  <div class="shelf-bar">
                    {#each shelfCoverEvents(shelf).slice(0, LISTING_PAGE_SIZE_FULL) as pub (pub.id)}
                      {@const tipTitle = coverTitle(pub)}
                      {@const tipAuthor = coverAuthor(pub)}
                      {@const tip = tipAuthor ? `${tipTitle} — ${tipAuthor}` : tipTitle}
                      {@const queueEntry = findQueueEntry(readingQueue, eventAddress(pub))}
                      {@const pct = queueEntry ? readingProgressPercent(queueEntry) : 0}
                      <a
                        class="cover"
                        href={shelfCoverHref(shelf, pub)}
                        use:link
                        title={tip}
                        aria-label={`${tip} — ${pct}% read`}
                        onpointerdown={() => warmNavEvent(pub)}
                        onclick={() => warmNavEvent(pub)}
                      >
                        <Cover event={pub} />
                      </a>
                    {/each}
                  </div>
                  <div class="shelf-reading-captions">
                    {#each shelfCoverEvents(shelf).slice(0, LISTING_PAGE_SIZE_FULL) as pub (pub.id)}
                      {@const tipTitle = coverTitle(pub)}
                      {@const tipAuthor = coverAuthor(pub)}
                      {@const queueEntry = findQueueEntry(readingQueue, eventAddress(pub))}
                      {@const pct = queueEntry ? readingProgressPercent(queueEntry) : 0}
                      <div class="shelf-reading-caption">
                        <span class="shelf-reading-caption-title">{tipTitle}</span>
                        {#if tipAuthor}
                          <span class="shelf-reading-caption-author">{tipAuthor}</span>
                        {/if}
                        <div
                          class="shelf-reading-progress"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin="0"
                          aria-valuemax="100"
                          aria-label={`${pct}% read`}
                        >
                          <span class="shelf-reading-progress-fill" style={`width:${pct}%`}></span>
                        </div>
                        <span class="shelf-reading-caption-pct">{pct}%</span>
                      </div>
                    {/each}
                  </div>
                </ShelfTrack>
            </section>
            <LandingFollowsReading />
          </div>
        {:else}
          <section
            class="landing-section landing-shelf"
            class:landing-shelf-mine={shelf.id === 'mine'}
          >
            <div class="shelf-heading">
              <h2 class="section-title">
                {#if headingHref}
                  <a href={headingHref} use:link>{shelf.title}</a>
                {:else}
                  {shelf.title}
                {/if}
              </h2>
            </div>
            {#if chips.length}
              <nav
                class="guide-links landing-shelf-chips"
                aria-label={shelf.id === 'mine' ? 'Your bookshelves' : shelf.title}
              >
                {#each chips as chip, i (chip.d)}
                  {#if i > 0}<span class="guide-links-sep" aria-hidden="true">·</span>{/if}
                  <a href={chip.href.startsWith('#') ? chip.href : `#${chip.href}`} use:link
                    >{chip.title}</a
                  >
                {/each}
              </nav>
            {/if}
            {@render shelfCoverTrack(shelf)}
          </section>
        {/if}
        {#if blockIndex === shelfBlocks.length - 1}
          {@render booklistsSection()}
        {/if}
      {/if}
    {/each}
    {#if !shelfBlocks.length}
      {@render booklistsSection()}
    {/if}
  {/if}

  {#if visibleRatings.length}
    <section class="landing-section">
      <h2 class="section-title">Ratings</h2>
      <ul class="landing-review-grid">
        {#each visibleRatings as r (r.id)}
          <LandingRatingRow event={r} {referenced} />
        {/each}
      </ul>
    </section>
  {/if}

  {#if visibleHighlights.length || visibleComments.length}
    <div class="landing-feeds">
      {#if visibleHighlights.length}
        <section class="landing-section landing-section-highlights">
          <h2 class="section-title">Highlights</h2>
          <ul class="landing-ref-list">
            {#each visibleHighlights as h (h.id)}
              <LandingRefRow event={h} {referenced} variant="highlight" />
            {/each}
          </ul>
        </section>
      {/if}

      {#if visibleComments.length}
        <section class="landing-section landing-section-discuss">
          <h2 class="section-title">What we are discussing</h2>
          <ul class="landing-ref-list">
            {#each visibleComments as c (c.id)}
              <LandingRefRow event={c} {referenced} variant="discussion" />
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}

  {#if visibleSubjects.length}
    <section class="landing-section">
      <h2 class="section-title">Subjects</h2>
      <div class="chip-row">
        {#each visibleSubjects as subject}
          <a class="chip" href={`#/search?subject=${encodeURIComponent(subject)}`} use:link>{subject}</a>
        {/each}
      </div>
    </section>
  {/if}
</main>
