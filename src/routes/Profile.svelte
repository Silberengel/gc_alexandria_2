<script lang="ts">
  import LoadingHint from '$lib/components/LoadingHint.svelte';
  import EventCard from '$lib/components/EventCard.svelte';
  import Pager from '$lib/components/Pager.svelte';
  import PageFilter from '$lib/components/PageFilter.svelte';
  import ListingViewToggle from '$lib/components/ListingViewToggle.svelte';
  import EventsTable from '$lib/components/EventsTable.svelte';
  import { listingDensity } from '$lib/stores/listing-density';
  import { listingPageSize } from '$lib/listing-table';
  import { DOCUMENT_SEARCH_RELAYS, KIND, READING_CONCURRENT_DEFAULT, SOCIAL_RELAYS } from '$lib/constants';
  import { relayPool } from '$lib/nostr/pool';
  import { authorMailboxes, withPreferredRelays } from '$lib/nostr/mailboxes';
  import { documentStack, foreignRelaysAllowed, profileStack, socialStack } from '$lib/nostr/selector';
  import { firstTag, eventAddress, isTopLevel30040 } from '$lib/nostr/verify';
  import { toNostrBuildThumbUrl } from '$lib/nostr-build';
  import { countReadsByAuthor } from '$lib/search';
  import { cropRenderedUrl } from '$lib/crop-url';
  import { parseKind0, paymentRows, paymentTypeLabel, cropPaymentAddress, aboutHtml } from '$lib/profile-fields';
  import { selectUserStatuses, type UserStatus } from '$lib/nip38-user-status';
  import { muteState, filterMuted, isMutedAuthor, latestReplaceable } from '$lib/mute';
  import {
    readPubkeyRelationState,
    setFollowRelation,
    setMuteRelation,
    type RelationMode,
    type RelationVisibility
  } from '$lib/social-relations';
  import { openLoginDialog } from '$lib/stores/login-ui';
  import { deletionRevision, filterDeletedEvents } from '$lib/deletions';
  import { filterPageEvents } from '$lib/page-filter';
  import { mercuryFilter } from '$lib/nostr/mercury';
  import { cachePutEvent, cacheGetProfilePageSnapshot, cachePutProfilePageSnapshot, peekProfilePageSnapshot, profilePageSnapshotFresh, type ProfilePageSnapshot } from '$lib/nostr/cache';
  import { rememberEvents, memoryFindMetadata, memoryGetEvent } from '$lib/nostr/event-memory';
  import { cachedIdentityEvent } from '$lib/nostr/identity-cache';
  import { peekProfileThumb, rememberProfileFromKind0 } from '$lib/profile-cache';
  import { pickLatestReplaceable, isNewerReplaceable, pruneToLatestReplaceables } from '$lib/nostr/replaceable';
  import { fetchByAddress, fetchById, fetchByIds } from '$lib/nostr/fetch';
  import { eventSources } from '$lib/nostr/event-sources';
  import { publicationTargets, isListPublicationLabelEvent } from '$lib/nip32';
  import { publicationTargetsFromDirectory } from '$lib/bookshelf';
  import { referencedLibraryAddress, parseAddress } from '$lib/library-scope';
  import { topLevelPublicationAddress } from '$lib/landing';
  import {
    interactionMarksFromEvents,
    marksForPublication,
    INTERACTION_MARK_LABELS,
    type InteractionMark
  } from '$lib/interaction-marks';
  import { nip19, type Event } from 'nostr-tools';
  import { untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { isAllowedHref, isAllowedMediaUrl } from '$lib/markup';
  import { openMediaViewer } from '$lib/stores/media-viewer';
  import Nip05Badge from '$lib/components/Nip05Badge.svelte';
  import UserStatusBadge from '$lib/components/UserStatusBadge.svelte';
  import GrapevineProfileStats from '$lib/components/GrapevineProfileStats.svelte';
  import { session } from '$lib/stores/session';
  import {
    activeReadingEntries,
    parseReadingQueue,
    readingProgressPercent,
    waitingReadingEntries,
    type ReadingQueueEntry
  } from '$lib/reading-queue';
  import { isPublicationRatingEvent, ratingAddress } from '$lib/ratings';
  import { readingPrefs } from '$lib/stores/reading-prefs';
  import { localReadingQueue } from '$lib/stores/local-reading-queue';
  import { editionMetadata } from '$lib/publication-metadata';
  import { publicationPath } from '$lib/metadata';
  import { link, push } from 'svelte-spa-router';
  import ErrorPage from '$lib/components/ErrorPage.svelte';
  import {
    parseKindParam,
    decodeProfileIdSegment,
    resolveProfilePubkey,
    profileKindHeading,
    profileKindPath
  } from '$lib/profile-route';
  import {
    isProfileBookmarksSegment,
    privateBookmarkTags,
    profileBookmarkSections,
    profileBookmarksPath,
    resolveBookmarkItems,
    type BookmarkItem,
    type BookmarkSection
  } from '$lib/profile-bookmarks';
  import {
    PROFILE_MEDIA_KINDS,
    isProfileMediaSegment,
    profileMediaPath,
    profileMediaTiles,
    type ProfileMediaTile
  } from '$lib/profile-media';
  import { feedAuthorRepliesPath } from '$lib/feed';
  import {
    PROFILE_PINBOARD_LIMIT,
    PROFILE_PINBOARD_OP_KINDS,
    composeProfilePinboardSlips,
    pickPinList,
    resolvePinnedNotes,
    samePinnedNoteIds
  } from '$lib/profile-pins';
  import PinSlip from '$lib/components/PinSlip.svelte';
  import WebBookmarkEmbed from '$lib/components/WebBookmarkEmbed.svelte';
  import Cover from '$lib/components/Cover.svelte';
  import CopyPointerButton from '$lib/components/CopyPointerButton.svelte';
  import DetailsPanel from '$lib/components/DetailsPanel.svelte';
  import { downloadDetailsEventFile } from '$lib/download-source';
  import { coverAuthor, coverTitle } from '$lib/cover-fallback';
  import { warmNavEvent } from '$lib/nav-warm';
  import ShelfTrack from '$lib/components/ShelfTrack.svelte';

  interface Props {
    params?: { id?: string; kind?: string };
  }

  let { params = {} }: Props = $props();

  let pubkey = $state('');
  let npub = $state('');
  /** Path id as opened (npub or nip05) — used for shareable kind URLs. */
  let profilePathId = $state('');
  let kindFilter = $state<number | null>(null);
  /** Draft for the kind jump field (kept in sync when the route kind changes). */
  let kindDraft = $state('');
  let kindInvalid = $state(false);
  let resolveFailed = $state(false);
  let resolving = $state(false);
  let listingsLoading = $state(false);
  let profile = $state<Event | null>(null);
  /** Immediate paint from badge thumb cache when kind-0 is not yet in event-memory. */
  let warmName = $state('');
  let warmPicture = $state('');
  let produced = $state<Event[]>([]);
  let interacted = $state<Event[]>([]);
  let marksByWork = $state<Map<string, InteractionMark[]>>(new Map());
  let statusGeneral = $state<UserStatus | null>(null);
  let statusMusic = $state<UserStatus | null>(null);
  /** Kind 10133 payment events — kept across kind-0 refreshes so targets do not flash away. */
  let paymentEvents = $state<Event[]>([]);
  let pageFilter = $state('');
  let producedPage = $state(1);
  let interactedPage = $state(1);
  let viewerFollow = $state<RelationMode>(null);
  let viewerMute = $state<RelationMode>(null);
  let relationBusy = $state(false);
  const viewerFollows = $derived(viewerFollow != null);
  const viewerMutes = $derived(viewerMute != null || (!!pubkey && isMutedAuthor(pubkey, $muteState)));
  let readCount = $state(0);
  let readingEntries = $state<ReadingQueueEntry[]>([]);
  let readingTitles = $state<Map<string, string>>(new Map());
  let readingEditions = $state<Map<string, Event>>(new Map());
  /** Newest publication ratings resolved to editions (desk fill). */
  let ratedEditions = $state<Event[]>([]);
  /** Profile pinboard slips (pins first, then latest OPs). */
  let pinboardSlips = $state<Event[]>([]);
  /** True when the board includes at least one kind-10001 pin. */
  let pinboardHasPins = $state(false);
  /** Kind 10003 list, then kind 30003 sets, for `/p/:id/bookmarks`. */
  let bookmarkSections = $state<BookmarkSection[]>([]);
  /** Resolved `e` / `a` bookmarks. Missing key means still loading; null means unavailable. */
  let bookmarkResolved = $state<Record<string, Event | null>>({});
  /** Flattened media tiles for `/p/:id/media`. */
  let mediaTiles = $state<ProfileMediaTile[]>([]);
  const pinboardHeading = $derived(pinboardHasPins ? 'Pinned' : 'Latest');

  /** Max covers on the profile reading desk. */
  const PROFILE_DESK_LIMIT = 12;

  type DeskItem = {
    source: 'reading' | 'queue' | 'rated';
    pub: Event;
    entry?: ReadingQueueEntry;
  };

  const fields = $derived(parseKind0(profile));
  const payments = $derived(paymentRows(fields, paymentEvents, profile));
  const hasProfileDetails = $derived(
    fields.websites.length > 0 ||
      Object.keys(fields.extra).length > 0 ||
      fields.extraTags.length > 0 ||
      payments.length > 0
  );
  const displayTitle = $derived(fields.title || warmName || 'Unknown');
  const displayPicture = $derived(fields.picture || warmPicture);
  const pageSize = $derived(listingPageSize($listingDensity));
  /** Own profile uses Settings N; others use the client default (their N is not on relays). */
  const isOwnProfile = $derived(
    !!$session.pubkey && !!pubkey && $session.pubkey.toLowerCase() === pubkey.toLowerCase()
  );
  const concurrentLimit = $derived(
    isOwnProfile ? $readingPrefs.concurrent : READING_CONCURRENT_DEFAULT
  );
  const isKindFiltered = $derived(kindFilter != null);
  const profileActiveReading = $derived(activeReadingEntries(readingEntries, concurrentLimit));
  const profileWaitingReading = $derived(waitingReadingEntries(readingEntries, concurrentLimit));
  const deskItems = $derived.by((): DeskItem[] => {
    const out: DeskItem[] = [];
    const seen = new Set<string>();
    const take = (item: DeskItem) => {
      const key = (eventAddress(item.pub) || item.pub.id).toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(item);
    };
    for (const entry of profileActiveReading) {
      const pub = readingEditions.get(entry.a);
      if (pub) take({ source: 'reading', pub, entry });
    }
    for (const entry of profileWaitingReading) {
      const pub = readingEditions.get(entry.a);
      if (pub) take({ source: 'queue', pub, entry });
    }
    for (const pub of ratedEditions) take({ source: 'rated', pub });
    return out.slice(0, PROFILE_DESK_LIMIT);
  });
  const isBookmarksMode = $derived(isProfileBookmarksSegment(params.kind));
  const isMediaMode = $derived(isProfileMediaSegment(params.kind));
  const isSpecialListing = $derived(isBookmarksMode || isMediaMode);
  const showReadingDesk = $derived(
    !isKindFiltered && !isSpecialListing && deskItems.length > 0
  );
  const isBlogMode = $derived(kindFilter === KIND.LONG_FORM);
  const kindHeading = $derived(kindFilter != null ? profileKindHeading(kindFilter) : '');
  const profileShareId = $derived(profilePathId || npub || pubkey);
  /** Profile navigation stays on npub or hex. Share links may use a NIP-05 id. */
  const profileNavId = $derived(npub || pubkey || profilePathId);
  const blogPath = $derived(profileShareId ? profileKindPath(profileShareId, KIND.LONG_FORM) : '');
  const bookmarksPath = $derived(profileNavId ? profileBookmarksPath(profileNavId) : '');
  const mediaPath = $derived(profileNavId ? profileMediaPath(profileNavId) : '');
  const mediaImageUrls = $derived(
    mediaTiles.filter((tile) => tile.type === 'image').map((tile) => tile.url)
  );
  const mediaImageAlts = $derived(
    mediaTiles.filter((tile) => tile.type === 'image').map((tile) => tile.alt ?? '')
  );
  const bookmarkEvents = $derived.by(() => {
    $deletionRevision;
    const mute = $muteState;
    const out: Record<string, Event | null> = {};
    for (const [key, event] of Object.entries(bookmarkResolved)) {
      if (!event) {
        out[key] = null;
        continue;
      }
      out[key] = filterDeletedEvents(filterMuted([event], mute))[0] ?? null;
    }
    return out;
  });
  const feedPath = $derived(pubkey ? feedAuthorRepliesPath(pubkey) : '');
  const fullProfilePath = $derived(profileNavId ? `/p/${profileNavId}` : '');
  const profileShareUrl = $derived.by(() => {
    if (!profileShareId || typeof window === 'undefined') return '';
    return `${window.location.origin}/#/p/${profileShareId}`;
  });

  $effect(() => {
    if (kindFilter != null) kindDraft = String(kindFilter);
  });

  function continueReadingHref(entry: ReadingQueueEntry, edition: Event): string {
    const base = `#${publicationPath(edition)}`;
    const q = new URLSearchParams();
    q.set('read', '1');
    const sid = (entry.sectionId ?? '').trim();
    if (sid) q.set('section', sid);
    if (Number.isFinite(entry.pos) && entry.pos >= 0) q.set('pos', String(Math.floor(entry.pos)));
    return `${base}?${q.toString()}`;
  }

  function submitKindJump(e: SubmitEvent): void {
    e.preventDefault();
    const parsed = parseKindParam(kindDraft.trim());
    if (parsed === null) return;
    const id = profileShareId;
    if (!id || parsed === kindFilter) return;
    void push(profileKindPath(id, parsed));
  }
  const filteredProduced = $derived.by(() => {
    $deletionRevision;
    let list = filterDeletedEvents(filterMuted(produced, $muteState));
    if (kindFilter != null) list = list.filter((e) => e.kind === kindFilter);
    return list;
  });
  const visibleProduced = $derived(filterPageEvents(filteredProduced, pageFilter));
  const visibleInteracted = $derived.by(() => {
    $deletionRevision;
    if (isKindFiltered) return [];
    return filterPageEvents(filterDeletedEvents(filterMuted(interacted, $muteState)), pageFilter);
  });
  const pagedProduced = $derived(visibleProduced.slice((producedPage - 1) * pageSize, producedPage * pageSize));
  const pagedInteracted = $derived(
    visibleInteracted.slice((interactedPage - 1) * pageSize, interactedPage * pageSize)
  );
  /** Produced then interacted, deduped — single table in table view. */
  const allProfileListings = $derived.by(() => {
    const seen = new Set<string>();
    const out: Event[] = [];
    for (const event of [...visibleProduced, ...visibleInteracted]) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      out.push(event);
    }
    return out;
  });

  $effect(() => {
    pageFilter;
    $listingDensity;
    producedPage = 1;
    interactedPage = 1;
  });

  /** Own profile + local-only: show the on-device queue instead of relay 16374. */
  $effect(() => {
    if (!isOwnProfile || !$readingPrefs.localOnly) return;
    readingEntries = $localReadingQueue;
  });

  /** Fill missing desk covers when the queue grows (local edits, late relay paint). */
  $effect(() => {
    const need = readingEntries
      .slice(0, PROFILE_DESK_LIMIT)
      .filter((entry) => !readingEditions.has(entry.a))
      .map((entry) => entry.a);
    if (!need.length) return;
    let cancelled = false;
    void (async () => {
      const editionMap = new Map(untrack(() => readingEditions));
      const titleMap = new Map(untrack(() => readingTitles));
      let changed = false;
      await Promise.all(
        need.map(async (addr) => {
          const pub = await fetchByAddress(addr);
          if (cancelled || !pub) return;
          rememberEvents([pub]);
          editionMap.set(addr, pub);
          titleMap.set(addr, editionMetadata(pub).titles[0] || 'Untitled');
          changed = true;
        })
      );
      if (cancelled || !changed) return;
      readingEditions = editionMap;
      readingTitles = titleMap;
    })();
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const pk = pubkey;
    const viewer = $session.pubkey;
    if (!pk || !viewer || viewer.toLowerCase() === pk.toLowerCase()) {
      viewerFollow = null;
      viewerMute = null;
      return;
    }
    let cancelled = false;
    const refresh = () => {
      void readPubkeyRelationState(pk).then((state) => {
        if (cancelled) return;
        viewerFollow = state.follow;
        viewerMute = state.mute;
      });
    };
    refresh();
    const unsub = session.metadata.subscribe(() => refresh());
    return () => {
      cancelled = true;
      unsub();
    };
  });

  async function onFollow(mode: RelationVisibility | 'remove'): Promise<void> {
    if (!pubkey || relationBusy) return;
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    relationBusy = true;
    try {
      const ok = await setFollowRelation(pubkey, mode);
      if (ok) viewerFollow = mode === 'remove' ? null : mode;
    } finally {
      relationBusy = false;
    }
  }

  async function onMute(mode: RelationVisibility | 'remove'): Promise<void> {
    if (!pubkey || relationBusy) return;
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    relationBusy = true;
    try {
      const ok = await setMuteRelation(pubkey, mode);
      if (ok) viewerMute = mode === 'remove' ? null : mode;
    } finally {
      relationBusy = false;
    }
  }

  function omitNested(events: Event[]): Event[] {
    const pubs = events.filter((e) => e.kind === KIND.PUBLICATION);
    const hasTop = pubs.some((e) => isTopLevel30040(e, pubs));
    if (!hasTop) return events;
    return events.filter((e) => e.kind !== KIND.PUBLICATION || isTopLevel30040(e, pubs));
  }

  async function resolveInteracted(events: Event[]): Promise<Event[]> {
    const coords = new Set<string>();
    const ids = new Set<string>();
    for (const event of events) {
      if (event.kind === KIND.LABEL || event.kind === KIND.BOOKMARK) {
        const t = publicationTargets(event);
        for (const a of t.addresses) coords.add(a);
        for (const id of t.eventIds) ids.add(id);
      }
      if (event.kind === KIND.DIRECTORY) {
        const t = publicationTargetsFromDirectory(event);
        for (const a of t.addresses) coords.add(a);
        for (const id of t.eventIds) ids.add(id);
      }
      const lib = referencedLibraryAddress(event);
      if (lib) coords.add(lib);
      const a = firstTag(event, 'a') ?? firstTag(event, 'A');
      if (a) coords.add(a);
    }
    const fetched = await Promise.all([...coords].slice(0, 40).map((c) => fetchByAddress(c)));
    const byId = await fetchByIds([...ids].slice(0, 20));
    const known = [...fetched.filter((e): e is Event => !!e), ...byId];
    const out = new Map<string, Event>();
    for (const item of known) {
      const parsed = parseAddress(eventAddress(item));
      if (parsed?.kind === KIND.SECTION || (parsed?.kind === KIND.PUBLICATION && !isTopLevel30040(item, known))) {
        const top = topLevelPublicationAddress(eventAddress(item), known);
        if (top) {
          const parent = known.find((e) => eventAddress(e) === top) ?? (await fetchByAddress(top));
          if (parent) {
            out.set(parent.id, parent);
            continue;
          }
        }
      }
      if (
        item.kind === KIND.PUBLICATION ||
        item.kind === KIND.WIKI ||
        item.kind === KIND.SPEC ||
        item.kind === KIND.LONG_FORM
      ) {
        out.set(item.id, item);
      }
    }
    return pruneToLatestReplaceables([...out.values()]);
  }

  function applyProfileMeta(meta: Event | null): void {
    if (!meta) return;
    // untrack: this runs inside the profile $effect, which also writes these fields.
    // A tracked read would reschedule the effect until Svelte aborts it.
    const cur = untrack(() => profile);
    if (
      cur &&
      cur.id.toLowerCase() !== meta.id.toLowerCase() &&
      !isNewerReplaceable(meta, cur)
    ) {
      return;
    }
    profile = meta;
    rememberEvents([meta]);
    rememberProfileFromKind0(meta);
    void cachePutEvent(meta);
    const parsed = parseKind0(meta);
    const prevName = untrack(() => warmName);
    const prevPicture = untrack(() => warmPicture);
    warmName = parsed.title || prevName;
    warmPicture = parsed.picture || prevPicture;
  }

  function resetProfileListings(): void {
    produced = [];
    interacted = [];
    marksByWork = new Map();
    statusGeneral = null;
    statusMusic = null;
    paymentEvents = [];
    readCount = 0;
    readingEntries = [];
    readingTitles = new Map();
    readingEditions = new Map();
    ratedEditions = [];
    pinboardSlips = [];
    pinboardHasPins = false;
    bookmarkSections = [];
    bookmarkResolved = {};
    mediaTiles = [];
    producedPage = 1;
    interactedPage = 1;
    pageFilter = '';
  }

  const MARK_SET = new Set<string>(Object.keys(INTERACTION_MARK_LABELS));

  function applyPageSnapshot(snap: ProfilePageSnapshot): void {
    if (snap.profile) applyProfileMeta(snap.profile);
    produced = omitNested(pruneToLatestReplaceables(snap.produced));
    interacted = pruneToLatestReplaceables(snap.interacted);
    // Cached page (even empty) is enough to drop the spinner; live refresh continues.
    // Bookmarks / media are not in the snapshot — keep the spinner until that query finishes.
    if (kindFilter == null && !isBookmarksMode && !isMediaMode) listingsLoading = false;
    rememberEvents([
      ...snap.produced,
      ...snap.interacted,
      ...snap.readingEditions,
      ...(snap.pinnedNotes ?? [])
    ]);
    const byWork = new Map<string, InteractionMark[]>();
    for (const [id, marks] of Object.entries(snap.marksByWork)) {
      byWork.set(
        id,
        marks.filter((m): m is InteractionMark => MARK_SET.has(m))
      );
    }
    marksByWork = byWork;
    const statuses = selectUserStatuses(snap.statusEvents);
    statusGeneral = statuses.general;
    statusMusic = statuses.music;
    const snapPayments = pruneToLatestReplaceables([...snap.paymentEvents]);
    if (snapPayments.length) paymentEvents = snapPayments;
    readCount = snap.readCount;
    if (snap.pinnedNotes?.length) {
      pinboardSlips = [...snap.pinnedNotes].slice(0, PROFILE_PINBOARD_LIMIT);
      pinboardHasPins = snap.pinboardHasPins === true;
    }
    const ownLocal =
      !!get(session).pubkey &&
      get(session).pubkey!.toLowerCase() === snap.pubkey &&
      get(readingPrefs).localOnly;
    if (!ownLocal) {
      readingEntries = snap.readingEntries.map((e) => ({ ...e }));
      const titleMap = new Map<string, string>();
      const editionMap = new Map<string, Event>();
      for (const ed of snap.readingEditions) {
        const addr = eventAddress(ed);
        editionMap.set(addr, ed);
        titleMap.set(addr, editionMetadata(ed).titles[0] || 'Untitled');
      }
      readingTitles = titleMap;
      readingEditions = editionMap;
    }
  }

  /** Reload when the hash `/p/:id` or `/p/:id/:kind` changes — spa-router reuses this component. */
  $effect(() => {
    const raw = params.id ?? '';
    const kindRaw = params.kind;
    let cancelled = false;

    kindInvalid = false;
    resolveFailed = false;
    profilePathId = decodeProfileIdSegment(raw);

    const bookmarksMode = isProfileBookmarksSegment(kindRaw);
    const mediaMode = isProfileMediaSegment(kindRaw);
    if (kindRaw !== undefined && !bookmarksMode && !mediaMode) {
      const parsed = parseKindParam(kindRaw);
      if (parsed === null) {
        kindFilter = null;
        kindInvalid = true;
        pubkey = '';
        npub = '';
        profile = null;
        warmName = '';
        warmPicture = '';
        resolving = false;
        listingsLoading = false;
        resetProfileListings();
        return;
      }
      kindFilter = parsed;
    } else {
      kindFilter = null;
    }

    const filterKind = kindFilter;
    const specialListing = bookmarksMode || mediaMode;
    pubkey = '';
    npub = '';
    profile = null;
    warmName = '';
    warmPicture = '';
    resetProfileListings();
    resolving = true;
    listingsLoading = false;
    let listingsTimer = 0;
    const clearListingsLoading = () => {
      if (listingsTimer) {
        window.clearTimeout(listingsTimer);
        listingsTimer = 0;
      }
      if (!cancelled) listingsLoading = false;
    };

    void (async () => {
      const nextPk = await resolveProfilePubkey(raw);
      if (cancelled) return;
      if (!nextPk || !/^[0-9a-f]{64}$/.test(nextPk)) {
        resolving = false;
        clearListingsLoading();
        resolveFailed = true;
        return;
      }

      pubkey = nextPk;
      resolving = false;
      listingsLoading = true;
      // Hard ceiling — saturated relay slots must not leave this spinning forever.
      // Bookmarks/media wait on priority REQs; keep the spinner until those settle.
      listingsTimer = window.setTimeout(() => {
        if (!cancelled) listingsLoading = false;
      }, specialListing ? 20_000 : 8_000);
      try {
        npub = nip19.npubEncode(nextPk);
      } catch {
        npub = nextPk;
      }

      // Prefer a verified NIP-05 in the path for shareable kind URLs.
      if (!profilePathId.includes('@')) {
        profilePathId = npub || nextPk;
      }

      // 1) Instant header from event-memory / badge thumb / session metadata.
      const warmMeta =
        memoryFindMetadata(nextPk) ??
        pickLatestReplaceable(session.getMetadata(), KIND.METADATA, nextPk);
      if (warmMeta) {
        applyProfileMeta(warmMeta);
      } else {
        const cachedMeta = cachedIdentityEvent(KIND.METADATA, nextPk);
        if (cachedMeta) applyProfileMeta(cachedMeta);
        else {
          const thumb = peekProfileThumb(nextPk);
          if (thumb) {
            warmName = thumb.name;
            warmPicture = thumb.picture;
          }
        }
      }
      const cachedPay = cachedIdentityEvent(KIND.PAYMENT, nextPk);
      if (cachedPay) paymentEvents = [cachedPay];

      // 2) Medium-term page snapshot — paint listings before relays answer.
      const memSnap = peekProfilePageSnapshot(nextPk);
      if (memSnap) applyPageSnapshot(memSnap);

      const authoredKinds =
        filterKind != null
          ? [filterKind]
          : [KIND.PUBLICATION, KIND.WIKI, KIND.SPEC, KIND.LONG_FORM];
      const authoredFilter = {
        kinds: authoredKinds,
        authors: [nextPk],
        limit: 80
      };
      const creditedFilter = {
        kinds: [KIND.PUBLICATION, KIND.WIKI, KIND.SPEC, KIND.LONG_FORM],
        '#p': [nextPk],
        limit: 40
      };
      const paymentFilter = { kinds: [KIND.PAYMENT], authors: [nextPk], limit: 10 };
      const statusFilter = {
        kinds: [KIND.STATUS],
        authors: [nextPk],
        '#d': ['general', 'music'],
        limit: 10
      };

      let snap = memSnap;
      if (!snap) {
        snap = await cacheGetProfilePageSnapshot(nextPk);
        if (cancelled) return;
        if (snap) applyPageSnapshot(snap);
      }

      // Their NIP-65 outbox, only when Outboxes is on. Otherwise stay on our relays and the viewer's.
      const mailboxesP = foreignRelaysAllowed()
        ? authorMailboxes(nextPk)
        : Promise.resolve({ inbox: [] as string[], outbox: [] as string[] });

      // 3) Kind-0 first, priority slot — do not wait on social/document fan-out.
      const kind0Hits = await relayPool.query(
        profileStack(),
        [{ kinds: [KIND.METADATA], authors: [nextPk], limit: 1 }],
        4000,
        5,
        undefined,
        { priority: true }
      );
      if (cancelled) return;
      const fresh =
        pickLatestReplaceable(kind0Hits, KIND.METADATA, nextPk) ?? kind0Hits[0] ?? null;
      if (fresh) applyProfileMeta(fresh);

      // Prefer nip05 from kind-0 for shareable paths when the URL used npub.
      if (fresh && !decodeProfileIdSegment(raw).includes('@')) {
        const nip = parseKind0(fresh).nip05List[0];
        if (nip) profilePathId = nip;
      }

      const loadPinboard = async (
        query: (
          base: string[],
          filters: Parameters<typeof relayPool.query>[1],
          timeout: number,
          baseMax: number
        ) => Promise<Event[]>
      ): Promise<boolean> => {
        if (filterKind != null) return false;
        try {
          // Prefer a dedicated kind-1 REQ — multi-kind author filters often under-fill on relays.
          const [pinHits, noteHits, otherHits] = await Promise.all([
            query(socialStack(), [{ kinds: [KIND.PIN], authors: [nextPk], limit: 5 }], 4000, 2),
            query(
              socialStack(),
              [{ kinds: [KIND.TEXT_NOTE], authors: [nextPk], limit: 40 }],
              5000,
              3
            ),
            query(
              socialStack(),
              [
                {
                  kinds: PROFILE_PINBOARD_OP_KINDS.filter((k) => k !== KIND.TEXT_NOTE),
                  authors: [nextPk],
                  limit: 20
                }
              ],
              4000,
              2
            )
          ]);
          if (cancelled) return false;
          const opHits = [...noteHits, ...otherHits];
          rememberEvents(opHits);
          const list = pickPinList(pinHits, nextPk);
          let pins: Event[] = [];
          if (list) {
            rememberEvents([list]);
            pins = await resolvePinnedNotes(list, { limit: PROFILE_PINBOARD_LIMIT });
            if (cancelled) return false;
          }
          // Always recompose — fill remaining slots with newest OPs (pins first).
          const board = composeProfilePinboardSlips(pins, opHits, PROFILE_PINBOARD_LIMIT);
          if (!board.slips.length) return false;
          const prev = untrack(() => pinboardSlips);
          const prevHas = untrack(() => pinboardHasPins);
          if (samePinnedNoteIds(prev, board.slips) && prevHas === board.hasPins) return false;
          pinboardSlips = board.slips;
          pinboardHasPins = board.hasPins;
          return true;
        } catch {
          return false;
        }
      };

      // Within TTL: keep the cached page; only kind-0 was refreshed above.
      // Kind-filtered views always re-query so arbitrary kinds are not missed.
      // Refresh the pinboard when empty or short of five slips (do not block paint).
      if (profilePageSnapshotFresh(snap) && filterKind == null && !specialListing) {
        clearListingsLoading();
        const boardShort = (snap?.pinnedNotes?.length ?? 0) < PROFILE_PINBOARD_LIMIT;
        if (boardShort) {
          void loadPinboard((base, filters, timeout, baseMax) =>
            relayPool.query(base, filters, timeout, baseMax)
          ).then((changed) => {
            if (cancelled || !changed || !snap) return;
            void cachePutProfilePageSnapshot({
              ...snap,
              pinnedNotes: untrack(() => pinboardSlips),
              pinboardHasPins: untrack(() => pinboardHasPins)
            });
          });
        }
        return;
      }

      // Do not block listings on NIP-65 — mailbox lookup can sit behind saturated slots.
      let authorOutbox: string[] = [];
      const queryAuthored = (
        base: string[],
        filters: Parameters<typeof relayPool.query>[1],
        timeout: number,
        baseMax: number,
        opts?: { priority?: boolean; includeCooling?: boolean; bypassConstrain?: boolean }
      ) => {
        const scope = withPreferredRelays(base, authorOutbox, baseMax);
        return relayPool.query(scope.relays, filters, timeout, scope.maxRelays, undefined, opts);
      };

      let statusEventsAcc: Event[] = snap?.statusEvents ?? [];
      let paymentEventsAcc: Event[] = snap?.paymentEvents ?? [];

      // 4) Docs first (no priority — priority slot waits can hang forever under load).
      // Bookmarks: kind 10003 plus every kind 30003 set. Wait for the author's outbox
      // when Outboxes is on — these lists often live only there.
      const docsP = bookmarksMode
        ? (async () => {
            try {
              const boxes = await mailboxesP;
              if (!cancelled) authorOutbox = boxes.outbox;
            } catch {
              /* stay on our relays */
            }
            if (cancelled) return;
            // Prefer forest/citadel + author outbox; bypass constrain so library hosts
            // stay reachable. Priority: background REQs shed to [] when the pool is full.
            const libraryHosts = [
              ...SOCIAL_RELAYS.filter((u) => /theforest|thecitadel/i.test(u)),
              ...DOCUMENT_SEARCH_RELAYS.filter((u) => /thecitadel|theforest/i.test(u))
            ];
            const bookmarkBase = [
              ...libraryHosts,
              ...authorOutbox,
              ...socialStack(),
              ...documentStack()
            ];
            const bookmarkScope = withPreferredRelays(
              [...new Set(bookmarkBase)],
              [
                ...libraryHosts,
                ...authorOutbox.filter((u) => !/nostr21|sovbit/i.test(u)).slice(0, 4)
              ],
              4,
              4
            );
            const hits = await relayPool.query(
              bookmarkScope.relays,
              [
                { kinds: [KIND.BOOKMARK], authors: [nextPk], limit: 8 },
                { kinds: [KIND.BOOKMARK_SET], authors: [nextPk], limit: 80 }
              ],
              10_000,
              Math.min(bookmarkScope.maxRelays, 6),
              undefined,
              { bypassConstrain: true, includeCooling: true, priority: true }
            );
            if (cancelled) return;
            const own = get(session).pubkey?.toLowerCase() === nextPk.toLowerCase();
            const privateTags = new Map<string, string[][]>();
            if (own) {
              await Promise.all(
                hits.map(async (event) => {
                  if (event.kind !== KIND.BOOKMARK && event.kind !== KIND.BOOKMARK_SET) return;
                  const rows = await privateBookmarkTags(event);
                  if (rows.length) privateTags.set(event.id, rows);
                })
              );
            }
            if (cancelled) return;
            const sections = profileBookmarkSections(hits, privateTags);
            bookmarkSections = sections;
            rememberEvents(hits);
            const ids = [
              ...new Set(
                sections.flatMap((section) =>
                  section.items.flatMap((item) => (item.type === 'event' ? [item.id] : []))
                )
              )
            ];
            if (ids.length) {
              const listRelays = hits.flatMap((event) => eventSources(event.id));
              const scope = withPreferredRelays(
                [...new Set([...libraryHosts, ...socialStack(), ...documentStack()])],
                [...libraryHosts, ...listRelays, ...authorOutbox],
                4,
                4
              );
              const chunks: string[][] = [];
              for (let i = 0; i < ids.length; i += 20) chunks.push(ids.slice(i, i + 20));
              const batches = await Promise.all(
                chunks.map((chunk) =>
                  relayPool.query(
                    scope.relays,
                    [{ ids: chunk, limit: chunk.length }],
                    8000,
                    Math.min(scope.maxRelays, 6),
                    undefined,
                    { priority: true, includeCooling: true, bypassConstrain: true }
                  )
                )
              );
              if (cancelled) return;
              rememberEvents(batches.flat());
            }
            const record: Record<string, Event | null> = {};
            const missing: BookmarkItem[] = [];
            for (const item of sections.flatMap((section) => section.items)) {
              if (item.type === 'event') {
                const event = memoryGetEvent(item.id);
                if (event) record[item.key] = event;
                else missing.push(item);
              } else if (item.type === 'address') {
                missing.push(item);
              }
            }
            // Paint notes already on hand. A follow-up fetch must not replace them with misses.
            bookmarkResolved = record;
            if (!missing.length || cancelled) return;
            const resolveHints = [...libraryHosts, ...authorOutbox];
            const resolved = await resolveBookmarkItems(missing, {
              eventById: (id, relay) =>
                fetchById(id, {
                  hintRelays: relay ? [relay, ...resolveHints] : resolveHints
                }),
              eventByAddress: (address, relay) =>
                fetchByAddress(address, {
                  hintRelays: relay ? [relay, ...resolveHints] : resolveHints
                })
            });
            if (cancelled) return;
            const next = { ...record };
            for (const [key, event] of resolved) {
              if (event) {
                rememberEvents([event]);
                next[key] = event;
              } else if (!(key in next)) {
                next[key] = null;
              }
            }
            bookmarkResolved = next;
          })()
        : mediaMode
          ? (async () => {
              try {
                const boxes = await mailboxesP;
                if (!cancelled) authorOutbox = boxes.outbox;
              } catch {
                /* stay on our relays */
              }
              if (cancelled) return;
              // Prefer forest/citadel; priority so saturated slots cannot blank the gallery.
              const libraryHosts = [
                ...SOCIAL_RELAYS.filter((u) => /theforest|thecitadel/i.test(u)),
                ...DOCUMENT_SEARCH_RELAYS.filter((u) => /thecitadel|theforest/i.test(u))
              ];
              const mediaBase = [
                ...libraryHosts,
                ...authorOutbox,
                ...socialStack(),
                ...documentStack()
              ];
              const mediaScope = withPreferredRelays(
                [...new Set(mediaBase)],
                [
                  ...libraryHosts,
                  ...authorOutbox.filter((u) => !/nostr21|sovbit/i.test(u)).slice(0, 4)
                ],
                4,
                4
              );
              const hits = await relayPool.query(
                mediaScope.relays,
                [{ kinds: [...PROFILE_MEDIA_KINDS], authors: [nextPk], limit: 120 }],
                10_000,
                Math.min(mediaScope.maxRelays, 6),
                undefined,
                { bypassConstrain: true, includeCooling: true, priority: true }
              );
              if (cancelled) return;
              rememberEvents(hits);
              mediaTiles = profileMediaTiles(hits);
            })()
          : filterKind != null
            ? (() => {
                const docKinds = [
                  KIND.PUBLICATION,
                  KIND.WIKI,
                  KIND.SPEC,
                  KIND.LONG_FORM,
                  KIND.SECTION
                ];
                const relays = (docKinds as number[]).includes(filterKind)
                  ? documentStack()
                  : [...new Set([...socialStack(), ...documentStack()])];
                return queryAuthored(relays, [authoredFilter], 8000, 5, { priority: true }).then(
                  (authored) => {
                    if (cancelled) return;
                    const byId = new Map<string, Event>();
                    for (const e of untrack(() => produced)) {
                      if (e.kind === filterKind) byId.set(e.id, e);
                    }
                    for (const e of authored) byId.set(e.id, e);
                    produced = pruneToLatestReplaceables([...byId.values()]);
                    rememberEvents(produced);
                  }
                );
              })()
            : Promise.all([
                queryAuthored(documentStack(), [authoredFilter], 8000, 5, { priority: true }),
                mercuryFilter(creditedFilter).then(async (m) =>
                  m.length
                    ? m
                    : relayPool.query(documentStack(), [creditedFilter], 8000, 5, undefined, {
                        priority: true,
                        includeCooling: true
                      })
                )
              ]).then(([authored, credited]) => {
                if (cancelled) return;
                const byId = new Map<string, Event>();
                for (const e of [...authored, ...credited]) byId.set(e.id, e);
                produced = omitNested(pruneToLatestReplaceables([...byId.values()]));
                rememberEvents(produced);
              });

      void docsP.finally(() => {
        clearListingsLoading();
      });

      const authorOutboxP = mailboxesP.then(async (boxes) => {
        if (cancelled) return;
        authorOutbox = boxes.outbox;
        if (!fresh && authorOutbox.length) {
          const fromOutbox = await relayPool.query(
            authorOutbox,
            [{ kinds: [KIND.METADATA], authors: [nextPk], limit: 1 }],
            4000,
            Math.min(authorOutbox.length, 4),
            undefined,
            { priority: true }
          );
          if (cancelled) return;
          const meta = pickLatestReplaceable(fromOutbox, KIND.METADATA, nextPk);
          if (meta) applyProfileMeta(meta);
        }
      });

      const statusP = Promise.all([
        queryAuthored(socialStack(), [statusFilter], 5000, 4),
        queryAuthored(profileStack(), [statusFilter], 5000, 4)
      ]).then(([statusSocial, statusProfile]) => {
        if (cancelled) return;
        const statusById = new Map<string, Event>();
        for (const e of [...statusSocial, ...statusProfile]) statusById.set(e.id, e);
        statusEventsAcc = pruneToLatestReplaceables([...statusById.values()]);
        const statuses = selectUserStatuses(statusEventsAcc);
        statusGeneral = statuses.general;
        statusMusic = statuses.music;
      });

      const payP = Promise.all([
        queryAuthored(socialStack(), [paymentFilter], 5000, 4),
        queryAuthored(profileStack(), [paymentFilter], 5000, 4)
      ]).then(([paySocial, payProfile]) => {
        if (cancelled) return;
        const payById = new Map<string, Event>();
        for (const e of untrack(() => paymentEvents)) payById.set(e.id, e);
        for (const e of [...paySocial, ...payProfile]) payById.set(e.id, e);
        paymentEventsAcc = pruneToLatestReplaceables([...payById.values()]);
        paymentEvents = paymentEventsAcc;
        for (const event of paymentEventsAcc) void cachePutEvent(event);
      });

      const readsP =
        filterKind != null || specialListing
          ? Promise.resolve()
          : countReadsByAuthor(nextPk).then((n) => {
              if (!cancelled) readCount = n;
            });

      const queueP =
        filterKind != null || specialListing
          ? Promise.resolve()
          : queryAuthored(
              socialStack(),
              [{ kinds: [KIND.READING_QUEUE], authors: [nextPk], limit: 5 }],
              4000,
              2
            )
              .then(async (queueHits) => {
                if (cancelled) return;
                const queueEv = latestReplaceable(queueHits, KIND.READING_QUEUE);
                const own =
                  !!get(session).pubkey &&
                  get(session).pubkey!.toLowerCase() === nextPk.toLowerCase();
                readingEntries =
                  own && get(readingPrefs).localOnly
                    ? get(localReadingQueue)
                    : parseReadingQueue(queueEv);
                const titleMap = new Map<string, string>();
                const editionMap = new Map<string, Event>();
                const deskEntries = readingEntries.slice(0, PROFILE_DESK_LIMIT);
                await Promise.all(
                  deskEntries.map(async (entry) => {
                    const pub = await fetchByAddress(entry.a);
                    if (cancelled || !pub) return;
                    rememberEvents([pub]);
                    editionMap.set(entry.a, pub);
                    titleMap.set(entry.a, editionMetadata(pub).titles[0] || 'Untitled');
                  })
                );
                if (cancelled) return;
                readingTitles = titleMap;
                readingEditions = editionMap;
              });

      const interactP =
        filterKind != null || specialListing
          ? Promise.resolve()
          : Promise.all([
              queryAuthored(socialStack(), [{ kinds: [KIND.LABEL], authors: [nextPk], limit: 50 }], 8000, 4),
              queryAuthored(socialStack(), [{ kinds: [KIND.BOOKMARK], authors: [nextPk], limit: 5 }], 5000, 4),
              queryAuthored(
                documentStack(),
                [{ kinds: [KIND.DIRECTORY], authors: [nextPk], limit: 40 }],
                8000,
                4
              ),
              queryAuthored(
                socialStack(),
                [{ kinds: [KIND.HIGHLIGHT], authors: [nextPk], limit: 40 }],
                8000,
                4
              ),
              queryAuthored(socialStack(), [{ kinds: [KIND.COMMENT], authors: [nextPk], limit: 40 }], 8000, 4),
              queryAuthored(socialStack(), [{ kinds: [KIND.RATING], authors: [nextPk], limit: 40 }], 8000, 4)
            ]).then(async ([labels, bookmarks, dirs, highs, comms, rates]) => {
              if (cancelled) return;
              const interactionEvents = [
                ...labels.filter(isListPublicationLabelEvent),
                ...bookmarks,
                ...dirs,
                ...highs,
                ...comms,
                ...rates
              ];
              const works = await resolveInteracted(interactionEvents);
              if (cancelled) return;
              interacted = works;
              rememberEvents(works);
              const markMap = interactionMarksFromEvents(interactionEvents);
              const byWork = new Map<string, InteractionMark[]>();
              for (const work of works) {
                byWork.set(work.id, marksForPublication(markMap, work));
              }
              marksByWork = byWork;

              const ratedCoords: string[] = [];
              const seenRated = new Set<string>();
              const sortedRates = [...rates]
                .filter(isPublicationRatingEvent)
                .sort((a, b) => b.created_at - a.created_at);
              for (const rate of sortedRates) {
                const coord = ratingAddress(rate);
                if (!coord) continue;
                const key = coord.toLowerCase();
                if (seenRated.has(key)) continue;
                seenRated.add(key);
                ratedCoords.push(coord);
                if (ratedCoords.length >= PROFILE_DESK_LIMIT) break;
              }
              const ratedHits = await Promise.all(
                ratedCoords.map((coord) => fetchByAddress(coord))
              );
              if (cancelled) return;
              const ratedPubs = ratedHits.filter((e): e is Event => !!e);
              rememberEvents(ratedPubs);
              ratedEditions = ratedPubs;
            });

      const pinboardP = specialListing
        ? Promise.resolve(false)
        : loadPinboard((base, filters, timeout, baseMax) =>
            queryAuthored(base, filters, timeout, baseMax, {
              priority: true,
              includeCooling: true
            })
          );

      await Promise.allSettled([
        docsP,
        authorOutboxP,
        statusP,
        payP,
        readsP,
        queueP,
        interactP,
        pinboardP
      ]);
      if (cancelled) return;
      clearListingsLoading();

      // Kind-filtered, bookmark, and media views skip the full-page snapshot write (partial listings).
      if (filterKind != null || specialListing) return;

      const marksObj: Record<string, string[]> = {};
      for (const [id, marks] of marksByWork) marksObj[id] = [...marks];
      void cachePutProfilePageSnapshot({
        pubkey: nextPk,
        savedAt: Date.now(),
        profile: untrack(() => profile),
        produced: untrack(() => produced),
        interacted: untrack(() => interacted),
        marksByWork: marksObj,
        statusEvents: statusEventsAcc,
        paymentEvents: paymentEventsAcc,
        readingEntries: untrack(() => readingEntries),
        readingEditions: [...untrack(() => readingEditions).values()],
        pinnedNotes: untrack(() => pinboardSlips),
        pinboardHasPins: untrack(() => pinboardHasPins),
        readCount: untrack(() => readCount)
      });
    })();

    return () => {
      cancelled = true;
      if (listingsTimer) {
        window.clearTimeout(listingsTimer);
        listingsTimer = 0;
      }
    };
  });

  let shareCopied = $state(false);
  let shareTimer = 0;
  let pointerCopied = $state<'npub' | 'nprofile' | null>(null);
  let pointerCopyTimer = 0;
  const displayNpub = $derived(
    npub || (pubkey && /^[0-9a-f]{64}$/i.test(pubkey) ? nip19.npubEncode(pubkey) : '')
  );
  const displayNprofile = $derived.by(() => {
    const pk = pubkey.trim().toLowerCase();
    if (!pk || !/^[0-9a-f]{64}$/.test(pk)) return '';
    try {
      return nip19.nprofileEncode({ pubkey: pk });
    } catch {
      return '';
    }
  });

  async function copyBookmarksLink(): Promise<void> {
    const id = npub || pubkey || profilePathId;
    if (!id) return;
    await copyProfileLink(profileBookmarksPath(id));
  }

  async function copyMediaLink(): Promise<void> {
    const id = npub || pubkey || profilePathId;
    if (!id) return;
    await copyProfileLink(profileMediaPath(id));
  }

  async function copyKindLink(): Promise<void> {
    if (kindFilter == null) return;
    await copyProfileLink(profileKindPath(profilePathId || npub || pubkey, kindFilter));
  }

  function openMediaTile(tile: ProfileMediaTile): void {
    if (tile.type !== 'image' || !isAllowedMediaUrl(tile.url)) return;
    openMediaViewer({
      url: tile.url,
      urls: mediaImageUrls,
      alts: mediaImageAlts,
      title: displayTitle
    });
  }

  async function copyProfileLink(path: string): Promise<void> {
    const url = `${window.location.origin}/#${path}`;
    try {
      await navigator.clipboard.writeText(url);
      shareCopied = true;
      clearTimeout(shareTimer);
      shareTimer = window.setTimeout(() => {
        shareCopied = false;
      }, 2000);
    } catch {
      /* ignore */
    }
  }

  async function copyPointer(kind: 'npub' | 'nprofile', text: string): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      pointerCopied = kind;
      clearTimeout(pointerCopyTimer);
      pointerCopyTimer = window.setTimeout(() => {
        pointerCopied = null;
      }, 1600);
    } catch {
      /* ignore */
    }
  }
