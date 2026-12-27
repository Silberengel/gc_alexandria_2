<script lang="ts">
  import { untrack } from 'svelte';
  import { parseBibleSearchQuery } from '$lib/bible-reference';
  import { resolveBibleCitation, type BibleSearchHit } from '$lib/bible-verse-lookup';
  import BiblePassageCard from './BiblePassageCard.svelte';

  interface Props {
    open?: boolean;
    onClose?: () => void;
    onInsert: (hit: BibleSearchHit) => void;
  }

  let { open = $bindable(false), onClose, onInsert }: Props = $props();

  let query = $state('');
  let loading = $state(false);
  let error = $state('');
  let hit = $state<BibleSearchHit | null>(null);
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

  function insert(): void {
    if (!hit) return;
    onInsert(hit);
    close();
  }

  async function lookup(raw: string, ticket: number): Promise<void> {
    const citation = parseBibleSearchQuery(raw);
    if (!citation) {
      if (ticket !== seq) return;
      hit = null;
      error = raw.trim()
        ? 'Use a citation with a chapter or verse, e.g. DRB John 3:16 or KJV 1 Kings 2:1-12.'
        : '';
      loading = false;
      return;
    }
    loading = true;
    error = '';
    try {
      const result = await resolveBibleCitation(citation);
      if (ticket !== seq) return;
      if (!result.ok) {
        hit = null;
        error = result.message;
        return;
      }
      hit = result.hit;
    } catch (err) {
      if (ticket !== seq) return;
      hit = null;
      error = err instanceof Error ? err.message : 'Bible lookup failed.';
    } finally {
      if (ticket === seq) loading = false;
    }
  }

  function scheduleLookup(raw: string): void {
    if (timer) clearTimeout(timer);
    const ticket = ++seq;
    hit = null;
    error = '';
    if (!raw.trim()) {
      loading = false;
      return;
    }
    loading = true;
    timer = setTimeout(() => {
      timer = null;
      void lookup(raw, ticket);
    }, 280);
  }

  $effect(() => {
    if (!open) return;
    scheduleLookup(query);
  });

  $effect(() => {
    if (!open) {
      untrack(() => {
        query = '';
        hit = null;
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
      class="login-dialog card bible-picker"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bible-picker-title"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="login-dialog-head">
        <h2 id="bible-picker-title">Insert Bible verses</h2>
        <button class="btn" type="button" onclick={close}>Close</button>
      </header>
      <p class="muted bible-picker-hint">
        Douay-Rheims by default. Prefix with <code>DRB</code> or <code>KJV</code>, e.g.
        <code>KJV 1 Kings 2:1-12</code>.
      </p>
      <input
        bind:this={inputEl}
        class="bible-picker-search"
        type="search"
        placeholder="DRB or KJV John 3:16"
        aria-label="Bible citation"
        bind:value={query}
      />
      {#if loading}
        <p class="muted">Looking up verses…</p>
      {:else if error}
        <p class="bible-picker-error" role="alert">{error}</p>
      {:else if hit}
        <BiblePassageCard verses={hit.verses} />
        <button class="btn btn-primary" type="button" onclick={insert}>Insert {hit.label}</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .bible-picker {
    width: min(32rem, 100%);
    max-height: min(90dvh, 42rem);
  }
  .bible-picker-hint {
    margin: 0;
    font-size: 0.85rem;
  }
  .bible-picker-search {
    font: inherit;
    padding: 0.45rem 0.55rem;
    border: 1px solid var(--rule, #ccc);
    border-radius: var(--radius, 0.35rem);
    background: var(--surface, #fff);
    color: inherit;
  }
  .bible-picker-error {
    margin: 0;
    color: var(--danger, #a33);
  }
</style>
