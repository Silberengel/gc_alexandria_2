<script lang="ts">
  import type { Event } from 'nostr-tools';
  import { link } from 'svelte-spa-router';
  import {
    bibleEditionLabel,
    biblePassageHref,
    biblePassageLabel,
    bibleVerseEdition,
    bibleVerseNumber,
    splitChallonerNote
  } from '$lib/bible-verse';
  import { eventHref } from '$lib/listing-table';

  interface Props {
    verses: Event[];
  }

  let { verses }: Props = $props();

  const heading = $derived(biblePassageLabel(verses) ?? '');
  const edition = $derived.by(() => {
    const naming = verses[0] ? bibleVerseEdition(verses[0]) : null;
    return naming ? bibleEditionLabel(naming) : '';
  });
  const href = $derived(biblePassageHref(verses) ?? (verses[0] ? eventHref(verses[0]) : null));
</script>

{#if verses.length}
  <article class="bible-passage-card">
    {#if heading}
      {#if href}
        <a class="bible-passage-heading" href={href} use:link>{heading}</a>
      {:else}
        <p class="bible-passage-heading">{heading}</p>
      {/if}
    {/if}
    <div class="bible-passage-verses">
      {#each verses as verse (verse.id)}
        {@const split = splitChallonerNote(verse.content)}
        {@const number = bibleVerseNumber(verse)}
        <div class="bible-passage-verse">
          {#if number != null}
            <span class="bible-passage-num">{number}</span>
          {/if}
          <div class="bible-passage-body">
            <p>{split.text}</p>
            {#if split.note}
              <p class="bible-passage-note">{split.note}</p>
            {/if}
          </div>
        </div>
      {/each}
    </div>
    {#if edition}
      <p class="bible-passage-edition muted">{edition}</p>
    {/if}
  </article>
{/if}

<style>
  .bible-passage-card {
    margin: 0.65rem 0;
    padding: 0.75rem 0.9rem 0.7rem;
    border: 1px solid color-mix(in srgb, var(--rule, #ccc) 80%, transparent);
    border-radius: 0.7rem;
    background: color-mix(in srgb, var(--surface, #fff) 88%, var(--accent, #8a6a3b) 12%);
  }
  .bible-passage-heading {
    display: inline-block;
    margin: 0 0 0.55rem;
    font-family: var(--font-serif, Georgia, serif);
    font-weight: 650;
    color: var(--accent, inherit);
    text-decoration: none;
  }
  a.bible-passage-heading:hover {
    text-decoration: underline;
  }
  .bible-passage-verses {
    display: grid;
    gap: 0.45rem;
  }
  .bible-passage-verse {
    display: grid;
    grid-template-columns: 1.6rem 1fr;
    gap: 0.45rem;
    align-items: start;
  }
  .bible-passage-num {
    font-family: var(--font-serif, Georgia, serif);
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--accent, inherit);
    padding-top: 0.2rem;
  }
  .bible-passage-body p {
    margin: 0;
    font-family: var(--font-serif, Georgia, serif);
    line-height: 1.45;
  }
  .bible-passage-note {
    margin-top: 0.25rem !important;
    font-style: italic;
    color: var(--text-muted);
    font-size: 0.9em;
  }
  .bible-passage-edition {
    margin: 0.55rem 0 0;
    font-size: 0.75rem;
  }
</style>
