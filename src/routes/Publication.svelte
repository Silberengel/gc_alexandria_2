<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import {
    appClientHeight,
    appOffsetTop,
    appScrollBy,
    appScrollHeight,
    appScrollTo,
    appScrollY,
    onAppScroll
  } from '$lib/app-scroll';
  import { topBarAutoHide } from '$lib/stores/top-bar-ui';
  import { replace, querystring } from 'svelte-spa-router';
  import type { Event } from 'nostr-tools';
  import PublicationCard from '$lib/components/PublicationCard.svelte';
  import ErrorPage from '$lib/components/ErrorPage.svelte';
  import EventCard from '$lib/components/EventCard.svelte';
  import EventBody from '$lib/components/EventBody.svelte';
  import ProseGrammarField from '$lib/components/ProseGrammarField.svelte';
  import ComposeMediaToolbar from '$lib/components/ComposeMediaToolbar.svelte';
  import { emojiTagsForContent, mergeEmojiTagRows } from '$lib/emoji-compose';
  import CommentThread from '$lib/components/CommentThread.svelte';
  import WorkCommentsPanel from '$lib/components/WorkCommentsPanel.svelte';
  import LoadingHint from '$lib/components/LoadingHint.svelte';
  import DetailsPanel from '$lib/components/DetailsPanel.svelte';
  import RatingPanel from '$lib/components/RatingPanel.svelte';
  import ShelfActions from '$lib/components/ShelfActions.svelte';
  import ReadButton from '$lib/components/ReadButton.svelte';
  import EditionPeople from '$lib/components/EditionPeople.svelte';
  import EditionHeader from '$lib/components/EditionHeader.svelte';
  import EditionSuperindexes from '$lib/components/EditionSuperindexes.svelte';
  import EditionReaderMeta from '$lib/components/EditionReaderMeta.svelte';
  import TrackReadingButton from '$lib/components/TrackReadingButton.svelte';
  import ReadingFinishModal from '$lib/components/ReadingFinishModal.svelte';
  import PageFilter from '$lib/components/PageFilter.svelte';
  import CopyPointerButton from '$lib/components/CopyPointerButton.svelte';
  import {
    canDownloadEventSource,
    downloadEventSourceFile
  } from '$lib/download-source';
  import { showNotice } from '$lib/stores/toast';
  import { eventTranslations } from '$lib/event-translation';
  import { KIND, NIP32_READ_LABEL } from '$lib/constants';
  import { publicationPath, hasPublicationSection, publicationSectionCount } from '$lib/metadata';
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
  import {
    deletionRevision,
    filterDeletedEvents,
    isEventDeleted,
    refreshDeletionsFor
  } from '$lib/deletions';
  import { createPageFindController, filterPageEvents } from '$lib/page-filter';
  import {
    isMercuryUnavailable,
    isMercuryPublicationMissing,
    mercuryFilter,
    mercuryPublicationMeta,
    mercuryPublicationStream,
    mercuryPublicationToc
  } from '$lib/nostr/mercury';
  import { relayPool } from '$lib/nostr/pool';
  import { documentStack, socialSearchStack, socialStack } from '$lib/nostr/selector';
  import { eventAddress, firstTag, isTopLevel30040 } from '$lib/nostr/verify';
  import { fetchById, fetchPublication, fetchByAddress, poolMap } from '$lib/nostr/fetch';
  import { cacheFindByAddress, cacheGetCompletePublication, cacheGetPublicationStreamSnapshot, cachePutPublicationStream, cacheClearPublicationStream } from '$lib/nostr/cache';
  import { memoryFindByAddress, memoryGetEvent, rememberEvents } from '$lib/nostr/event-memory';
  import { loadSeedsForEdition, editionHasLocalSeeds } from '$lib/nostr/seed-load';
  import {
    buildIndexScopedToc,
    collectIndexPaintEvents,
    collectExpandedIndexPaintEvents,
    isIndexScopedEdition,
    scopedPaintNeedsRelaySections,
    isLeafIndex,
    isLeafScopedEdition,
    indexPaneFlow,
    nestedIndexToc,
    isPlanDayD,
    isReadingPlanEdition,
    listLeafIndexes,
    missingPaintAddresses,
    missingExpandedPaintAddresses,
    missingPlanDayAddresses,
    pickScopedOpenIndex,
    resolvePaintIndex,
    scopedProgressForIndex,
    warmIndexTree
  } from '$lib/index-scope';
  import {
    emptyWorkResponses,
    fetchWorkResponses,
    highlightsForEvent,
    type WorkResponses
  } from '$lib/comments';
  import {
    newestRatingPerAuthor,
    publicationRatingATagsForQuery,
    ratingEventTargetsPublication,
    ratingHasScore,
    aggregateRating
  } from '$lib/ratings';
  import { scrubProseText } from '$lib/clean-url';
  import {
    deleteThreadDraft,
    loadThreadDraft,
    quoteDraftScope,
    saveThreadDraft
  } from '$lib/comment-drafts';
  import { commentDraft, highlightDraft } from '$lib/drafts';
  import SelectionActionTray from '$lib/components/SelectionActionTray.svelte';
  import { attachReaderPenSelect } from '$lib/reader-pen-select';
  import { createPointerArm } from '$lib/pointer-activate';
  import DrawingEditor from '$lib/components/DrawingEditor.svelte';
  import { inkMarginChipsFromEvents } from '$lib/ink-margin';
  import { publicationCoordinateLookupKeys, coordinatesOverlap } from '$lib/publication-coordinate';
  import {
    mergeInkIntoHighlights,
    textHighlightsFromEvents,
    seedHighlightProfile,
    type TextHighlight
  } from '$lib/text-highlights';
  import {
    ingestLocalLandingHighlight,
    fetchContainingPublication,
    fetchSuperindexPaths
  } from '$lib/landing';
  import { publishComment, signAndPublish } from '$lib/sign';
  import { session } from '$lib/stores/session';
  import { openLoginDialog } from '$lib/stores/login-ui';
  import { loadResume, saveResume } from '$lib/resume';
  import {
    flushReadingProgress,
    flushReadingProgressOnHide,
    flushReadingProgressOnVisible,
    promoteReadingToFront,
    syncReadingProgress
  } from '$lib/reading-queue-actions';
  import { findQueueEntry } from '$lib/reading-queue';
  import { viewerReadingEntries } from '$lib/viewer-reading-queue';
  import { editionMetadata } from '$lib/publication-metadata';
  import { isAudiobookPublication } from '$lib/audiobook';
  import { isLibraryCopyPubkey } from '$lib/hex';
  import {
    eventHeroImageUrls,
    contentHeroFullUrl,
    contentHeroThumbUrl,
    paintedEventHeroUrls,
    readerSectionHeroFullUrl,
    readerSectionHeroUrl
  } from '$lib/cover';
  import { coverPlaceholderUrl } from '$lib/cover-fallback';
  import { isRemoteImageMissing } from '$lib/image-reachable';
  import { openMediaViewer } from '$lib/stores/media-viewer';
  import {
    bibleContentParts,
    bibleDisplay,
    groupReaderSections,
    type ReaderGroup,
    isBibleSection,
    isPreambleHeading,
    offersVerseStyling,
    KJV_EDITION_D
  } from '$lib/bible-verse';
  import VerseStylingToggle from '$lib/components/VerseStylingToggle.svelte';
  import {
    findDouayChapterIndex,
    parseVerseQuery,
    verseInRange,
    type VerseRange
  } from '$lib/douay-passage';
  import { findKjvChapterIndex } from '$lib/kjv-passage';
  import { bibleBookChapterCount } from '$lib/bible-reference';
  import { douayBookBySlug, douayBookByCode } from '$lib/douay-canon';
  import {
    readerShareLocation,
    readerShareUrl,
    withReaderQuote
  } from '$lib/reader-share-url';
  import { verseStyling } from '$lib/stores/verse-styling';
  import { isAllowedMediaUrl } from '$lib/markup';
  import {
    decodePublicationPointer,
    enrichToc,
    buildTocTree,
    activeTocEntry,
    tocPathKeys,
    ensureIndexHeadings,
    ensureMissingSectionPlaceholders,
    expandTocFromSections,
    hexFromNpubParam,
    isPlaceholderIndex,
    isPlaceholderSection,
    isReaderSectionReady,
    isUnreadableMeta,
    mergePublicationEventIntoToc,
    mergePublicationSections,
    missingRootLeafAddresses,
    orderPublicationSections,
    naddrFor,
    parseToc,
    placeholderIndexEvent,
    placeholderSectionEvent,
    publicationStreamTreeClosed,
    sectionHeading,
    tocEntryKey,
    type TocEntry
  } from '$lib/publication-load';
  import TocPanel from '$lib/components/TocPanel.svelte';
  import { searchByDTag } from '$lib/search';
  import { parseAddress } from '$lib/library-scope';
  import {
    eventMatchesPublicationRoute,
    takePendingNavEvent
  } from '$lib/nav-warm';

  interface Props {
    params?: { d?: string; npub?: string; naddr?: string };
  }

  let { params = {} }: Props = $props();

  let event = $state<Event | null>(null);
  let editions = $state<Event[]>([]);
  let ratings = $state<Event[]>([]);
  let comments = $state<Event[]>([]);
  let workQuotes = $state<Event[]>([]);
  let workOther = $state<Event[]>([]);
  let workZaps = $state<Event[]>([]);
  let workBoosts = $state<Event[]>([]);
  let workBookmarks = $state<Event[]>([]);
  let workPins = $state<Event[]>([]);
  let workBookmarkSets = $state<Event[]>([]);
  let workCurations = $state<Event[]>([]);
  let workLabels = $state<Event[]>([]);
  let workAppHandlers = $state<Event[]>([]);
  let sectionResponses = $state<Record<string, WorkResponses>>({});
  let highlights = $state<Event[]>([]);
  let editionLabels = $state<Event[]>([]);
  let editionBookmarks = $state<Event[]>([]);
  let editionDirectories = $state<Event[]>([]);
  let editionReads = $state<Event[]>([]);
  let editionReadingQueues = $state<Event[]>([]);
  let readerPos = $state(0);
  let readerSectionId = $state<string | undefined>(undefined);
  let sectionTick = $state(false);
  let reading = $state(false);

  $effect(() => {
    topBarAutoHide.set(reading);
    return () => topBarAutoHide.set(false);
  });
  let superindexPaths = $state<Event[][]>([]);
  let sections = $state<Event[]>([]);
  /** Full loaded corpus — not reactive, so ingesting stream pages does not remount the pane. */
  let sectionCorpus: Event[] = [];
  /** Reactive length for “Show more” UI (corpus itself stays non-reactive). */
  let corpusCount = $state(0);
  /**
   * Document-order index in `sectionCorpus` for `data-read-pos` / reading-queue progress.
   * Rebuilt in publishPainted from the full corpus (not the painted prefix).
   */
  let sectionReadPos = $state(new Map<string, number>());
  let toc = $state<TocEntry[]>([]);
  /** How many ordered sections to mount in the reading pane (grows on scroll / jump). */
  /**
   * Painted window into `sectionCorpus` (not always a prefix from 0).
   * Mid-book Continue only mounts nearby sections so Ascidoctor is not run on 1..N.
   */
  let paintOrigin = $state(0);
  let paintEnd = $state(35);
  /** Keep this section id inside the painted window across corpus merges. */
  let paintPinId = $state('');
  /** Douay / reading-plan: the one leaf index currently in the pane. */
  let scopedPaintIndex = $state<Event | null>(null);
  /** User chose edition root via Go to top — ignore background resume reopen. */
  let scopedAtEditionTop = $state(false);
  /** Current scoped level is showing nested indexes and their descendants in the pane. */
  let scopedLevelExpanded = $state(false);
  let expandLevelBusy = $state(false);
  /** Bumps when the scoped pane target changes; drops stale in-flight paints. */
  let scopedPaintGen = 0;
  /** Bumps when social fetch starts for a new edition; drops stale assignments. */
  let socialGen = 0;
  let socialLoading = $state(false);
  let sectionCommentsLoading = $state<Record<string, boolean>>({});
  /** Bumps when hero probe set changes; drops stale probe marks. */
  let heroProbeGen = 0;
  let error = $state(false);
  /** Full-page error after the user pressed Read and no text could be loaded. */
  let unreadable = $state(false);
  /** Index/meta says there is no publishable text; keep the interactive page, hide Read. */
  let textUnavailable = $state(false);
  let loading = $state(true);
  let replyOpenId = $state<string | null>(null);
  let sectionCommentText = $state<Record<string, string>>({});
  let sectionComments = $state<Record<string, Event[]>>({});
  let sectionCommentsOpen = $state<Record<string, boolean>>({});
  let sectionCommentComposeOpen = $state<Record<string, boolean>>({});
  let treeAbort: AbortController | null = null;
  /** Info-page ToC prefetch — separate from the reader stream abort. */
  let prefetchAbort: AbortController | null = null;
  /** Avoid tearing down a warm paint when the route effect re-fires for the same edition. */
  let paintedRouteKey = '';
  let pageFilter = $state('');
  let readingBusy = $state(false);
  /** True while the section stream is still filling after the edition shell paints. */
  let sectionsLoading = $state(false);
  /** ToC jump to a section that is not in the pane yet. */
  let jumpBusy = $state(false);
  let jumpLabel = $state('');
  /** Bumps per ToC jump so finally always clears the owning jump’s busy flags. */
  let jumpGen = 0;
  /**
   * Seed finished while a ToC jump held the pane — refresh the open day after jumpBusy clears
   * (otherwise headings stay empty of verses forever).
   */
  let pendingScopedRepaint = false;
  let tocOpen = $state(false);

  /** Enter the reader and show the floating contents panel (FAB alone is easy to miss). */
  function enterReadingView(): void {
    reading = true;
    tocOpen = true;
  }
  /** Hero image URLs that 404'd or failed to decode — fall back to the celtic brand header. */
  let brokenHeroUrls = $state(new Set<string>());
  /** Heroes that passed reachability probe (nostr.build soft-404 check). */
  let confirmedHeroUrls = $state(new Set<string>());

  function markHeroBroken(url: string, gen: number): void {
    if (gen !== heroProbeGen) return;
    const key = url.trim();
    if (!key || brokenHeroUrls.has(key)) return;
    brokenHeroUrls = new Set(brokenHeroUrls).add(key);
  }

  function markHeroConfirmed(url: string, gen: number): void {
    if (gen !== heroProbeGen) return;
    const key = url.trim();
    if (!key || confirmedHeroUrls.has(key)) return;
    confirmedHeroUrls = new Set(confirmedHeroUrls).add(key);
  }

  function heroIsBroken(url: string | undefined): boolean {
    return Boolean(url && brokenHeroUrls.has(url.trim()));
  }

  /** Prefer HEAD; treat HTTP errors and nostr.build `x-status: 404` as broken. */
  async function probeHeroReachable(url: string, gen: number): Promise<void> {
    if (gen !== heroProbeGen) return;
    if (!url || brokenHeroUrls.has(url) || confirmedHeroUrls.has(url)) return;
    if (await isRemoteImageMissing(url)) markHeroBroken(url, gen);
    else markHeroConfirmed(url, gen);
  }

  /** Svelte action: probe reachability when a hero `<img>` mounts. */
  function probeHero(_node: HTMLImageElement, url: string) {
    const gen = heroProbeGen;
    void probeHeroReachable(url, gen);
    return {
      update(next: string) {
        void probeHeroReachable(next, heroProbeGen);
      }
    };
  }
  /** Expand/collapse state for nested ToC branches (default: top-level open). */
  let tocExpanded = $state<Record<string, boolean>>({});
  let readingPane = $state<HTMLElement | undefined>();
  /**
   * Snapshot of a non-empty reading-pane selection for "Create highlight" in ToC chrome.
   * Survives selection collapse when the user opens the mobile ToC or clicks the control.
   */
  let readerHighlightDraft = $state<{
    section: Event;
    quote: string;
    context?: string;
  } | null>(null);
  /** Skip one empty selectionchange after pointerdown on ToC / FAB. */
  let keepHighlightDraft = false;
  /** Mark mode: finger/mouse drag selects (stylus always selects). */
  let markMode = $state(false);
  const markArm = createPointerArm();
  let selectionSheet = $state(false);
  let inkOpen = $state(false);
  /** Frozen when Ink note opens — survives selection/tray teardown. */
  let inkAnchor = $state<{ section: Event; quote: string } | null>(null);
  let replyComposeOpen = $state(false);
  let replyDraftText = $state('');
  let replyImeta = $state<string[][]>([]);
  let replyEmoji = $state<string[][]>([]);
  let notePromptImeta = $state<string[][]>([]);
  let notePromptEmoji = $state<string[][]>([]);
  let notePromptOpen = $state(false);
  let notePromptText = $state('');
  const pageFind = createPageFindController();

  $effect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 720px)');
    const sync = () => {
      selectionSheet = mq.matches;
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  });

  $effect(() => {
    const root = readingPane;
    if (!root || typeof window === 'undefined') return;
    // Re-bind when markMode flips so the closure sees current mode.
    void markMode;
    return attachReaderPenSelect(root, { markMode: () => markMode });
  });

  function isMarkupKind(kind: number): boolean {
    return (
      kind === KIND.SECTION ||
      kind === KIND.WIKI ||
      kind === KIND.SPEC ||
      kind === KIND.LONG_FORM ||
      kind === KIND.DJOT
    );
  }

  const addr = $derived(event ? eventAddress(event) : '');
  /**
   * Cover URLs for the edition, painted indexes, and leaf `image` plates —
   * nested bodies strip tags / early content that repeat any of these so the
   * same plate is not dumped under every verse after the text.
   */
  const publicationHeroUrls = $derived.by(() => {
    if (!event) return [];
    const bag: string[] = [...eventHeroImageUrls(event)];
    const fromContent = contentHeroFullUrl(event, sections);
    if (fromContent) {
      bag.push(fromContent);
      const thumb = contentHeroThumbUrl(event, sections);
      if (thumb) bag.push(thumb);
    }
    if (scopedPaintIndex && scopedPaintIndex.id !== event.id) {
      bag.push(...eventHeroImageUrls(scopedPaintIndex));
    }
    for (const section of sections) {
      bag.push(...paintedEventHeroUrls(section));
    }
    return [...new Set(bag.map((u) => u.trim()).filter(Boolean))];
  });
  const visibleRatings = $derived(filterPageEvents(newestRatingPerAuthor(ratings, addr, $muteState), pageFilter));
  const ratingAgg = $derived(aggregateRating(visibleRatings));
  const cardAvgStars = $derived(ratingAgg.count ? ratingAgg.average * 5 : 0);
  const hasMyReview = $derived(
    !!$session.pubkey &&
      visibleRatings.some(
        (r) => ratingHasScore(r) && r.pubkey.toLowerCase() === $session.pubkey!.toLowerCase()
      )
  );
  /** Card primary CTA: read when readable; else sign-in / edit / write review (catalog-only). */
  const cardPrimary = $derived.by((): 'signin' | 'edit' | 'read' | 'write' => {
    if (canRead) return 'read';
    if (!$session.pubkey) return 'signin';
    if (hasMyReview) return 'edit';
    return 'write';
  });
  const readPublicationLabel = $derived(
    event && isAudiobookPublication(event) ? 'View the audioguide' : 'Read the publication'
  );
  let ratingPanel = $state<{ openReviewEntry: () => void } | null>(null);

  function openCardReview(): void {
    ratingPanel?.openReviewEntry();
  }

  let trustScoreTick = $state(0);
  let trustFofTick = $state(0);
  const publicationTrustPool = $derived([...comments, ...highlights, ...workQuotes, ...workOther]);
  const feedTrustCtx = $derived.by(() => {
    void trustScoreTick;
    void trustFofTick;
    void $trust;
    void $session.pubkey;
    return currentFeedTrustContext();
  });
  const feedTrustReady = $derived.by(() => {
    void trustScoreTick;
    return feedTrustScoresReady(publicationTrustPool, feedTrustCtx);
  });
  $effect(() => {
    return trustedAssertions.subscribe(() => {
      trustScoreTick = trustedAssertions.getScoreVersion();
    });
  });
  $effect(() => {
    if (!$trust.enabled) return;
    const authors = feedAuthorPubkeys(publicationTrustPool);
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
  const visibleComments = $derived(
    filterPageEvents(
      filterEventsByFeedTrust(filterMuted(comments, $muteState), feedTrustCtx, feedTrustReady),
      pageFilter
    )
  );
  const mutedHighlights = $derived(
    filterEventsByFeedTrust(filterMuted(highlights, $muteState), feedTrustCtx, feedTrustReady)
  );
  const visibleEditions = $derived(filterPageEvents(editions, pageFilter));
  const editionResponses = $derived.by((): WorkResponses => {
    const q = pageFilter.trim().toLowerCase();
    const thread = visibleComments;
    const quotes = filterEventsByFeedTrust(
      filterMuted(workQuotes, $muteState),
      feedTrustCtx,
      feedTrustReady
    );
    const highs = mutedHighlights;
    const other = filterEventsByFeedTrust(
      filterMuted(workOther, $muteState),
      feedTrustCtx,
      feedTrustReady
    );
    const zaps = workZaps;
    const boosts = workBoosts;
    const bookmarks = filterMuted(workBookmarks, $muteState);
    const pins = filterMuted(workPins, $muteState);
    const bookmarkSets = filterMuted(workBookmarkSets, $muteState);
    const curations = filterMuted(workCurations, $muteState);
    const labels = filterMuted(workLabels, $muteState);
    const appHandlers = filterMuted(workAppHandlers, $muteState);
    if (!q) {
      return {
        thread,
        quotes,
        highlights: highs,
        other,
        zaps,
        boosts,
        bookmarks,
        pins,
        bookmarkSets,
        curations,
        labels,
        appHandlers
      };
    }
    const match = (e: Event) => e.content.toLowerCase().includes(q);
    return {
      thread: thread.filter(match),
      quotes: quotes.filter(match),
      highlights: highs.filter(match),
      other: other.filter(match),
      zaps,
      boosts,
      bookmarks,
      pins,
      bookmarkSets,
      curations,
      labels,
      appHandlers
    };
  });
  const readerToc = $derived(enrichToc(toc, sections));
  const tocTree = $derived(buildTocTree(readerToc));
  const activeToc = $derived.by(() => {
    // Cover / go-to-top: never let pos-matching highlight a day (plan day pos values are < 0).
    if (scopedAtEditionTop && readerToc.length) {
      return readerToc.find((e) => e.root) ?? readerToc[0] ?? null;
    }
    return activeTocEntry(readerToc, {
      pos: readerPos,
      sectionId: readerSectionId,
      corpus: sectionCorpus
    });
  });
  const activeTocKey = $derived(activeToc ? tocEntryKey(activeToc) : '');
  /** Ancestors of the part currently in the reading pane, outermost first. */
  const readerAncestors = $derived.by((): TocEntry[] => {
    if (!reading || !activeTocKey || !tocTree.length) return [];
    const path = tocPathKeys(tocTree, activeTocKey);
    if (path.length < 2) return [];
    const byKey = new Map(readerToc.map((entry) => [tocEntryKey(entry), entry]));
    return path
      .slice(0, -1)
      .map((key) => byKey.get(key))
      .filter((entry): entry is TocEntry => !!entry);
  });
  /** Address whose containing paths the breadcrumb should show. */
  const readerFocusAddr = $derived.by(() => {
    if (!event) return '';
    if (!reading) return eventAddress(event);
    const section = focusFromUrl().section;
    if (section.toLowerCase().startsWith('30041:')) return section;
    if (isIndexScopedEdition(event)) {
      if (scopedAtEditionTop || !scopedPaintIndex) return eventAddress(event);
      return eventAddress(scopedPaintIndex);
    }
    if (activeToc?.event) return eventAddress(activeToc.event);
    if (activeToc?.address) return activeToc.address;
    return eventAddress(event);
  });

  // Probe edition/section heroes up front — nostr.build soft-404s never fire img.onerror.
  $effect(() => {
    const root = event;
    const list = sections;
    const gen = ++heroProbeGen;
    const urls = new Set<string>();
    if (root) {
      const u = readerSectionHeroUrl(root, root, list);
      if (u && isAllowedMediaUrl(u)) urls.add(u);
    }
    for (const section of list) {
      const u = readerSectionHeroUrl(section, root);
      if (u && isAllowedMediaUrl(u)) urls.add(u);
    }
    for (const url of urls) void probeHeroReachable(url, gen);
    return () => {
      if (gen === heroProbeGen) heroProbeGen++;
    };
  });

  $effect(() => {
    const key = activeTocKey;
    if (!key || !tocTree.length) return;
    const path = tocPathKeys(tocTree, key);
    if (path.length < 2) return;
    // Keep ancestors expanded so the current row stays visible in the outline.
    const ancestors = path.slice(0, -1);
    let changed = false;
    const next = { ...tocExpanded };
    for (const k of ancestors) {
      if (next[k] === true) continue;
      next[k] = true;
      changed = true;
    }
    if (changed) tocExpanded = next;
  });
  const paintedSections = $derived(sections);
  /** Cover or intermediate scoped index whose children should appear in the pane. */
  const scopedPaneIndex = $derived.by(() => {
    if (!event || !isIndexScopedEdition(event) || isLeafScopedEdition(event)) return null;
    if (scopedAtEditionTop) return event;
    return scopedPaintIndex;
  });
  /** Intermediate scoped indexes paint leaves and nested 30040 links in a-tag order. */
  const scopedIndexPane = $derived.by(() => {
    const index = scopedPaneIndex;
    if (!event || !index) return false;
    if (isPlanDayD(firstTag(index, 'd') ?? '')) return false;
    if (!scopedAtEditionTop && isReadingPlanEdition(event)) return false;
    if (scopedLevelExpanded) return false;
    return !isLeafIndex(index);
  });
  /** Intermediate scoped indexes can expand nested chapter links into full text. */
  const canExpandScopedLevel = $derived.by(() => {
    if (!reading || !event || !isIndexScopedEdition(event)) return false;
    const index = scopedPaneIndex;
    if (!index) return false;
    if (isPlanDayD(firstTag(index, 'd') ?? '')) return false;
    if (!scopedAtEditionTop && isReadingPlanEdition(event)) return false;
    if (isLeafIndex(index)) return false;
    return scopedLevelExpanded || nestedIndexToc(index).length > 0;
  });
  /** Nested indexes listed under the painted part, after any leaf text. */
  const paneNestedToc = $derived.by(() => {
    if (!scopedIndexPane || !scopedPaneIndex) return [] as TocEntry[];
    return nestedIndexToc(scopedPaneIndex);
  });
  const showVerseStylingToggle = $derived(offersVerseStyling(event, sections));
  type PaneGroup = ReaderGroup | { kind: 'index-links'; entries: TocEntry[] };
  const readerGroups = $derived.by((): PaneGroup[] => {
    if (scopedIndexPane && scopedPaneIndex) {
      const index = scopedPaneIndex;
      void toc.length;
      const heading = paintedSections.find((s) => s.id === index.id) ?? index;
      const byAddr = new Map(paintedSections.map((s) => [eventAddress(s).toLowerCase(), s]));
      const groups: PaneGroup[] = [{ kind: 'block', event: heading }];
      let leafBuf: Event[] = [];
      let linkBuf: TocEntry[] = [];
      const flushLeaves = (): void => {
        if (!leafBuf.length) return;
        groups.push(
          ...($verseStyling
            ? groupReaderSections(leafBuf)
            : leafBuf.map((ev) => ({ kind: 'block' as const, event: ev })))
        );
        leafBuf = [];
      };
      const flushLinks = (): void => {
        if (!linkBuf.length) return;
        groups.push({ kind: 'index-links', entries: linkBuf });
        linkBuf = [];
      };
      for (const item of indexPaneFlow(index)) {
        if (item.kind === 'leaf') {
          flushLinks();
          const hit = byAddr.get(item.address.toLowerCase()) ?? item.event;
          if (hit) leafBuf.push(hit);
        } else {
          flushLeaves();
          linkBuf.push(item.entry);
        }
      }
      flushLeaves();
      flushLinks();
      return groups;
    }
    return $verseStyling
      ? groupReaderSections(paintedSections)
      : paintedSections.map((ev) => ({ kind: 'block' as const, event: ev }));
  });
  const moreToPaint = $derived(paintEnd < corpusCount);
  /** Edition shell painted, but no nested sections yet — keep a loading hint under the header. */
  const readingShellOnly = $derived(
    !!event && paintedSections.length > 0 && paintedSections.every((s) => s.id === event!.id)
  );
  const editionRootPainted = $derived(!!event && paintedSections.some((s) => s.id === event!.id));
  /** Cover / empty pane — no nested section or leaf index is on screen yet. */
  const showEmptyReadingHint = $derived(
    reading &&
      !jumpBusy &&
      (scopedAtEditionTop ||
        readingShellOnly ||
        (!paintedSections.length && !readingBusy) ||
        (!!event &&
          isIndexScopedEdition(event) &&
          !scopedPaintIndex &&
          paintedSections.every((s) => s.kind === KIND.PUBLICATION)))
  );
  const canRead = $derived(!!event && hasPublicationSection(event) && !textUnavailable);
  /** Tracked queue only — untracked editions use Read the publication (local resume still applies inside the reader). */
  const continueTarget = $derived.by(() => {
    if (!event || !canRead) return null;
    const entry = findQueueEntry($viewerReadingEntries, eventAddress(event));
    if (!entry) return null;
    if (isIndexScopedEdition(event)) {
      const scopedToc = toc.length ? toc : buildIndexScopedToc(event);
      const open = pickScopedOpenIndex(event, scopedToc, {
        pos: entry.pos,
        sectionId: entry.sectionId,
        queueTotal: entry.total
      });
      if (!open) return null;
      const prog = scopedProgressForIndex(event, scopedToc, open);
      if (!prog) return null;
      return { pos: prog.pos, sectionId: prog.sectionId, tracked: true as const };
    }
    return {
      pos: entry.pos,
      sectionId: entry.sectionId,
      tracked: true as const
    };
  });
  const canContinue = $derived(!!continueTarget);
  const urlFocusQuote = $derived((new URLSearchParams($querystring ?? '').get('quote') ?? '').trim());
  const urlVerseRange = $derived(parseVerseQuery(new URLSearchParams($querystring ?? '')));
  const urlFocusComment = $derived(
    (new URLSearchParams($querystring ?? '').get('comment') ?? '').trim().toLowerCase()
  );

  function cancelTree(): void {
    treeAbort?.abort();
    treeAbort = null;
    clearAdoptFlush();
  }

  function cancelPrefetch(): void {
    prefetchAbort?.abort();
    prefetchAbort = null;
  }

  let adoptFlushTimer = 0;
  let adoptPending: Event[] = [];
  let adoptEdition: Event | null = null;

  function clearAdoptFlush(): void {
    if (adoptFlushTimer) {
      clearTimeout(adoptFlushTimer);
      adoptFlushTimer = 0;
    }
    adoptPending = [];
    adoptEdition = null;
  }

  function refreshTocFromCorpus(): void {
    if (event && isIndexScopedEdition(event)) {
      toc = buildIndexScopedToc(event);
      return;
    }
    if (!toc.length || !sectionCorpus.length) return;
    // Indexes only — never walk tens of thousands of verse leaves into the ToC.
    const indexes: Event[] = [];
    for (const e of sectionCorpus) {
      if (e.kind === KIND.PUBLICATION) indexes.push(e);
    }
    // Always include the live edition so root a/e tags Mercury omitted still expand.
    const edition = event;
    if (edition?.kind === KIND.PUBLICATION && !indexes.some((e) => e.id === edition.id)) {
      indexes.unshift(edition);
    }
    if (!indexes.length) return;
    toc = expandTocFromSections(toc, indexes);
    if (edition?.kind === KIND.PUBLICATION) {
      toc = mergePublicationEventIntoToc(toc, edition);
    }
  }

  function publishPainted(edition: Event, reorder: boolean, fillGaps = false): void {
    if (fillGaps && toc.length) {
      sectionCorpus = ensureMissingSectionPlaceholders(sectionCorpus, toc);
    }
    if (reorder && sectionCorpus.length > 1) {
      // Cap DFS work: only walk far enough for the painted window.
      sectionCorpus = orderPublicationSections(sectionCorpus, {
        root: edition,
        toc,
        limit: Math.max(paintEnd + 40, paintOrigin + 160, 160)
      });
    }
    corpusCount = sectionCorpus.length;
    // Full-corpus indices for reading progress — not the painted-window length.
    const posMap = new Map<string, number>();
    for (let i = 0; i < sectionCorpus.length; i++) {
      posMap.set(sectionCorpus[i]!.id, i);
    }
    sectionReadPos = posMap;
    // Pin only expands the window so resume stays visible — never shrinks a grown range.
    if (paintPinId) {
      const pinned = sectionCorpus.findIndex((s) => s.id === paintPinId);
      if (pinned >= 0) {
        paintOrigin = Math.min(paintOrigin, Math.max(0, pinned - 6));
        paintEnd = Math.max(paintEnd, Math.min(sectionCorpus.length, pinned + 28));
      }
    }
    // Resume pos can be far ahead of a still-streaming corpus — never slice to empty.
    if (sectionCorpus.length) {
      if (paintOrigin >= sectionCorpus.length) {
        paintOrigin = Math.max(0, sectionCorpus.length - Math.min(PAINT_STEP, sectionCorpus.length));
      }
      if (paintEnd <= paintOrigin) {
        paintEnd = Math.min(sectionCorpus.length, paintOrigin + Math.min(35, sectionCorpus.length));
      }
      paintEnd = Math.min(sectionCorpus.length, Math.max(paintEnd, paintOrigin + 1));
    }
    const start = Math.max(0, Math.min(paintOrigin, sectionCorpus.length));
    const end = Math.max(start, Math.min(paintEnd, sectionCorpus.length));
    paintOrigin = start;
    paintEnd = end;
    sections = sectionCorpus.slice(start, end);
  }

  /** Coalesce stream pages; keep corpus off the reactive path until a cheap paint publish. */
  function scheduleAdopt(batch: Event[], edition: Event, immediate = false): void {
    if (batch.length) {
      adoptPending = mergePublicationSections(adoptPending, batch);
    }
    adoptEdition = edition;
    const flush = (reorder: boolean, isImmediate = false) => {
      adoptFlushTimer = 0;
      const pending = adoptPending;
      const ed = adoptEdition ?? edition;
      adoptPending = [];
      if (pending.length) {
        sectionCorpus = mergePublicationSections(sectionCorpus, pending);
      }
      if (!toc.length) toc = parseToc(null, ed);
      // Always deepen the ToC from loaded 30040 indexes (OT → book → chapter).
      refreshTocFromCorpus();
      // Reorder only while the corpus is modest — large Bibles keep stream order until scroll/jump.
      const doReorder = reorder && sectionCorpus.length <= (isImmediate ? 2000 : 900);
      publishPainted(ed, doReorder, isImmediate);
    };
    if (immediate) {
      if (adoptFlushTimer) clearTimeout(adoptFlushTimer);
      adoptFlushTimer = 0;
      flush(true, true);
      return;
    }
    if (adoptFlushTimer) return;
    // Reorder on the coalesced flush too — otherwise stream pages stack after a
    // late-arriving edition intro and leave it stranded mid-pane until idle ends.
    adoptFlushTimer = window.setTimeout(() => flush(true, false), 600);
  }

  const PAINT_STEP = 40;
  /** Idle auto-fill stops here so the whole book is not mounted up front; scroll / Show more still extend. */
  const IDLE_PAINT_CAP = 120;

  /**
   * First resume jump: mount a window around `index`.
   * Later calls only expand so progressive fill / Show more are never rewound.
   * `index` is clamped to the corpus we have so a high resume pos cannot wipe the pane.
   */
  function focusPaintWindow(index: number, mode: 'jump' | 'expand' = 'expand'): void {
    if (index < 0 || !sectionCorpus.length) return;
    const clamped = Math.min(Math.max(0, Math.floor(index)), sectionCorpus.length - 1);
    const before = 6;
    const after = 28;
    const wantOrigin = Math.max(0, clamped - before);
    const wantEnd = Math.min(sectionCorpus.length, Math.max(wantOrigin + 1, clamped + after));
    if (mode === 'jump') {
      paintOrigin = wantOrigin;
      paintEnd = wantEnd;
    } else {
      paintOrigin = Math.min(paintOrigin, wantOrigin);
      paintEnd = Math.max(paintEnd, wantEnd);
    }
    if (event) publishPainted(event, false);
  }

  function extendPaint(): void {
    if (paintEnd >= sectionCorpus.length) return;
    paintEnd = Math.min(sectionCorpus.length, paintEnd + PAINT_STEP);
    if (event) publishPainted(event, true);
  }

  /** Prepend earlier sections when the reader scrolls near the top of the window. */
  function extendPaintBackward(): void {
    if (paintOrigin <= 0 || !event) return;
    const before = appScrollHeight();
    paintOrigin = Math.max(0, paintOrigin - PAINT_STEP);
    publishPainted(event, false);
    requestAnimationFrame(() => {
      const delta = appScrollHeight() - before;
      if (delta > 0) appScrollBy(0, delta);
    });
  }

  function indexInCorpus(sectionId?: string, address?: string, pos = NaN): number {
    if (sectionId) {
      const idx = sectionCorpus.findIndex((s) => s.id === sectionId);
      if (idx >= 0) return idx;
    }
    if (address) {
      const idx = sectionCorpus.findIndex((s) => eventAddress(s) === address);
      if (idx >= 0) return idx;
    }
    if (Number.isFinite(pos) && sectionCorpus.length) {
      return Math.min(sectionCorpus.length - 1, Math.max(0, Math.floor(pos)));
    }
    return -1;
  }

  function paintThrough(index: number, reorder: boolean): void {
    if (index < 0) return;
    // Include index by expanding (or an initial jump if the window is still the default shell).
    if (index < paintOrigin || index >= paintEnd) {
      const stillShell = paintOrigin === 0 && paintEnd <= 35 && index > paintEnd;
      focusPaintWindow(index, stillShell ? 'jump' : 'expand');
      return;
    }
    const need = Math.min(sectionCorpus.length, index + PAINT_STEP);
    if (need <= paintEnd) return;
    paintEnd = need;
    if (event) publishPainted(event, reorder);
  }

  /**
   * Extend the painted window so `index` is mounted.
   * Reordering inside publishPainted can move `sectionId` past that window;
   * a second pass paints its new corpus index without reordering again.
   */
  function ensurePaintedThrough(index: number, sectionId?: string): void {
    if (index < 0 && !sectionId) return;
    if (index >= 0) paintThrough(index, true);
    if (!sectionId) return;
    const moved = sectionCorpus.findIndex((s) => s.id === sectionId);
    if (moved >= 0 && (moved < paintOrigin || moved >= paintEnd)) paintThrough(moved, false);
  }

  async function fetchSocial(target: Event): Promise<void> {
    const editionId = target.id;
    const gen = ++socialGen;
    const stillHere = () => gen === socialGen && event?.id === editionId;
    socialLoading = true;
    try {
    const a = eventAddress(target);
    const ratingKeys = publicationRatingATagsForQuery(target);
    const sectionAddrs = target.tags
      .filter((t) => t[0] === 'a' && t[1])
      .flatMap((t) => publicationCoordinateLookupKeys(t[1]!));
    const bookKeys = [...new Set(publicationCoordinateLookupKeys(a))];
    // Section-only highlight addrs — book/root coords already come from fetchWorkResponses.
    const bookKeySet = new Set(bookKeys);
    const sectionHighlightAddrs = [...new Set(sectionAddrs)].filter((k) => !bookKeySet.has(k));
    // Landing feeds hunt ratings on socialSearchStack (primus, pipe, …); edition page must too.
    const ratingRelays = [...new Set([...socialStack(), ...socialSearchStack()])];
    const ratingQueryOpts = { includeCooling: true, priority: true } as const;
    const focusRatingId = focusFromUrl().rating;
    // Warm from SPA memory immediately (landing → pub click) so ?rating= is not empty.
    if (focusRatingId) {
      const warm = memoryGetEvent(focusRatingId);
      if (warm && ratingEventTargetsPublication(warm, target)) {
        ratings = [warm];
      }
    }
    const [
      rA,
      rA2,
      focusedRating,
      threadEvents,
      labelHits,
      bookmarkHits,
      directoryHits,
      readHits,
      readingQueueHits,
      ...highlightBatches
    ] = await Promise.all([
      relayPool.query(
        ratingRelays,
        [{ kinds: [KIND.RATING], '#a': ratingKeys, limit: 50 }],
        5000,
        6,
        undefined,
        ratingQueryOpts
      ),
      relayPool.query(
        ratingRelays,
        [{ kinds: [KIND.RATING], '#A': ratingKeys, limit: 50 }],
        5000,
        6,
        undefined,
        ratingQueryOpts
      ),
      focusRatingId
        ? Promise.resolve(memoryGetEvent(focusRatingId)).then((hit) => hit ?? fetchById(focusRatingId))
        : Promise.resolve(null),
      fetchWorkResponses(target, 80),
      relayPool.query(socialStack(), [{ kinds: [KIND.LABEL], '#a': bookKeys, limit: 80 }], 5000, 4),
      relayPool.query(socialStack(), [{ kinds: [KIND.BOOKMARK], '#a': bookKeys, limit: 40 }], 5000, 4),
      relayPool.query(documentStack(), [{ kinds: [KIND.DIRECTORY], '#a': bookKeys, limit: 40 }], 5000, 4),
      relayPool.query(
        socialStack(),
        [{ kinds: [KIND.LABEL], '#a': bookKeys, '#l': [NIP32_READ_LABEL], limit: 80 }],
        5000,
        4
      ),
      relayPool.query(
        socialStack(),
        [{ kinds: [KIND.READING_QUEUE], '#a': bookKeys, limit: 40 }],
        5000,
        4
      ),
      ...(sectionHighlightAddrs.length
        ? chunk(sectionHighlightAddrs, 20).map((batch) =>
            relayPool.query(
              socialStack(),
              [{ kinds: [KIND.HIGHLIGHT], '#a': batch, limit: 80 }],
              5000,
              4
            )
          )
        : [])
    ]);
    if (!stillHere()) return;
    const ratingById = new Map<string, Event>();
    for (const e of [...rA, ...rA2]) ratingById.set(e.id, e);
    if (focusedRating && ratingEventTargetsPublication(focusedRating, target)) {
      ratingById.set(focusedRating.id, focusedRating);
      rememberEvents([focusedRating]);
    }
    ratings = [...ratingById.values()];
    comments = threadEvents.thread;
    workQuotes = threadEvents.quotes;
    workOther = threadEvents.other;
    workZaps = threadEvents.zaps;
    workBoosts = threadEvents.boosts;
    workBookmarks = threadEvents.bookmarks;
    workPins = threadEvents.pins;
    workBookmarkSets = threadEvents.bookmarkSets;
    workCurations = threadEvents.curations;
    workLabels = threadEvents.labels;
    workAppHandlers = threadEvents.appHandlers;
    const hById = new Map<string, Event>();
    for (const e of threadEvents.highlights) hById.set(e.id, e);
    for (const batch of highlightBatches) {
      for (const e of batch) hById.set(e.id, e);
    }
    highlights = [...hById.values()];
    editionLabels = labelHits;
    editionBookmarks = bookmarkHits;
    editionDirectories = directoryHits;
    editionReadingQueues = readingQueueHits;
    const readById = new Map<string, Event>();
    for (const e of [...readHits, ...labelHits]) {
      if (e.tags.some((t) => t[0] === 'l' && t[1]?.toLowerCase() === NIP32_READ_LABEL)) {
        readById.set(e.id, e);
      }
    }
    const readCandidates = [...readById.values()];
    try {
      await refreshDeletionsFor(readCandidates);
    } catch {
      /* deletions optional */
    }
    if (!stillHere()) return;
    editionReads = filterDeletedEvents(readCandidates);
    } finally {
      if (stillHere()) socialLoading = false;
    }
  }

  function chunk<T>(items: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out.length ? out : [[]];
  }

  /** Contents from a finished cache snapshot — no Mercury /meta or /toc. */
  function tocFromCachedEvents(edition: Event, events: Event[]): TocEntry[] {
    const fromTags = expandTocFromSections(parseToc(null, edition), events);
    if (fromTags.some((entry) => !entry.root)) return fromTags;
    const built = enrichToc(
      [],
      events.filter((event) => event.id !== edition.id)
    );
    return built.length ? built : fromTags;
  }

  function tocForOpenedEdition(target: Event, events: Event[]): void {
    rememberEvents(events);
    toc = isIndexScopedEdition(target)
      ? buildIndexScopedToc(target)
      : tocFromCachedEvents(target, events);
  }

  /** After seeds or a newer replaceable arrives, read against that root — not an older relay copy. */
  function adoptMemoryEditionRoot(opened: Event): Event {
    const d = (firstTag(opened, 'd') ?? '').trim();
    if (!d) return opened;
    const live = memoryFindByAddress(opened.kind, opened.pubkey, d);
    if (!live || live.id === opened.id) return opened;
    if (event?.id === opened.id || event?.id === live.id) event = live;
    return live;
  }

  async function prefetchTree(target: Event, signal: AbortSignal): Promise<void> {
    try {
      // Douay, King James, and the reading plans ship in /seeds. Load that into
      // the cache and never ask Mercury to walk the tree. Relays are only a Read
      // fallback when the seed file itself cannot be read.
      if (await editionHasLocalSeeds(target)) {
        const seeded = await loadSeedsForEdition(target);
        if (signal.aborted) return;
        if (seeded?.length) tocForOpenedEdition(adoptMemoryEditionRoot(target), seeded);
        return;
      }
      const cached = await cacheGetCompletePublication(eventAddress(target));
      if (signal.aborted) return;
      if (cached) {
        tocForOpenedEdition(target, cached.events);
        return;
      }
      const naddr = naddrFor(target);
      const meta = await mercuryPublicationMeta(naddr, signal);
      if (signal.aborted) return;
      if (isUnreadableMeta(meta) && !hasPublicationSection(target)) {
        textUnavailable = true;
        return;
      }
      // Info-page prefetch: Mercury tree only. Never walk a-tags here — that is for Read
      // (features/reader/read.feature: walk nested indexes when the button is pressed).
      const rawToc = await mercuryPublicationToc(naddr, signal);
      if (signal.aborted) return;
      if (!rawToc) return;
      toc = parseToc(rawToc, target);
      // Do not pull the full /stream on the info page — Bible-sized pubs freeze the tab.
    } catch {
      if (signal.aborted) return;
    }
  }

  /** After header is on screen, warm social + Mercury ToC in parallel (do not block Read). */
  async function afterSocialPrefetchTree(target: Event): Promise<void> {
    cancelPrefetch();
    prefetchAbort = new AbortController();
    const signal = prefetchAbort.signal;
    // Social is best-effort and slow when relays are down — never gate the tree on it.
    void fetchSocial(target).catch(() => {});
    if (signal.aborted || event?.id !== target.id) return;
    // Catalog stubs: ratings/comments only — never hit /meta|/toc|/stream.
    if (textUnavailable || !hasPublicationSection(target)) return;
    void prefetchTree(target, signal);
  }

  /** Prefer a cached stream snapshot, then local seeds, then Mercury /stream, then a-tag walk. */
  async function loadSectionEvents(
    edition: Event,
    signal?: AbortSignal,
    onBatch?: (batch: Event[]) => void
  ): Promise<Event[]> {
    // Scoped editions use fillScopedReading — never paint the whole Bible here.
    if (isIndexScopedEdition(edition)) {
      const seeded = await loadSeedsForEdition(edition, {
        signal,
        onBatch: (batch) => {
          if (batch.some((e) => e.kind === KIND.PUBLICATION)) onBatch?.(batch.filter((e) => e.kind === KIND.PUBLICATION));
        }
      });
      return seeded ?? [];
    }
    const editionAddr = eventAddress(edition);
    const naddr = naddrFor(edition);

    /** Mercury /stream often omits edition-level 30041 leaves that still appear in the ToC. */
    async function withRootLeaves(have: Event[]): Promise<Event[]> {
      const missing = missingRootLeafAddresses(edition, have);
      if (!missing.length || signal?.aborted) return have;
      const fetched = (
        await poolMap(missing.slice(0, 40), 4, async (coord) => {
          if (signal?.aborted) return null;
          const hit = await fetchByAddress(coord);
          if (hit) onBatch?.([hit]);
          return hit;
        })
      ).filter((e): e is Event => !!e);
      if (!fetched.length) return have;
      return mergePublicationSections(have, fetched);
    }

    /** Persist only when every nested a/e child is present — never sticky-complete a partial stream. */
    function rememberStream(corpus: Event[]): void {
      const closed = publicationStreamTreeClosed(corpus);
      void cachePutPublicationStream(editionAddr, corpus, { complete: closed });
    }

    // Instant reopen: we already streamed this book into Cache Storage earlier.
    let cachedBase: Event[] = [];
    try {
      const snap = await cacheGetPublicationStreamSnapshot(editionAddr);
      if (signal?.aborted) return [];
      const cached = snap.events;
      const hasLeaves = cached.some((e) => e.kind !== KIND.PUBLICATION);
      if (hasLeaves) {
        rememberEvents(cached);
        onBatch?.(cached);
        const closed = publicationStreamTreeClosed(cached);
        // Full closed snapshot → paint from cache (still fill root intros).
        if (snap.complete && closed) return withRootLeaves(cached);
        // Heal sticky false-complete from an earlier truncated Mercury page.
        if (snap.complete && !closed) {
          void cachePutPublicationStream(editionAddr, cached, { complete: false });
        }
        cachedBase = cached;
      } else if (cached.length) {
        // Indexes-only or empty snapshot: discard sticky complete and re-walk.
        rememberEvents(cached);
        onBatch?.(cached);
        void cacheClearPublicationStream(editionAddr);
        cachedBase = cached;
      }
    } catch {
      /* ignore cache errors — fall through to live load */
    }

    // Douay / reading-plan seeds: scoped JSONL before Mercury (on-demand only).
    try {
      const seeded = await loadSeedsForEdition(edition, { signal, onBatch });
      if (signal?.aborted) return seeded ?? [];
      if (seeded && seeded.some((e) => e.kind !== KIND.PUBLICATION)) {
        return withRootLeaves(seeded);
      }
      // Plan indexes + verses: seeded may be all PUBLICATION plan nodes plus verse leaves.
      if (seeded && seeded.length) return withRootLeaves(seeded);
    } catch {
      /* seed miss — fall through */
    }

    // Citadel-only trees 404 on Mercury — probe /meta first so we walk relays
    // immediately instead of waiting on /stream body timeouts.
    let streamed: Event[] = cachedBase;
    let mercuryHosted = !isMercuryUnavailable() && !isMercuryPublicationMissing(naddr);
    if (mercuryHosted) {
      try {
        const meta = await mercuryPublicationMeta(naddr, signal);
        if (signal?.aborted) return [];
        mercuryHosted = meta != null && !isMercuryPublicationMissing(naddr);
      } catch {
        mercuryHosted = false;
      }
    }
    if (mercuryHosted) {
      try {
        const fresh = await mercuryPublicationStream(
          naddr,
          undefined,
          signal,
          (page) => {
            onBatch?.(page);
          },
          // Soft cap so a broken stream cannot grow without bound; Bible is ~30k.
          { maxEvents: 50_000 }
        );
        if (fresh.length) streamed = mergePublicationSections(cachedBase, fresh);
      } catch {
        /* keep cachedBase */
      }
    }
    if (signal?.aborted) return streamed;

    let merged = streamed.length ? await withRootLeaves(streamed) : [];
    if (publicationStreamTreeClosed(merged)) {
      rememberStream(merged);
      return merged;
    }

    // Structure-only Mercury, truncated stream, or citadel-only: walk a-tags to fill gaps.
    const walked = await fallbackSections(edition, {
      signal,
      relaysOnly: !mercuryHosted || isMercuryPublicationMissing(naddr),
      onHit: (hit) => onBatch?.([hit])
    });
    if (signal?.aborted) return merged.length ? merged : streamed;
    merged = await withRootLeaves(mergePublicationSections(merged, walked));
    if (merged.some((e) => e.kind !== KIND.PUBLICATION)) {
      rememberStream(merged);
    }
    return merged;
  }

  /** Document-stack / memory walk only (features/reader/read.feature fallback). */
  async function fallbackSections(
    target: Event,
    opts?: { onHit?: (event: Event) => void; signal?: AbortSignal; relaysOnly?: boolean }
  ): Promise<Event[]> {
    const onHit = opts?.onHit;
    const signal = opts?.signal;
    const relaysOnly = opts?.relaysOnly === true;
    const out: Event[] = [];
    const seen = new Set<string>();
    const WALK_CONCURRENCY = 6;
    const MAX_EVENTS = 2_500;
    const fetchOpts = relaysOnly ? { relaysOnly: true as const } : undefined;

    function claim(hit: Event): boolean {
      if (seen.has(hit.id)) return false;
      seen.add(hit.id);
      if (hit.id === target.id) return true;
      out.push(hit);
      onHit?.(hit);
      return true;
    }

    async function pushCoord(coord: string): Promise<void> {
      if (signal?.aborted || out.length >= MAX_EVENTS) return;
      const parts = coord.split(':');
      const kind = Number(parts[0]);
      const pubkey = parts[1];
      const d = parts.slice(2).join(':');
      if (!kind || !pubkey || !d) return;
      // Always go through fetchByAddress: memory/cache may hold thin catalog 30040s
      // (no a/e). Short-circuiting on those freezes nested Surahs/Preamble as empty headings.
      const hit = await fetchByAddress(coord, fetchOpts);
      if (!hit || !claim(hit)) return;
      if (hit.kind === KIND.PUBLICATION) await expandChildren(hit);
    }

    async function pushId(id: string): Promise<void> {
      if (signal?.aborted || out.length >= MAX_EVENTS) return;
      const key = id.toLowerCase();
      if (seen.has(key)) return;
      let hit = memoryGetEvent(key) ?? (await fetchById(key));
      if (!hit || !claim(hit)) return;
      if (hit.kind === KIND.PUBLICATION) await expandChildren(hit);
    }

    async function expandChildren(ev: Event): Promise<void> {
      if (signal?.aborted || out.length >= MAX_EVENTS) return;
      const coords: string[] = [];
      const ids: string[] = [];
      for (const tag of ev.tags) {
        const name = tag[0];
        if ((name === 'a' || name === 'A') && tag[1]) coords.push(tag[1]);
        else if ((name === 'e' || name === 'E') && tag[1] && /^[0-9a-f]{64}$/i.test(tag[1]))
          ids.push(tag[1]);
      }
      // Batch-resolve direct children first (one wave) so Koran-sized roots paint ASAP.
      if (coords.length) await poolMap(coords.slice(0, 400), WALK_CONCURRENCY, pushCoord);
      if (ids.length) await poolMap(ids.slice(0, 400), WALK_CONCURRENCY, pushId);
    }

    // Catalog/search may have painted a thin root (ToC from Mercury, no a/e). Refresh
    // before walking or nested Surahs/Preamble never expand.
    let root = target;
    if (publicationSectionCount(target) === 0) {
      const refreshed = await fetchByAddress(eventAddress(target), fetchOpts);
      if (refreshed && publicationSectionCount(refreshed) > 0) {
        root = refreshed;
        rememberEvents([refreshed]);
        onHit?.(refreshed);
      }
    }

    // Root edition is the reading-pane top heading; walk its children (not the root itself).
    seen.add(root.id);
    if (root.id !== target.id) seen.add(target.id);
    await expandChildren(root);
    return out;
  }

  function focusFromUrl(): {
    section: string;
    quote: string;
    comment: string;
    rating: string;
    read: boolean;
    pos: number;
    book: string;
    chapter: number;
    verses: VerseRange | null;
  } {
    const q = new URLSearchParams($querystring ?? '');
    // Number(null) === 0 — only parse pos/chapter when the param is actually present.
    const posParam = q.get('pos');
    const posRaw = posParam != null && posParam !== '' ? Number(posParam) : NaN;
    const chapterParam = q.get('chapter');
    const chapterRaw =
      chapterParam != null && chapterParam !== '' ? Number(chapterParam) : NaN;
    return {
      section: (q.get('section') ?? '').trim(),
      quote: (q.get('quote') ?? '').trim(),
      comment: (q.get('comment') ?? '').trim().toLowerCase(),
      rating: (q.get('rating') ?? '').trim().toLowerCase(),
      read: q.get('read') === '1',
      pos: Number.isFinite(posRaw) && posRaw >= 0 ? Math.floor(posRaw) : NaN,
      book: (q.get('book') ?? '').trim().toLowerCase(),
      chapter: Number.isInteger(chapterRaw) && chapterRaw > 0 ? chapterRaw : NaN,
      verses: parseVerseQuery(q)
    };
  }

  function hashPathOnly(): string {
    return window.location.hash.replace(/^#/, '').split('?')[0] || (event ? publicationPath(event) : '');
  }

  /** Sync ?read=1. Turning off also clears section/pos/quote so applyUrlFocus cannot reopen the reader. */
  function setReadQuery(on: boolean): void {
    const q = new URLSearchParams($querystring ?? '');
    if (on) {
      if (q.get('read') === '1') return;
      q.set('read', '1');
    } else {
      const had =
        q.get('read') === '1' ||
        q.has('section') ||
        q.has('pos') ||
        q.has('quote') ||
        q.has('book') ||
        q.has('chapter') ||
        q.has('verse') ||
        q.has('verses');
      if (!had) return;
      q.delete('read');
      q.delete('section');
      q.delete('pos');
      q.delete('quote');
      q.delete('book');
      q.delete('chapter');
      q.delete('verse');
      q.delete('verses');
    }
    const qs = q.toString();
    const path = hashPathOnly();
    replace(qs ? `${path}?${qs}` : path);
  }

  /**
   * Keep ?section= / ?pos= aligned with the painted scoped leaf.
   * ToC jumps used to leave a stale deep-link section in the hash; endJump → applyUrlFocus
   * then snapped every click back to that day (e.g. always Day 3).
   */
  function syncScopedReaderQuery(leaf: Event | null, pos?: number): void {
    const q = new URLSearchParams($querystring ?? '');
    q.set('read', '1');
    q.delete('quote');
    q.delete('book');
    q.delete('chapter');
    q.delete('verse');
    q.delete('verses');
    q.delete('comment');
    q.delete('rating');
    if (leaf) {
      const section = eventAddress(leaf) || leaf.id;
      q.set('section', section);
      if (pos != null && Number.isFinite(pos) && pos >= 0) q.set('pos', String(Math.floor(pos)));
      else q.delete('pos');
    } else {
      q.delete('section');
      q.delete('pos');
    }
    const qs = q.toString();
    const path = hashPathOnly();
    const next = qs ? `${path}?${qs}` : path;
    const cur = `${hashPathOnly()}${($querystring ?? '').length ? `?${$querystring}` : ''}`;
    if (next === cur) return;
    replace(next);
  }

  /** True when the URL already describes the painted reader pane (avoid reload loops). */
  function urlMatchesPainted(focus: ReturnType<typeof focusFromUrl>): boolean {
    if (!reading) return false;
    if (focus.book && Number.isFinite(focus.chapter) && scopedPaintIndex) {
      const c = (firstTag(scopedPaintIndex, 'c') ?? '').trim();
      let book: ReturnType<typeof douayBookByCode> = null;
      for (const tag of scopedPaintIndex.tags) {
        if (tag[0] !== 'T' || !tag[1]) continue;
        book = douayBookByCode(tag[1]);
        if (book) break;
      }
      if (book?.slug === focus.book && c === String(focus.chapter)) return true;
    }
    if (focus.section) {
      const sid = focus.section.toLowerCase();
      // Cover while URL names a nested section is never a match (would stick on the edition top).
      if (
        scopedAtEditionTop &&
        event &&
        sid !== event.id.toLowerCase() &&
        !coordinatesOverlap(eventAddress(event), focus.section)
      ) {
        return false;
      }
      if (scopedPaintIndex) {
        const addr = eventAddress(scopedPaintIndex);
        if (
          coordinatesOverlap(addr, focus.section) ||
          scopedPaintIndex.id.toLowerCase() === sid
        ) {
          return true;
        }
      }
      if (readerSectionId?.toLowerCase() === sid) return true;
      if (
        scopedAtEditionTop &&
        event &&
        (event.id.toLowerCase() === sid || coordinatesOverlap(eventAddress(event), focus.section))
      ) {
        return true;
      }
    }
    if (focus.read && !focus.section && !focus.book && !focus.quote && scopedAtEditionTop) {
      return true;
    }
    return false;
  }

  function scrollToMarkedVerse(attempts = 50): void {
    const hit = document.querySelector<HTMLElement>('.bible-verse-marked');
    if (hit) {
      const pin = (behavior: ScrollBehavior) => {
        hit.scrollIntoView({ block: 'start', behavior, inline: 'nearest' });
      };
      // Instant first — smooth scrolls often finish against a still-growing chapter
      // and stop short of the marked verse.
      pin('auto');
      requestAnimationFrame(() => {
        pin('auto');
        hit.classList.add('highlight-flash');
        window.setTimeout(() => hit.classList.remove('highlight-flash'), 1600);
      });
      // Keep pinning while seed paint / fonts shift the target down the page.
      let left = 10;
      const stabilize = () => {
        const again = document.querySelector<HTMLElement>('.bible-verse-marked');
        if (!again || left <= 0) return;
        left -= 1;
        const top = again.getBoundingClientRect().top;
        // Leave room for the top bar / reading chrome.
        if (top < 72 || top > 160) {
          again.scrollIntoView({ block: 'start', behavior: 'auto', inline: 'nearest' });
          window.setTimeout(stabilize, 120);
        }
      };
      window.setTimeout(stabilize, 160);
      return;
    }
    if (attempts <= 0) return;
    setTimeout(() => scrollToMarkedVerse(attempts - 1), 120);
  }

  function scrollToHighlightQuote(quote: string, attempts = 40): void {
    const needle = quote.replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase();
    if (!needle) return;
    const marks = [...document.querySelectorAll<HTMLElement>('mark.text-highlight')];
    let hit =
      marks.find((m) => (m.textContent ?? '').replace(/\s+/g, ' ').toLowerCase().includes(needle)) ??
      null;
    if (!hit) {
      const nodes = [
        ...document.querySelectorAll<HTMLElement>(
          '.reader-section mark.text-highlight, .reader-section p, .reader-section li, .reader-section blockquote, .reader-section .event-body'
        )
      ];
      hit =
        nodes.find((n) => (n.textContent ?? '').replace(/\s+/g, ' ').toLowerCase().includes(needle)) ??
        null;
    }
    if (hit) {
      hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
      hit.classList.add('highlight-flash');
      window.setTimeout(() => hit?.classList.remove('highlight-flash'), 1600);
      return;
    }
    if (attempts <= 0) return;
    setTimeout(() => scrollToHighlightQuote(quote, attempts - 1), 120);
  }

  function mergeSections(...lists: Event[][]): Event[] {
    return mergePublicationSections(...lists);
  }

  function orderSectionsByToc(list: Event[], entries: TocEntry[], root?: Event | null): Event[] {
    return orderPublicationSections(list, {
      root: root ?? event,
      toc: entries,
      limit: Math.max(paintEnd + 40, paintOrigin + 160, 160)
    });
  }

  function freezeTocFromSections(list: Event[]): void {
    if (toc.length || !list.length) return;
    toc = enrichToc([], list);
  }

  async function ensureToc(edition: Event): Promise<void> {
    if (toc.length) return;
    if (isIndexScopedEdition(edition)) {
      toc = buildIndexScopedToc(edition);
      return;
    }
    const cached = await cacheGetCompletePublication(eventAddress(edition));
    if (cached && publicationStreamTreeClosed(cached.events)) {
      rememberEvents(cached.events);
      toc = tocFromCachedEvents(edition, cached.events);
      return;
    }
    if (cached) {
      rememberEvents(cached.events);
      void cachePutPublicationStream(eventAddress(edition), cached.events, { complete: false });
    }
    try {
      const rawToc = await mercuryPublicationToc(naddrFor(edition));
      toc = parseToc(rawToc, edition);
    } catch {
      toc = parseToc(null, edition);
    }
  }

  /** Prefer a real ToC (Mercury / partition) before inventing one from loaded leaves. */
  function adoptSections(
    list: Event[],
    edition: Event,
    opts?: { expandToc?: boolean }
  ): void {
    if (!toc.length) toc = parseToc(null, edition);
    else toc = mergePublicationEventIntoToc(toc, edition);
    sectionCorpus = mergePublicationSections(ensureIndexHeadings(list, toc), sectionCorpus);
    if (opts?.expandToc !== false) {
      toc = expandTocFromSections(toc, sectionCorpus);
      toc = mergePublicationEventIntoToc(toc, edition);
    }
    if (paintEnd < 35 && sectionCorpus.length) {
      paintEnd = Math.min(35, sectionCorpus.length);
    }
    publishPainted(edition, true);
    freezeTocFromSections(sectionCorpus);
  }

  async function ensureReadingSections(): Promise<boolean> {
    if (!event || unreadable || !canRead) return false;
    enterReadingView();
    if (sections.length) return true;
    return fillReadingSections(event);
  }

  /** Prefer a real in-memory index over a ToC placeholder with the same address. */
  function liveScopedIndex(index: Event): Event {
    if (!isPlaceholderIndex(index)) {
      const addr = eventAddress(index);
      const parsed = parseAddress(addr);
      if (!parsed) return index;
      return memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) ?? index;
    }
    const addr = eventAddress(index);
    const parsed = parseAddress(addr);
    if (!parsed) return index;
    return memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) ?? index;
  }

  function scopedPaintEvents(index: Event): Event[] {
    return scopedLevelExpanded
      ? collectExpandedIndexPaintEvents(index)
      : collectIndexPaintEvents(index);
  }

  function scopedMissingAddresses(index: Event): string[] {
    return scopedLevelExpanded
      ? missingExpandedPaintAddresses(index)
      : missingPaintAddresses(index);
  }

  function applyCoverPaint(edition: Event): void {
    const painted = isLeafScopedEdition(edition) ? [edition] : scopedPaintEvents(edition);
    sectionCorpus = painted;
    corpusCount = painted.length;
    paintOrigin = 0;
    paintEnd = painted.length;
    sections = painted;
  }

  /** True when seed/memory growth would change what the scoped paint collector returns. */
  function scopedPaintSetChanged(leaf: Event): boolean {
    const next = scopedPaintEvents(liveScopedIndex(leaf));
    if (!next.length) return false;
    if (
      !scopedAtEditionTop &&
      scopedPaintIndex &&
      scopedPaintIndex.id === leaf.id &&
      sections.length === next.length &&
      sections.every((s, i) => s.id === next[i]?.id)
    ) {
      return false;
    }
    return true;
  }

  /** Apply the current scoped paint collector into the pane; returns false if aborted or empty. */
  function commitScopedPaint(
    edition: Event,
    leaf: Event,
    gen: number,
    opts?: { preserveScroll?: boolean }
  ): boolean {
    if (event?.id !== edition.id || scopedAtEditionTop || gen !== scopedPaintGen) return false;
    const painted = scopedPaintEvents(leaf);
    if (!painted.length) return false;
    // Seed batches used to re-paint on every SECTION arrival — same DOM remount jumped scroll to top.
    const sameIndex =
      scopedPaintIndex?.id === leaf.id &&
      sections.length === painted.length &&
      sections.every((s, i) => s.id === painted[i]?.id);
    if (sameIndex) {
      sectionsLoading = false;
      return true;
    }
    const keepY =
      opts?.preserveScroll === true &&
      scopedPaintIndex?.id === leaf.id &&
      typeof window !== 'undefined'
        ? appScrollY()
        : null;
    clearAdoptFlush();
    sectionCorpus = painted;
    corpusCount = painted.length;
    paintOrigin = 0;
    paintEnd = painted.length;
    sections = painted;
    scopedPaintIndex = leaf;
    paintPinId = leaf.id;
    const prog = scopedProgressForIndex(edition, toc, leaf);
    if (prog) {
      readerPos = prog.pos;
      readerSectionId = prog.sectionId;
      saveResume(eventAddress(edition), { pos: prog.pos, sectionId: prog.sectionId });
      void syncReadingProgress({
        publication: edition,
        pos: prog.pos,
        total: prog.total,
        sectionId: prog.sectionId
      });
    } else {
      // Intermediate index (testament / book): remember by id for deep-link reopen.
      readerSectionId = leaf.id;
      saveResume(eventAddress(edition), { pos: readerPos, sectionId: leaf.id });
    }
    void enrichHighlightsFromSections(painted);
    sectionsLoading = false;
    if (keepY != null && keepY > 0) {
      requestAnimationFrame(() => appScrollTo({ top: keepY, left: 0, behavior: 'auto' }));
    }
    // Day indexes often arrive during paint (seed holes) — refresh ToC titles without a click.
    if (isReadingPlanEdition(edition) && !isPlaceholderIndex(leaf)) {
      toc = buildIndexScopedToc(edition);
    }
    return true;
  }

  /**
   * Refresh the open scoped leaf after seeds land. Mid-jump batches must not abort paintScopedIndex
   * (scopedPaintGen); queue a run for when jumpBusy clears instead.
   */
  function scheduleScopedRepaint(edition: Event, allowNetwork: boolean): void {
    if (!scopedPaintIndex || scopedAtEditionTop || event?.id !== edition.id) return;
    if (!scopedPaintSetChanged(scopedPaintIndex)) return;
    if (jumpBusy) {
      pendingScopedRepaint = true;
      return;
    }
    void paintScopedIndex(edition, liveScopedIndex(scopedPaintIndex), {
      network: allowNetwork,
      preserveScroll: true
    });
  }

  function flushPendingScopedRepaint(): void {
    if (!pendingScopedRepaint || jumpBusy || !event || !scopedPaintIndex || scopedAtEditionTop) {
      return;
    }
    pendingScopedRepaint = false;
    const edition = event;
    void paintScopedIndex(edition, liveScopedIndex(scopedPaintIndex), {
      network: false,
      preserveScroll: true
    });
  }

  function endJump(gen: number): void {
    if (gen !== jumpGen) return;
    jumpBusy = false;
    readingBusy = false;
    jumpLabel = '';
    flushPendingScopedRepaint();
    // Do not applyUrlFocus here — a stale ?section= from Continue/resume would reopen that
    // day and undo the ToC jump. jumpTo syncs the hash; the querystring effect reconciles.
  }

  /** Replace the pane with one plan day or Douay chapter (and its verses only). */
  async function paintScopedIndex(
    edition: Event,
    index: Event,
    opts?: { network?: boolean; preserveScroll?: boolean }
  ): Promise<void> {
    const gen = ++scopedPaintGen;
    const openingNew =
      scopedAtEditionTop || !scopedPaintIndex || scopedPaintIndex.id !== liveScopedIndex(index).id;
    if (openingNew) {
      scopedLevelExpanded = false;
      expandLevelBusy = false;
    }
    scopedAtEditionTop = false;
    let leaf = liveScopedIndex(index);
    // Incomplete plan seeds leave early days as placeholders — resolve via relays.
    if (isPlaceholderIndex(leaf) && opts?.network === true) {
      const addr = eventAddress(leaf);
      if (addr) {
        const hit = await fetchByAddress(addr);
        if (hit) {
          rememberEvents([hit]);
          leaf = hit;
        }
      }
    }
    // Paint whatever is already in memory first so ToC jumps clear “Opening…” immediately.
    // Plan days often resolve before Douay verse shards finish — headings first, verses follow.
    commitScopedPaint(edition, leaf, gen, opts);

    const missing = scopedMissingAddresses(leaf);
    if (!missing.length) return;
    // Seeded editions: never stampede relays for verses — shards fill memory.
    // Unseeded editions: fetch missing leaf sections. Index warm only loads empty 30040 nodes.
    const localOnly = opts?.network !== true;
    // While a jump owns the toast, do not await IDB/relay fills — that left Opening… stuck
    // under pool pressure. Fill in the background and repaint when memory grows.
    const deferFill = jumpBusy;
    const fillMissing = async (): Promise<void> => {
      let stall = '';
      for (;;) {
        const live = liveScopedIndex(leaf);
        const batch = scopedMissingAddresses(live);
        if (!batch.length) return;
        const stallKey = `${batch.length}:${batch[0] ?? ''}`;
        if (stallKey === stall) return;
        stall = stallKey;
        await poolMap(batch.slice(0, 120), localOnly ? 8 : 3, (coord) =>
          fetchByAddress(coord, localOnly ? { localOnly: true } : undefined)
        );
        if (event?.id !== edition.id || scopedAtEditionTop || gen !== scopedPaintGen) return;
        commitScopedPaint(edition, liveScopedIndex(leaf), gen, {
          preserveScroll: true
        });
        if (!scopedLevelExpanded) return;
      }
    };
    if (deferFill) {
      void fillMissing();
      return;
    }
    await fillMissing();
  }

  /** Edition root in the pane — cover, authors, summary (Go to top / root ToC). */
  function paintScopedEditionTop(edition: Event): void {
    scopedAtEditionTop = true;
    scopedLevelExpanded = false;
    expandLevelBusy = false;
    scopedPaintGen += 1;
    clearAdoptFlush();
    applyCoverPaint(edition);
    scopedPaintIndex = null;
    paintPinId = edition.id;
    readerPos = 0;
    readerSectionId = edition.id;
    const leaves = listLeafIndexes(edition, toc);
    saveResume(eventAddress(edition), { pos: 0, sectionId: edition.id });
    if (leaves.length) {
      void syncReadingProgress({
        publication: edition,
        pos: 0,
        total: leaves.length,
        sectionId: edition.id
      });
    }
    sectionsLoading = false;
    if (!isLeafScopedEdition(edition)) void fillCoverChildren(edition);
  }

  /** Load cover leaves and nested index titles so the pane can link into the text. */
  async function fillCoverChildren(edition: Event): Promise<void> {
    const gen = scopedPaintGen;
    const seeded = await editionHasLocalSeeds(edition);
    const network = scopedPaintNeedsRelaySections(seeded);
    let stall = '';
    for (;;) {
      if (event?.id !== edition.id || !scopedAtEditionTop || !reading || gen !== scopedPaintGen) {
        return;
      }
      const missing = scopedMissingAddresses(edition);
      if (!missing.length) return;
      const stallKey = `${missing.length}:${missing[0] ?? ''}`;
      if (stallKey === stall) return;
      stall = stallKey;
      await poolMap(missing.slice(0, 120), network ? 3 : 8, (coord) =>
        fetchByAddress(coord, network ? undefined : { localOnly: true })
      );
      if (event?.id !== edition.id || !scopedAtEditionTop || !reading || gen !== scopedPaintGen) {
        return;
      }
      applyCoverPaint(edition);
      if (!scopedLevelExpanded) return;
    }
  }

  async function toggleScopedLevelExpanded(): Promise<void> {
    if (!event || !reading || !canExpandScopedLevel) return;
    const edition = event;
    const index = scopedPaneIndex;
    if (!index) return;
    const next = !scopedLevelExpanded;
    scopedLevelExpanded = next;
    expandLevelBusy = next;
    const gen = ++scopedPaintGen;
    try {
      if (scopedAtEditionTop) {
        applyCoverPaint(edition);
        if (next) await fillCoverChildren(edition);
        else void fillCoverChildren(edition);
        return;
      }
      commitScopedPaint(edition, liveScopedIndex(index), gen, { preserveScroll: true });
      const network = scopedPaintNeedsRelaySections(await editionHasLocalSeeds(edition));
      const localOnly = !network;
      let stall = '';
      for (;;) {
        if (event?.id !== edition.id || scopedAtEditionTop || gen !== scopedPaintGen) return;
        const live = liveScopedIndex(index);
        const missing = scopedMissingAddresses(live);
        if (!missing.length) break;
        const stallKey = `${missing.length}:${missing[0] ?? ''}`;
        if (stallKey === stall) break;
        stall = stallKey;
        await poolMap(missing.slice(0, 120), localOnly ? 8 : 3, (coord) =>
          fetchByAddress(coord, localOnly ? { localOnly: true } : undefined)
        );
        if (event?.id !== edition.id || scopedAtEditionTop || gen !== scopedPaintGen) return;
        commitScopedPaint(edition, liveScopedIndex(index), gen, { preserveScroll: true });
        if (!next) break;
      }
    } finally {
      if (gen === scopedPaintGen || !scopedLevelExpanded) expandLevelBusy = false;
    }
  }

  /** Dedup concurrent Douay seed loads — overlapping fills were flooding relays. */
  let scopedFillPromise: Promise<boolean> | null = null;
  let scopedFillEditionId = '';

  /**
   * Bible-typed / large / reading-plan editions: keep indexes in memory, paint one leaf.
   * Never adopt the whole tree into the reading pane.
   * Whole-bible / plan roots stay on the edition cover until the user picks a ToC entry.
   * A chapter opened as its own edition is itself the leaf, so its verses paint immediately.
   */
  async function fillScopedReading(edition: Event): Promise<boolean> {
    if (scopedFillPromise && scopedFillEditionId === edition.id) {
      return scopedFillPromise;
    }
    scopedFillEditionId = edition.id;
    const run = (async (): Promise<boolean> => {
    readingBusy = true;
    sectionsLoading = true;
    scopedPaintIndex = null;
    scopedAtEditionTop = true;
    scopedLevelExpanded = false;
    expandLevelBusy = false;
    scopedPaintGen += 1;
    cancelTree();
    treeAbort = new AbortController();
    const signal = treeAbort.signal;
    try {
      toc = buildIndexScopedToc(edition);
      paintScopedEditionTop(edition);
      readingBusy = false;
      // Chapter opened as its own 30040: the root is the leaf, so paint verses now.
      if (isLeafScopedEdition(edition) && !signal.aborted && event?.id === edition.id && reading) {
        await paintScopedIndex(edition, edition, {
          network: scopedPaintNeedsRelaySections(await editionHasLocalSeeds(edition))
        });
      }

      let tocRefreshTimer = 0;
      const refreshToc = (): void => {
        // Seed shards emit many PUBLICATION batches — rebuilding the full Douay ToC each
        // time freezes the tab. Coalesce to one rebuild per animation frame burst.
        if (tocRefreshTimer) return;
        tocRefreshTimer = window.setTimeout(() => {
          tocRefreshTimer = 0;
          if (signal.aborted || event?.id !== edition.id) return;
          toc = buildIndexScopedToc(edition);
        }, 250);
      };

      try {
        const snap = await cacheGetPublicationStreamSnapshot(eventAddress(edition));
        if (!signal.aborted && snap.events.length) {
          rememberEvents(snap.events);
          refreshToc();
        }
      } catch {
        /* ignore */
      }

      const afterTreeReady = async (allowNetwork: boolean): Promise<void> => {
        if (signal.aborted || event?.id !== edition.id || !reading) return;
        if (tocRefreshTimer) {
          clearTimeout(tocRefreshTimer);
          tocRefreshTimer = 0;
        }
        toc = buildIndexScopedToc(edition);
        // Cover stays until ToC / Continue selects a leaf — only refresh an already-open day
        // when memory grew new children for it (avoid remount → scroll jump).
        scheduleScopedRepaint(edition, allowNetwork);
        if (scopedAtEditionTop && scopedLevelExpanded) {
          applyCoverPaint(edition);
          void fillCoverChildren(edition);
        }
        if (event?.id === edition.id) sectionsLoading = false;
        // Only leaf/day paints are expected to include verses. Intermediate indexes
        // (Introduction / testament) legitimately have no KIND.SECTION children — the old
        // check marked them unreadable, stripped ?section=, and doom-looped back to cover.
        const open = scopedPaintIndex;
        if (
          event?.id === edition.id &&
          reading &&
          open &&
          !scopedAtEditionTop &&
          (isLeafIndex(open) || isPlanDayD(firstTag(open, 'd') ?? '')) &&
          !sections.some((s) => s.kind === KIND.SECTION) &&
          !listLeafIndexes(edition, toc).length
        ) {
          unreadable = true;
          reading = false;
          setReadQuery(false);
        }
      };

      void (async () => {
        const seeded = await loadSeedsForEdition(edition, {
          signal,
          onBatch: (batch) => {
            if (signal.aborted || event?.id !== edition.id || !reading) return;
            if (batch.some((e) => e.kind === KIND.PUBLICATION)) refreshToc();
            // Only repaint when this batch adds children for the open index — not on every
            // unrelated verse shard (that remounted Introduction and yanked scroll to top).
            if (
              scopedPaintIndex &&
              !scopedAtEditionTop &&
              batch.some((e) => e.kind === KIND.SECTION) &&
              scopedPaintSetChanged(scopedPaintIndex)
            ) {
              scheduleScopedRepaint(edition, false);
            } else if (scopedAtEditionTop && scopedLevelExpanded) {
              applyCoverPaint(edition);
            }
          }
        });
        if (signal.aborted) return;
        edition = adoptMemoryEditionRoot(edition);
        if (event?.id !== edition.id) return;
        // Seeded editions / reading plans: never fan out hundreds of relay index
        // fetches (that only loads day headings — verses stay blank).
        const hasSeeds = await editionHasLocalSeeds(edition);
        let retry: Event[] | null = null;
        if (!seeded?.length && !hasSeeds && !isReadingPlanEdition(edition)) {
          await warmIndexTree(edition, (coord) => fetchByAddress(coord), {
            signal,
            onIndex: refreshToc
          });
        } else if (!seeded?.length && (hasSeeds || isReadingPlanEdition(edition))) {
          console.info('[alexandria:seeds] skipping relay index-warm; retrying local seeds', {
            title: firstTag(edition, 'title') ?? firstTag(edition, 'd'),
            hasSeeds,
            plan: isReadingPlanEdition(edition)
          });
          retry = await loadSeedsForEdition(edition, {
            signal,
            onBatch: (batch) => {
              if (signal.aborted || event?.id !== edition.id || !reading) return;
              if (batch.some((e) => e.kind === KIND.PUBLICATION)) refreshToc();
              if (
                scopedPaintIndex &&
                !scopedAtEditionTop &&
                batch.some((e) => e.kind === KIND.SECTION) &&
                scopedPaintSetChanged(scopedPaintIndex)
              ) {
                scheduleScopedRepaint(edition, false);
              } else if (scopedAtEditionTop && scopedLevelExpanded) {
                applyCoverPaint(edition);
              }
            }
          });
          if (retry?.length) {
            refreshToc();
          } else {
            console.info('[alexandria:seeds] seed unreadable; falling back to relays', {
              title: firstTag(edition, 'title') ?? firstTag(edition, 'd')
            });
            await warmIndexTree(
              edition,
              (coord) => fetchByAddress(coord, { relaysOnly: true }),
              { signal, onIndex: refreshToc }
            );
          }
        }
        const loadedFromSeed = Boolean(seeded?.length) || Boolean(retry?.length);
        // Plan seed returns indexes only. Douay verses are in memory once that load
        // finishes — repaint an already-open day so it does not stay a heading list.
        if (
          loadedFromSeed &&
          isReadingPlanEdition(edition) &&
          scopedPaintIndex &&
          !scopedAtEditionTop &&
          event?.id === edition.id
        ) {
          // Force a pass even when set-equality is stale mid-jump (pending flag).
          if (jumpBusy) pendingScopedRepaint = true;
          else {
            await paintScopedIndex(edition, scopedPaintIndex, {
              network: false,
              preserveScroll: true
            });
          }
        }
        // Readable seed: stay on the cache. Relays only if the seed could not be read,
        // or this plan is not in the manifest at all.
        await afterTreeReady(!loadedFromSeed);
        if (!signal.aborted && !loadedFromSeed && isReadingPlanEdition(edition)) {
          const holes = missingPlanDayAddresses(edition);
          if (holes.length) {
            let filled = 0;
            await poolMap(holes, 3, async (coord) => {
              if (signal.aborted || event?.id !== edition.id) return;
              await fetchByAddress(coord);
              filled += 1;
              if (filled % 12 === 0) refreshToc();
            });
            if (!signal.aborted && event?.id === edition.id) refreshToc();
          }
        }
      })().catch(() => {
        if (event?.id === edition.id) sectionsLoading = false;
      });

      return true;
    } catch {
      if (event?.id === edition.id) sectionsLoading = false;
      return false;
    } finally {
      if (event?.id === edition.id) readingBusy = false;
    }
    })();
    scopedFillPromise = run.finally(() => {
      if (scopedFillEditionId === edition.id) {
        scopedFillPromise = null;
        scopedFillEditionId = '';
      }
    });
    return scopedFillPromise;
  }

  /** Load ToC + first heading immediately, then stream/walk sections into the pane. */
  async function fillReadingSections(edition: Event): Promise<boolean> {
    if (isIndexScopedEdition(edition)) return fillScopedReading(edition);
    readingBusy = true;
    sectionsLoading = true;
    scopedPaintIndex = null;
    cancelTree();
    treeAbort = new AbortController();
    const signal = treeAbort.signal;
    try {
      await ensureToc(edition);
      if (event?.id !== edition.id) return false;
      // Always paint the edition shell even if a concurrent abort fired during ensureToc —
      // otherwise read=1 can stick on "Publication is loading..." with an empty pane.
      adoptSections([edition], edition);
      readingBusy = false;

      // Edition intro sections appear in the ToC from a-tags, but Mercury /stream often
      // omits them — fetch immediately so they paint before nested index pages arrive.
      const rootLeaves = missingRootLeafAddresses(edition, [edition]);
      if (rootLeaves.length) {
        void poolMap(rootLeaves.slice(0, 24), 4, (coord) => fetchByAddress(coord)).then((hits) => {
          const found = hits.filter((e): e is Event => !!e);
          if (!found.length || event?.id !== edition.id || !reading) return;
          rememberEvents(found);
          scheduleAdopt(found, edition, true);
        });
      }

      if (signal.aborted) {
        // Route-effect re-entry aborted the first controller; start a fresh stream.
        treeAbort = new AbortController();
      }
      const streamSignal = treeAbort?.signal;
      if (!streamSignal) {
        sectionsLoading = false;
        return true;
      }

      // Do not await the full Mercury/relay pull — large pubs can stream for a long time.
      void loadSectionEvents(edition, streamSignal, (batch) => {
        if (streamSignal.aborted || event?.id !== edition.id || !reading) return;
        scheduleAdopt(batch, edition);
      }).then(() => {
        if (event?.id === edition.id) sectionsLoading = false;
        if (streamSignal.aborted || event?.id !== edition.id || !reading) return;
        scheduleAdopt([], edition, true);
        if (!sectionCorpus.length) {
          unreadable = true;
          reading = false;
          setReadQuery(false);
        }
      }).catch(() => {
        if (event?.id === edition.id) sectionsLoading = false;
      });
      return true;
    } catch {
      if (event?.id === edition.id) sectionsLoading = false;
      return false;
    } finally {
      if (event?.id === edition.id) readingBusy = false;
    }
  }

  let focusKey = '';
  /** Blocks applyUrlFocus from starting the same deep-link open over and over (effect loops). */
  let urlFocusInFlight = '';

  function urlFocusSignature(focus: ReturnType<typeof focusFromUrl>): string {
    return [
      focus.read ? '1' : '0',
      focus.section,
      focus.book,
      Number.isFinite(focus.chapter) ? String(focus.chapter) : '',
      focus.quote,
      Number.isFinite(focus.pos) ? String(focus.pos) : '',
      focus.verses ? `${focus.verses.start}-${focus.verses.end}` : ''
    ].join('\0');
  }

  /** Open reader for a quote with no section (edition-level highlight). */
  async function openQuoteReading(quote: string): Promise<void> {
    const key = `\0${quote}`;
    focusKey = key;
    const ok = await ensureReadingSections();
    if (!ok || focusKey !== key) return;
    queueMicrotask(() => {
      if (focusKey === key && quote) scrollToHighlightQuote(quote);
    });
  }

  async function openFocusedReading(sectionAddr: string, quote: string, resumePos?: number): Promise<void> {
    if (!event || unreadable || !canRead) return;
    if (jumpBusy) return;
    const key = `${sectionAddr}\0${quote}`;
    // Same target already open or opening — never stack another fill/paint (relay flood).
    if (
      reading &&
      !scopedAtEditionTop &&
      scopedPaintIndex &&
      (coordinatesOverlap(eventAddress(scopedPaintIndex), sectionAddr) ||
        scopedPaintIndex.id.toLowerCase() === sectionAddr.toLowerCase())
    ) {
      focusKey = key;
      return;
    }
    if (key === focusKey && readingBusy) return;
    focusKey = key;
    // Deep links (Reading now cover, shared ?read=1&section=) enter here — not startReading.
    enterReadingView();
    readingBusy = true;
    sectionsLoading = true;
    const focusAddr = sectionAddr;
    const focusQuote = quote;
    const edition = event;
    if (isIndexScopedEdition(edition)) {
      try {
        // Do not setReadQuery here — URL already has ?read=1&section= from the router;
        // rewriting querystring re-enters the URL-focus effect and doom-loops.
        if (!toc.length) toc = buildIndexScopedToc(edition);
        // Only bootstrap the cover/seed load when the pane is empty — never reset a live leaf.
        if (!sections.length) {
          await fillScopedReading(edition);
        }
        if (focusKey !== key || event !== edition || jumpBusy) return;
        let focused: Event | null = null;
        if (/^[0-9a-f]{64}$/i.test(focusAddr)) {
          focused = memoryGetEvent(focusAddr) ?? (await fetchById(focusAddr));
        } else {
          const parsed = parseAddress(focusAddr);
          if (parsed) {
            focused =
              memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) ??
              (await fetchByAddress(focusAddr));
          }
        }
        if (!focused) {
          await new Promise((r) => setTimeout(r, 200));
          if (focusKey !== key || event !== edition || jumpBusy) return;
          if (/^[0-9a-f]{64}$/i.test(focusAddr)) {
            focused = memoryGetEvent(focusAddr) ?? (await fetchById(focusAddr));
          } else {
            const parsed = parseAddress(focusAddr);
            if (parsed) {
              focused =
                memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) ??
                (await fetchByAddress(focusAddr));
            }
          }
        }
        if (focusKey !== key || event !== edition || jumpBusy) return;
        toc = buildIndexScopedToc(edition);
        const leaf = focused
          ? resolvePaintIndex(focused, edition, toc)
          : pickScopedOpenIndex(edition, toc, {
              pos: resumePos,
              sectionId: focusAddr,
              queueTotal: findQueueEntry($viewerReadingEntries, eventAddress(edition))?.total
            });
        if (leaf) {
          await paintScopedIndex(edition, leaf, {
            network: scopedPaintNeedsRelaySections(await editionHasLocalSeeds(edition))
          });
        }
        if (focusQuote) scrollToHighlightQuote(focusQuote);
      } finally {
        if (event?.id === edition.id) {
          // ToC jump owns busy if it preempted mid-open; otherwise always clear.
          if (!jumpBusy) {
            readingBusy = false;
            sectionsLoading = false;
          }
        }
      }
      return;
    }
    try {
      // Resolve the focused leaf in parallel so a cache hit paints ASAP.
      const focusedPromise = (async (): Promise<Event | null> => {
        if (/^[0-9a-f]{64}$/i.test(focusAddr)) {
          return memoryGetEvent(focusAddr) ?? (await fetchById(focusAddr));
        }
        const parsed = parseAddress(focusAddr);
        if (!parsed) return null;
        return (
          memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d) ??
          (await fetchByAddress(focusAddr))
        );
      })();

      // Shell first — never leave the reader blank while ToC/stream run.
      adoptSections([edition], edition);
      readingBusy = false;

      const focused = await focusedPromise;
      if (focusKey !== key || event !== edition) return;
      const focusedAddr = focused ? eventAddress(focused) : '';
      if (focused) {
        rememberEvents([focused]);
        paintPinId = focused.id;
        adoptSections([focused], edition);
        void enrichHighlightsFromSections([focused]);
        const earlyPos = indexInCorpus(
          focused.id,
          focusedAddr,
          Number.isFinite(resumePos) ? (resumePos as number) : NaN
        );
        if (earlyPos >= 0) focusPaintWindow(earlyPos, 'jump');
        scrollToSectionRetry(
          earlyPos >= 0 ? earlyPos : 0,
          focused.id,
          focusedAddr || undefined
        );
        if (focusQuote) scrollToHighlightQuote(focusQuote);
        // Pin only until the first paint settles — then allow the window to grow freely.
        window.setTimeout(() => {
          if (paintPinId === focused.id) paintPinId = '';
        }, 2500);
      } else if (Number.isFinite(resumePos) && (resumePos as number) >= 0) {
        paintPinId = '';
        focusPaintWindow(resumePos as number, 'jump');
      }

      // ToC after first paint — cache first, then Mercury /toc.
      if (!toc.length) {
        const cachedToc = await cacheGetCompletePublication(eventAddress(edition));
        if (cachedToc && focusKey === key && event === edition) {
          rememberEvents(cachedToc.events);
          toc = tocFromCachedEvents(edition, cachedToc.events);
          adoptSections(sectionCorpus, edition);
        }
      }
      if (!toc.length) {
        try {
          const rawToc = await mercuryPublicationToc(naddrFor(edition));
          if (focusKey !== key || event !== edition) return;
          toc = parseToc(rawToc, edition);
          adoptSections(sectionCorpus, edition);
        } catch {
          if (focusKey !== key || event !== edition) return;
          if (!toc.length) toc = parseToc(null, edition);
        }
      }

      const entry =
        toc.find((t) => t.address === focusAddr) ??
        toc.find((t) => focused && t.id === focused.id) ??
        toc.find((t) => focusedAddr && t.address === focusedAddr);

      // Full progressive fill from the start (not from resume pos) so earlier
      // chapters exist when scrolling up / opening the ToC.
      cancelTree();
      treeAbort = new AbortController();
      const signal = treeAbort.signal;
      void loadSectionEvents(edition, signal, (page) => {
        if (signal.aborted || focusKey !== key || event !== edition) return;
        scheduleAdopt(page, edition);
      }).then(() => {
        if (event?.id === edition.id) sectionsLoading = false;
        if (signal.aborted || focusKey !== key || event !== edition) return;
        scheduleAdopt([], edition, true);
        if (!sectionCorpus.some((e) => e.kind !== KIND.PUBLICATION) && !focused) {
          unreadable = true;
          reading = false;
          return;
        }
        const scrollId =
          focused?.id ??
          sectionCorpus.find((s) => s.id === focusAddr || eventAddress(s) === focusAddr)?.id;
        const pos =
          Number.isFinite(resumePos) && (resumePos as number) >= 0
            ? (resumePos as number)
            : (entry?.pos ?? indexInCorpus(scrollId, focusedAddr || focusAddr));
        if (scrollId) paintPinId = scrollId;
        if (pos >= 0) {
          focusPaintWindow(pos, 'expand');
          ensurePaintedThrough(pos, scrollId);
        }
        scrollToSectionRetry(
          pos >= 0 ? pos : 0,
          scrollId,
          focusedAddr || focusAddr
        );
        if (focusQuote) scrollToHighlightQuote(focusQuote);
        if (scrollId) {
          window.setTimeout(() => {
            if (paintPinId === scrollId) paintPinId = '';
          }, 2500);
        }
      }).catch(() => {
        if (event?.id === edition.id) sectionsLoading = false;
      });
    } finally {
      if (focusKey === key) readingBusy = false;
    }
  }


  async function openDouayPassageReading(): Promise<void> {
    if (!event || unreadable || !canRead) return;
    const focus = focusFromUrl();
    const book = douayBookBySlug(focus.book);
    if (!book || !Number.isFinite(focus.chapter)) return;
    const editionD = (firstTag(event, 'd') ?? '').trim();
    const kjv =
      editionD === KJV_EDITION_D || editionD.toLowerCase().startsWith('kjv-');
    if (kjv && bibleBookChapterCount(book, 'kjv') == null) return;
    const findChapter = kjv ? findKjvChapterIndex : findDouayChapterIndex;
    if (urlMatchesPainted(focus)) {
      if (focus.verses) scrollToMarkedVerse();
      return;
    }
    const verseKey = focus.verses ? `${focus.verses.start}-${focus.verses.end}` : '';
    const key = `douay:${book.slug}:${focus.chapter}\0${verseKey}`;
    if (key === focusKey && reading && (readingBusy || (scopedPaintIndex && !scopedAtEditionTop))) {
      if (focus.verses && scopedPaintIndex) scrollToMarkedVerse();
      return;
    }
    focusKey = key;
    enterReadingView();
    readingBusy = true;
    sectionsLoading = true;
    const edition = event;
    try {
      // Do not setReadQuery / rewrite URL here — that re-enters applyUrlFocus.
      if (!toc.length || (!sections.length && !scopedPaintIndex)) {
        await fillScopedReading(edition);
      } else if (!toc.length) {
        toc = buildIndexScopedToc(edition);
      }
      if (focusKey !== key || event !== edition) return;
      toc = buildIndexScopedToc(edition);
      let chapterEv = findChapter(book.code, focus.chapter);
      for (let i = 0; !chapterEv && i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        if (focusKey !== key || event !== edition) return;
        toc = buildIndexScopedToc(edition);
        chapterEv = findChapter(book.code, focus.chapter);
      }
      if (!chapterEv || focusKey !== key || event !== edition) return;
      await paintScopedIndex(edition, chapterEv, { network: false });
      if (focus.verses) {
        await tick();
        await tick();
        scrollToMarkedVerse();
      }
    } finally {
      if (event?.id === edition.id) {
        readingBusy = false;
        sectionsLoading = false;
      }
    }
  }

  function applyUrlFocus(): void {
    if (!event || loading) return;
    // ToC jump owns the pane until it finishes — bare ?read=1 must not reset to cover mid-jump
    // (that aborted paintScopedIndex and left jumpBusy stuck on “Opening…”).
    if (jumpBusy) return;
    const focus = focusFromUrl();
    const sig = urlFocusSignature(focus);
    // Landing comment / rating deep links stay on the info page, not the reader.
    if (focus.comment || focus.rating) {
      if (reading) reading = false;
      urlFocusInFlight = '';
      return;
    }
    // Prefer ?section= over book/chapter when both are present (inbound deep links).
    if (focus.section) {
      if (urlMatchesPainted(focus)) {
        urlFocusInFlight = '';
        if (focus.verses) scrollToMarkedVerse();
        return;
      }
      if (sig === urlFocusInFlight || readingBusy) return;
      if (textUnavailable || unreadable || !canRead) return;
      urlFocusInFlight = sig;
      void openFocusedReading(focus.section, focus.quote, focus.pos)
        .then(() => {
          if (focusFromUrl().verses) scrollToMarkedVerse();
        })
        .finally(() => {
          if (urlFocusInFlight === sig) urlFocusInFlight = '';
        });
      return;
    }
    if (focus.book && Number.isFinite(focus.chapter)) {
      if (urlMatchesPainted(focus)) {
        urlFocusInFlight = '';
        if (focus.verses) scrollToMarkedVerse();
        return;
      }
      if (sig === urlFocusInFlight || readingBusy) return;
      if (textUnavailable || unreadable || !canRead) return;
      urlFocusInFlight = sig;
      void openDouayPassageReading().finally(() => {
        if (urlFocusInFlight === sig) urlFocusInFlight = '';
      });
      return;
    }
    if (focus.quote) {
      const key = `\0${focus.quote}`;
      if (key === focusKey && reading) return;
      if (sig === urlFocusInFlight || readingBusy) return;
      if (textUnavailable || unreadable || !canRead) return;
      urlFocusInFlight = sig;
      void openQuoteReading(focus.quote).finally(() => {
        if (urlFocusInFlight === sig) urlFocusInFlight = '';
      });
      return;
    }
    if (focus.read) {
      // Recover if a prior fill was aborted (route effect cleanup) leaving reading stuck empty.
      // Bare ?read=1 (no section/book) on Douay/plans always means the edition cover.
      if (canRead && !unreadable && !textUnavailable) {
        const bareRead =
          isIndexScopedEdition(event) &&
          !focus.section &&
          !focus.book &&
          !Number.isFinite(focus.pos);
        if (bareRead) {
          // Already showing a nested index from a ToC click — do not clobber it.
          if (scopedPaintIndex && !scopedAtEditionTop) {
            urlFocusInFlight = '';
            return;
          }
          if (scopedAtEditionTop && readingShellOnly) {
            urlFocusInFlight = '';
            return;
          }
          if (sig === urlFocusInFlight || readingBusy) return;
          urlFocusInFlight = sig;
          void startReading({ fromUrl: true }).finally(() => {
            if (urlFocusInFlight === sig) urlFocusInFlight = '';
          });
          return;
        }
        if (!reading || (!sections.length && !readingBusy)) {
          if (sig === urlFocusInFlight || readingBusy) return;
          urlFocusInFlight = sig;
          void startReading({ fromUrl: true }).finally(() => {
            if (urlFocusInFlight === sig) urlFocusInFlight = '';
          });
        }
      }
      return;
    }
    // Plain info URL (title links from landing) — metadata view, forced to top.
    urlFocusInFlight = '';
    if (reading) reading = false;
    focusKey = '';
    commentFocusApplied = '';
    queueMicrotask(() => appScrollTo({ top: 0, left: 0, behavior: 'auto' }));
  }

  let commentFocusApplied = $state('');

  $effect(() => {
    void $deletionRevision;
    if (event && isEventDeleted(event)) {
      event = null;
      error = true;
      loading = false;
    }
  });

  $effect(() => {
    if (!event || loading || reading) return;
    void $querystring;
    void comments;
    const id = focusFromUrl().comment;
    if (!id || id === commentFocusApplied) return;
    let attempts = 40;
    let timer = 0;
    const tryScroll = () => {
      if (reading) return;
      const el = document.getElementById(`comment-${id}`);
      if (el) {
        const top = Math.max(0, appOffsetTop(el) - Math.round(appClientHeight() / 3));
        appScrollTo({ top, left: 0, behavior: 'smooth' });
        commentFocusApplied = id;
        return;
      }
      if (attempts-- <= 0) return;
      timer = window.setTimeout(tryScroll, 100);
    };
    const tick = window.setTimeout(() => requestAnimationFrame(tryScroll), 50);
    return () => {
      clearTimeout(tick);
      clearTimeout(timer);
    };
  });

  function decodeParam(raw: string): string {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function paintEdition(target: Event): void {
    if (isEventDeleted(target)) {
      event = null;
      error = true;
      loading = false;
      return;
    }
    rememberEvents([target]);
    event = target;
    superindexPaths = [];
    error = false;
    unreadable = false;
    textUnavailable = !hasPublicationSection(target);
    loading = false;
    // Do not cancelTree here — Read may already be streaming for ?read=1.
    cancelPrefetch();
    // Catalog stubs (no section a/e tags) are library cards only — no tree to fetch.
    // Readable editions: social first, then Mercury tree in the background (no a-tag walk).
    void afterSocialPrefetchTree(target);
  }

  /**
   * Kind-30041 (and nested indexes mistaken for editions) are not cover pages —
   * open the containing edition in the reader focused on this address.
   */
  async function redirectSectionToReader(section: Event): Promise<boolean> {
    const edition = await fetchContainingPublication(eventAddress(section));
    if (!edition) return false;
    rememberEvents([edition, section]);
    // Keep inbound ?quote= from full-text search / deep links across the promote.
    const quote = (new URLSearchParams($querystring ?? '').get('quote') ?? '').trim();
    replace(withReaderQuote(readerShareLocation(edition, section), quote));
    return true;
  }

  $effect(() => {
    const edition = event;
    if (!edition || edition.kind !== KIND.PUBLICATION) {
      superindexPaths = [];
      return;
    }
    const addr = reading ? readerFocusAddr : eventAddress(edition);
    if (!addr) {
      superindexPaths = [];
      return;
    }
    let cancelled = false;
    superindexPaths = [];
    void fetchSuperindexPaths(addr).then((paths) => {
      if (cancelled || event?.id !== edition.id) return;
      rememberEvents(paths.flat());
      superindexPaths = paths;
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    // Prefer router params; fall back to the hash so a stale/empty params object
    // never skips the memory paint and flashes "Publication is loading...".
    const hashPath =
      typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '').split('?')[0] : '';
    const hashDnpub = hashPath.match(/^\/publication\/d\/([^/]+)\/p\/([^/]+)\/?$/);
    const hashDonly = hashPath.match(/^\/publication\/d\/([^/]+)\/?$/);
    const hashPointer = hashPath.match(
      /^\/publication\/(?:(?:naddr|nevent|note)\/)?((?:naddr|nevent|note)1[02-9ac-hj-np-z]+)\/?$/i
    );

    const dTag = decodeParam(params.d || (hashDnpub?.[1] ?? hashDonly?.[1] ?? ''));
    const npubParam = (params.npub || hashDnpub?.[2] || '').split('?')[0];
    const pointerRaw = params.naddr || hashPointer?.[1] || '';
    const pointer = pointerRaw && !dTag ? pointerRaw : '';
    const routeKey = pointer || (dTag && npubParam ? `${dTag}|${npubParam}` : dTag || '');
    let cancelled = false;

    const sameRoute = Boolean(routeKey && routeKey === paintedRouteKey);
    if (!sameRoute) {
      paintedRouteKey = routeKey;
      editions = [];
      reading = false;
      tocOpen = false;
      sections = [];
      sectionCorpus = [];
      sectionReadPos = new Map();
      corpusCount = 0;
      toc = [];
      paintOrigin = 0;
      paintEnd = 35;
      paintPinId = '';
      scopedPaintIndex = null;
      scopedLevelExpanded = false;
      expandLevelBusy = false;
      focusKey = '';
      commentFocusApplied = '';
      replyOpenId = null;
      sectionsLoading = false;
      jumpGen++;
      jumpBusy = false;
      jumpLabel = '';
      pendingScopedRepaint = false;
      readingBusy = false;
      socialGen++;
      socialLoading = false;
      sectionCommentsLoading = {};
      ratings = [];
      comments = [];
      workQuotes = [];
      workOther = [];
      workZaps = [];
      workBoosts = [];
      workBookmarks = [];
      workPins = [];
      workBookmarkSets = [];
      workCurations = [];
      workLabels = [];
      workAppHandlers = [];
      highlights = [];
      sectionResponses = {};
      editionLabels = [];
      editionBookmarks = [];
      editionDirectories = [];
      editionReads = [];
      editionReadingQueues = [];
      heroProbeGen++;
      brokenHeroUrls = new Set();
      confirmedHeroUrls = new Set();
      cancelTree();
      cancelPrefetch();
      error = false;
      unreadable = false;
    }

    // Hash navigations keep the previous page's scroll — reset unless a deep-link will re-scroll.
    const q = new URLSearchParams(
      typeof window !== 'undefined' ? (window.location.hash.split('?')[1] ?? '') : ''
    );
    const deep =
      q.has('comment') || q.has('rating') || q.has('section') || q.has('quote') || q.has('book') || q.has('chapter') || q.get('read') === '1';
    if (!deep && !sameRoute) {
      queueMicrotask(() => appScrollTo({ top: 0, left: 0, behavior: 'auto' }));
    }

    const pubkey = npubParam ? hexFromNpubParam(npubParam) : '';
    // Keep the URL d as-is for relay `#d` REQs — normalizeDTag lowercases Æ→æ and
    // exact-match relays miss the stored tag (e.g. Aesop's Fables).
    const addressD = dTag;
    const pending = sameRoute ? null : takePendingNavEvent();
    const fromPending =
      pending && pubkey && dTag && eventMatchesPublicationRoute(pending, KIND.PUBLICATION, pubkey, dTag)
        ? pending
        : pending && !dTag && pending.kind === KIND.PUBLICATION
          ? pending
          : null;
    const warm =
      fromPending ??
      (dTag && pubkey ? memoryFindByAddress(KIND.PUBLICATION, pubkey, addressD) : null);

    if (warm && !isEventDeleted(warm)) {
      // Already had this event on a shelf/search card — show header before any I/O.
      if (!sameRoute) paintEdition(warm);
    } else if (!sameRoute) {
      event = null;
      textUnavailable = false;
      loading = true;
    }

    if (sameRoute) {
      // Effect re-fired for the same edition — keep header/social/tree; skip I/O restart.
      return () => {
        cancelled = true;
      };
    }

    void (async () => {
      try {
        if (pointer) {
          const decoded = decodePublicationPointer(pointer);
          if (!decoded) {
            error = true;
            return;
          }
          let fetched: Event | null = null;
          if (decoded.id) {
            fetched = memoryGetEvent(decoded.id) ?? (await fetchById(decoded.id));
          } else if (decoded.pubkey && decoded.d != null) {
            const fromMem = memoryFindByAddress(
              decoded.kind ?? KIND.PUBLICATION,
              decoded.pubkey,
              decoded.d
            );
            if (fromMem) {
              fetched = fromMem;
            } else {
              const filter = {
                kinds: [decoded.kind ?? KIND.PUBLICATION],
                authors: [decoded.pubkey],
                '#d': [decoded.d],
                limit: 1
              };
              fetched = await Promise.all([
                mercuryFilter(filter),
                relayPool.query(documentStack(), [filter], 8000, 4, undefined, {
                  priority: true,
                  includeCooling: true
                })
              ]).then(([m, w]) => m[0] ?? w[0] ?? null);
            }
          }
          if (cancelled) return;
          if (fetched?.kind === KIND.SECTION) {
            if (!(await redirectSectionToReader(fetched))) error = true;
            return;
          }
          if (!fetched || fetched.kind !== KIND.PUBLICATION) {
            error = true;
            return;
          }
          try {
            await refreshDeletionsFor([fetched]);
          } catch {
            /* deletions optional */
          }
          if (cancelled) return;
          if (isEventDeleted(fetched)) {
            error = true;
            return;
          }
          replace(publicationPath(fetched));
          paintEdition(fetched);
          return;
        }

        if (dTag && !npubParam) {
          const byD = await searchByDTag(dTag);
          const found = byD.filter((e) => e.kind === KIND.PUBLICATION);
          const top = found.filter((e) => isTopLevel30040(e, found));
          if (cancelled) return;
          if (!top.length) {
            // d-only may match a lone section — promote to its edition reader.
            const sectionHit = byD.find((e) => e.kind === KIND.SECTION);
            if (sectionHit && (await redirectSectionToReader(sectionHit))) return;
            error = true;
            return;
          }
          rememberEvents(top);
          editions = filterDeletedEvents(top);
          return;
        }

        if (dTag && npubParam) {
          // Cover/search/landing already showed this event — paint from memory/cache only.
          // Do not REQ the same 30040 from relays just to render the header.
          const opened = warm ?? memoryFindByAddress(KIND.PUBLICATION, pubkey, addressD);
          if (opened) {
            try {
              await refreshDeletionsFor([opened]);
            } catch {
              /* deletions optional */
            }
            if (cancelled) return;
            if (isEventDeleted(opened)) {
              error = true;
              event = null;
              return;
            }
            if (!event) paintEdition(opened);
            return;
          }
          const cached = await cacheFindByAddress(KIND.PUBLICATION, pubkey, addressD);
          if (cancelled) return;
          if (cached) {
            try {
              await refreshDeletionsFor([cached]);
            } catch {
              /* deletions optional */
            }
            if (cancelled) return;
            paintEdition(cached);
            return;
          }
          const fetched = await fetchPublication(addressD, pubkey);
          if (cancelled) return;
          if (fetched) {
            try {
              await refreshDeletionsFor([fetched]);
            } catch {
              /* deletions optional */
            }
            if (cancelled) return;
            paintEdition(fetched);
            return;
          }
          // Inbound links sometimes use a section d-tag as if it were an edition.
          const section =
            memoryFindByAddress(KIND.SECTION, pubkey, addressD) ??
            (await cacheFindByAddress(KIND.SECTION, pubkey, addressD)) ??
            (await fetchByAddress(`${KIND.SECTION}:${pubkey}:${addressD}`));
          if (cancelled) return;
          if (section?.kind === KIND.SECTION && (await redirectSectionToReader(section))) return;
          error = true;
        }
      } catch {
        if (!cancelled) error = true;
      } finally {
        if (!cancelled) loading = false;
      }
    })();

    return () => {
      cancelled = true;
      // Do not cancelTree here — this effect re-fires when paintedRouteKey / params
      // settle for the same edition and would abort fillReadingSections mid-flight.
    };
  });

  onDestroy(() => {
    cancelTree();
    cancelPrefetch();
    void flushReadingProgress();
  });

  $effect(() => {
    // Re-apply deep links when the hash query changes (inbound only — we do not rewrite URL).
    if (!event || loading) return;
    void $querystring;
    const evId = event.id;
    queueMicrotask(() => {
      if (!event || event.id !== evId || loading) return;
      applyUrlFocus();
    });
  });

  async function startReading(opts?: {
    fromUrl?: boolean;
    pos?: number;
    sectionId?: string;
  }): Promise<void> {
    if (!event || unreadable || !canRead) return;
    if (jumpBusy) return;
    const focusEarly = focusFromUrl();
    // Bare ?read=1 on a bible/plan means the edition cover — reset even if a leaf is open.
    const wantScopedCover =
      opts?.fromUrl === true &&
      isIndexScopedEdition(event) &&
      focusEarly.read &&
      !focusEarly.section &&
      !focusEarly.book &&
      !Number.isFinite(focusEarly.pos) &&
      opts?.sectionId == null &&
      opts?.pos == null;
    // URL sync can re-enter; ignore if we are already reading with content on screen.
    if (reading && opts?.fromUrl && sections.length && !wantScopedCover) return;
    // Nested index already painted (ToC jump) — bare URL must not wipe it.
    if (wantScopedCover && scopedPaintIndex && !scopedAtEditionTop) return;
    if (reading && opts?.fromUrl && wantScopedCover && scopedAtEditionTop && readingShellOnly) {
      return;
    }
    enterReadingView();
    if (!opts?.fromUrl) setReadQuery(true);
    if (isIndexScopedEdition(event)) {
      const focus = focusFromUrl();
      const wantLeaf =
        !wantScopedCover &&
        (opts?.sectionId != null ||
          opts?.pos != null ||
          (!!focus.section && focus.read) ||
          (Number.isFinite(focus.pos) && focus.read));
      if (wantScopedCover) {
        await fillReadingSections(event);
        if (event && !isLeafScopedEdition(event)) paintScopedEditionTop(event);
        appScrollTo({ top: 0, left: 0, behavior: 'auto' });
        return;
      }
      if (!sections.length || readingShellOnly || !scopedPaintIndex) {
        await fillReadingSections(event);
      }
      if (wantLeaf) {
        toc = buildIndexScopedToc(event);
        const open = pickScopedOpenIndex(event, toc, {
          pos: opts?.pos ?? (Number.isFinite(focus.pos) ? focus.pos : undefined),
          sectionId: opts?.sectionId ?? (focus.section || undefined),
          queueTotal: findQueueEntry($viewerReadingEntries, eventAddress(event))?.total
        });
        if (open) {
          await paintScopedIndex(event, open, {
            network: scopedPaintNeedsRelaySections(await editionHasLocalSeeds(event))
          });
        }
      }
      appScrollTo({ top: 0, left: 0, behavior: 'auto' });
      return;
    }
    if (!sections.length) {
      await fillReadingSections(event);
    } else if (!sections.some((e) => e.kind !== KIND.PUBLICATION)) {
      // Prefetch / first paint may have left indexes-only; fill leaf bodies in the background.
      const edition = event;
      cancelTree();
      treeAbort = new AbortController();
      const signal = treeAbort.signal;
      readingBusy = false;
      void loadSectionEvents(edition, signal, (batch) => {
        if (signal.aborted || event?.id !== edition.id || !reading) return;
        scheduleAdopt(batch, edition);
      }).then(() => {
        if (signal.aborted || event?.id !== edition.id || !reading) return;
        scheduleAdopt([], edition, true);
      });
    }
    const resume = loadResume(eventAddress(event));
    const focus = focusFromUrl();
    const pos =
      opts?.pos !== undefined
        ? opts.pos
        : Number.isFinite(focus.pos)
          ? focus.pos
          : resume?.pos;
    const sectionId =
      opts?.sectionId !== undefined
        ? opts.sectionId
        : focus.section || resume?.sectionId;
    if (sectionId) paintPinId = sectionId;
    if (pos != null && Number.isFinite(pos) && pos >= 0) {
      ensurePaintedThrough(pos, sectionId);
      scrollToSectionRetry(pos, sectionId);
    } else if (sectionId) {
      const idx = indexInCorpus(sectionId);
      if (idx >= 0) ensurePaintedThrough(idx, sectionId);
      scrollToSectionRetry(0, sectionId);
    }
  }

  /** Same target as landing Reading now → Continue (tracked pos/section, else local resume). */
  async function continueReading(): Promise<void> {
    if (!event || !continueTarget) return;
    const { pos, sectionId, tracked } = continueTarget;
    if (tracked) void promoteReadingToFront(eventAddress(event));
    const q = new URLSearchParams($querystring ?? '');
    q.set('read', '1');
    if (sectionId) q.set('section', sectionId);
    else q.delete('section');
    if (Number.isFinite(pos) && pos >= 0) q.set('pos', String(Math.floor(pos)));
    else q.delete('pos');
    // Drop info-page deep links so applyUrlFocus opens the reader, not comments/ratings.
    q.delete('quote');
    q.delete('comment');
    q.delete('rating');
    const qs = q.toString();
    replace(qs ? `${hashPathOnly()}?${qs}` : hashPathOnly());
  }

  let scrollGen = 0;

  /** Retry until the target section is painted (stream may still be filling). */
  function scrollToSectionRetry(pos: number, sectionId?: string, address?: string, attempts = 50): void {
    const gen = scrollGen;
    scrollToSection(pos, sectionId, address);
    const found =
      (sectionId &&
        document.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(sectionId)}"]`)) ||
      (address &&
        document.querySelector<HTMLElement>(`[data-section-addr="${CSS.escape(address)}"]`)) ||
      document.querySelector<HTMLElement>(`[data-read-pos="${CSS.escape(String(pos))}"]`);
    if (found || attempts <= 0) return;
    window.setTimeout(() => {
      if (gen !== scrollGen) return;
      scrollToSectionRetry(pos, sectionId, address, attempts - 1);
    }, 120);
  }

  /** Leave the reader and restore the edition info page (ratings, comments, details). */
  function stopReading(): void {
    if (!reading) return;
    void flushReadingProgress();
    scrollGen += 1;
    focusKey = '';
    reading = false;
    tocOpen = false;
    jumpBusy = false;
    pendingScopedRepaint = false;
    sectionsLoading = false;
    cancelTree();
    setReadQuery(false);
    queueMicrotask(() => appScrollTo({ top: 0, left: 0, behavior: 'auto' }));
  }

  function scrollToSection(pos: number, sectionId?: string, address?: string): void {
    const idx = indexInCorpus(sectionId, address, pos);
    if (idx >= 0) ensurePaintedThrough(idx, sectionId);

    // Paint updates state synchronously, but the nodes mount on the next flush.
    void tick().then(() => {
      const readPos = indexInCorpus(sectionId, address, pos);
      const posKey = String(readPos >= 0 ? readPos : pos);
      requestAnimationFrame(() => {
        const article =
          (sectionId
            ? document.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(sectionId)}"]`)
            : null) ??
          (address
            ? document.querySelector<HTMLElement>(`[data-section-addr="${CSS.escape(address)}"]`)
            : null) ??
          document.querySelector<HTMLElement>(`[data-read-pos="${CSS.escape(posKey)}"]`);

        const el =
          article?.querySelector<HTMLElement>('.section-hero') ??
          article ??
          (sectionId ? document.getElementById(`section-${sectionId}`) : null) ??
          (address
            ? document.querySelector<HTMLElement>(
                `[data-section-addr="${CSS.escape(address)}"] .section-heading`
              )
            : null) ??
          document.querySelector<HTMLElement>(
            `[data-read-pos="${CSS.escape(posKey)}"] .section-heading`
          );

        if (!el) return;
        /* Header sits outside the scroll panel — only a small inset is needed. */
        const top = appOffsetTop(el) - 16;
        appScrollTo({ top: Math.max(0, top), behavior: 'auto' });
      });
    });
  }

  function findLoadedSection(entry: TocEntry): Event | undefined {
    const pool = sectionCorpus.length ? sectionCorpus : sections;
    const matches = pool.filter(
      (s) =>
        (entry.id && s.id === entry.id) ||
        (entry.address != null && entry.address !== '' && eventAddress(s) === entry.address)
    );
    return matches.find((s) => !isPlaceholderIndex(s)) ?? matches[0];
  }

  function tocEntryLoaded(entry: TocEntry): boolean {
    const hit = findLoadedSection(entry);
    // Placeholders and title-only shells occupy the corpus but are not ready to read.
    return Boolean(hit && isReaderSectionReady(hit));
  }

  /** Leaf sections stay disabled until in the pane (real or placeholder); nested 30040s stay jumpable. */
  function tocEntryDisabled(entry: TocEntry): boolean {
    if (jumpBusy) return true;
    if (entry.index) return false;
    return !tocEntryLoaded(entry);
  }

  function toggleTocBranch(key: string): void {
    const entry = readerToc.find((e) => tocEntryKey(e) === key);
    const defaultOpen = (entry?.depth ?? 0) === 0;
    const currently = key in tocExpanded ? !!tocExpanded[key] : defaultOpen;
    tocExpanded = { ...tocExpanded, [key]: !currently };
  }

  async function resolveTocSection(entry: TocEntry): Promise<Event | null> {
    if (entry.event && !isPlaceholderIndex(entry.event)) return entry.event;
    const loaded = findLoadedSection(entry);
    if (loaded && !isPlaceholderIndex(loaded)) return loaded;
    if (entry.address) {
      const parsed = parseAddress(entry.address);
      if (parsed) {
        const mem = memoryFindByAddress(parsed.kind, parsed.pubkey, parsed.d);
        if (mem && !isPlaceholderIndex(mem)) return mem;
        // Prefer local cache before relays — pool congestion left “Opening…” stuck on plan days.
        const local = await fetchByAddress(entry.address, { localOnly: true });
        if (local && !isPlaceholderIndex(local)) return local;
        // Plan seeds can omit early days — fetch the real index before stubbing.
        const hit = await fetchByAddress(entry.address);
        if (hit) return hit;
        if (event && isIndexScopedEdition(event)) {
          return placeholderIndexEvent(entry);
        }
      }
    }
    if (entry.id) {
      const byId = memoryGetEvent(entry.id);
      if (byId) return byId;
      const fetched = await fetchById(entry.id);
      if (fetched) return fetched;
      if (event && isIndexScopedEdition(event)) {
        return placeholderIndexEvent(entry);
      }
    }
    // Keep an existing placeholder, or synthesize one for true ghost Mercury rows.
    if (loaded) return loaded;
    return placeholderSectionEvent(entry) ?? (entry.index ? placeholderIndexEvent(entry) : null);
  }

  $effect(() => {
    const root = readingPane;
    const q = pageFilter;
    if (!reading || !root) return;
    return pageFind.observe(root, q);
  });

  $effect(() => {
    if (!tocOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') tocOpen = false;
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || !(t instanceof Element)) return;
      if (t.closest('.toc, .toc-fab')) return;
      tocOpen = false;
    };
    window.addEventListener('keydown', onKey);
    // Capture so the close wins before other UI handles the same tap.
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  });

  function highlightContextFromSelection(sel: Selection | null, quote: string): string | undefined {
    try {
      const node = sel?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      const block = el?.closest('p, li, blockquote, pre, div.paragraph, article');
      const full = block?.textContent?.trim();
      if (full && full !== quote && full.includes(quote)) return full.slice(0, 500);
    } catch {
      /* ignore */
    }
    return undefined;
  }

  function sectionFromReadingSelection(sel: Selection | null): Event | null {
    if (!sel || !readingPane) return null;
    const node = sel.anchorNode;
    if (!node || !readingPane.contains(node)) return null;
    const el = node instanceof Element ? node : node.parentElement;
    const id = el?.closest('[data-section-id]')?.getAttribute('data-section-id')?.trim();
    if (!id) return null;
    return sectionCorpus.find((s) => s.id === id) ?? sections.find((s) => s.id === id) ?? null;
  }

  function syncReaderHighlightDraft(): void {
    const sel = window.getSelection();
    const quote = sel?.toString().trim() ?? '';
    // Sticky while tray chrome is pressed or a follow-up UI is open — selection
    // often clears on pointerdown before the action click lands.
    const holdDraft = keepHighlightDraft || inkOpen || notePromptOpen || replyComposeOpen;
    if (!quote || !sel) {
      if (!holdDraft) readerHighlightDraft = null;
      return;
    }
    const section = sectionFromReadingSelection(sel);
    if (!section || isPlaceholderSection(section)) {
      if (!holdDraft) readerHighlightDraft = null;
      return;
    }
    keepHighlightDraft = false;
    readerHighlightDraft = {
      section,
      quote,
      context: highlightContextFromSelection(sel, quote)
    };
  }

  $effect(() => {
    if (!reading) {
      readerHighlightDraft = null;
      keepHighlightDraft = false;
      return;
    }
    const onSel = () => syncReaderHighlightDraft();
    const onPointer = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      // Opening / using ToC chrome or the selection tray must not drop a captured quote.
      if (t.closest('.toc, .toc-fab, .sel-tray, .reader-sel-host, .reader-mini-dialog, .draw-overlay')) {
        keepHighlightDraft = true;
      }
    };
    document.addEventListener('selectionchange', onSel);
    document.addEventListener('pointerdown', onPointer, true);
    return () => {
      document.removeEventListener('selectionchange', onSel);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  });

  function cyclePageFind(): void {
    if (readingPane) pageFind.next(readingPane);
  }

  /** Sticky ToC control: jump to the edition root / reading-pane top. */
  async function goToReadingTop(): Promise<void> {
    const root = readerToc.find((e) => e.root) ?? readerToc[0];
    if (root) {
      await jumpTo(root);
      return;
    }
    tocOpen = false;
    if (!event || !canRead) return;
    ensurePaintedThrough(0);
    scrollToSectionRetry(0, event.id, eventAddress(event));
    appScrollTo({ top: 0, left: 0, behavior: 'smooth' });
  }

  function jumpReaderParent(parent: Event): void {
    const addr = eventAddress(parent).toLowerCase();
    const entry = readerToc.find(
      (item) => (item.address ?? '').toLowerCase() === addr || item.id === parent.id
    );
    if (entry) {
      void jumpTo(entry);
      return;
    }
    replace(`${publicationPath(parent)}?read=1`);
  }

  async function jumpTo(entry: TocEntry): Promise<void> {
    tocOpen = false;
    if (!event || unreadable || !canRead) return;

    if (isIndexScopedEdition(event)) {
      const edition = event;
      const rootAddr = eventAddress(edition).toLowerCase();
      const isRoot =
        !!entry.root ||
        entry.id?.toLowerCase() === edition.id.toLowerCase() ||
        (entry.address ?? '').toLowerCase() === rootAddr;
      if (isRoot) {
        if (isLeafScopedEdition(edition)) {
          await paintScopedIndex(edition, edition, {
            network: scopedPaintNeedsRelaySections(await editionHasLocalSeeds(edition))
          });
          syncScopedReaderQuery(edition);
        } else {
          paintScopedEditionTop(edition);
          syncScopedReaderQuery(null);
        }
        appScrollTo({ top: 0, left: 0, behavior: 'smooth' });
        return;
      }
      const key = `toc:${entry.address ?? entry.id ?? entry.pos}`;
      const gen = ++jumpGen;
      focusKey = key;
      jumpLabel = entry.title;
      jumpBusy = true;
      readingBusy = true;
      try {
        if (!reading) {
          reading = true;
          setReadQuery(true);
        }
        // Hold jumpBusy so bare ?read=1 applyUrlFocus cannot startReading(cover) mid-jump.
        // Bootstrap cover/seeds when the pane is empty (same as openFocusedReading).
        if (!sections.length) {
          await fillScopedReading(edition);
          if (gen !== jumpGen || event !== edition) return;
        }
        const focused = await resolveTocSection(entry);
        if (gen !== jumpGen || event !== edition || !focused) return;
        rememberEvents([focused]);
        toc = buildIndexScopedToc(edition);
        const leaf = resolvePaintIndex(focused, edition, toc);
        if (!leaf || gen !== jumpGen || event !== edition) return;
        await paintScopedIndex(edition, leaf, {
          network: scopedPaintNeedsRelaySections(await editionHasLocalSeeds(edition))
        });
        if (gen !== jumpGen || event !== edition) return;
        const prog = scopedProgressForIndex(edition, toc, leaf);
        syncScopedReaderQuery(leaf, prog?.pos);
        appScrollTo({ top: 0, left: 0, behavior: 'smooth' });
      } finally {
        endJump(gen);
      }
      return;
    }

    const existing = findLoadedSection(entry);
    if (existing && !isPlaceholderSection(existing)) {
      scrollToSection(entry.pos, existing.id, eventAddress(existing));
      saveResume(eventAddress(event), { pos: entry.pos, sectionId: existing.id });
      return;
    }

    const edition = event;
    const key = `toc:${entry.address ?? entry.id ?? entry.pos}`;
    const gen = ++jumpGen;
    focusKey = key;
    jumpLabel = entry.title;
    jumpBusy = true;
    readingBusy = true;
    try {
      const focused = await resolveTocSection(entry);
      if (gen !== jumpGen || event !== edition) return;

      if (focused) {
        if (!isPlaceholderSection(focused)) rememberEvents([focused]);
        adoptSections(mergeSections(sections, [focused]), edition);
        void enrichHighlightsFromSections([focused]);
        jumpBusy = false;
        readingBusy = false;
        flushPendingScopedRepaint();
        queueMicrotask(() => {
          if (gen !== jumpGen) return;
          scrollToSection(entry.pos, focused.id, eventAddress(focused));
        });
        saveResume(eventAddress(edition), { pos: entry.pos, sectionId: focused.id });
      }

      let streamed: Event[] = [];
      const naddr = naddrFor(edition);
      const cachedTree = await cacheGetCompletePublication(eventAddress(edition));
      // Only trust Cache Storage when the nested a/e tree is closed — a sticky
      // false-complete from a truncated stream would skip refill forever.
      if (cachedTree && publicationStreamTreeClosed(cachedTree.events)) {
        rememberEvents(cachedTree.events);
        streamed = cachedTree.events;
      } else if (cachedTree) {
        rememberEvents(cachedTree.events);
        void cachePutPublicationStream(eventAddress(edition), cachedTree.events, {
          complete: false
        });
      }
      const skipMercury =
        streamed.length > 0 ||
        isMercuryUnavailable() ||
        isMercuryPublicationMissing(naddr);
      try {
        if (!skipMercury) {
          if (Number.isFinite(entry.pos)) {
            streamed = await mercuryPublicationStream(naddr, entry.pos);
          }
          if (!streamed.length) {
            streamed = await mercuryPublicationStream(naddr);
          }
        }
      } catch {
        streamed = [];
      }
      if (gen !== jumpGen || event !== edition) return;
      if (!streamed.some((e) => e.kind !== KIND.PUBLICATION)) {
        streamed = mergeSections(
          streamed,
          await fallbackSections(edition, {
            relaysOnly: skipMercury || isMercuryPublicationMissing(naddr),
            onHit: (hit) => {
              if (gen !== jumpGen || event !== edition) return;
              adoptSections(mergeSections(sections, [hit]), edition);
            }
          })
        );
      }
      if (gen !== jumpGen || event !== edition) return;

      if (streamed.length || focused) {
        adoptSections(mergeSections(sections, streamed), edition);
        void enrichHighlightsFromSections(sections);
        queueMicrotask(() => {
          if (gen !== jumpGen) return;
          const scrollId = focused?.id ?? findLoadedSection(entry)?.id;
          scrollToSection(entry.pos, scrollId, entry.address);
        });
      } else if (!sections.length) {
        unreadable = true;
        reading = false;
      }
    } finally {
      endJump(gen);
    }
  }

  function downloadSectionSource(section: Event): void {
    try {
      downloadEventSourceFile(section);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : String(e), false);
    }
  }

  async function loadSectionComments(section: Event): Promise<void> {
    const a = eventAddress(section);
    if (sectionResponses[a] || sectionComments[a]) return;
    sectionCommentsLoading = { ...sectionCommentsLoading, [a]: true };
    try {
      const hit = await fetchWorkResponses(section, 40, (cached) => {
        sectionResponses = { ...sectionResponses, [a]: cached };
        sectionComments = { ...sectionComments, [a]: cached.thread };
        sectionCommentsLoading = { ...sectionCommentsLoading, [a]: false };
      });
      sectionResponses = { ...sectionResponses, [a]: hit };
      sectionComments = { ...sectionComments, [a]: hit.thread };
    } finally {
      sectionCommentsLoading = { ...sectionCommentsLoading, [a]: false };
    }
  }

  /** Warm section threads so ink thumbnails can paint next to source quotes. */
  $effect(() => {
    if (!reading) return;
    const secs = paintedSections.slice(0, 12);
    for (const section of secs) {
      if (event && section.id === event.id) continue;
      const a = eventAddress(section);
      if (sectionResponses[a] || sectionComments[a] || sectionCommentsLoading[a]) continue;
      void loadSectionComments(section);
    }
  });

  function rememberPos(pos: number, section: Event): void {
    if (!event) return;
    // Cover pane: keep resume on the edition root; never invent a nested ?section=.
    if (isIndexScopedEdition(event) && !scopedPaintIndex) {
      saveResume(eventAddress(event), { pos: 0, sectionId: event.id });
      readerPos = 0;
      readerSectionId = event.id;
      return;
    }
    if (isIndexScopedEdition(event) && scopedPaintIndex) {
      const prog = scopedProgressForIndex(event, toc, scopedPaintIndex);
      if (!prog) return;
      // Always persist the painted leaf — do not advance resume/queue to the next
      // day/chapter just because the user scrolled to the last section on screen.
      const prev = readerPos;
      const prevId = readerSectionId;
      readerPos = prog.pos;
      readerSectionId = prog.sectionId;
      saveResume(eventAddress(event), { pos: prog.pos, sectionId: prog.sectionId });
      if (prog.pos !== prev || prog.sectionId !== prevId) {
        sectionTick = true;
        window.setTimeout(() => {
          sectionTick = false;
        }, 600);
        void syncReadingProgress({
          publication: event,
          pos: prog.pos,
          total: prog.total,
          sectionId: prog.sectionId
        });
      }
      return;
    }
    // Prefer corpus index for this section so progress uses document order, not a
    // painted-prefix / readerGroups fallback that may have drifted.
    const corpusPos = indexInCorpus(section.id);
    const resolvedPos = corpusPos >= 0 ? corpusPos : pos;
    saveResume(eventAddress(event), { pos: resolvedPos, sectionId: section.id });
    const prev = readerPos;
    readerPos = resolvedPos;
    readerSectionId = section.id;
    if (resolvedPos !== prev) {
      sectionTick = true;
      window.setTimeout(() => {
        sectionTick = false;
      }, 600);
      void syncReadingProgress({
        publication: event,
        pos: resolvedPos,
        total: Math.max(corpusCount, sectionCorpus.length, 1),
        sectionId: section.id
      });
    }
  }

  /** Resume tracking without a11y listeners on non-interactive verse/section markup. */
  $effect(() => {
    const root = readingPane;
    if (!reading || !root) return;
    const onScroll = () => {
      const room = appScrollHeight() - appScrollY() - appClientHeight();
      if (room < 4000) extendPaint();
      if (appScrollY() < 900 && paintOrigin > 0) extendPaintBackward();
    };
    const stopScroll = onAppScroll(onScroll, { passive: true });
    onScroll();
    return () => stopScroll();
  });

  /**
   * Grow the painted window on idle up to IDLE_PAINT_CAP sections.
   * First paint stays small for speed; near-end scroll and "Show more" still extend further.
   * Douay / reading plans paint one index only — never grow into the full Bible.
   */
  $effect(() => {
    if (!reading || !event) return;
    if (isIndexScopedEdition(event)) return;
    void corpusCount;
    void paintEnd;
    void paintOrigin;
    if (paintEnd >= corpusCount || corpusCount <= 0) return;
    if (paintEnd - paintOrigin >= IDLE_PAINT_CAP) return;
    let cancelled = false;
    const schedule =
      typeof requestIdleCallback === 'function'
        ? (fn: () => void) => requestIdleCallback(fn, { timeout: 600 })
        : (fn: () => void) => window.setTimeout(fn, 120);
    const cancel =
      typeof cancelIdleCallback === 'function'
        ? (id: number) => cancelIdleCallback(id)
        : (id: number) => clearTimeout(id);
    let handle = 0;
    const tick = () => {
      handle = 0;
      if (cancelled || !reading) return;
      if (paintEnd >= sectionCorpus.length) return;
      if (paintEnd - paintOrigin >= IDLE_PAINT_CAP) return;
      extendPaint();
      if (paintEnd - paintOrigin < IDLE_PAINT_CAP && paintEnd < sectionCorpus.length) {
        handle = schedule(tick) as number;
      }
    };
    handle = schedule(tick) as number;
    return () => {
      cancelled = true;
      if (handle) cancel(handle);
    };
  });

  /** Advance tracked pos when a section crosses the reading line (not only on click). */
  $effect(() => {
    const root = readingPane;
    if (!reading || !root) return;
    void paintedSections.length;
    let raf = 0;
    let lastPos = -1;
    const pickVisible = () => {
      raf = 0;
      const nodes = root.querySelectorAll<HTMLElement>('[data-read-pos][data-section-id]');
      if (!nodes.length) return;
      const line = appClientHeight() * 0.35;
      let chosen: HTMLElement | null = null;
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (rect.top <= line && rect.bottom > 64) chosen = node;
      }
      if (!chosen) {
        for (const node of nodes) {
          const rect = node.getBoundingClientRect();
          if (rect.bottom > 64) {
            chosen = node;
            break;
          }
        }
      }
      if (!chosen) return;
      const pos = Number(chosen.dataset.readPos);
      const id = chosen.dataset.sectionId;
      if (!Number.isFinite(pos) || !id || pos === lastPos) return;
      lastPos = pos;
      const section =
        sections.find((s) => s.id === id) ??
        untrack(() => sectionCorpus.find((s) => s.id === id));
      if (section) rememberPos(pos, section);
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(pickVisible);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushReadingProgressOnHide();
      else flushReadingProgressOnVisible();
    };
    const onPageHide = () => flushReadingProgressOnHide();
    const stopScroll = onAppScroll(onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    // Delay first pick so initial layout/scroll-to-resume does not spam relay publishes.
    const boot = window.setTimeout(pickVisible, 400);
    return () => {
      stopScroll();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      window.clearTimeout(boot);
      if (raf) cancelAnimationFrame(raf);
      // Do not flush here — this effect rebinds when more sections paint.
    };
  });

  $effect(() => {
    const root = readingPane;
    if (!root) return;
    const onUp = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.(
        '[data-read-pos][data-section-id]'
      ) as HTMLElement | null;
      if (!el || !root.contains(el)) return;
      const pos = Number(el.dataset.readPos);
      const id = el.dataset.sectionId;
      if (!Number.isFinite(pos) || !id) return;
      const section = sections.find((s) => s.id === id);
      if (section) rememberPos(pos, section);
    };
    root.addEventListener('mouseup', onUp);
    return () => root.removeEventListener('mouseup', onUp);
  });

  async function postSectionComment(section: Event): Promise<void> {
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    const a = eventAddress(section);
    const text = scrubProseText(sectionCommentText[a] ?? '').trim();
    if (!text) return;
    const published = await publishComment(commentDraft(section, text));
    if (!published) return;
    sectionComments = {
      ...sectionComments,
      [a]: [...(sectionComments[a] ?? []), published]
    };
    const prev = sectionResponses[a] ?? emptyWorkResponses();
    sectionResponses = {
      ...sectionResponses,
      [a]: { ...prev, thread: [...prev.thread.filter((e) => e.id !== published.id), published] }
    };
    sectionCommentText = { ...sectionCommentText, [a]: '' };
    sectionCommentComposeOpen = { ...sectionCommentComposeOpen, [a]: false };
  }

  async function saveHighlight(
    section: Event,
    preset?: { quote: string; context?: string; comment?: string }
  ): Promise<void> {
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    const sel = window.getSelection();
    const quote = preset?.quote ?? sel?.toString().trim() ?? '';
    if (!quote) return;
    const context = preset?.context ?? highlightContextFromSelection(sel, quote);
    if (!event) return;
    const signed = await signAndPublish(
      highlightDraft(event, section, quote, context, preset?.comment)
    );
    if (signed) {
      const mine = session
        .getMetadata()
        .find((e) => e.kind === KIND.METADATA && e.pubkey.toLowerCase() === signed.pubkey.toLowerCase());
      seedHighlightProfile(signed.pubkey, mine ?? null);
      highlights = [signed, ...highlights.filter((h) => h.id !== signed.id)];
      void ingestLocalLandingHighlight(signed, event);
      window.getSelection()?.removeAllRanges();
      readerHighlightDraft = null;
      keepHighlightDraft = false;
      notePromptOpen = false;
      notePromptText = '';
    }
  }

  async function createHighlightFromReaderSelection(comment?: string): Promise<void> {
    const draft = readerHighlightDraft;
    if (!draft) return;
    tocOpen = false;
    await saveHighlight(draft.section, {
      quote: draft.quote,
      context: draft.context,
      comment
    });
  }

  async function submitHighlightNote(): Promise<void> {
    const note = notePromptText.trim();
    const draft = readerHighlightDraft;
    if (!note || !draft) return;
    await createHighlightFromReaderSelection(note);
    clearReaderSelectionDraft('note', draft.quote);
  }

  async function submitSelectionReply(): Promise<void> {
    const draft = readerHighlightDraft;
    const text = replyDraftText.trim();
    if (!draft || !text || !event) return;
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    const body = `> ${draft.quote.replace(/\n/g, '\n> ')}\n\n${text}`;
    const partial = commentDraft(draft.section, body);
    const signed = await publishComment({
      ...partial,
      tags: [
        ...partial.tags,
        ...replyImeta.map((row) => [...row]),
        ...mergeEmojiTagRows(replyEmoji, emojiTagsForContent(body, [], replyEmoji))
      ]
    });
    if (signed) {
      clearReaderSelectionDraft('reply', draft.quote);
      replyComposeOpen = false;
      replyDraftText = '';
      replyImeta = [];
      replyEmoji = [];
      readerHighlightDraft = null;
      window.getSelection()?.removeAllRanges();
    }
  }

  async function onInkComplete(result: {
    url: string;
    imeta: string[];
    alt: string;
  }): Promise<void> {
    const anchor = inkAnchor ?? readerHighlightDraft;
    if (!anchor || !event) return;
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    const body = `> ${anchor.quote.replace(/\n/g, '\n> ')}\n\n${result.url}`;
    const partial = commentDraft(anchor.section, body);
    const tags = [...partial.tags, result.imeta];
    const signed = await publishComment({ ...partial, tags });
    if (signed) {
      const a = eventAddress(anchor.section);
      sectionComments = {
        ...sectionComments,
        [a]: [signed, ...(sectionComments[a] ?? []).filter((e) => e.id !== signed.id)]
      };
      const prev = sectionResponses[a] ?? emptyWorkResponses();
      sectionResponses = {
        ...sectionResponses,
        [a]: {
          ...prev,
          thread: [signed, ...prev.thread.filter((e) => e.id !== signed.id)]
        }
      };
      inkOpen = false;
      inkAnchor = null;
      readerHighlightDraft = null;
      keepHighlightDraft = false;
      window.getSelection()?.removeAllRanges();
      // publishComment already toasts success.
    }
  }

  function openReaderInk(): void {
    const draft = readerHighlightDraft;
    if (!draft) return;
    inkAnchor = { section: draft.section, quote: draft.quote };
    keepHighlightDraft = true;
    inkOpen = true;
  }

  const readerInkDraftScope = $derived(
    inkAnchor
      ? `ink:${inkAnchor.section.id.toLowerCase()}:${quoteDraftScope(inkAnchor.quote)}`
      : ''
  );

  function readerSelectionDraftScope(kind: 'reply' | 'note', quote: string): string {
    const sectionId = readerHighlightDraft?.section.id ?? inkAnchor?.section.id;
    if (!sectionId) return '';
    return `pub-${kind}:${sectionId.toLowerCase()}:${quoteDraftScope(quote)}`;
  }

  function hydrateReaderSelectionDraft(kind: 'reply' | 'note', quote: string): void {
    const pubkey = $session.pubkey;
    const scope = readerSelectionDraftScope(kind, quote);
    if (!pubkey || !scope) return;
    const saved = loadThreadDraft(pubkey, scope);
    if (!saved?.text) return;
    if (kind === 'reply') replyDraftText = saved.text;
    else notePromptText = saved.text;
  }

  function persistReaderSelectionDraft(kind: 'reply' | 'note', quote: string, text: string): void {
    const pubkey = $session.pubkey;
    const scope = readerSelectionDraftScope(kind, quote);
    if (!pubkey || !scope) return;
    saveThreadDraft(pubkey, scope, {
      text,
      imetaTags: [],
      emojiTags: [],
      asKind1Reply: false
    });
  }

  function clearReaderSelectionDraft(kind: 'reply' | 'note', quote: string): void {
    const pubkey = $session.pubkey;
    const scope = readerSelectionDraftScope(kind, quote);
    if (!pubkey || !scope) return;
    deleteThreadDraft(pubkey, scope);
  }

  $effect(() => {
    if (!replyComposeOpen || !readerHighlightDraft) return;
    const quote = readerHighlightDraft.quote;
    const text = replyDraftText;
    const t = setTimeout(() => persistReaderSelectionDraft('reply', quote, text), 280);
    return () => clearTimeout(t);
  });

  $effect(() => {
    if (!notePromptOpen || !readerHighlightDraft) return;
    const quote = readerHighlightDraft.quote;
    const text = notePromptText;
    const t = setTimeout(() => persistReaderSelectionDraft('note', quote, text), 280);
    return () => clearTimeout(t);
  });

  function quotesFor(section: Event): TextHighlight[] {
    const forSection = highlightsForEvent(mutedHighlights, section);
    const fromEvents = textHighlightsFromEvents(forSection);
    const sectionKey = eventAddress(section);
    const inkChips = inkMarginChipsFromEvents(
      sectionComments[sectionKey] ?? sectionResponses[sectionKey]?.thread ?? []
    );
    let merged = mergeInkIntoHighlights(fromEvents, inkChips);
    // Deep-link ?quote= from landing: mark even before the kind-9802 event is fetched.
    if (
      urlFocusQuote &&
      !merged.some((h) =>
        h.quote.replace(/\s+/g, ' ').toLowerCase().includes(urlFocusQuote.slice(0, 80).toLowerCase())
      )
    ) {
      const body = section.content.replace(/\s+/g, ' ').toLowerCase();
      if (body.includes(urlFocusQuote.slice(0, 80).toLowerCase())) {
        merged = [...merged, { quote: urlFocusQuote, pubkey: '' }];
      }
    }
    return merged;
  }

  async function enrichHighlightsFromSections(secs: Event[]): Promise<void> {
    if (!secs.length) return;
    const ids = secs.map((s) => s.id.toLowerCase()).slice(0, 40);
    const addrs = secs.flatMap((s) => publicationCoordinateLookupKeys(eventAddress(s)));
    const [byE, ...byA] = await Promise.all([
      relayPool.query(socialStack(), [{ kinds: [KIND.HIGHLIGHT], '#e': ids, limit: 80 }]),
      ...chunk([...new Set(addrs)], 20).map((batch) =>
        relayPool.query(socialStack(), [{ kinds: [KIND.HIGHLIGHT], '#a': batch, limit: 80 }])
      )
    ]);
    const byId = new Map(highlights.map((h) => [h.id, h]));
    for (const e of byE) byId.set(e.id, e);
    for (const batch of byA) for (const e of batch) byId.set(e.id, e);
    highlights = [...byId.values()];
  }
