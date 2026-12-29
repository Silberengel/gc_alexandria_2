<script lang="ts">
  import { onMount } from 'svelte';
  import { link, location } from 'svelte-spa-router';
  import { session } from '$lib/stores/session';
  import { topBarAutoHide } from '$lib/stores/top-bar-ui';
  import { chromeMenu, closeChromeMenu, toggleChromeMenu } from '$lib/stores/chrome-menu';
  import { NARROW_CHROME_QUERY, observeNarrowChrome } from '$lib/narrow-chrome';
  import { appScrollY, onAppScroll } from '$lib/app-scroll';
  import SearchForm from './SearchForm.svelte';

  let concealed = $state(false);
  let narrow = $state(
    typeof window !== 'undefined' && window.matchMedia(NARROW_CHROME_QUERY).matches
  );

  const path = $derived(($location ?? '').split('?')[0] || '');
  const onHome = $derived(path === '/' || path === '');
  const onPublications = $derived(path === '/publications' || path === '/publications/search');
  const onAudiobooks = $derived(path === '/audiobooks' || path === '/audiobooks/search');
  const onArticles = $derived(path === '/articles' || path === '/articles/search');
  const onWikiHub = $derived(path === '/wiki' || path === '/wiki/search');
  const onFeed = $derived(path.startsWith('/feed'));
  const onCompose = $derived(path.startsWith('/compose'));
  const signedIn = $derived(Boolean($session.pubkey));
  const autoHideOnScroll = $derived($topBarAutoHide);
  const menuOpen = $derived($chromeMenu === 'top');
  const navHidden = $derived(narrow && !menuOpen);

  $effect(() => observeNarrowChrome((next) => {
    narrow = next;
    if (!next) closeChromeMenu();
  }));

  $effect(() => {
    if (concealed) closeChromeMenu();
  });

  $effect(() => {
    if (!autoHideOnScroll) {
      concealed = false;
      document.documentElement.classList.remove('top-bar-concealed');
      return;
    }

    const TOP_SHOW = 48;
    const DELTA = 8;
    let lastY = appScrollY();
    let raf = 0;

    const apply = () => {
      raf = 0;
      const y = appScrollY();
      const dy = y - lastY;
      if (y <= TOP_SHOW) {
        concealed = false;
        lastY = y;
      } else if (Math.abs(dy) >= DELTA) {
        concealed = dy > 0;
        lastY = y;
      }
      document.documentElement.classList.toggle('top-bar-concealed', concealed);
    };

    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(apply);
    };

    // Fresh reader entry: start visible, then follow scroll direction.
    concealed = false;
    document.documentElement.classList.remove('top-bar-concealed');
    lastY = appScrollY();
    const stop = onAppScroll(onScroll, { passive: true });
    return () => {
      stop();
      if (raf) cancelAnimationFrame(raf);
      document.documentElement.classList.remove('top-bar-concealed');
    };
  });

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeChromeMenu();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (t instanceof Element && t.closest('.top-bar, .site-footer')) return;
      closeChromeMenu();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  });
</script>

<header class="top-bar top-bar-with-search" class:is-concealed={concealed} class:is-menu-open={menuOpen}>
  <div class="top-bar-lead">
    <button
      type="button"
      class="chrome-menu-btn top-bar-menu"
      aria-expanded={menuOpen}
      aria-controls="top-bar-nav"
      aria-label={menuOpen ? 'Close menu' : 'Menu'}
      onclick={() => toggleChromeMenu('top')}
    >
      {#if menuOpen}
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M6 6l12 12M18 6 6 18"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
        </svg>
      {:else}
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M4 7h16M4 12h16M4 17h16"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
        </svg>
      {/if}
    </button>
    <a class="brand" href="#/" use:link>
      <img src="/favicon.png" width="32" height="32" alt="" />
      <span>Library of Alexandria</span>
    </a>
  </div>
  <SearchForm class="top-bar-search" />
  <nav id="top-bar-nav" hidden={navHidden}>
    <div class="top-bar-nav-tabs">
      <a href="#/" use:link aria-current={onHome ? 'page' : undefined}>Home</a>
      <a href="#/publications" use:link aria-current={onPublications ? 'page' : undefined}
        >Publications</a
      >
      <a href="#/audiobooks" use:link aria-current={onAudiobooks ? 'page' : undefined}>Audiobooks</a>
      <a href="#/articles" use:link aria-current={onArticles ? 'page' : undefined}>Articles</a>
      <a href="#/wiki" use:link aria-current={onWikiHub ? 'page' : undefined}>Wiki</a>
      {#if signedIn}
        <a href="#/compose" use:link aria-current={onCompose ? 'page' : undefined}>Compose</a>
      {/if}
      <a href="#/feed" use:link aria-current={onFeed ? 'page' : undefined}>Feed</a>
    </div>
  </nav>
</header>
