<script lang="ts">
  import type { Event } from 'nostr-tools';
  import CommentThread from './CommentThread.svelte';
  import ThreadCompose from './ThreadCompose.svelte';
  import WorkAttributionRows from './WorkAttributionRows.svelte';
  import {
    canOfferKind1Reply,
    nestComments,
    stableThreadNode,
    threadNodeKey,
    threadRootKeys,
    type ThreadNode,
    type WorkResponses
  } from '$lib/comments';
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
  import { isInkMarginComment } from '$lib/ink-margin';
  import { session } from '$lib/stores/session';
  import { openLoginDialog } from '$lib/stores/login-ui';
  import { closeOpCompose, opComposeId, opReplyToolbar, toggleOpCompose } from '$lib/stores/op-reply';
  import { publishComment } from '$lib/sign';
  import { commentDraft } from '$lib/drafts';
  import LoadingHint from './LoadingHint.svelte';

  interface Props {
    target: Event;
    responses: WorkResponses;
    /** Deep-link focus for ?comment= */
    focusId?: string;
    /** Show the leave-a-comment compose controls. */
    allowCompose?: boolean;
    /** Optional heading override (default Comments). */
    title?: string;
    /** True while the parent is still fetching this thread. */
    loading?: boolean;
  }

  let {
    target,
    responses,
    focusId = '',
    allowCompose = true,
    title = 'Comments',
    loading = false
  }: Props = $props();

  let replyOpenId = $state<string | null>(null);
  const quoteNodes = new Map<string, ThreadNode>();
  const otherNodes = new Map<string, ThreadNode>();
  let commentText = $state('');
  let commentImeta = $state<string[][]>([]);
  let commentEmoji = $state<string[][]>([]);
  let composeEl = $state<HTMLDivElement | null>(null);
  let localThread = $state<Event[]>([]);
  let posting = $state(false);
  let asKind1Reply = $state(false);
  let trustScoreTick = $state(0);
  let trustFofTick = $state(0);

  const trustPool = $derived([
    ...responses.thread,
    ...localThread,
    ...(responses.quotes ?? []),
    ...(responses.other ?? []),
    ...(responses.highlights ?? [])
  ]);
  const feedTrustCtx = $derived.by(() => {
    void trustScoreTick;
    void trustFofTick;
    void $trust;
    void $session.pubkey;
    return currentFeedTrustContext();
  });
  const feedTrustReady = $derived.by(() => {
    void trustScoreTick;
    return feedTrustScoresReady(trustPool, feedTrustCtx);
  });

  function trusted(events: Event[]): Event[] {
    return filterEventsByFeedTrust(events, feedTrustCtx, feedTrustReady);
  }

  $effect(() => {
    return trustedAssertions.subscribe(() => {
      trustScoreTick = trustedAssertions.getScoreVersion();
    });
  });

  $effect(() => {
    if (!$trust.enabled) return;
    const authors = feedAuthorPubkeys(trustPool);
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

  // Ink notes render beside the quoted text; keep them out of the reply list.
  const threadEvents = $derived(
    trusted(
      filterMuted([...responses.thread, ...localThread], $muteState).filter(
        (event) => !isInkMarginComment(event)
      )
    )
  );
  const quotes = $derived(trusted(filterMuted(responses.quotes ?? [], $muteState)));
  const other = $derived(trusted(filterMuted(responses.other ?? [], $muteState)));
  const highlights = $derived(trusted(filterMuted(responses.highlights ?? [], $muteState)));
  const zaps = $derived(responses.zaps ?? []);
  const boosts = $derived(responses.boosts ?? []);
  const bookmarks = $derived(filterMuted(responses.bookmarks ?? [], $muteState));
  const pins = $derived(filterMuted(responses.pins ?? [], $muteState));
  const bookmarkSets = $derived(filterMuted(responses.bookmarkSets ?? [], $muteState));
  const curations = $derived(filterMuted(responses.curations ?? [], $muteState));
  const labels = $derived(filterMuted(responses.labels ?? [], $muteState));
  const hasAttributions = $derived(
    bookmarks.length > 0 ||
      pins.length > 0 ||
      bookmarkSets.length > 0 ||
      curations.length > 0 ||
      labels.length > 0
  );
  const thread = $derived(nestComments(threadEvents, $muteState, threadRootKeys(target)));
  const offerKind1 = $derived(canOfferKind1Reply(target));
  const commentComposeOpen = $derived($opComposeId === target.id.toLowerCase());
  const replyOnToolbar = $derived($opReplyToolbar.has(target.id.toLowerCase()));

  $effect(() => {
    if (replyOpenId) closeOpCompose(target.id);
  });

  $effect(() => {
    if (!commentComposeOpen) return;
    replyOpenId = null;
    composeEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  function showPublished(event: Event): void {
    localThread = [...localThread.filter((e) => e.id !== event.id), event];
  }

  async function postComment(): Promise<boolean> {
    if (!$session.pubkey) {
      openLoginDialog();
      return false;
    }
    if (!commentText.trim() || posting) return false;
    posting = true;
    try {
      const partial = commentDraft(target, commentText.trim(), undefined, {
        asKind1Reply: offerKind1 && asKind1Reply
      });
      const published = await publishComment({
        ...partial,
        tags: [
          ...partial.tags,
          ...commentImeta.map((row) => [...row]),
          ...commentEmoji.map((row) => [...row])
        ]
      });
      if (!published) return false;
      showPublished(published);
      commentText = '';
      commentImeta = [];
      commentEmoji = [];
      closeOpCompose(target.id);
      asKind1Reply = false;
      return true;
    } finally {
      posting = false;
    }
  }

  const commentDraftScope = $derived(`comment:${target.id.toLowerCase()}`);
</script>

<section class="work-comments-panel">
  <h2 class="section-title">{title}</h2>

  {#if allowCompose}
    {#if $session.pubkey && commentComposeOpen}
      <div class="op-reply-compose" bind:this={composeEl}>
        <ThreadCompose
          bind:value={commentText}
          bind:imetaTags={commentImeta}
          bind:emojiTags={commentEmoji}
          bind:asKind1Reply
          draftScope={commentDraftScope}
          embedCandidates={[target, ...threadEvents]}
          {posting}
          {offerKind1}
          onSubmit={() => postComment()}
          onCancel={() => closeOpCompose(target.id)}
        />
      </div>
    {:else if $session.pubkey && !replyOnToolbar && !replyOpenId}
      <button
        class="btn btn-icon icon-action-btn thread-reply"
        type="button"
        aria-label="Reply"
        title="Reply"
        onclick={() => toggleOpCompose(target.id)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"
          />
        </svg>
      </button>
    {/if}
  {/if}

  {#if thread.length}
    <ul class="thread-list">
      {#each thread as node (threadNodeKey(node))}
        <CommentThread
          {node}
          {target}
          bind:replyOpenId
          focusId={focusId}
          onPublished={showPublished}
          {highlights}
          {zaps}
          {boosts}
        />
      {/each}
    </ul>
  {:else if loading}
    <LoadingHint message="Loading comments…" compact />
  {:else}
    <p class="muted">No comments yet.</p>
  {/if}

  {#if quotes.length}
    <h2 class="section-title work-comments-section-title">Quotes</h2>
    <ul class="thread-list">
      {#each quotes as event (event.id)}
        <CommentThread
          node={stableThreadNode(quoteNodes, event)}
          {target}
          bind:replyOpenId
          focusId={focusId}
          onPublished={showPublished}
          {highlights}
          {zaps}
          {boosts}
          lineEmbeds
        />
      {/each}
    </ul>
  {/if}

  {#if other.length || hasAttributions}
    <h2 class="section-title work-comments-section-title">Other responses</h2>
    {#if other.length}
      <ul class="thread-list">
        {#each other as event (event.id)}
          <CommentThread
            node={stableThreadNode(otherNodes, event)}
            {target}
            bind:replyOpenId
            focusId={focusId}
            onPublished={showPublished}
            {highlights}
            {zaps}
            {boosts}
            lineEmbeds
          />
        {/each}
      </ul>
    {/if}
    <WorkAttributionRows {bookmarks} {pins} {bookmarkSets} {curations} {labels} />
  {/if}
</section>