</script>

<main class="shell" class:reading-page={reading}>
  {#if error}
    <ErrorPage title="Edition not found" />
  {:else if unreadable}
    <ErrorPage title="This edition cannot be read" message="The library has no readable copy of this edition." />
  {:else if editions.length}
    <header class="page-header">
      <p class="page-kicker">Catalog</p>
      <h1>Editions</h1>
      <p class="page-lede muted">Multiple editions match this address — pick one to open.</p>
    </header>
    <PageFilter bind:value={pageFilter} />
    <div class="card-grid card-grid-results">
      {#each visibleEditions as edition (edition.id)}
        <div>
          {#if isLibraryCopyPubkey(edition.pubkey)}
            <p class="muted">Library copy</p>
          {/if}
          <PublicationCard event={edition} />
        </div>
      {/each}
    </div>
  {:else if event}
    {#if !reading}
      <PageFilter bind:value={pageFilter} />
      <header class="card edition-page-card">
        <div class="edition-page-read">
          <ReadButton publication={event} readEvents={editionReads} />
        </div>
        <EditionHeader
          {event}
          {sections}
          ratingAverage={ratingAgg.count ? cardAvgStars : undefined}
          ratingCount={ratingAgg.count || undefined}
        >
          <EditionPeople
            publication={event}
            labels={[...editionLabels, ...editionReads]}
            bookmarks={editionBookmarks}
            highlights={mutedHighlights}
            directories={editionDirectories}
            readingQueues={editionReadingQueues}
          />
        </EditionHeader>
        <EditionSuperindexes paths={superindexPaths} />
        <div class="edition-actions">
          <ShelfActions publication={event} />
          {#if $session.pubkey}
            {#if cardPrimary === 'read'}
              <button class="btn" type="button" onclick={openCardReview}
                >{hasMyReview ? 'Edit your review' : 'Write a review'}</button
              >
              {#if canContinue}
                <button class="btn btn-primary" type="button" onclick={() => void continueReading()}
                  >Continue reading</button
                >
              {:else}
                <button class="btn btn-primary" type="button" onclick={() => void startReading()}
                  >{readPublicationLabel}</button
                >
              {/if}
            {:else if cardPrimary === 'edit'}
              <button class="btn btn-primary" type="button" onclick={openCardReview}
                >Edit your review</button
              >
            {:else}
              <button class="btn btn-primary" type="button" onclick={openCardReview}
                >Write a review</button
              >
            {/if}
          {:else if cardPrimary === 'read'}
            {#if canContinue}
              <button class="btn btn-primary" type="button" onclick={() => void continueReading()}
                >Continue reading</button
              >
            {:else}
              <button class="btn btn-primary" type="button" onclick={() => void startReading()}
                >{readPublicationLabel}</button
              >
            {/if}
          {/if}
        </div>
        {#if !canRead}
          <p class="muted edition-unavailable">
            Catalog entry only — the full text is not available in the library (often a copyrighted work we cannot publish).
          </p>
        {/if}
        <DetailsPanel
          {event}
          canExport={canRead}
          getSeedEvents={() => sectionCorpus}
          appHandlers={workAppHandlers}
        />
      </header>

        <RatingPanel
        bind:this={ratingPanel}
        ratings={visibleRatings}
        publication={event}
        hideEntryCta
        hideSummary
        loading={socialLoading}
        focusId={(new URLSearchParams($querystring ?? '').get('rating') ?? '').trim().toLowerCase()}
      />

      <section id="edition-comments" class="edition-open-section edition-comments-section">
        <WorkCommentsPanel
          target={event}
          responses={editionResponses}
          focusId={urlFocusComment}
          loading={socialLoading}
        />
      </section>
    {:else}
      {#snippet readerFind()}
        <PageFilter
          id="reader-page-filter"
          variant="reader"
          bind:value={pageFilter}
          placeholder="Find in this publication…"
          onEnter={cyclePageFind}
        />
      {/snippet}
      {#snippet readerBack()}
        <button
          class="reader-info-back"
          type="button"
          aria-label="Back to the publication info page"
          onclick={stopReading}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M15 5 8 12l7 7"></path>
          </svg>
        </button>
      {/snippet}
      {#snippet emptyReadingHint()}
        <div class="reader-empty-hint" aria-live="polite">
          <p>
            Choose a part from the contents in the reading pane, or open the table of contents
            (button on the bottom-right).
          </p>
        </div>
      {/snippet}
      <div class="reader-layout">
        {#if readerToc.length}
          <nav class="toc card" class:toc-open={tocOpen} aria-label="Table of contents">
            <div class="toc-chrome">
              <h2>Contents</h2>
              <div class="toc-chrome-actions">
                {#if showVerseStylingToggle}
                  <div class="toc-verse-styling">
                    <VerseStylingToggle />
                  </div>
                {/if}
                <button
                  class="toc-create-highlight"
                  type="button"
                  class:active={markMode}
                  title="Mark mode — drag with finger to select (stylus always selects; double-tap a word)"
                  aria-pressed={markMode}
                  onpointerdown={(e) => {
                    keepHighlightDraft = true;
                    markArm.run(e, () => (markMode = !markMode));
                  }}
                  onclick={(e) => markArm.absorbClick(e, () => (markMode = !markMode))}
                >
                  {markMode ? 'Marking…' : 'Mark'}
                </button>
                <button
                  class="toc-find"
                  type="button"
                  title="Find text in this publication"
                  onclick={() => {
                    tocOpen = false;
                    queueMicrotask(() => {
                      document.getElementById('reader-page-filter')?.focus();
                    });
                  }}
                >
                  Find
                </button>
                <button
                  class="toc-goto-top"
                  type="button"
                  title="Jump to the start of this publication"
                  onclick={() => void goToReadingTop()}
                >
                  Go to top
                </button>
              </div>
            </div>
            <div class="toc-scroll">
              <TocPanel
                nodes={tocTree}
                expanded={tocExpanded}
                activeKey={activeTocKey}
                isLoaded={tocEntryLoaded}
                isDisabled={tocEntryDisabled}
                onToggle={toggleTocBranch}
                onJump={(entry) => void jumpTo(entry)}
              />
            </div>
          </nav>
          <button
            class="toc-fab"
            type="button"
            aria-label={tocOpen ? 'Close table of contents' : 'Open table of contents'}
            aria-expanded={tocOpen}
            onclick={() => (tocOpen = !tocOpen)}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                fill="currentColor"
                d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4z"
              />
            </svg>
            <span class="toc-fab-label" aria-hidden="true">{tocOpen ? 'Close' : 'Contents'}</span>
          </button>
        {/if}
        {#if jumpBusy}
          <p class="jump-busy-toast" aria-live="polite">
            <span class="jump-busy-spinner" aria-hidden="true"></span>
            Opening “{jumpLabel || 'section'}”…
          </p>
        {/if}
        <div class="reading-body" class:mark-mode={markMode} bind:this={readingPane}>
          {#if jumpBusy && !paintedSections.length}
            <div class="reading-content">
              <p class="loading-hint jump-busy" aria-hidden="true">
                <span class="jump-busy-spinner" aria-hidden="true"></span>
                Opening “{jumpLabel || 'section'}”…
              </p>
            </div>
          {:else if !paintedSections.length && (readingBusy || sectionsLoading)}
            <div class="reading-content">
              <p class="loading-hint" aria-live="polite">
                <span class="jump-busy-spinner" aria-hidden="true"></span>
                Loading sections…
              </p>
            </div>
          {:else if !paintedSections.length && showEmptyReadingHint}
            <div class="reading-content">
              {@render emptyReadingHint()}
            </div>
          {/if}
          <div class="reading-sheet">
          {#if reading && superindexPaths.length}
            <div class="reading-content reader-ancestors-host">
              <EditionSuperindexes
                paths={superindexPaths}
                openReader
                onParent={(parent) => jumpReaderParent(parent)}
              />
            </div>
          {:else if readerAncestors.length}
            <nav class="reading-content edition-superindexes reader-ancestors" aria-label="Containing indexes">
              <p class="edition-superindexes-label muted">In</p>
              <ul class="edition-superindexes-list">
                {#each readerAncestors as entry (tocEntryKey(entry))}
                  <li>
                    <button
                      class="edition-inline-link reader-ancestor-link"
                      type="button"
                      onclick={() => void jumpTo(entry)}>{entry.title}</button
                    >
                  </li>
                {/each}
              </ul>
            </nav>
          {/if}
          {#if !editionRootPainted}
            {@render readerFind()}
          {/if}
          {#if canExpandScopedLevel}
            <div class="reading-content reader-expand-level-host">
              <button
                class="reader-expand-level"
                type="button"
                disabled={expandLevelBusy}
                onclick={() => void toggleScopedLevelExpanded()}
              >
                {scopedLevelExpanded ? 'Collapse this level' : 'Expand this level'}
              </button>
              {#if expandLevelBusy}
                <span class="muted reader-expand-level-busy">Loading…</span>
              {/if}
            </div>
          {/if}
          {#each readerGroups as group (group.kind === 'bible' ? `bible-${group.verses[0]?.id}` : group.kind === 'index-links' ? `links-${group.entries[0]?.address ?? group.entries[0]?.title}` : group.event.id)}
            {#if group.kind === 'index-links'}
              <nav class="reading-content reader-index-toc" aria-label="Contents of this part">
                <ol>
                  {#each group.entries as entry (tocEntryKey(entry))}
                    <li>
                      <button
                        class="reader-index-toc-link"
                        type="button"
                        onclick={() => void jumpTo(entry)}
                      >
                        {entry.title}
                      </button>
                    </li>
                  {/each}
                </ol>
              </nav>
            {:else if group.kind === 'bible'}
              {@const verses = group.verses}
              <div class="reading-content bible-flow">
                {#each verses as verse (verse.id)}
                  {@const sectionKey = eventAddress(verse)}
                  {@const disp = bibleDisplay(verse)}
                  {@const verseBody =
                    $eventTranslations[verse.id.toLowerCase()]?.content ?? verse.content}
                  {@const split = bibleContentParts(verseBody, disp)}
                  {@const pos = sectionReadPos.get(verse.id) ?? 0}
                  {#if disp.kind === 'heading'}
                    <div
                      class="bible-run-heading-wrap"
                      id={`section-${verse.id}`}
                      data-section-id={verse.id}
                      data-section-addr={sectionKey}
                      data-read-pos={pos}
                    >
                      <h3 class="bible-run-heading">{disp.title}</h3>
                      {#if event}
                        <CopyPointerButton
                          event={verse}
                          class="bible-heading-menu"
                          shareUrl={readerShareUrl(event, verse)}
                        >
                          {#snippet before()}
                            {#if $session.pubkey}
                              <li role="none">
                                <button
                                  class="menu-item"
                                  type="button"
                                  role="menuitem"
                                  onclick={() => {
                                    void saveHighlight(verse);
                                  }}
                                >
                                  Save highlight
                                </button>
                              </li>
                          {/if}
                          {/snippet}
                          {#snippet after()}
                            {#if canDownloadEventSource(verse)}
                              <li role="none">
                                <button
                                  class="menu-item"
                                  type="button"
                                  role="menuitem"
                                  onclick={() => downloadSectionSource(verse)}
                                >
                                  Download as a file
                                </button>
                              </li>
                            {/if}
                            <li role="none">
                              <button
                                class="menu-item"
                                type="button"
                                role="menuitem"
                                onclick={() => {
                                  const open = !sectionCommentsOpen[sectionKey];
                                  sectionCommentsOpen = { ...sectionCommentsOpen, [sectionKey]: open };
                                  if (open) void loadSectionComments(verse);
                                }}
                              >
                                {sectionCommentsOpen[sectionKey] ? 'Hide comments' : 'Comments'}
                              </button>
                            </li>
                          {/snippet}
                        </CopyPointerButton>
                      {/if}
                    </div>
                    {#if split.text}
                      <p
                        class="bible-run-text"
                        class:bible-preamble-text={isPreambleHeading(disp)}
                      >{split.text}</p>
                    {/if}
                    {#if split.note}
                      <p class="bible-challoner-note">{split.note}</p>
                    {/if}
                    {#if sectionCommentsOpen[sectionKey]}
                      <div class="section-comments bible-verse-comments">
                        <WorkCommentsPanel
                          target={verse}
                          responses={sectionResponses[sectionKey] ?? {
                            ...emptyWorkResponses(),
                            thread: sectionComments[sectionKey] ?? []
                          }}
                          loading={!!sectionCommentsLoading[sectionKey]}
                        />
                      </div>
                    {/if}
                  {:else}
                    <span
                      class="bible-verse"
                      class:bible-verse-marked={verseInRange(verse, urlVerseRange)}
                      id={`section-${verse.id}`}
                      data-section-id={verse.id}
                      data-section-addr={sectionKey}
                      data-read-pos={pos}
                    >
                      <CopyPointerButton event={verse} class="bible-verse-menu" preferStart={false} shareUrl={event ? readerShareUrl(event, verse) : ''}>
                        {#snippet trigger()}
                          <span class="bible-verse-num" title={disp.label}>{disp.verse}</span>
                        {/snippet}
                        {#snippet before()}
                          {#if $session.pubkey}
                            <li role="none">
                              <button
                                class="menu-item"
                                type="button"
                                role="menuitem"
                                onclick={() => {
                                  void saveHighlight(verse);
                                }}
                              >
                                Save highlight
                              </button>
                            </li>
                          {/if}
                        {/snippet}
                        {#snippet after()}
                          {#if canDownloadEventSource(verse)}
                            <li role="none">
                              <button
                                class="menu-item"
                                type="button"
                                role="menuitem"
                                onclick={() => downloadSectionSource(verse)}
                              >
                                Download as a file
                              </button>
                            </li>
                          {/if}
                          <li role="none">
                            <button
                              class="menu-item"
                              type="button"
                              role="menuitem"
                              onclick={() => {
                                const open = !sectionCommentsOpen[sectionKey];
                                sectionCommentsOpen = { ...sectionCommentsOpen, [sectionKey]: open };
                                if (open) void loadSectionComments(verse);
                              }}
                            >
                              {sectionCommentsOpen[sectionKey] ? 'Hide comments' : 'Comments'}
                            </button>
                          </li>
                        {/snippet}
                      </CopyPointerButton>
                      <span class="bible-verse-text">{split.text}</span>
                      {#if split.note}
                        <span class="bible-challoner-note">{split.note}</span>
                      {/if}
                    </span>
                    {#if sectionCommentsOpen[sectionKey]}
                      <div class="section-comments bible-verse-comments">
                        <WorkCommentsPanel
                          target={verse}
                          responses={sectionResponses[sectionKey] ?? {
                            ...emptyWorkResponses(),
                            thread: sectionComments[sectionKey] ?? []
                          }}
                          loading={!!sectionCommentsLoading[sectionKey]}
                        />
                      </div>
                    {/if}
                  {/if}
                {/each}
              </div>
            {:else}
              {@const section = group.event}
              {@const sectionKey = eventAddress(section)}
              {@const isIndex = section.kind === KIND.PUBLICATION}
              {@const missing = isPlaceholderSection(section)}
              {@const unloaded = !isReaderSectionReady(section)}
              {@const heroUrl = readerSectionHeroUrl(section, event, sections)}
              {@const heroFull = readerSectionHeroFullUrl(section, event, sections)}
              <!-- Show as soon as we have a URL; probe only hides soft-404s (do not wait on confirm). -->
              {@const showHero = Boolean(
                heroUrl && isAllowedMediaUrl(heroUrl) && !heroIsBroken(heroUrl)
              )}
              {@const showGeneratedHero = Boolean(event && section.id === event.id && !showHero)}
              {@const generatedHero = showGeneratedHero ? coverPlaceholderUrl(section) : ''}
              {@const isEditionRoot = Boolean(event && section.id === event.id)}
              {@const heroSrc = showHero ? heroUrl : showGeneratedHero ? generatedHero : ''}
              {@const heroViewerUrl =
                showHero && heroFull && isAllowedMediaUrl(heroFull)
                  ? heroFull
                  : showHero
                    ? heroUrl
                    : generatedHero}
              {@const pos = sectionReadPos.get(section.id) ?? 0}
              <article
                class="reader-section"
                class:reading-content={!isEditionRoot}
                class:reader-index={isIndex}
                class:reader-edition={isEditionRoot}
                class:reader-section-missing={unloaded}
                class:bible-verse-marked={verseInRange(section, urlVerseRange)}
                data-read-pos={pos}
                data-section-addr={sectionKey}
                data-section-id={section.id}
              >
                {#if isEditionRoot && heroSrc}
                  {@const isBookCover = event?.kind === KIND.PUBLICATION}
                  <div
                    class="reader-edition-hero reading-cover"
                    class:reader-edition-hero-book={isBookCover}
                    class:reader-edition-hero-generated={showGeneratedHero}
                  >
                    <figure class="section-hero">
                      <button
                        class="section-hero-zoom"
                        type="button"
                        title="View cover"
                        onclick={() =>
                          openMediaViewer({
                            url: heroViewerUrl || heroSrc,
                            title: sectionHeading(section)
                          })}
                      >
                        <img
                          src={heroSrc}
                          alt=""
                          loading="lazy"
                          use:probeHero={heroUrl && showHero ? heroUrl : ''}
                          onerror={() => {
                            if (heroUrl) markHeroBroken(heroUrl, heroProbeGen);
                          }}
                        />
                      </button>
                    </figure>
                    <div class="reader-edition-hero-meta">
                      <h2 class="section-heading" id={`section-${section.id}`}>{sectionHeading(section)}</h2>
                      <EditionReaderMeta event={section} {sections} />
                    </div>
                  </div>
                  <div class="reading-cover-tools">
                    {@render readerBack()}
                    <div class="reading-track-panel" class:reading-section-tick={sectionTick}>
                      <TrackReadingButton
                        publication={event}
                        total={corpusCount}
                        pos={readerPos}
                        sectionId={readerSectionId}
                        readLabels={editionReads}
                      />
                    </div>
                    {@render readerFind()}
                  </div>
                {:else}
                  {#if showHero && heroUrl}
                    <figure class="section-hero">
                      <button
                        class="section-hero-zoom"
                        type="button"
                        title="View image"
                        onclick={() =>
                          openMediaViewer({
                            url: heroFull && isAllowedMediaUrl(heroFull) ? heroFull : heroUrl,
                            title: sectionHeading(section)
                          })}
                      >
                        <img
                          src={heroUrl}
                          alt=""
                          loading="lazy"
                          use:probeHero={heroUrl}
                          onerror={() => markHeroBroken(heroUrl, heroProbeGen)}
                        />
                      </button>
                    </figure>
                  {/if}
                  <div class="section-heading-wrap">
                    <h2 class="section-heading" id={`section-${section.id}`}>{sectionHeading(section)}</h2>
                    {#if event && isIndex && !missing && section.id === scopedPaintIndex?.id}
                      <CopyPointerButton
                        event={section}
                        class="section-heading-menu"
                        shareUrl={readerShareUrl(event, section)}
                      >
                        {#snippet before()}
                          {#if !missing}
                            {#if $session.pubkey}
                              <li role="none">
                                <button
                                  class="menu-item"
                                  type="button"
                                  role="menuitem"
                                  onclick={() => {
                                    void saveHighlight(section);
                                  }}
                                >
                                  Save highlight
                                </button>
                              </li>
                          {/if}
                          {/if}
                        {/snippet}
                        {#snippet after()}
                          {#if canDownloadEventSource(section)}
                            <li role="none">
                              <button
                                class="menu-item"
                                type="button"
                                role="menuitem"
                                onclick={() => downloadSectionSource(section)}
                              >
                                Download as a file
                              </button>
                            </li>
                          {/if}
                          <li role="none">
                            <button
                              class="menu-item"
                              type="button"
                              role="menuitem"
                              onclick={() => {
                                const open = !sectionCommentsOpen[sectionKey];
                                sectionCommentsOpen = { ...sectionCommentsOpen, [sectionKey]: open };
                                if (open) void loadSectionComments(section);
                              }}
                            >
                              {sectionCommentsOpen[sectionKey] ? 'Hide comments' : 'Comments'}
                            </button>
                          </li>
                        {/snippet}
                      </CopyPointerButton>
                    {/if}
                  </div>
                  {#if isIndex && isEditionRoot}
                    <EditionReaderMeta event={section} {sections} />
                    <div class="reading-cover-tools">
                      {@render readerBack()}
                      <div class="reading-track-panel" class:reading-section-tick={sectionTick}>
                        <TrackReadingButton
                          publication={event}
                          total={corpusCount}
                          pos={readerPos}
                          sectionId={readerSectionId}
                          readLabels={editionReads}
                        />
                      </div>
                      {@render readerFind()}
                    </div>
                  {/if}
                {/if}
                {#if isIndex}
                  <!-- Edition root chrome is above; nested indexes keep the heading only. -->
                {:else if missing}
                  <p class="muted missing-section-hint">This section is unavailable.</p>
                {:else if isMarkupKind(section.kind)}
                  {#if isBibleSection(section)}
                    {@const disp = bibleDisplay(section)}
                    {@const sectionBody =
                      $eventTranslations[section.id.toLowerCase()]?.content ?? section.content}
                    {@const parts = bibleContentParts(sectionBody, disp)}
                    <div class:bible-preamble-text={isPreambleHeading(disp)}>
                      {#if parts.text}
                        <EventBody
                          event={{ ...section, content: parts.text }}
                          applyTranslation={false}
                          quotes={quotesFor(section)}
                          dedupeHeroImage={Boolean(showHero)}
                          dedupeHeroUrls={publicationHeroUrls}
                        />
                      {/if}
                      {#if parts.note}
                        <p class="bible-challoner-note">{parts.note}</p>
                      {/if}
                    </div>
                  {:else}
                    <div>
                      <EventBody
                        event={section}
                        quotes={quotesFor(section)}
                        dedupeHeroImage={Boolean(showHero)}
                        dedupeHeroUrls={publicationHeroUrls}
                      />
                    </div>
                  {/if}
                {:else}
                  <EventCard event={section} />
                {/if}
                {#if !(event && section.id === event.id) && !(isIndex && !missing && section.id === scopedPaintIndex?.id)}
                <div class="section-toolbar">
                  <CopyPointerButton event={section} shareUrl={event ? readerShareUrl(event, section) : ''}>
                    {#snippet before()}
                      {#if !missing}
                      {#if $session.pubkey}
                        <li role="none">
                          <button
                            class="menu-item"
                            type="button"
                            role="menuitem"
                            onclick={() => {
                              void saveHighlight(section);
                            }}
                          >
                            Save highlight
                          </button>
                        </li>
                      {/if}
                      {/if}
                    {/snippet}
                    {#snippet after()}
                      {#if canDownloadEventSource(section)}
                        <li role="none">
                          <button
                            class="menu-item"
                            type="button"
                            role="menuitem"
                            onclick={() => downloadSectionSource(section)}
                          >
                            Download as a file
                          </button>
                        </li>
                      {/if}
                      <li role="none">
                        <button
                          class="menu-item"
                          type="button"
                          role="menuitem"
                          onclick={() => {
                            const open = !sectionCommentsOpen[sectionKey];
                            sectionCommentsOpen = { ...sectionCommentsOpen, [sectionKey]: open };
                            if (open) void loadSectionComments(section);
                          }}
                        >
                          {sectionCommentsOpen[sectionKey] ? 'Hide comments' : 'Comments'}
                        </button>
                      </li>
                    {/snippet}
                  </CopyPointerButton>
                </div>
                {/if}
                {#if sectionCommentsOpen[sectionKey] && !(event && section.id === event.id)}
                  <div class="section-comments">
                    <WorkCommentsPanel
                      target={section}
                      responses={sectionResponses[sectionKey] ?? {
                        ...emptyWorkResponses(),
                        thread: sectionComments[sectionKey] ?? []
                      }}
                      loading={!!sectionCommentsLoading[sectionKey]}
                    />
                  </div>
                {/if}
              </article>
            {/if}
          {/each}
          {#if showEmptyReadingHint && paintedSections.length && !paneNestedToc.length && !scopedLevelExpanded}
            <div class="reading-content">
              {@render emptyReadingHint()}
            </div>
          {/if}
          {#if moreToPaint}
            <div class="reading-content reader-paint-more">
              <p class="loading-hint loading-hint-busy" aria-live="polite">
                <span class="jump-busy-spinner" aria-hidden="true"></span>
                Loading sections… {paintedSections.length} of {corpusCount} ready
              </p>
              <button class="btn" type="button" onclick={extendPaint}>Show more</button>
            </div>
          {:else if sectionsLoading && paintedSections.length > 0 && !showEmptyReadingHint && !(event && isIndexScopedEdition(event))}
            <p class="reading-content loading-hint" aria-live="polite">
              <span class="jump-busy-spinner" aria-hidden="true"></span>
              Loading more sections…
            </p>
          {/if}
          </div>
        </div>
        {#if readerHighlightDraft && reading && !inkOpen && !notePromptOpen && !replyComposeOpen}
          {@const selDraft = readerHighlightDraft}
          <div class="reader-sel-host" class:sheet={selectionSheet}>
            <SelectionActionTray
              quote={selDraft.quote}
              sheet={selectionSheet}
              {markMode}
              onMarkMode={(on) => (markMode = on)}
              onHighlight={() => void createHighlightFromReaderSelection()}
              onHighlightNote={() => {
                keepHighlightDraft = true;
                notePromptText = '';
                hydrateReaderSelectionDraft('note', selDraft.quote);
                notePromptOpen = true;
              }}
              onReply={() => {
                keepHighlightDraft = true;
                replyDraftText = '';
                hydrateReaderSelectionDraft('reply', selDraft.quote);
                replyComposeOpen = true;
              }}
              onInk={openReaderInk}
              onDismiss={() => {
                readerHighlightDraft = null;
                keepHighlightDraft = false;
                window.getSelection()?.removeAllRanges();
              }}
            />
          </div>
        {/if}
        {#if notePromptOpen && readerHighlightDraft}
          <div class="reader-mini-dialog" role="dialog" aria-label="Highlight note">
            <label>
              Note on highlight
              <ProseGrammarField rows={3} bind:value={notePromptText} placeholder="Your note…" />
            </label>
            <div class="compose-actions">
              <ComposeMediaToolbar
                bind:content={notePromptText}
                bind:imetaTags={notePromptImeta}
                bind:emojiTags={notePromptEmoji}
              />
              <button class="btn" type="button" onclick={() => (notePromptOpen = false)}>Cancel</button>
              <button
                class="btn btn-primary"
                type="button"
                disabled={!notePromptText.trim()}
                onclick={() => void submitHighlightNote()}
                >Save highlight</button
              >
            </div>
          </div>
        {/if}
        {#if replyComposeOpen && readerHighlightDraft}
          <div class="reader-mini-dialog" role="dialog" aria-label="Reply with quote">
            <label>
              Reply
              <ProseGrammarField rows={3} bind:value={replyDraftText} placeholder="Your reply…" />
            </label>
            <div class="compose-actions">
              <ComposeMediaToolbar
                bind:content={replyDraftText}
                bind:imetaTags={replyImeta}
                bind:emojiTags={replyEmoji}
              />
              <button class="btn" type="button" onclick={() => (replyComposeOpen = false)}>Cancel</button>
              <button
                class="btn btn-primary"
                type="button"
                disabled={!replyDraftText.trim()}
                onclick={() => void submitSelectionReply()}
                >Post reply</button
              >
            </div>
          </div>
        {/if}
        <DrawingEditor
          bind:open={inkOpen}
          title="Ink note"
          initialPaper="sticky"
          draftScope={readerInkDraftScope}
          onComplete={(r) => void onInkComplete(r)}
        />
      </div>
    {/if}
  {:else if loading}
    <LoadingHint message="Publication is loading..." />
  {/if}
</main>
<ReadingFinishModal
  onRate={() => {
    if (reading) stopReading();
    queueMicrotask(() => {
      document.querySelector('.rating-panel')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    });
  }}
/>