</script>

{#snippet pointerCopyIcon(copied: boolean)}
  {#if copied}
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M5 13l4 4L19 7"
      />
    </svg>
  {:else}
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <rect
        x="9"
        y="9"
        width="11"
        height="11"
        rx="1.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
      />
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M6.5 15H6a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 6 4.5h7.5A1.5 1.5 0 0 1 15 6v.5"
      />
    </svg>
  {/if}
{/snippet}

<main class="shell profile-page" class:profile-page-compact={!showReadingDesk && !isKindFiltered && !isSpecialListing}>
  {#if kindInvalid}
    <ErrorPage title="Page not found" message="That is not a valid Nostr kind number." />
  {:else if resolveFailed}
    <ErrorPage title="Profile not found" message="This address could not be resolved to a pubkey." />
  {:else}
    {#if isKindFiltered || isSpecialListing}
      <header class="page-header">
        <p class="page-kicker"
          >{isBookmarksMode
            ? 'Bookmarks'
            : isMediaMode
              ? 'Media'
              : isBlogMode
                ? 'Blog'
                : 'Kind'}</p
        >
        <h1>{isBookmarksMode ? 'Bookmarks' : isMediaMode ? 'Media' : kindHeading}</h1>
        {#if isKindFiltered && !isBlogMode}
          <form class="profile-kind-jump" onsubmit={submitKindJump}>
            <label class="profile-kind-jump-label" for="profile-kind-input">Kind</label>
            <input
              id="profile-kind-input"
              class="profile-kind-jump-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              bind:value={kindDraft}
              aria-label="Kind number"
            />
            <button
              type="submit"
              class="btn btn-icon profile-kind-jump-go"
              title="Show this kind"
              aria-label="Show this kind"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="6.5"></circle>
                <path d="M16.5 16.5 21 21"></path>
              </svg>
            </button>
          </form>
        {/if}
      </header>
    {/if}
    {#if isBlogMode || isSpecialListing}
      <div class="profile-filter-row">
        <span class="profile-filter-row-spacer" aria-hidden="true"></span>
        {#if profileShareId}
          <div class="profile-view-toggles">
            <a class="btn profile-view-toggle" href={`#${fullProfilePath}`} use:link
              >View the full profile</a
            >
          </div>
        {/if}
      </div>
    {/if}
    {#if resolving && !pubkey}
      <LoadingHint message="Looking up profile…" />
    {/if}
    {#if pubkey}
    <div class="card profile-card">
      <div class="profile-card-topbar">
        <p class="page-kicker profile-card-kicker">Reader profile</p>
      </div>
      <div class="profile-identity">
        {#if displayPicture && isAllowedHref(displayPicture)}
          <button
            type="button"
            class="profile-avatar profile-avatar-zoom"
            title="View profile picture"
            aria-label={`View profile picture of ${displayTitle}`}
            onclick={() =>
              openMediaViewer({
                url: displayPicture,
                title: displayTitle
              })}
          >
            <img src={toNostrBuildThumbUrl(displayPicture)} alt="" />
          </button>
        {/if}
        <div class="profile-header-text">
          <div class="profile-title-row">
            <h2>
              {#if isKindFiltered || isSpecialListing}
                <a class="profile-title-link" href={`#/p/${npub || pubkey}`} use:link>{displayTitle}</a>
              {:else}
                {displayTitle}
              {/if}
            </h2>
            {#if viewerFollows || viewerMutes || readCount > 0}
              <div class="profile-badges">
                {#if viewerFollows}
                  <span class="profile-badge profile-badge-following"
                    >{viewerFollow === 'private' ? 'Following privately' : 'Following'}</span
                  >
                {/if}
                {#if viewerMutes}
                  <span class="profile-badge profile-badge-muted"
                    >{viewerMute === 'private' ? 'Muted privately' : 'Muted'}</span
                  >
                {/if}
                {#if readCount > 0 && npub && !isKindFiltered}
                  <a
                    class="profile-badge profile-read-link"
                    href={`#/search?read=${encodeURIComponent(npub)}`}
                    title={`${readCount} marked as read`}
                  >
                    <img class="profile-read-icon" src="/read-mark.png" alt="" aria-hidden="true" />
                    <span class="profile-read-count">{readCount}</span>
                  </a>
                {/if}
              </div>
            {/if}
          </div>
          {#if fields.displayName && fields.name && fields.name !== fields.displayName}
            <p class="muted profile-name-line">{fields.name}</p>
          {/if}
          {#if fields.about}
            <div class="profile-about">
              {@html aboutHtml(fields.about)}
            </div>
          {/if}
        </div>
        {#if !isKindFiltered && !isSpecialListing}
          <nav class="profile-side-actions" aria-label="Profile links">
            {#if feedPath}
              <a class="btn profile-card-action" href={`#${feedPath}`} use:link>View feed</a>
            {/if}
            {#if blogPath}
              <a class="btn profile-card-action" href={`#${blogPath}`} use:link>View blog</a>
            {/if}
            {#if mediaPath}
              <a class="btn profile-card-action" href={`#${mediaPath}`} use:link>View media</a>
            {/if}
            {#if bookmarksPath}
              <a class="btn profile-card-action" href={`#${bookmarksPath}`} use:link>View bookmarks</a>
            {/if}
            {#if isOwnProfile}
              <a class="btn profile-card-action" href="#/compose?kind=0" use:link>Edit profile</a>
            {:else}
              {#if viewerFollows}
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onFollow('remove')}>Unfollow</button
                >
                {#if viewerFollow === 'public'}
                  <button
                    class="btn profile-card-action"
                    type="button"
                    disabled={relationBusy}
                    onclick={() => void onFollow('private')}>Move follow to private</button
                  >
                {:else}
                  <button
                    class="btn profile-card-action"
                    type="button"
                    disabled={relationBusy}
                    onclick={() => void onFollow('public')}>Move follow to public</button
                  >
                {/if}
              {:else}
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onFollow('public')}>Follow publicly</button
                >
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onFollow('private')}>Follow privately</button
                >
              {/if}
              {#if viewerMutes}
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onMute('remove')}>Unmute</button
                >
                {#if viewerMute === 'public'}
                  <button
                    class="btn profile-card-action"
                    type="button"
                    disabled={relationBusy}
                    onclick={() => void onMute('private')}>Move mute to private</button
                  >
                {:else if viewerMute === 'private'}
                  <button
                    class="btn profile-card-action"
                    type="button"
                    disabled={relationBusy}
                    onclick={() => void onMute('public')}>Move mute to public</button
                  >
                {/if}
              {:else}
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onMute('public')}>Mute publicly</button
                >
                <button
                  class="btn profile-card-action"
                  type="button"
                  disabled={relationBusy}
                  onclick={() => void onMute('private')}>Mute privately</button
                >
              {/if}
            {/if}
          </nav>
        {/if}
      </div>
      <UserStatusBadge general={statusGeneral} music={statusMusic} />
      <div class="details-panel-wrap profile-details-wrap">
        {#if profile}
          <div class="details-toolbar">
            <CopyPointerButton
              event={profile}
              class="details-more-menu"
              shareUrl={profileShareUrl}
            >
              {#snippet after()}
                <li class="menu-sep" role="separator"></li>
                <li class="menu-heading" role="presentation">Download</li>
                <li role="none">
                  <button
                    class="menu-item"
                    type="button"
                    role="menuitem"
                    onclick={() => {
                      if (profile) downloadDetailsEventFile(profile);
                    }}
                  >
                    Download as a file
                  </button>
                </li>
              {/snippet}
            </CopyPointerButton>
          </div>
        {/if}
        <details class="accordion details-panel profile-details">
          <summary>Details</summary>
          {#if pubkey}
            <GrapevineProfileStats {pubkey} />
          {/if}
          {#if displayNpub}
            <p class="profile-pointer-line">
              <code class="profile-pointer" title={displayNpub}>{displayNpub}</code><button
                type="button"
                class="btn btn-icon profile-pointer-copy"
                aria-label={pointerCopied === 'npub' ? 'Copied' : 'Copy npub'}
                title={pointerCopied === 'npub' ? 'Copied' : 'Copy npub'}
                onclick={() => void copyPointer('npub', displayNpub)}
                >{@render pointerCopyIcon(pointerCopied === 'npub')}</button
              >
            </p>
          {/if}
          {#if displayNprofile}
            <p class="profile-pointer-line">
              <code class="profile-pointer" title={displayNprofile}>{displayNprofile}</code><button
                type="button"
                class="btn btn-icon profile-pointer-copy"
                aria-label={pointerCopied === 'nprofile' ? 'Copied' : 'Copy nprofile'}
                title={pointerCopied === 'nprofile' ? 'Copied' : 'Copy nprofile'}
                onclick={() => void copyPointer('nprofile', displayNprofile)}
                >{@render pointerCopyIcon(pointerCopied === 'nprofile')}</button
              >
            </p>
          {/if}
          {#if fields.nip05List.length}
            <ul class="profile-tag-list profile-nip05-list">
              {#each fields.nip05List as n}
                <li><Nip05Badge nip05={n} {pubkey} /></li>
              {/each}
            </ul>
          {/if}
          {#if hasProfileDetails}
            {#if fields.websites.length}
              <h3>Website</h3>
              <ul class="profile-tag-list profile-website-list">
                {#each fields.websites as url}
                  {#if isAllowedHref(url)}
                    <li><a href={url} rel="noopener noreferrer" title={url}>{cropRenderedUrl(url)}</a></li>
                  {/if}
                {/each}
              </ul>
            {/if}
            {#each Object.entries(fields.extra) as [key, value]}
              <p class="muted profile-detail-rich"><span class="profile-detail-key">{key}:</span> {@html aboutHtml(value)}</p>
            {/each}
            {#each fields.extraTags as tag}
              <p class="muted profile-detail-rich"><span class="profile-detail-key">{tag.name}:</span> {@html aboutHtml(tag.value)}</p>
            {/each}
            {#if payments.length}
              <h3>Payment targets</h3>
              <div class="profile-payments-wrap">
                <table class="profile-payments">
                  <thead>
                    <tr>
                      <th scope="col">Type</th>
                      <th scope="col">Address</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each payments as row}
                      <tr>
                        <td>{paymentTypeLabel(row.type)}</td>
                        <td>
                          <a href={row.href} rel="noopener noreferrer" title={row.label}>
                            {row.label.startsWith('http://') ||
                            row.label.startsWith('https://') ||
                            row.label.startsWith('ws://') ||
                            row.label.startsWith('wss://')
                              ? cropRenderedUrl(row.label)
                              : cropPaymentAddress(row.label)}
                          </a>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}
          {:else if !profile}
            <p class="muted">No websites, NIP-05, or payment targets listed.</p>
          {/if}
          {#if profile}
            <DetailsPanel event={profile} embedded />
          {/if}
        </details>
      </div>
    </div>
    {#if showReadingDesk}
      <section class="landing-shelf profile-reading-desk" aria-label="Reading desk">
        <div class="shelf-heading profile-desk-heading">
          <p class="page-kicker profile-desk-kicker">Currently reading</p>
          <h2 class="section-title profile-desk-title">On the reading desk</h2>
        </div>
        <ShelfTrack>
          <div class="shelf-bar">
            {#each deskItems as item (item.pub.id)}
              {@const tipTitle = coverTitle(item.pub)}
              {@const tipAuthor = coverAuthor(item.pub)}
              {@const tip = tipAuthor ? `${tipTitle} — ${tipAuthor}` : tipTitle}
              {@const pct = item.entry ? readingProgressPercent(item.entry) : 0}
              {@const href =
                item.entry && item.source === 'reading'
                  ? continueReadingHref(item.entry, item.pub)
                  : `#${publicationPath(item.pub)}`}
              {@const label =
                item.source === 'reading'
                  ? `${tip} — ${pct}% read`
                  : item.source === 'queue'
                    ? `${tip} — queued`
                    : `${tip} — rated`}
              <a
                class="cover"
                {href}
                use:link
                title={label}
                aria-label={label}
                onpointerdown={() => warmNavEvent(item.pub)}
                onclick={() => warmNavEvent(item.pub)}
              >
                <Cover event={item.pub} />
              </a>
            {/each}
          </div>
        </ShelfTrack>
      </section>
    {/if}
    {#if !isKindFiltered && !isSpecialListing && pinboardSlips.length}
      <section class="profile-pinboard" aria-label={pinboardHeading}>
        <h3 class="profile-reading-heading">{pinboardHeading}</h3>
        <div class="profile-pinboard-board">
          {#each pinboardSlips as event, i (event.id)}
            <PinSlip {event} hero={i === 0} />
          {/each}
        </div>
      </section>
    {/if}
  {/if}

  {#if isMediaMode && pubkey}
    <section class="profile-kind-feed" aria-label="Media">
      <div class="profile-kind-toolbar">
        <h2 class="section-title" style="margin:0">Media</h2>
        <button class="btn profile-kind-share" type="button" onclick={() => void copyMediaLink()}>
          {shareCopied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
      {#if listingsLoading && !mediaTiles.length}
        <LoadingHint message="Loading media…" />
      {:else if mediaTiles.length}
        <div class="profile-media-masonry">
          {#each mediaTiles as tile (tile.key)}
            {@const aspect =
              tile.width && tile.height && tile.width > 0 && tile.height > 0
                ? `${tile.width} / ${tile.height}`
                : undefined}
            <article
              class="profile-media-tile"
              class:profile-media-tile-w2={tile.weight === 2}
              class:profile-media-tile-w3={tile.weight === 3}
              class:profile-media-tile-audio={tile.type === 'audio'}
            >
              {#if tile.type === 'image'}
                <button
                  class="profile-media-tile-btn"
                  type="button"
                  style={aspect ? `aspect-ratio: ${aspect}` : undefined}
                  title={tile.alt || 'View image'}
                  aria-label={tile.alt || 'View image'}
                  onclick={() => openMediaTile(tile)}
                >
                  <img src={tile.url} alt={tile.alt || ''} loading="lazy" decoding="async" />
                </button>
              {:else if tile.type === 'video'}
                <div
                  class="profile-media-tile-video"
                  style={aspect ? `aspect-ratio: ${aspect}` : undefined}
                >
                  <video
                    src={tile.url}
                    poster={tile.poster || undefined}
                    controls
                    preload="metadata"
                    playsinline
                  >
                    <track kind="captions" />
                  </video>
                </div>
              {:else}
                <div class="profile-media-tile-audio-inner">
                  <audio src={tile.url} controls preload="metadata"></audio>
                </div>
              {/if}
            </article>
          {/each}
        </div>
      {:else}
        <p class="muted">No media yet.</p>
      {/if}
    </section>
  {:else if isBookmarksMode && pubkey}
    <section class="profile-kind-feed" aria-label="Bookmarks">
      <div class="profile-kind-toolbar">
        <h2 class="section-title" style="margin:0">Bookmarks</h2>
        <button class="btn profile-kind-share" type="button" onclick={() => void copyBookmarksLink()}>
          {shareCopied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
      {#if listingsLoading && !bookmarkSections.length}
        <LoadingHint message="Loading bookmarks…" />
      {:else if bookmarkSections.length}
        {#each bookmarkSections as section (section.id)}
          {@const showHeading = section.listKind === KIND.BOOKMARK_SET}
          {@const pending = section.items.some(
            (item) =>
              (item.type === 'event' || item.type === 'address') && !(item.key in bookmarkResolved)
          )}
          {#if showHeading}
            <h3 class="section-title">{section.title}</h3>
          {/if}
          {#if section.description}
            <p class="muted profile-bookmark-description">{section.description}</p>
          {/if}
          {#if pending}
            <LoadingHint message="Loading bookmarks…" />
          {/if}
          {#if section.items.length}
            <div class="card-grid card-grid-results">
              {#each section.items as item (item.key)}
                {#if item.type === 'url'}
                  <article class="card profile-bookmark-url">
                    <WebBookmarkEmbed url={item.url} />
                  </article>
                {:else if item.type === 'tag'}
                  <p class="profile-bookmark-tag">
                    <a
                      class="chip chip-quiet"
                      href={`#/search?subject=${encodeURIComponent(item.tag)}`}
                      use:link>#{item.tag}</a
                    >
                  </p>
                {:else if item.key in bookmarkResolved}
                  {@const raw = bookmarkResolved[item.key]}
                  {@const found = bookmarkEvents[item.key]}
                  {#if found}
                    <EventCard event={found} />
                  {:else if !raw}
                    <p class="muted">This bookmark could not be loaded.</p>
                  {/if}
                {/if}
              {/each}
            </div>
          {:else if !pending}
            <p class="muted">Nothing in this list yet.</p>
          {/if}
          {#if section.omitted > 0}
            <p class="muted profile-bookmark-omitted">
              {section.omitted === 1 ? '1 more not shown.' : `${section.omitted} more not shown.`}
            </p>
          {/if}
        {/each}
      {:else}
        <p class="muted">No bookmarks yet.</p>
      {/if}
    </section>
  {:else if isKindFiltered && pubkey}
    <section class="profile-kind-feed" aria-label={kindHeading}>
      <div class="profile-kind-toolbar">
        <h2 class="section-title" style="margin:0">{kindHeading}</h2>
        <button class="btn profile-kind-share" type="button" onclick={() => void copyKindLink()}>
          {shareCopied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
      {#if listingsLoading && !visibleProduced.length}
        <LoadingHint message="Loading publications…" />
      {:else if visibleProduced.length}
        <div class="card-grid card-grid-results">
          {#each pagedProduced as event (event.id)}
            <EventCard {event} />
          {/each}
        </div>
        <Pager page={producedPage} total={visibleProduced.length} {pageSize} onPage={(p) => (producedPage = p)} />
      {:else}
        <p class="muted">Nothing of this kind yet.</p>
      {/if}
    </section>
  {:else}
    {#if pubkey && listingsLoading && !visibleProduced.length && !visibleInteracted.length}
      <LoadingHint message="Loading publications…" />
    {/if}
    {#if pubkey}
      <div class="listing-toolbar profile-listings-toolbar">
        <PageFilter bind:value={pageFilter} />
        {#if visibleProduced.length || visibleInteracted.length}
          <ListingViewToggle label="Profile listings" />
        {/if}
      </div>
    {/if}
    {#if $listingDensity === 'table'}
      {#if allProfileListings.length}
        <EventsTable events={allProfileListings} />
      {/if}
    {:else}
      {#if visibleProduced.length}
        <h2 class="section-title">Produced</h2>
        <div class="card-grid card-grid-results">
          {#each pagedProduced as event (event.id)}
            <EventCard {event} />
          {/each}
        </div>
        <Pager page={producedPage} total={visibleProduced.length} {pageSize} onPage={(p) => (producedPage = p)} />
      {/if}
      {#if visibleInteracted.length}
        <h2 class="section-title">Interacted with</h2>
        <div class="card-grid card-grid-results">
          {#each pagedInteracted as event (event.id)}
            <div class="interacted-card">
              <EventCard {event} />
              {#if marksByWork.get(event.id)?.length}
                <p class="interaction-marks muted">
                  {#each marksByWork.get(event.id) ?? [] as mark, i}
                    {#if i > 0}<span>·</span>{/if}
                    <span>{INTERACTION_MARK_LABELS[mark]}</span>
                  {/each}
                </p>
              {/if}
            </div>
          {/each}
        </div>
        <Pager page={interactedPage} total={visibleInteracted.length} {pageSize} onPage={(p) => (interactedPage = p)} />
      {/if}
    {/if}
  {/if}
  {/if}
</main>
