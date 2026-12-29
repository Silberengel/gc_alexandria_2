<script lang="ts">
  import type { Event } from 'nostr-tools';
  import { replaceableCoord } from '$lib/nostr/replaceable';
  import { eventSources } from '$lib/nostr/event-sources';
  import {
    downloadDetailsEventFile,
    showsDetailsDownloadButton
  } from '$lib/download-source';
  import {
    exportPublicationDownload,
    type PublicationDownloadFormat
  } from '$lib/publication-export';
  import {
    republishPublicationToWriteRelays,
    type RepublishProgress
  } from '$lib/publication-republish';
  import { cropRenderedUrlsInText } from '$lib/crop-url';
  import { session } from '$lib/stores/session';
  import { openLoginDialog } from '$lib/stores/login-ui';
  import { showNotice } from '$lib/stores/toast';
  import { opComposeId, registerOpReplyToolbar, toggleOpCompose } from '$lib/stores/op-reply';
  import { KIND } from '$lib/constants';
  import {
    isShortNoteEdited,
    onShortNoteEdits,
    shortNoteEditState,
    type ShortNoteEditState
  } from '$lib/short-note-edits';
  import { diffHasChanges, diffLines, type DiffLine } from '$lib/text-diff';
  import { formatAbsoluteTime, formatRelativeTime } from '$lib/relative-time';
  import CopyPointerButton from './CopyPointerButton.svelte';
  import LoadingHint from './LoadingHint.svelte';
  import HeartButton from './HeartButton.svelte';
  import BookmarkButton from './BookmarkButton.svelte';
  import TipButton from './TipButton.svelte';
  import AppHandlerIcon from './AppHandlerIcon.svelte';
  import { uniqueAppHandlers } from '$lib/app-handlers';
  import { muteState, filterMuted } from '$lib/mute';
  import { hasPublicationSection } from '$lib/metadata';
  import { placeMenuPanel, type MenuPlacement } from '$lib/menu-placement';

  type EditRevision = {
    edit: Event;
    index: number;
    lines: DiffLine[];
    hasChanges: boolean;
    relative: string;
    absolute: string;
  };

  interface Props {
    event: Event;
    /** Extra sources known at the call site (merged with tracked provenance). */
    found?: string | string[];
    /** When set, offer EPUB / PDF download beside the assembled book file. */
    getSeedEvents?: () => Event[];
    canExport?: boolean;
    /** NIP-89 kind-31990 handlers that advertise this work / kind (not social responses). */
    appHandlers?: Event[];
    /**
     * Metadata list only — nest inside another Details accordion (e.g. reader profile).
     * Skips toolbar, heart/reply, and the outer Details summary.
     */
    embedded?: boolean;
  }

  let {
    event,
    found,
    getSeedEvents,
    canExport = false,
    appHandlers = [],
    embedded = false
  }: Props = $props();
  const apps = $derived(uniqueAppHandlers(filterMuted(appHandlers, $muteState)));
  const replyOpen = $derived($opComposeId === event.id.toLowerCase());
  const canReply = $derived(!!$session.pubkey);
  /**
   * Signed-in readers can fan out a 30040 tree to their write relays.
   * Catalog stubs (no sections) have nothing to republish — hide the control.
   */
  const showRepublish = $derived(
    event.kind === KIND.PUBLICATION && hasPublicationSection(event) && !!$session.pubkey
  );

  let noteEditState = $state<ShortNoteEditState | null>(null);
  let noteEditTick = $state(0);

  $effect(() => {
    const ev = event;
    if (ev.kind !== KIND.TEXT_NOTE) {
      noteEditState = null;
      return;
    }
    return onShortNoteEdits(ev.id, () => {
      noteEditTick += 1;
    });
  });

  $effect(() => {
    const ev = event;
    void noteEditTick;
    if (ev.kind !== KIND.TEXT_NOTE) {
      noteEditState = null;
      return;
    }
    let cancelled = false;
    void shortNoteEditState(ev).then((state) => {
      if (!cancelled) noteEditState = state;
    });
    return () => {
      cancelled = true;
    };
  });

  /** Each author 1010 in time order, diffed against the previous text (original → … → latest). */
  const editRevisions = $derived.by((): EditRevision[] => {
    if (event.kind !== KIND.TEXT_NOTE || !noteEditState?.authorEdits.length) return [];
    const out: EditRevision[] = [];
    let prev = event.content ?? '';
    let n = 0;
    for (const edit of noteEditState.authorEdits) {
      const next = edit.content ?? '';
      if (next === prev) continue;
      n += 1;
      const lines = diffLines(prev, next);
      out.push({
        edit,
        index: n,
        lines,
        hasChanges: diffHasChanges(lines),
        relative: formatRelativeTime(edit.created_at),
        absolute: formatAbsoluteTime(edit.created_at)
      });
      prev = next;
    }
    return out;
  });
  const showEditDiffs = $derived(
    event.kind === KIND.TEXT_NOTE &&
      isShortNoteEdited(event, noteEditState?.latestAuthorEdit) &&
      editRevisions.length > 0
  );

  $effect(() => {
    if (embedded) return;
    return registerOpReplyToolbar(event.id);
  });

  function onReplyClick(): void {
    if (!canReply) {
      openLoginDialog();
      return;
    }
    toggleOpCompose(event.id);
  }
  /** NIP-01 coordinate — only replaceable (`kind:pubkey`) and addressable (`kind:pubkey:d`). */
  const coord = $derived(replaceableCoord(event));
  const sources = $derived.by(() => {
    const tracked = eventSources(event.id);
    const extra = !found ? [] : Array.isArray(found) ? found : found.split(/[\n,]+/).map((s) => s.trim());
    const set = new Set([...tracked, ...extra].filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  });

  const formats: { format: PublicationDownloadFormat; label: string }[] = [
    { format: 'epub', label: 'EPUB' },
    { format: 'pdf', label: 'PDF' }
  ];

  let busy = $state<PublicationDownloadFormat | 'source' | null>(null);
  let error = $state<string | null>(null);
  let republishing = $state(false);
  let republishProgress = $state<RepublishProgress | null>(null);
  const formatLabel = $derived(
    busy === 'epub'
      ? 'EPUB'
      : busy === 'pdf'
        ? 'PDF'
        : busy === 'source'
          ? 'file'
          : null
  );
  const showDownloadButton = $derived(showsDetailsDownloadButton(event.kind));
  /** Readable publications offer File / EPUB / PDF from the download icon. */
  const showPublicationDownloadMenu = $derived(event.kind === KIND.PUBLICATION && canExport);

  let downloadMenuOpen = $state(false);
  let downloadMenuRoot: HTMLDivElement | undefined = $state();
  let downloadMenuPanel: HTMLUListElement | undefined = $state();
  let downloadPlace: MenuPlacement = $state({
    side: 'end',
    up: false,
    top: 0,
    left: 0,
    maxHeight: 280
  });

  function refreshDownloadPlace(measured?: { width: number; height: number }): void {
    if (!downloadMenuRoot) return;
    downloadPlace = placeMenuPanel(downloadMenuRoot, measured);
  }

  function refineDownloadPlace(): void {
    if (!downloadMenuRoot || !downloadMenuPanel) return;
    const rect = downloadMenuPanel.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    refreshDownloadPlace({ width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
  }

  function closeDownloadMenu(): void {
    downloadMenuOpen = false;
  }

  function toggleDownloadMenu(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (!downloadMenuOpen) refreshDownloadPlace();
    downloadMenuOpen = !downloadMenuOpen;
  }

  function onDownloadMenuClick(e: MouseEvent): void {
    const item = (e.target as HTMLElement | null)?.closest?.('.menu-item');
    if (!item) return;
    queueMicrotask(closeDownloadMenu);
  }

  $effect(() => {
    if (!downloadMenuOpen) return;
    const onDoc = (e: PointerEvent) => {
      if (downloadMenuRoot && !downloadMenuRoot.contains(e.target as Node)) closeDownloadMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDownloadMenu();
    };
    const onReposition = () => {
      refineDownloadPlace();
    };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    const tick = requestAnimationFrame(() => {
      refineDownloadPlace();
      requestAnimationFrame(refineDownloadPlace);
    });
    return () => {
      cancelAnimationFrame(tick);
      document.removeEventListener('pointerdown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  });

  async function onExport(format: PublicationDownloadFormat): Promise<void> {
    if (!canExport || busy || republishing) return;
    busy = format;
    error = null;
    try {
      await exportPublicationDownload(event, format, getSeedEvents?.() ?? []);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = null;
    }
  }

  async function onDownloadSource(): Promise<void> {
    if (busy || republishing) return;
    busy = 'source';
    error = null;
    try {
      if (canExport && event.kind === KIND.PUBLICATION) {
        // Assembled book file — same pipeline as EPUB/PDF, saved as AsciiDoc.
        await exportPublicationDownload(event, 'adoc', getSeedEvents?.() ?? []);
      } else {
        downloadDetailsEventFile(event);
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = null;
    }
  }

  async function onRepublish(): Promise<void> {
    if (!showRepublish || busy || republishing) return;
    if (!$session.pubkey) {
      openLoginDialog();
      return;
    }
    republishing = true;
    error = null;
    republishProgress = {
      phase: 'collecting',
      done: 0,
      total: 0,
      message: 'Collecting publication indexes and sections…'
    };
    try {
      const result = await republishPublicationToWriteRelays(event, {
        seedEvents: getSeedEvents?.() ?? [],
        onProgress: (p) => {
          republishProgress = p;
        }
      });
      showNotice(result.error ?? republishProgress?.message ?? 'Done.', result.ok);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      error = message;
      showNotice(message);
    } finally {
      republishing = false;
    }
  }
</script>

{#snippet detailsList()}
  <dl class="details-list">
    <dt>Event id</dt>
    <dd><code>{event.id}</code></dd>
    {#if coord}
      <dt>Coordinate</dt>
      <dd><code>{coord}</code></dd>
    {/if}
    <dt>Where it was found</dt>
    <dd>
      {#if sources.length}
        <ul class="found-list">
          {#each sources as source}
            <li><code title={source}>{cropRenderedUrlsInText(source)}</code></li>
          {/each}
        </ul>
      {:else}
        <span class="muted">Not yet observed on a relay</span>
      {/if}
    </dd>
    {#if apps.length}
      <dt>Apps</dt>
      <dd>
        <p class="details-apps">
          {#each apps.slice(0, 24) as app, i (app.event.id)}
            {#if i > 0}<span class="details-apps-sep" aria-hidden="true">·</span>{/if}
            <AppHandlerIcon {app} />
          {/each}
          {#if apps.length > 24}
            <span class="details-apps-sep" aria-hidden="true">·</span>
            <span class="muted">+{apps.length - 24}</span>
          {/if}
        </p>
      </dd>
    {/if}
    {#if showEditDiffs}
        <dt>Edits</dt>
        <dd class="details-edits">
          <ol class="details-edit-list">
            {#each editRevisions as rev (rev.edit.id)}
              <li class="details-edit-item">
                <p class="details-edit-meta muted">
                  #{rev.index}
                  · kind 1010
                  {#if rev.relative}
                    ·
                    <time
                      datetime={new Date(rev.edit.created_at * 1000).toISOString()}
                      title={rev.absolute}>{rev.relative}</time
                    >
                  {/if}
                  · <code title={rev.edit.id}>{rev.edit.id.slice(0, 12)}…</code>
                </p>
                {#if rev.hasChanges}
                  <pre
                    class="details-edit-diff"
                    aria-label={`Diff for edit ${rev.index}`}
                  ><code
                      >{#each rev.lines as line, i (i)}<span
                          class="diff-line"
                          class:diff-add={line.type === 'add'}
                          class:diff-del={line.type === 'del'}
                          class:diff-same={line.type === 'same'}
                          >{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}{line.text}
</span>{/each}</code
                    ></pre
                  >
                {:else}
                  <p class="muted details-edit-empty">No line changes.</p>
                {/if}
              </li>
            {/each}
          </ol>
        </dd>
      {/if}
  </dl>
{/snippet}

{#if embedded}
  {@render detailsList()}
{:else}
  <div class="details-panel-wrap">
    {#if showRepublish}
      <div class="details-republish">
        <button
          class="btn"
          type="button"
          disabled={!!busy || republishing}
          onclick={() => void onRepublish()}
        >
          {republishing ? 'Republishing…' : 'Republish entire publication'}
        </button>
        <p class="muted details-republish-hint">
          Writes this index and every linked section to your outboxes in the background.
        </p>
      </div>
    {/if}
    <!-- Toolbar is absolute over the Details summary — keep it in this head so a
         preceding republish block cannot pull the icons up away from Details. -->
    <div class="details-panel-head" class:has-download={showDownloadButton}>
      <div class="details-toolbar">
        <TipButton {event} />
        <HeartButton {event} />
        <BookmarkButton {event} />
        <button
          class="btn btn-icon icon-action-btn thread-reply"
          type="button"
          aria-label={canReply ? (replyOpen ? 'Cancel reply' : 'Reply') : 'Sign in to reply'}
          title={canReply ? (replyOpen ? 'Cancel reply' : 'Reply') : 'Sign in to reply'}
          aria-expanded={replyOpen}
          onclick={onReplyClick}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path
              fill="currentColor"
              d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"
            />
          </svg>
        </button>
        {#if showDownloadButton}
          {#if showPublicationDownloadMenu}
            <div
              class="menu-wrap details-download-menu"
              class:event-more-menu-open={downloadMenuOpen}
              bind:this={downloadMenuRoot}
            >
              <button
                class="btn btn-icon icon-action-btn details-download"
                type="button"
                aria-label="Download"
                title="Download"
                aria-expanded={downloadMenuOpen}
                aria-haspopup="menu"
                disabled={!!busy || republishing}
                onclick={toggleDownloadMenu}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
                  <path
                    d="M12 4.5v10.2M8.2 11.2 12 15l3.8-3.8M5.5 18.5h13"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              {#if downloadMenuOpen}
                <ul
                  class="menu-panel menu-panel-fixed"
                  bind:this={downloadMenuPanel}
                  style={`top:${downloadPlace.top}px;left:${downloadPlace.left}px;max-height:${downloadPlace.maxHeight}px;overflow-y:auto`}
                  role="menu"
                  onclick={onDownloadMenuClick}
                  onkeydown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      closeDownloadMenu();
                    }
                  }}
                >
                  <li class="menu-heading" role="presentation">Download</li>
                  <li role="none">
                    <button
                      class="menu-item"
                      type="button"
                      role="menuitem"
                      disabled={!!busy || republishing}
                      onclick={() => void onDownloadSource()}
                    >
                      {busy === 'source' ? 'Downloading…' : 'Download as a file'}
                    </button>
                  </li>
                  {#each formats as opt (opt.format)}
                    <li role="none">
                      <button
                        class="menu-item"
                        type="button"
                        role="menuitem"
                        disabled={!!busy || republishing}
                        onclick={() => void onExport(opt.format)}
                      >
                        {busy === opt.format ? `Exporting ${opt.label}…` : opt.label}
                      </button>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {:else}
            <button
              class="btn btn-icon icon-action-btn details-download"
              type="button"
              aria-label="Download"
              title="Download"
              disabled={!!busy || republishing}
              onclick={() => void onDownloadSource()}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
                <path
                  d="M12 4.5v10.2M8.2 11.2 12 15l3.8-3.8M5.5 18.5h13"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          {/if}
        {/if}
        <CopyPointerButton {event} class="details-more-menu">
          {#snippet after()}
            {#if showRepublish}
              <li class="menu-sep" role="separator"></li>
              <li class="menu-heading" role="presentation">Relays</li>
              <li role="none">
                <button
                  class="menu-item"
                  type="button"
                  role="menuitem"
                  disabled={!!busy || republishing}
                  onclick={() => void onRepublish()}
                >
                  {republishing ? 'Republishing…' : 'Republish entire publication'}
                </button>
              </li>
            {/if}
            <li class="menu-sep" role="separator"></li>
            <li class="menu-heading" role="presentation">Download</li>
            <li role="none">
              <button
                class="menu-item"
                type="button"
                role="menuitem"
                disabled={!!busy || republishing}
                onclick={() => void onDownloadSource()}
              >
                {busy === 'source' ? 'Downloading…' : 'Download as a file'}
              </button>
            </li>
            {#if canExport}
              {#each formats as opt (opt.format)}
                <li role="none">
                  <button
                    class="menu-item"
                    type="button"
                    role="menuitem"
                    disabled={!!busy || republishing}
                    onclick={() => void onExport(opt.format)}
                  >
                    {busy === opt.format ? `Exporting ${opt.label}…` : opt.label}
                  </button>
                </li>
              {/each}
            {/if}
          {/snippet}
        </CopyPointerButton>
      </div>
      <details class="accordion details-panel">
        <summary>Details</summary>
        {@render detailsList()}
      </details>
    </div>
    {#if republishing && republishProgress}
      <LoadingHint message={republishProgress.message} compact />
    {:else if busy && formatLabel}
      <LoadingHint message="Exporting {formatLabel}… This can take a minute." compact />
    {:else if error}
      <p class="details-export-error" role="alert">{error}</p>
    {/if}
  </div>
{/if}
