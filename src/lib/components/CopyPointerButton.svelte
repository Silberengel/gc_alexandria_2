<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Event } from 'nostr-tools';
  import { querystring } from 'svelte-spa-router';
  import { copyPointerForEvent } from '$lib/publication-load';
  import { libraryDocumentPath } from '$lib/metadata';
  import { KIND } from '$lib/constants';
  import {
    eventMatchesThreadTarget,
    feedThreadPath,
    parseFeedThreadTarget
  } from '$lib/feed';
  import { placeMenuPanel, type MenuPlacement } from '$lib/menu-placement';
  import { warmNavEvent } from '$lib/nav-warm';
  import { openRawEvent } from '$lib/stores/raw-event-viewer';
  import { broadcastEvent } from '$lib/broadcast';
  import { fetchRepostsForId, myRepostOf, repostDraft } from '$lib/repost';
  import { deletionDraft } from '$lib/drafts';
  import { rememberDeletedTarget } from '$lib/deletions';
  import { deleteOwnPublicationTree } from '$lib/publication-delete';
  import { bumpBoostPaint } from '$lib/local-boosts';
  import { cacheDeleteEvent } from '$lib/nostr/cache';
  import { rememberEvents } from '$lib/nostr/event-memory';
  import { consumeSignFailure, publishSigned, signUnsigned } from '$lib/sign';
  import { session } from '$lib/stores/session';
  import { openLoginDialog } from '$lib/stores/login-ui';
  import { showNotice } from '$lib/stores/toast';
  import {
    directoryContainsPublication,
    directoryDTag
  } from '$lib/bookshelf';
  import {
    addMemberToDirectory,
    listOwnedDirectories
  } from '$lib/bookshelf-actions';
  import { directoryExplorerTitle } from '$lib/directory-explorer';
  import {
    canCopyEventToCompose,
    canEditAsShortNote,
    canForkWikiEvent,
    canReplaceOwnDirectoryEvent,
    canReplaceOwnWikiEvent
  } from '$lib/event-compose-preload';
  import { canRequestWikiMerge } from '$lib/wiki-merge';
  import { canDeferToWikiEvent, wikiDeferPublishDraft } from '$lib/wiki-defer-publish';
  import { eventAddress } from '$lib/nostr/verify';
  import { isWikiOrSpecKind } from '$lib/wiki-fork';
  import { isAddressableKind, isReplaceableKind } from '$lib/nostr/replaceable';
  import {
    eventTranslationPending,
    eventTranslations,
    toggleEventTranslation,
    translatableBody
  } from '$lib/event-translation';
  import { translateDisplayName } from '$lib/libre-translate';
  import {
    conflictMessageForFollow,
    conflictMessageForHide,
    conflictMessageForNotifMute,
    setThreadFollow,
    setThreadNotifMute
  } from '$lib/thread-watch-actions';
  import {
    effectiveThreadWatchState,
    threadWatchListsFromMetadata
  } from '$lib/thread-watch';
  import { hideEventMembership, unhideEventMembership, eventHiddenOnMuteList } from '$lib/hide-event-actions';
  import { muteState } from '$lib/mute';
  import { pickLatestReplaceable } from '$lib/nostr/replaceable';
  import { eventKindDescription } from '$lib/kind-label';

  interface Props {
    event: Event;
    /** Extra class on the wrap (e.g. absolute positioning). */
    class?: string;
    /** Prefer opening toward the start (left) — e.g. left-side toolbars. */
    preferStart?: boolean;
    /** Absolute URL to copy as “Copy hyperlink” (reader deep link). Falls back to the library page. */
    shareUrl?: string;
    /** Replace the default ⋯ control (e.g. a bible verse number). */
    trigger?: Snippet;
    before?: Snippet;
    after?: Snippet;
  }

  let {
    event,
    class: className = '',
    preferStart = false,
    shareUrl = '',
    trigger,
    before,
    after
  }: Props = $props();

  let open = $state(false);
  let copied = $state(false);
  let linkCopied = $state(false);
  let repostPending = $state(false);
  let reposted = $state(false);
  let broadcastPending = $state(false);
  let threadActionPending = $state(false);
  let metaEvents = $state<Event[]>([]);
  /** Viewer's existing kind 6/16 of this event (for Delete Repost). */
  let myRepost = $state<Event | null>(null);
  let timer = 0;
  let root: HTMLDivElement | undefined = $state();
  let panel: HTMLUListElement | undefined = $state();
  // Initial side is updated when opening; preferStart is applied in toggle().
  let place: MenuPlacement = $state({
    side: 'end',
    up: false,
    top: 0,
    left: 0,
    maxHeight: 280
  });

  const ptr = $derived(copyPointerForEvent(event));
  const njumpUrl = $derived(`https://njump.me/${ptr.text}`);
  const threadHref = $derived(`#${feedThreadPath(event)}`);
  /** Already the open feed-thread OP — don't offer a no-op "Open in a thread". */
  const isCurrentThreadOp = $derived.by(() => {
    const target = parseFeedThreadTarget($querystring);
    return !!target && eventMatchesThreadTarget(event, target);
  });
  const isOwnEvent = $derived(
    !!$session.pubkey && $session.pubkey.toLowerCase() === event.pubkey.toLowerCase()
  );
  /** Repost only others' events (signed-out users see the item and get the login dialog). */
  const showRepost = $derived(!!$session.pubkey && !isOwnEvent);
  const showThreadFollow = $derived(!!$session.pubkey && !isOwnEvent);
  const showThreadNotifMute = $derived(!!$session.pubkey);
  const showHideEvent = $derived(!!$session.pubkey && !isOwnEvent);

  $effect(() => {
    const unsub = session.metadata.subscribe((events) => {
      metaEvents = events;
    });
    return unsub;
  });

  const threadWatchEffective = $derived.by(() => {
    const lists = threadWatchListsFromMetadata(metaEvents);
    return effectiveThreadWatchState(event, {
      followList: lists.follow,
      notifMuteList: lists.notifMute,
      mute: $muteState
    });
  });
  const eventHidden = $derived(
    eventHiddenOnMuteList(event, pickLatestReplaceable(metaEvents, KIND.MUTE)) ||
      threadWatchEffective.hidden
  );
  /** Quote opens compose with a NIP-18 `q` seed (own posts are fine to quote). */
  const showQuote = $derived(event.kind !== KIND.DELETION);
  const showBroadcast = $derived(!!$session.pubkey);
  const hasMyRepost = $derived(!!myRepost);
  const showCopyEvent = $derived(
    canCopyEventToCompose(event.kind) ||
      canReplaceOwnWikiEvent(event, $session.pubkey) ||
      canReplaceOwnDirectoryEvent(event, $session.pubkey)
  );
  /** Own replaceable/addressable → "Replace"; others → "Clone". */
  const copyEventLabel = $derived(
    isOwnEvent && (isReplaceableKind(event.kind) || isAddressableKind(event.kind))
      ? 'Replace this event'
      : 'Clone this event'
  );
  const showEditEvent = $derived(canEditAsShortNote(event, $session.pubkey));
  /** Fork is for others' wiki/spec; own articles use Replace (one d per author+kind). */
  const showForkEvent = $derived(canForkWikiEvent(event.kind) && !isOwnEvent);
  const showRequestMerge = $derived(canRequestWikiMerge(event, $session.pubkey));
  const showDefer = $derived(canDeferToWikiEvent(event, $session.pubkey));
  const showCreateRedirect = $derived(isWikiOrSpecKind(event.kind));
  /** Own events (except kind-5 itself) can be NIP-09 deleted. */
  const showDeleteEvent = $derived(isOwnEvent && event.kind !== KIND.DELETION);
  const showDeletePublication = $derived(showDeleteEvent && event.kind === KIND.PUBLICATION);
  const eventIdKey = $derived(event.id?.trim().toLowerCase() ?? '');
  const isTranslated = $derived(!!eventIdKey && !!$eventTranslations[eventIdKey]);
  const translatePending = $derived(!!eventIdKey && !!$eventTranslationPending[eventIdKey]);
  const canTranslate = $derived(!!eventIdKey && !!translatableBody(event).trim());
  let deferPending = $state(false);
  let deletePending = $state(false);
  let deleteTreePending = $state(false);
  let folderPickerOpen = $state(false);
  let folderPickerLoading = $state(false);
  let folderPickerBusy = $state<string | null>(null);
  let ownedFolders = $state<Event[]>([]);
  /** Signed-in users can file this event (or nest a folder) into one of their 30045 dirs. */
  const showAddToFolder = $derived(!!$session.pubkey && event.kind !== KIND.DELETION);

  async function translateThisEvent(): Promise<void> {
    if (translatePending || !canTranslate) return;
    close();
    const result = await toggleEventTranslation(event);
    if (result.ok) return;
    if (result.reason === 'already-in-language') {
      showNotice(
        `Already in ${translateDisplayName(result.language ?? 'en')}`,
        true
      );
      return;
    }
    if (result.reason === 'empty') {
      showNotice('Nothing to translate.');
      return;
    }
    showNotice('Translation failed. Check your connection and try again.');
  }

  async function openFolderPicker(): Promise<void> {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    folderPickerOpen = true;
    folderPickerLoading = true;
    try {
      ownedFolders = await listOwnedDirectories($session.pubkey);
    } catch {
      ownedFolders = [];
      showNotice('Could not load your folders.');
    } finally {
      folderPickerLoading = false;
    }
  }

  async function addToFolder(folder: Event): Promise<void> {
    if (folderPickerBusy) return;
    const key = folder.id;
    folderPickerBusy = key;
    try {
      if (directoryContainsPublication(folder, event)) {
        showNotice(`Already in /${directoryDTag(folder) || 'folder'}`, true);
        close();
        return;
      }
      const result = await addMemberToDirectory(folder, event);
      if ('error' in result) {
        showNotice(result.error);
        return;
      }
      showNotice(`Added to /${directoryDTag(result) || directoryExplorerTitle(result)}`, true);
      close();
    } finally {
      folderPickerBusy = null;
    }
  }

  function openComposeCopy(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    window.location.hash = `#/compose?copy=${event.id.toLowerCase()}`;
  }

  function openComposeQuote(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    window.location.hash = `#/compose?quote=${event.id.toLowerCase()}`;
  }

  function openComposeEdit(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    window.location.hash = `#/compose?edit=${event.id.toLowerCase()}`;
  }

  function openComposeFork(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    window.location.hash = `#/compose?fork=${event.id.toLowerCase()}`;
  }

  function openComposeMerge(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    window.location.hash = `#/compose?merge=${event.id.toLowerCase()}`;
  }

  function openComposeRedirect(): void {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    warmNavEvent(event);
    close();
    const d = event.tags.find((t) => t[0] === 'd')?.[1]?.trim() ?? '';
    const a = eventAddress(event);
    const q = new URLSearchParams({
      kind: String(KIND.WIKI_REDIRECT),
      d,
      a
    });
    window.location.hash = `#/compose?${q.toString()}`;
  }

  async function publishDeferral(): Promise<void> {
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    if (deferPending) return;
    const draft = wikiDeferPublishDraft(event);
    if (!draft) {
      showNotice('Could not build a deference for this article.');
      close();
      return;
    }
    deferPending = true;
    try {
      const signed = await signUnsigned(draft);
      if (!signed) {
        consumeSignFailure();
        showNotice('Deference was not signed.');
        return;
      }
      const wrote = await publishSigned(signed);
      if (!wrote) {
        showNotice('Deference was signed, but no relay accepted it.');
        return;
      }
      showNotice('Deferred to this version.', true);
      close();
    } finally {
      deferPending = false;
    }
  }

  $effect(() => {
    const target = event;
    const pubkey = $session.pubkey;
    if (!showRepost || !pubkey || !target?.id) {
      myRepost = null;
      return;
    }
    let cancelled = false;
    myRepost = null;
    void fetchRepostsForId(target.id, 40, (cached) => {
      if (cancelled) return;
      myRepost = myRepostOf(cached, pubkey, target);
    }).then((hits) => {
      if (cancelled) return;
      myRepost = myRepostOf(hits, pubkey, target);
    });
    return () => {
      cancelled = true;
    };
  });
  /** Prefer an explicit reader share URL; otherwise the Alexandria document (or njump). */
  const hyperlink = $derived.by(() => {
    const explicit = shareUrl.trim();
    if (explicit) return explicit;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    if (
      event.kind === KIND.PUBLICATION ||
      event.kind === KIND.SECTION ||
      event.kind === KIND.WIKI ||
      event.kind === KIND.SPEC ||
      event.kind === KIND.LONG_FORM
    ) {
      return `${origin}/#${libraryDocumentPath(event)}`;
    }
    return njumpUrl;
  });

  function refreshPlace(measured?: { width: number; height: number }): void {
    if (!root) return;
    let next = placeMenuPanel(root, measured);
    if (preferStart) {
      const r = root.getBoundingClientRect();
      const w = measured?.width ?? 200;
      if (window.innerWidth - r.left - 8 >= w) {
        next = {
          ...next,
          side: 'start',
          left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
        };
      }
    }
    place = next;
  }

  /** After paint, measure the real panel and flip/clamp so it stays on-screen. */
  function refinePlace(): void {
    if (!root || !panel) return;
    const rect = panel.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    refreshPlace({ width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(ptr.text);
      copied = true;
      linkCopied = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        copied = false;
        close();
      }, 900);
    } catch {
      close();
    }
  }

  async function copyShareLink(): Promise<void> {
    if (!hyperlink) return;
    try {
      await navigator.clipboard.writeText(hyperlink);
      linkCopied = true;
      copied = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        linkCopied = false;
        close();
      }, 900);
    } catch {
      close();
    }
  }

  function toggle(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (!open) refreshPlace();
    open = !open;
    if (!open) {
      copied = false;
      linkCopied = false;
      reposted = false;
      clearTimeout(timer);
    }
  }

  function close(): void {
    open = false;
    reposted = false;
    folderPickerOpen = false;
    folderPickerBusy = null;
  }

  function openInThread(e: MouseEvent): void {
    e.stopPropagation();
    warmNavEvent(event);
    const modified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
    if (modified) {
      close();
      return;
    }
    e.preventDefault();
    close();
    window.location.hash = threadHref;
  }

  async function repost(): Promise<void> {
    if (repostPending || isOwnEvent) return;
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    if (myRepost) {
      await deleteRepost();
      return;
    }
    repostPending = true;
    try {
      const signed = await signUnsigned(repostDraft(event));
      if (!signed) {
        showNotice(consumeSignFailure() ?? 'The repost could not be signed.');
        return;
      }
      const wrote = await publishSigned(signed);
      if (!wrote) {
        showNotice('The repost was signed, but no relay accepted it.');
        return;
      }
      myRepost = signed;
      rememberEvents([signed]);
      bumpBoostPaint();
      reposted = true;
      showNotice('Reposted.', true);
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        reposted = false;
        close();
      }, 900);
    } finally {
      repostPending = false;
    }
  }

  async function deleteRepost(): Promise<void> {
    const target = myRepost;
    if (repostPending || !target) return;
    repostPending = true;
    try {
      const signed = await signUnsigned(deletionDraft(target));
      if (!signed) {
        showNotice(consumeSignFailure() ?? 'The deletion could not be signed.');
        return;
      }
      const wrote = await publishSigned(signed);
      if (!wrote) {
        showNotice('The deletion was signed, but no relay accepted it.');
        return;
      }
      rememberDeletedTarget(target, signed);
      void cacheDeleteEvent(target.id);
      myRepost = null;
      bumpBoostPaint();
      reposted = false;
      showNotice('Repost deleted.', true);
      clearTimeout(timer);
      timer = window.setTimeout(() => close(), 900);
    } finally {
      repostPending = false;
    }
  }

  async function deleteThisEvent(): Promise<void> {
    if (deletePending || !showDeleteEvent) return;
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    deletePending = true;
    try {
      const signed = await signUnsigned(deletionDraft(event));
      if (!signed) {
        showNotice(consumeSignFailure() ?? 'The deletion could not be signed.');
        return;
      }
      const wrote = await publishSigned(signed);
      if (!wrote) {
        showNotice('The deletion was signed, but no relay accepted it.');
        return;
      }
      rememberDeletedTarget(event, signed);
      void cacheDeleteEvent(event.id);
      showNotice('Event deleted.', true);
      clearTimeout(timer);
      timer = window.setTimeout(() => close(), 900);
    } finally {
      deletePending = false;
    }
  }

  async function deleteEntirePublication(): Promise<void> {
    if (deleteTreePending || !showDeletePublication) return;
    if (!$session.pubkey) {
      close();
      openLoginDialog();
      return;
    }
    if (
      !window.confirm(
        'Delete this publication and every chapter and subsection you authored? This cannot be undone.'
      )
    ) {
      return;
    }
    deleteTreePending = true;
    try {
      const result = await deleteOwnPublicationTree(event, $session.pubkey, {
        onProgress: (message) => showNotice(message, true)
      });
      if (!result.ok) {
        showNotice(result.error ?? 'The publication could not be deleted.');
        return;
      }
      showNotice(
        `Deleted ${result.deleted} publication event${result.deleted === 1 ? '' : 's'}.`,
        true
      );
      close();
    } finally {
      deleteTreePending = false;
    }
  }

  async function onFollowThread(): Promise<void> {
    if (threadActionPending || !showThreadFollow) return;
    if (threadWatchEffective.followed) {
      threadActionPending = true;
      try {
        await setThreadFollow(event, false);
      } finally {
        threadActionPending = false;
        close();
      }
      return;
    }
    if (threadWatchEffective.notifMuted || eventHidden) {
      const from = eventHidden ? 'hide' : 'notifMute';
      if (!window.confirm(conflictMessageForFollow(from))) return;
      threadActionPending = true;
      try {
        await setThreadFollow(event, true, { confirmConflict: true });
      } finally {
        threadActionPending = false;
        close();
      }
      return;
    }
    threadActionPending = true;
    try {
      await setThreadFollow(event, true);
    } finally {
      threadActionPending = false;
      close();
    }
  }

  async function onMuteThreadNotifs(): Promise<void> {
    if (threadActionPending || !showThreadNotifMute) return;
    if (threadWatchEffective.notifMuted) {
      threadActionPending = true;
      try {
        await setThreadNotifMute(event, false);
      } finally {
        threadActionPending = false;
        close();
      }
      return;
    }
    if (threadWatchEffective.followed) {
      if (!window.confirm(conflictMessageForNotifMute())) return;
      threadActionPending = true;
      try {
        await setThreadNotifMute(event, true, { confirmConflict: true });
      } finally {
        threadActionPending = false;
        close();
      }
      return;
    }
    threadActionPending = true;
    try {
      await setThreadNotifMute(event, true);
    } finally {
      threadActionPending = false;
      close();
    }
  }

  async function onHideEvent(): Promise<void> {
    if (threadActionPending || !showHideEvent) return;
    if (eventHidden) {
      threadActionPending = true;
      try {
        await unhideEventMembership(event);
      } finally {
        threadActionPending = false;
        close();
      }
      return;
    }
    if (threadWatchEffective.followed) {
      if (!window.confirm(conflictMessageForHide())) return;
    }
    const muteAuthor = window.confirm(
      'Also mute this author? Their events will be hidden and removed from the local cache.'
    );
    threadActionPending = true;
    try {
      await hideEventMembership(event, {
        muteAuthor,
        visibility: 'private',
        confirmConflict: threadWatchEffective.followed
      });
    } finally {
      threadActionPending = false;
      close();
    }
  }

  async function broadcast(): Promise<void> {
    if (broadcastPending) return;
    broadcastPending = true;
    try {
      const { accepted, attempted } = await broadcastEvent(event);
      if (!attempted) {
        showNotice('No write relays are available to broadcast to.');
        return;
      }
      if (!accepted) {
        showNotice('No relay accepted the broadcast.');
        return;
      }
      showNotice(
        accepted === 1
          ? 'Broadcast to 1 relay.'
          : `Broadcast to ${accepted} of ${attempted} relays.`,
        true
      );
      clearTimeout(timer);
      timer = window.setTimeout(() => close(), 900);
    } finally {
      broadcastPending = false;
    }
  }

  function onPanelClick(e: MouseEvent): void {
    const item = (e.target as HTMLElement | null)?.closest?.('.menu-item');
    if (!item) return;
    if (item instanceof HTMLAnchorElement) return;
    if (item.hasAttribute('data-copy-action')) return;
    queueMicrotask(close);
  }

  $effect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onReposition = () => {
      refinePlace();
    };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReposition);
    // Capture: reading pane / ToC may scroll inside nested containers.
    window.addEventListener('scroll', onReposition, true);
    const tick = requestAnimationFrame(() => {
      refinePlace();
      // Second frame: fonts/layout may still settle after first paint.
      requestAnimationFrame(refinePlace);
    });
    return () => {
      cancelAnimationFrame(tick);
      document.removeEventListener('pointerdown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  });
</script>

<div
  class={`menu-wrap event-more-menu ${className}`.trim()}
  class:event-more-menu-open={open}
  bind:this={root}
>
  <button
    class="btn btn-icon copy-pointer-btn"
    class:copy-pointer-btn-custom={!!trigger}
    type="button"
    title="More"
    aria-label="More actions"
    aria-expanded={open}
    aria-haspopup="menu"
    onclick={toggle}
  >
    {#if trigger}
      {@render trigger()}
    {:else}
      <span class="more-ellipsis" aria-hidden="true">⋯</span>
    {/if}
  </button>
  {#if open}
    <ul
      class="menu-panel menu-panel-fixed"
      bind:this={panel}
      style={`top:${place.top}px;left:${place.left}px;max-height:${place.maxHeight}px;overflow-y:auto`}
      role="menu"
      onclick={onPanelClick}
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
      }}
    >
      <li class="menu-heading" role="presentation" title={`Kind ${event.kind}`}>
        {eventKindDescription(event)}
      </li>
      {#if before}
        {@render before()}
      {/if}
      <li role="none">
        <button
          class="menu-item"
          type="button"
          role="menuitem"
          data-copy-action
          onclick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void copyShareLink();
          }}
        >
          {linkCopied ? 'Copied' : 'Copy hyperlink'}
        </button>
      </li>
      <li role="none">
        <button
          class="menu-item"
          type="button"
          role="menuitem"
          data-copy-action
          onclick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void copy();
          }}
        >
          {copied ? 'Copied' : ptr.label}
        </button>
      </li>
      {#if !isCurrentThreadOp}
        <li role="none">
          <a
            class="menu-item"
            role="menuitem"
            href={threadHref}
            onclick={openInThread}
          >
            Open in a thread
          </a>
        </li>
      {/if}
      {#if showForkEvent}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeFork();
            }}
          >
            Fork this event
          </button>
        </li>
      {/if}
      {#if showRequestMerge}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeMerge();
            }}
          >
            Request merge
          </button>
        </li>
      {/if}
      {#if showDefer}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={deferPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void publishDeferral();
            }}
          >
            {deferPending ? 'Deferring…' : 'Defer to this version'}
          </button>
        </li>
      {/if}
      {#if showCreateRedirect}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeRedirect();
            }}
          >
            Create redirect
          </button>
        </li>
      {/if}
      {#if showAddToFolder}
        <li role="none">
          {#if !folderPickerOpen}
            <button
              class="menu-item"
              type="button"
              role="menuitem"
              onclick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openFolderPicker();
              }}
            >
              Add to folder…
            </button>
          {:else}
            <div class="menu-item-static muted" role="presentation">Add to folder</div>
            {#if folderPickerLoading}
              <div class="menu-item-static muted" role="presentation">Loading folders…</div>
            {:else if !ownedFolders.length}
              <div class="menu-item-static muted" role="presentation">No folders yet</div>
            {:else}
              {#each ownedFolders as folder (folder.id)}
                {@const d = directoryDTag(folder) || folder.id.slice(0, 8)}
                {@const already = directoryContainsPublication(folder, event)}
                <button
                  class="menu-item menu-item-indent"
                  type="button"
                  role="menuitem"
                  disabled={already || folderPickerBusy === folder.id}
                  onclick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void addToFolder(folder);
                  }}
                >
                  {#if folderPickerBusy === folder.id}
                    Adding…
                  {:else if already}
                    /{d} ✓
                  {:else}
                    /{d}
                    <span class="muted"> — {directoryExplorerTitle(folder)}</span>
                  {/if}
                </button>
              {/each}
            {/if}
            <button
              class="menu-item"
              type="button"
              role="menuitem"
              onclick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                folderPickerOpen = false;
              }}
            >
              Back
            </button>
          {/if}
        </li>
      {/if}
      {#if showCopyEvent}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeCopy();
            }}
          >
            {copyEventLabel}
          </button>
        </li>
      {/if}
      {#if showEditEvent}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeEdit();
            }}
          >
            Edit this event
          </button>
        </li>
      {/if}
      {#if showThreadFollow}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={threadActionPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void onFollowThread();
            }}
          >
            {threadWatchEffective.followed ? 'Unfollow this thread' : 'Follow this thread'}
          </button>
        </li>
      {/if}
      {#if showThreadNotifMute}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={threadActionPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void onMuteThreadNotifs();
            }}
          >
            {threadWatchEffective.notifMuted
              ? 'Unmute thread notifications'
              : 'Mute this thread'}
          </button>
        </li>
      {/if}
      {#if showHideEvent}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={threadActionPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void onHideEvent();
            }}
          >
            {eventHidden ? 'Unhide this event' : 'Hide this event'}
          </button>
        </li>
      {/if}
      {#if showRepost}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={repostPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void repost();
            }}
          >
            {#if repostPending}
              {hasMyRepost ? 'Deleting…' : 'Reposting…'}
            {:else if hasMyRepost}
              Delete Repost
            {:else if reposted}
              Reposted
            {:else}
              Repost
            {/if}
          </button>
        </li>
      {/if}
      {#if showQuote}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openComposeQuote();
            }}
          >
            Quote
          </button>
        </li>
      {/if}
      {#if showBroadcast}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={broadcastPending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void broadcast();
            }}
          >
            {broadcastPending ? 'Broadcasting…' : 'Broadcast to your outboxes'}
          </button>
        </li>
      {/if}
      {#if showDeleteEvent}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={deletePending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void deleteThisEvent();
            }}
          >
            {deletePending ? 'Deleting…' : 'Delete this event'}
          </button>
        </li>
      {/if}
      {#if showDeletePublication}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={deleteTreePending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void deleteEntirePublication();
            }}
          >
            {deleteTreePending ? 'Deleting publication…' : 'Delete entire publication'}
          </button>
        </li>
      {/if}
      {#if canTranslate || isTranslated}
        <li role="none">
          <button
            class="menu-item"
            type="button"
            role="menuitem"
            disabled={translatePending}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void translateThisEvent();
            }}
          >
            {#if translatePending}
              Translating…
            {:else if isTranslated}
              Show original
            {:else}
              Translate this event
            {/if}
          </button>
        </li>
      {/if}
      <li role="none">
        <button
          class="menu-item"
          type="button"
          role="menuitem"
          onclick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openRawEvent(event);
            close();
          }}
        >
          View the raw event
        </button>
      </li>
      <li role="none">
        <a
          class="menu-item"
          role="menuitem"
          href={njumpUrl}
          target="_blank"
          rel="noopener noreferrer"
          onclick={(e) => {
            e.stopPropagation();
            close();
          }}
        >
          View on Njump
        </a>
      </li>
      {#if after}
        {@render after()}
      {/if}
    </ul>
  {/if}
</div>
