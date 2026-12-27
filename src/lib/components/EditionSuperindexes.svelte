<script lang="ts">
  import type { Event } from 'nostr-tools';
  import { link } from 'svelte-spa-router';
  import { displayTitle, publicationPath } from '$lib/metadata';

  interface Props {
    parents?: Event[];
    /** Each path is outermost → nearest. */
    paths?: Event[][];
    /** Open the parent in the reader instead of its info page. */
    openReader?: boolean;
    onParent?: (parent: Event) => void;
  }

  let { parents = [], paths = [], openReader = false, onParent }: Props = $props();
  /** fetchSuperindexes is nearest-first; breadcrumbs read outermost → nearest. */
  const trails = $derived(paths.length ? paths : parents.length ? [[...parents].reverse()] : []);
  const extraCount = $derived(Math.max(0, trails.length - 1));
  const trailsKey = $derived(trails.map((trail) => trail.map((parent) => parent.id).join(':')).join('|'));
</script>

{#snippet trailList(trail: Event[])}
  <ul class="edition-superindexes-list">
    {#each trail as parent (parent.id)}
      <li>
        {#if onParent}
          <button
            class="edition-inline-link reader-ancestor-link"
            type="button"
            onclick={() => onParent(parent)}>{displayTitle(parent)}</button
          >
        {:else}
          <a
            class="edition-inline-link"
            href={`#${publicationPath(parent)}${openReader ? '?read=1' : ''}`}
            use:link>{displayTitle(parent)}</a
          >
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#if trails.length}
  <nav class="edition-superindexes" aria-label="Containing indexes">
    <p class="edition-superindexes-label muted">In</p>
    {@render trailList(trails[0]!)}
    {#if extraCount}
      {#key trailsKey}
        <details class="edition-superindexes-more">
          <summary>{extraCount} more</summary>
          {#each trails.slice(1) as trail, trailIndex (trail.map((parent) => parent.id).join(':') || trailIndex)}
            {@render trailList(trail)}
          {/each}
        </details>
      {/key}
    {/if}
  </nav>
{/if}
