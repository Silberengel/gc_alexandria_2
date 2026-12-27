<script lang="ts">
  import type { Event } from 'nostr-tools';
  import { link } from 'svelte-spa-router';
  import Cover from './Cover.svelte';
  import UserBadge from './UserBadge.svelte';
  import {
    editionMetadata,
    formatAuthorLabel,
    formatPublicationType,
    type ProvenanceChip
  } from '$lib/publication-metadata';
  import { normalizeSubjectTag } from '$lib/metadata';
  import { KIND } from '$lib/constants';
  import {
    contentHeroFullUrl,
    contentHeroThumbUrl,
    coverFullImageUrl,
    coverImageUrl,
    wikiSpecHeroFullUrl,
    wikiSpecHeroThumbUrl
  } from '$lib/cover';
  import { coverPlaceholderUrl, coverTitle } from '$lib/cover-fallback';
  import { isLibraryCopyPubkey } from '$lib/hex';
  import { isRemoteImageMissing } from '$lib/image-reachable';
  import { isAllowedHref } from '$lib/markup';
  import { offersVerseStyling } from '$lib/bible-verse';
  import { openMediaViewer } from '$lib/stores/media-viewer';
  import VerseStylingToggle from './VerseStylingToggle.svelte';
  import type { Snippet } from 'svelte';
  import Stars from './Stars.svelte';
  import { isWikiOrSpecKind, loadWikiForks } from '$lib/wiki-fork';
  import { wikiHubKindLabel } from '$lib/wiki-hub';
  import {
    wikiAliasesFromRedirects,
    type WikiAliasLink
  } from '$lib/wiki-redirect';
  import { displayTitle, libraryDocumentPath } from '$lib/metadata';
  import { diffHasChanges, diffLines, type DiffLine } from '$lib/text-diff';
  import { mercuryFilter } from '$lib/nostr/mercury';
  import { relayPool } from '$lib/nostr/pool';
  import { wikiStack } from '$lib/nostr/selector';
  import { eventAddress } from '$lib/nostr/verify';
  import { rememberEvents } from '$lib/nostr/event-memory';
  import { pruneToLatestReplaceables } from '$lib/nostr/replaceable';

  interface Props {
    event: Event;
    /** Loaded sections — helps detect bible verse styling when the index lacks type tags. */
    sections?: Event[];
    /** Average on a 1–5 scale when the edition has scored ratings. */
    ratingAverage?: number;
    ratingCount?: number;
    /** Extra content in the meta column (e.g. People). */
    children?: Snippet;
    /** Type, sources, verse styling, and other fact rows. Hidden on feed threads. */
    showFacts?: boolean;
    /** Bibliographic summary under the header. Hidden on feed threads. */
    showSummary?: boolean;
    /** Smaller cover plate for feed threads. */
    compactCover?: boolean;
  }

  let {
    event,
    sections = [],
    ratingAverage,
    ratingCount = 0,
    children,
    showFacts = true,
    showSummary = true,
    compactCover = false
  }: Props = $props();
  const meta = $derived(editionMetadata(event));
  const isLongForm = $derived(event.kind === KIND.LONG_FORM);
  const isWikiOrSpec = $derived(isWikiOrSpecKind(event.kind));
  const wikiSpecKindLabel = $derived(isWikiOrSpec ? wikiHubKindLabel(event) : '');
  const showWikiAliases = $derived(isWikiOrSpec);

  let wikiAliases = $state<WikiAliasLink[]>([]);
  let forksFrom = $state<Event | null>(null);
  let forksFromHref = $state<string | null>(null);
  let forksOf = $state<Event[]>([]);
  let forksLoading = $state(false);
  let forkCompareId = $state<string | null>(null);
  /** Soft-404 / decode failures — hide the remote hero without waiting on confirm. */
  let brokenHeroUrl = $state('');

  $effect(() => {
    const ev = event;
    if (!isWikiOrSpecKind(ev.kind)) {
      wikiAliases = [];
      forksFrom = null;
      forksFromHref = null;
      forksOf = [];
      forksLoading = false;
      forkCompareId = null;
      return;
    }
    let cancelled = false;
    wikiAliases = [];
    forksLoading = true;
    forksFrom = null;
    forksFromHref = null;
    forksOf = [];
    forkCompareId = null;
    void loadWikiAliases(ev).then((hits) => {
      if (!cancelled) wikiAliases = hits;
    });
    void loadWikiForks(ev).then((hit) => {
      if (cancelled) return;
      forksFrom = hit.origin;
      forksFromHref = hit.originHref;
      forksOf = hit.forks;
      forksLoading = false;
    });
    return () => {
      cancelled = true;
    };
  });

  function forkHref(ev: Event): string {
    return `#${libraryDocumentPath(ev)}`;
  }

  /** before → after: green = added in after, red = removed from before. */
  function forkDiffLines(before: Event, after: Event): DiffLine[] {
    return diffLines(before.content ?? '', after.content ?? '');
  }

  function toggleForkCompare(id: string): void {
    forkCompareId = forkCompareId === id ? null : id;
  }

  async function loadWikiAliases(target: Event): Promise<WikiAliasLink[]> {
    const addr = eventAddress(target);
    const filter = { kinds: [KIND.WIKI_REDIRECT], '#a': [addr], limit: 80 };
    let hits = await mercuryFilter(filter).catch(() => [] as Event[]);
    if (!hits.length) {
      hits = await relayPool.query(wikiStack(), [filter], 4000).catch(() => [] as Event[]);
    }
    const redirects = pruneToLatestReplaceables(hits.filter((e) => e.kind === KIND.WIKI_REDIRECT));
    rememberEvents(redirects);
    return wikiAliasesFromRedirects(redirects, target);
  }
  const showVerseStyling = $derived(offersVerseStyling(event, sections));
  const showCardRating = $derived(
    typeof ratingAverage === 'number' && Number.isFinite(ratingAverage) && ratingCount > 0
  );

  const contentHero = $derived(contentHeroThumbUrl(event, sections));
  const contentHeroFull = $derived(contentHeroFullUrl(event, sections));
  const remoteCover = $derived(contentHero ?? coverImageUrl(event));
  const fullCover = $derived(contentHeroFull ?? coverFullImageUrl(event) ?? remoteCover);
  const generatedCover = $derived(coverPlaceholderUrl(event));
  /** Wiki/spec remote hero — `image`, body, or imeta (placeholder fills gaps). */
  const wikiSpecHero = $derived(isWikiOrSpec ? wikiSpecHeroThumbUrl(event) : undefined);
  const wikiSpecHeroFull = $derived(isWikiOrSpec ? wikiSpecHeroFullUrl(event) : undefined);
  const remoteBroken = $derived(Boolean(remoteCover && remoteCover === brokenHeroUrl));
  const liveRemoteCover = $derived(remoteBroken ? undefined : remoteCover);
  const wikiSpecBroken = $derived(Boolean(wikiSpecHero && wikiSpecHero === brokenHeroUrl));
  const liveWikiSpecHero = $derived(wikiSpecBroken ? undefined : wikiSpecHero);
  /**
   * Full-bleed landscape hero for articles + wiki/spec.
   * Publications keep the portrait side cover (books are vertical plates).
   */
  const showReadingHero = $derived(isLongForm || isWikiOrSpec);
  const heroSrc = $derived(
    isWikiOrSpec
      ? liveWikiSpecHero || generatedCover
      : isLongForm
        ? liveRemoteCover || generatedCover
        : ''
  );
  const heroFull = $derived(
    isWikiOrSpec
      ? liveWikiSpecHero
        ? wikiSpecHeroFull
        : generatedCover
      : isLongForm
        ? liveRemoteCover
          ? fullCover
          : generatedCover
        : undefined
  );
  const showGeneratedHero = $derived(
    (isLongForm && !liveRemoteCover) || (isWikiOrSpec && !liveWikiSpecHero)
  );
  const heroTitle = $derived(meta.titles[0] || coverTitle(event));
  const probeUrl = $derived(
    isWikiOrSpec ? wikiSpecHero || '' : isLongForm ? remoteCover || '' : ''
  );

  $effect(() => {
    const url = probeUrl.trim();
    const editionId = event.id;
    brokenHeroUrl = '';
    if (!url) return;
    let cancelled = false;
    void isRemoteImageMissing(url).then((missing) => {
      if (cancelled || event.id !== editionId) return;
      if (missing) brokenHeroUrl = url;
    });
    return () => {
      cancelled = true;
    };
  });

  function markHeroBroken(url: string): void {
    const key = url.trim();
    if (!key || brokenHeroUrl === key) return;
    brokenHeroUrl = key;
  }

  function scrollToRatings(): void {
    document.getElementById('edition-ratings')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function openHero(): void {
    const url = heroFull || heroSrc;
    if (!url) return;
    openMediaViewer({ url, title: heroTitle });
  }

  const facts = $derived.by(() => {
    const rows: { label: string; value: string; href?: string }[] = [];
    if (meta.type) rows.push({ label: 'Type', value: formatPublicationType(meta.type) });
    if (meta.publishedBy) rows.push({ label: 'Imprint', value: meta.publishedBy });
    if (meta.version) rows.push({ label: 'Version', value: `v${meta.version}` });
    if (event.kind === KIND.PUBLICATION && meta.sectionCount > 0) {
      rows.push({
        label: 'Length',
        value: `${meta.sectionCount} ${meta.sectionCount === 1 ? 'section' : 'sections'}`
      });
    }
    if (meta.releaseDate) rows.push({ label: 'Released', value: meta.releaseDate });
    return rows;
  });
  const hasLangTopics = $derived(Boolean(meta.language || meta.subjects.length));
  const hasAliases = $derived(showWikiAliases && wikiAliases.length > 0);
  const hasKinds = $derived(meta.affectedKinds.length > 0);
  /** Always surface fork rows for wiki/spec — too important to bury in Details. */
  const hasForkMeta = $derived(isWikiOrSpec);

  async function onProvenanceClick(chip: ProvenanceChip): Promise<void> {
    if (!chip.copyText) return;
    try {
      await navigator.clipboard.writeText(chip.copyText);
    } catch {
      /* ignore */
    }
  }
</script>

{#snippet metaTable(includeVerse: boolean)}
  {#if facts.length || hasKinds || hasLangTopics || hasAliases || hasForkMeta || meta.provenance.length || (includeVerse && showVerseStyling)}
    <dl class="edition-facts">
      {#each facts as fact}
        <div class="edition-fact">
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      {/each}
      {#if hasKinds}
        <div class="edition-fact edition-fact-wide">
          <dt>Kinds</dt>
          <dd>
            <ul class="edition-kind-list">
              {#each meta.affectedKinds as kind}
                <li>
                  <a
                    class="edition-inline-link"
                    href={`#/search?k=${encodeURIComponent(String(kind))}`}
                    use:link
                    title={`Find specs and wikis for kind ${kind}`}
                  >{kind}</a>
                </li>
              {/each}
            </ul>
          </dd>
        </div>
      {/if}
      {#if meta.provenance.length}
        <div class="edition-fact edition-fact-wide">
          <dt>Sources</dt>
          <dd>
            <ul class="edition-source-list">
              {#each meta.provenance as chip}
                <li>
                  {#if chip.search}
                    <a
                      class="edition-source-link"
                      href={`#/search?${chip.searchKey ?? 'identifier'}=${encodeURIComponent(chip.search)}`}
                      use:link
                      title={chip.copyText ? `Search · also copies ${chip.copyText}` : 'Search this identifier'}
                      onclick={() => void onProvenanceClick(chip)}
                    >{chip.label}</a>
                  {:else if chip.href && isAllowedHref(chip.href)}
                    <a
                      class="edition-source-link"
                      href={chip.href}
                      rel="noopener noreferrer"
                      target="_blank"
                    >{chip.label}</a>
                  {:else}
                    <span class="edition-source-label">{chip.label}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </dd>
        </div>
      {/if}
      {#if hasLangTopics || hasAliases}
        <div class="edition-fact edition-fact-lang-topics">
          {#if meta.language}
            <div class="edition-fact">
              <dt>Language</dt>
              <dd>
                <a
                  class="edition-inline-link"
                  href={`#/search?language=${encodeURIComponent(meta.language)}`}
                  use:link
                >{meta.language.toUpperCase()}</a>
              </dd>
            </div>
          {/if}
          {#if meta.subjects.length}
            <div class="edition-fact">
              <dt>Topics</dt>
              <dd>
                <ul class="edition-topic-list">
                  {#each meta.subjects.slice(0, 12) as subject}
                    {@const topic = normalizeSubjectTag(subject)}
                    {#if topic}
                      <li>
                        <a
                          class="edition-topic"
                          href={`#/search?subject=${encodeURIComponent(topic)}`}
                          use:link
                        >{topic}</a>
                      </li>
                    {/if}
                  {/each}
                </ul>
              </dd>
            </div>
          {/if}
          {#if hasAliases}
            <div class="edition-fact edition-fact-wide">
              <dt>Aliases</dt>
              <dd>
                <ul class="edition-alias-list">
                  {#each wikiAliases as alias (`${alias.href}:${alias.pubkey}`)}
                    <li class="edition-alias">
                      <UserBadge pubkey={alias.pubkey} avatarOnly compact />
                      <a
                        class="edition-topic"
                        href={`#${alias.href}`}
                        use:link
                        title={`Alias “${alias.alias}”`}
                      >{alias.alias}</a>
                    </li>
                  {/each}
                </ul>
              </dd>
            </div>
          {/if}
        </div>
      {/if}
      {#if hasForkMeta}
        <div class="edition-fact edition-fact-forks">
          <dt>Forked from</dt>
          <dd class="edition-forks">
            {#if forksLoading && !forksFrom && !forksFromHref}
              <span class="muted">Looking up origin…</span>
            {:else if forksFrom || forksFromHref}
              <div class="edition-fork-row">
                {#if forksFromHref}
                  <a
                    class="edition-fork-title"
                    href={forksFromHref.startsWith('#') ? forksFromHref : `#${forksFromHref}`}
                    use:link
                    >{forksFrom ? displayTitle(forksFrom) : 'Origin article'}</a
                  >
                {:else if forksFrom}
                  <a class="edition-fork-title" href={forkHref(forksFrom)} use:link
                    >{displayTitle(forksFrom)}</a
                  >
                {/if}
                {#if forksFrom}
                  <span class="muted">by</span>
                  <UserBadge pubkey={forksFrom.pubkey} compact />
                  <button
                    class="btn edition-fork-compare"
                    type="button"
                    aria-expanded={forkCompareId === forksFrom.id}
                    onclick={() => toggleForkCompare(forksFrom!.id)}
                    >{forkCompareId === forksFrom.id ? 'Hide differences' : 'Show differences'}</button
                  >
                  {#if forkCompareId === forksFrom.id}
                    {@const lines = forkDiffLines(forksFrom, event)}
                    {#if diffHasChanges(lines)}
                      <pre
                        class="edition-fork-diff"
                        aria-label="Diff from origin to this page"
                      ><code
                          >{#each lines as line, i (i)}<span
                              class="diff-line"
                              class:diff-add={line.type === 'add'}
                              class:diff-del={line.type === 'del'}
                              class:diff-same={line.type === 'same'}
                              >{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}{line.text}
</span>{/each}</code
                        ></pre
                      >
                    {:else}
                      <p class="muted edition-fork-empty">No content differences.</p>
                    {/if}
                  {/if}
                {/if}
              </div>
            {:else}
              <span class="muted">Not a fork of another page</span>
            {/if}
          </dd>
        </div>
        <div class="edition-fact edition-fact-forks">
          <dt>Forks of this page</dt>
          <dd class="edition-forks">
            {#if forksLoading && !forksOf.length}
              <span class="muted">Looking up forks…</span>
            {:else if forksOf.length}
              <ul class="edition-fork-list">
                {#each forksOf as fork (fork.id)}
                  <li class="edition-fork-row">
                    <a class="edition-fork-title" href={forkHref(fork)} use:link
                      >{displayTitle(fork)}</a
                    >
                    <span class="muted">by</span>
                    <UserBadge pubkey={fork.pubkey} compact />
                    <button
                      class="btn edition-fork-compare"
                      type="button"
                      aria-expanded={forkCompareId === fork.id}
                      onclick={() => toggleForkCompare(fork.id)}
                      >{forkCompareId === fork.id ? 'Hide differences' : 'Show differences'}</button
                    >
                    {#if forkCompareId === fork.id}
                      {@const lines = forkDiffLines(event, fork)}
                      {#if diffHasChanges(lines)}
                        <pre
                          class="edition-fork-diff"
                          aria-label={`Diff from this page to fork ${displayTitle(fork)}`}
                        ><code
                            >{#each lines as line, i (i)}<span
                                class="diff-line"
                                class:diff-add={line.type === 'add'}
                                class:diff-del={line.type === 'del'}
                                class:diff-same={line.type === 'same'}
                                >{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}{line.text}
</span>{/each}</code
                          ></pre
                        >
                      {:else}
                        <p class="muted edition-fork-empty">No content differences.</p>
                      {/if}
                    {/if}
                  </li>
                {/each}
              </ul>
            {:else}
              <span class="muted">No known forks</span>
            {/if}
          </dd>
        </div>
      {/if}
      {#if includeVerse && showVerseStyling}
        <div class="edition-fact edition-fact-control">
          <dt>verse-styling</dt>
          <dd><VerseStylingToggle /></dd>
        </div>
      {/if}
    </dl>
  {/if}
{/snippet}

{#if showReadingHero}
  <div
    class="edition-header edition-header-article"
    class:edition-header-wiki={isWikiOrSpec && event.kind === KIND.WIKI}
    class:edition-header-spec={isWikiOrSpec && event.kind === KIND.SPEC}
    class:edition-header-compact={compactCover}
  >
    <div class="reader-edition-hero" class:reader-edition-hero-generated={showGeneratedHero}>
      <figure class="section-hero">
        <button class="section-hero-zoom" type="button" title="View cover" onclick={openHero}>
          <img
            src={heroSrc}
            alt=""
            loading="eager"
            onerror={() => {
              if (probeUrl) markHeroBroken(probeUrl);
            }}
          />
        </button>
      </figure>
      <div class="reader-edition-hero-meta">
        {#if wikiSpecKindLabel}
          <p class="edition-doc-kind">{wikiSpecKindLabel}</p>
        {/if}
        <h1 class="section-heading">
          {#if meta.titles.length}
            {#each meta.titles as name, i}
              {#if i > 0}<span class="edition-title-sep"> · </span>{/if}
              <a
                class="edition-title-link"
                href={`#/search?title=${encodeURIComponent(name)}`}
                use:link>{name}</a
              >
            {/each}
          {:else}
            {heroTitle}
          {/if}
        </h1>
        {#if meta.authors.length}
          <p class="edition-reader-authors">
            {#each meta.authors as author, i}
              {#if i > 0}<span> · </span>{/if}
              <a
                class="edition-inline-link"
                href={`#/search?author=${encodeURIComponent(author.slug || author.name)}`}
                use:link
              >{formatAuthorLabel(author)}</a>
            {/each}
          </p>
        {/if}
        <p class="muted edition-reader-publisher">
          Published by <UserBadge pubkey={event.pubkey} />
          {#if isLibraryCopyPubkey(event.pubkey)}
            <span> · Library copy</span>
          {/if}
        </p>
      </div>
    </div>

    {#if showCardRating}
      <button
        class="edition-rating-hero"
        type="button"
        onclick={scrollToRatings}
        title="See ratings and reviews"
      >
        <span class="edition-rating-score">{ratingAverage!.toFixed(1)}</span>
        <Stars
          value={ratingAverage!}
          size={22}
          label={`${ratingAverage!.toFixed(1)} out of 5 from ${ratingCount} ${ratingCount === 1 ? 'rating' : 'ratings'}`}
        />
        <span class="edition-rating-count"
          >{ratingCount} {ratingCount === 1 ? 'rating' : 'ratings'}</span
        >
      </button>
    {/if}

    {#if showFacts}
      {@render metaTable(false)}
    {/if}

    {#if showSummary && meta.summary}
      <p class="edition-summary" class:edition-summary-rule={!children}>{meta.summary}</p>
    {/if}

    {#if children}
      {@render children()}
    {/if}
  </div>
{:else}
  <div
    class="edition-header"
    class:edition-header-wiki={event.kind === KIND.WIKI}
    class:edition-header-spec={event.kind === KIND.SPEC}
    class:edition-header-text-only={isWikiOrSpec && !liveWikiSpecHero}
    class:edition-header-compact={compactCover}
  >
    <div class="edition-hero">
      {#if !isWikiOrSpec}
        <div class="edition-cover">
          <Cover {event} {sections} enlargeOnClick />
        </div>
      {/if}
      <div class="edition-meta">
        {#if wikiSpecKindLabel}
          <p class="edition-doc-kind">{wikiSpecKindLabel}</p>
        {/if}
        <h1>
          {#if meta.titles.length}
            {#each meta.titles as name, i}
              {#if i > 0}<span class="edition-title-sep"> · </span>{/if}
              <a class="edition-title-link" href={`#/search?title=${encodeURIComponent(name)}`} use:link>{name}</a>
            {/each}
          {:else}
            Untitled
          {/if}
        </h1>

        {#if meta.authors.length}
          <p class="edition-authors">
            {#each meta.authors as author, i}
              {#if i > 0}<span> · </span>{/if}
              <a
                class="edition-inline-link"
                href={`#/search?author=${encodeURIComponent(author.slug || author.name)}`}
                use:link
              >{formatAuthorLabel(author)}</a>
            {/each}
          </p>
        {/if}

        {#if showCardRating}
          <button
            class="edition-rating-hero"
            type="button"
            onclick={scrollToRatings}
            title="See ratings and reviews"
          >
            <span class="edition-rating-score">{ratingAverage!.toFixed(1)}</span>
            <Stars
              value={ratingAverage!}
              size={22}
              label={`${ratingAverage!.toFixed(1)} out of 5 from ${ratingCount} ${ratingCount === 1 ? 'rating' : 'ratings'}`}
            />
            <span class="edition-rating-count"
              >{ratingCount} {ratingCount === 1 ? 'rating' : 'ratings'}</span
            >
          </button>
        {/if}

        <p class="muted edition-publisher">
          Published by <UserBadge pubkey={event.pubkey} />
          {#if isLibraryCopyPubkey(event.pubkey)}
            <span> · Library copy</span>
          {/if}
        </p>

        {#if showFacts}
          {@render metaTable(true)}
        {/if}

        {#if showSummary && meta.summary}
          <p class="edition-summary edition-summary-beside">{meta.summary}</p>
        {/if}
      </div>
    </div>

    {#if children}
      {@render children()}
    {/if}
  </div>
{/if}
