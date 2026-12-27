<script lang="ts">
  import { untrack } from 'svelte';
  import type { Event } from 'nostr-tools';
  import {
    DEFAULT_EMBED_SEARCH_KINDS,
    EMBED_SEARCH_KINDS
  } from '$lib/compose-embed';
  import { searchEmbeddableEvents } from '$lib/compose-embed-search';
  import { kindDescription } from '$lib/kind-label';
  import UserBadge from './UserBadge.svelte';

  interface Props {
    open?: boolean;
    candidates?: Event[];
    isReply?: boolean;
    onClose?: () => void;
    onInsert: (event: Event) => void;
  }

  let {
    open = $bindable(false),
    candidates = [],
    isReply = false,
    onClose,
    onInsert
  }: Props = $props();

  let query = $state('');
  let selectedKinds = $state<number[]>([...DEFAULT_EMBED_SEARCH_KINDS]);
  let loading = $state(false);
  let error = $state('');
  let results = $state<Event[]>([]);
  let inputEl = $state<HTMLInputElement | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seq = 0;

  function close(): void {
    open = false;
    onClose?.();
  }

  function onBackdrop(e: MouseEvent): void {
    if (e.target === e.currentTarget) close();
  }

  function toggleKind(kind: number): void {
    selectedKinds = selectedKinds.includes(kind)
      ? selectedKinds.filter((item) => item !== kind)
      : [...selectedKinds, kind];
    if (!selectedKinds.length) selectedKinds = [...DEFAULT_EMBED_SEARCH_KINDS];
  }

  function excerpt(event: Event): string {
    const title = event.tags.find((tag) => tag[0] === 'title')?.[1]?.trim();
    if (title) return title;
    const text = (event.content ?? '').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 140) : kindDescription(event.kind);
  }

  async function lookup(raw: string, kinds: number[], ticket: number): Promise<void> {
    loading = true;
    error = '';
    try {
      const hits = await searchEmbeddableEvents(raw, kinds, { candidates });
      if (ticket !== seq) return;
      results = hits;
    } catch (err) {
      if (ticket !== seq) return;
      results = [];
      error = err instanceof Error ? err.message : 'Search failed.';
    } finally {
      if (ticket === seq) loading = false;
    }
  }

  function scheduleLookup(raw: string, kinds: number[]): void {
    if (timer) clearTimeout(timer);
    const ticket = ++seq;
    loading = true;
    error = '';
    timer = setTimeout(() => {
      timer = null;
      void lookup(raw, kinds, ticket);
    }, raw.trim() ? 280 : 0);
  }

  $effect(() => {
    if (!open) return;
    void candidates;
    scheduleLookup(query, selectedKinds);
  });

  $effect(() => {
    if (!open) {
      untrack(() => {
        query = '';
        selectedKinds = [...DEFAULT_EMBED_SEARCH_KINDS];
        results = [];
        error = '';
        loading = false;
        seq += 1;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      });
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    queueMicrotask(() => inputEl?.focus());
    return () => window.removeEventListener('keydown', onKey);
  });
</script>

{#if open}
  <div class="login-overlay" role="presentation" onclick={onBackdrop}>
    <div
      class="login-dialog card embed-picker"
      role="dialog"
      aria-modal="true"
      aria-labelledby="embed-picker-title"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="login-dialog-head">
        <h2 id="embed-picker-title">Embed an event</h2>
        <button class="btn" type="button" onclick={close}>Close</button>
      </header>
      <p class="muted embed-picker-hint">
        Search notes, comments, articles, wiki, and publications. A hit is inserted as a
        <code>nostr:</code> line.
        {#if isReply && !query.trim()}
          Thread events are listed first.
        {/if}
      </p>
      <div class="embed-picker-kinds" role="group" aria-label="Event kinds">
        {#each EMBED_SEARCH_KINDS as kind (kind)}
          <label class="embed-picker-kind">
            <input
              type="checkbox"
              checked={selectedKinds.includes(kind)}
              onchange={() => toggleKind(kind)}
            />
            {kind} {kindDescription(kind)}
          </label>
        {/each}
      </div>
      <input
        bind:this={inputEl}
        class="embed-picker-search"
        type="search"
        placeholder="Search, or paste note1 / nevent / naddr"
        aria-label="Search events to embed"
        bind:value={query}
      />
      {#if loading}
        <p class="muted">Searching…</p>
      {:else if error}
        <p class="embed-picker-error" role="alert">{error}</p>
      {:else if !results.length}
        <p class="muted">No matching events.</p>
      {:else}
        <ul class="embed-picker-results">
          {#each results as event (event.id)}
            <li>
              <button
                class="embed-picker-hit"
                type="button"
                onclick={() => {
                  onInsert(event);
                  close();
                }}
              >
                <span class="embed-picker-kindline">{event.kind} {kindDescription(event.kind)}</span>
                <UserBadge pubkey={event.pubkey} compact />
                <span class="embed-picker-excerpt">{excerpt(event)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
{/if}

<style>
  .embed-picker {
    width: min(36rem, 100%);
    max-height: min(90dvh, 44rem);
    overflow: auto;
  }
  .embed-picker-hint {
    margin: 0;
    font-size: 0.85rem;
  }
  .embed-picker-kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 0.75rem;
  }
  .embed-picker-kind {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.82rem;
  }
  .embed-picker-search {
    font: inherit;
    padding: 0.45rem 0.55rem;
    border: 1px solid var(--rule, #ccc);
    border-radius: var(--radius, 0.35rem);
    background: var(--surface, #fff);
    color: inherit;
  }
  .embed-picker-error {
    margin: 0;
    color: var(--danger, #a33);
  }
  .embed-picker-results {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }
  .embed-picker-hit {
    width: 100%;
    display: grid;
    gap: 0.2rem;
    text-align: left;
    font: inherit;
    padding: 0.45rem 0.55rem;
    border: 1px solid var(--rule, #ccc);
    border-radius: var(--radius, 0.35rem);
    background: var(--surface, #fff);
    color: inherit;
    cursor: pointer;
  }
  .embed-picker-kindline {
    font-size: 0.75rem;
    opacity: 0.7;
  }
  .embed-picker-excerpt {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
