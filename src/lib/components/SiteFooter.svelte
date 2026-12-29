<script lang="ts">
  import { link, location } from 'svelte-spa-router';
  import { appScrollTo } from '$lib/app-scroll';
  import { navigateReturn } from '$lib/nav-history';
  import { appearance } from '$lib/stores/appearance';
  import { session } from '$lib/stores/session';
  import { chromeMenu, closeChromeMenu, toggleChromeMenu } from '$lib/stores/chrome-menu';
  import { NARROW_CHROME_QUERY, observeNarrowChrome } from '$lib/narrow-chrome';
  import { loginDialogOpen, openLoginDialog, closeLoginDialog } from '$lib/stores/login-ui';
  import UserBadge from './UserBadge.svelte';
  import LoginDialog from './LoginDialog.svelte';

  let narrow = $state(
    typeof window !== 'undefined' && window.matchMedia(NARROW_CHROME_QUERY).matches
  );

  const path = $derived(($location ?? '').split('?')[0] || '');
  const onHome = $derived(path === '/' || path === '');
  const onSearch = $derived(path === '/search');
  const onDirectory = $derived(path.startsWith('/directory'));
  const onAbout = $derived(path.startsWith('/about'));
  const onContact = $derived(path.startsWith('/contact'));
  const onSettings = $derived(path.startsWith('/settings'));
  const onProfile = $derived(path.startsWith('/p/'));
  const dark = $derived($appearance.dark);
  const menuOpen = $derived($chromeMenu === 'footer');
  const panelHidden = $derived(narrow && !menuOpen);

  $effect(() => observeNarrowChrome((next) => {
    narrow = next;
  }));

  function goToTop(): void {
    closeChromeMenu();
    appScrollTo({ top: 0, behavior: 'smooth' });
  }

  function goBack(): void {
    closeChromeMenu();
    navigateReturn();
  }

  function toggleTheme(): void {
    appearance.setDark(!dark);
  }
</script>

<footer class="site-footer" aria-label="App" class:is-menu-open={menuOpen}>
  <button
    type="button"
    class="chrome-menu-btn site-footer-menu"
    aria-expanded={menuOpen}
    aria-controls="site-footer-panel"
    aria-label={menuOpen ? 'Close menu' : 'Menu'}
    onclick={() => toggleChromeMenu('footer')}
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

  <div class="site-footer-arrows">
    <button
      type="button"
      class="site-footer-btn site-footer-back"
      title="Back"
      aria-label="Back"
      disabled={onHome}
      onclick={() => goBack()}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
        <path
          d="M19 12H5M11 6l-6 6 6 6"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="site-footer-label">Back</span>
    </button>
    <button
      type="button"
      class="site-footer-btn site-footer-top"
      title="Go to top"
      aria-label="Go to top"
      onclick={goToTop}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
        <path
          d="M12 19V5M6 11l6-6 6 6"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="site-footer-label">Go to top</span>
    </button>
  </div>

  <div class="site-footer-panel" id="site-footer-panel" hidden={panelHidden}>
    <nav class="site-footer-nav">
      <a
        href="#/search"
        use:link
        class="site-footer-btn"
        title="Search"
        aria-label="Search"
        aria-current={onSearch ? 'page' : undefined}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="5.75" stroke="currentColor" stroke-width="1.75" />
          <path
            d="M15.5 15.5 20 20"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
        </svg>
        <span class="site-footer-label">Search</span>
      </a>
      <a
        href="#/directory"
        use:link
        class="site-footer-btn"
        title="Directory"
        aria-label="Directory"
        aria-current={onDirectory ? 'page' : undefined}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M3.5 7.5V18a1.5 1.5 0 0 0 1.5 1.5h14A1.5 1.5 0 0 0 20.5 18V9.5A1.5 1.5 0 0 0 19 8H11l-1.7-1.7A1.5 1.5 0 0 0 8.2 5.9H5A1.5 1.5 0 0 0 3.5 7.5Z"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linejoin="round"
          />
        </svg>
        <span class="site-footer-label">Directory</span>
      </a>
      <a
        href="#/about"
        use:link
        class="site-footer-btn"
        title="About"
        aria-label="About"
        aria-current={onAbout ? 'page' : undefined}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.75" />
          <path d="M12 10.5v5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
          <circle cx="12" cy="7.75" r="0.9" fill="currentColor" />
        </svg>
        <span class="site-footer-label">About</span>
      </a>
      <a
        href="#/contact"
        use:link
        class="site-footer-btn"
        title="Contact"
        aria-label="Contact"
        aria-current={onContact ? 'page' : undefined}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <rect
            x="3.5"
            y="5.5"
            width="17"
            height="13"
            rx="1.5"
            stroke="currentColor"
            stroke-width="1.75"
          />
          <path
            d="m4.5 7.5 7.5 5.5 7.5-5.5"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="site-footer-label">Contact</span>
      </a>
      <button
        type="button"
        class="site-footer-btn"
        title={dark ? 'Light theme' : 'Dark theme'}
        aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
        aria-pressed={dark}
        onclick={toggleTheme}
      >
        {#if dark}
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3.25" stroke="currentColor" stroke-width="1.75" />
            <path
              d="M12 3.5v2.2M12 18.3v2.2M4.9 6.5l1.6 1.6M17.5 15.9l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.9 17.5l1.6-1.6M17.5 8.1l1.6-1.6"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
            />
          </svg>
        {:else}
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
            <path
              d="M19.5 13.2A7.25 7.25 0 0 1 10.8 4.5 7.5 7.5 0 1 0 19.5 13.2Z"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linejoin="round"
            />
          </svg>
        {/if}
        <span class="site-footer-label">{dark ? 'Light theme' : 'Dark theme'}</span>
      </button>
      <a
        href="#/settings"
        use:link
        class="site-footer-btn"
        title="Settings"
        aria-label="Settings"
        aria-current={onSettings ? 'page' : undefined}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.75" />
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linejoin="round"
          />
        </svg>
        <span class="site-footer-label">Settings</span>
      </a>
      <span class="site-footer-sep" aria-hidden="true"></span>
    </nav>
    {#if $session.pubkey}
      <button
        type="button"
        class="site-footer-btn site-footer-signout-narrow"
        title="Sign out"
        aria-label="Sign out"
        hidden={!narrow}
        onclick={() => {
          closeChromeMenu();
          session.signOut();
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M14 4.5h4.5A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5H14M10.5 16.5 15 12l-4.5-4.5M15 12H4"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="site-footer-label">Sign out</span>
      </button>
    {/if}
  </div>

  <div class="site-footer-session">
    {#if $session.pubkey}
      <div class="site-footer-btn site-footer-profile" class:is-current={onProfile}>
        <UserBadge pubkey={$session.pubkey} avatarOnly />
      </div>
    {:else}
      <button
        type="button"
        class="site-footer-btn"
        disabled={$session.loading}
        title={$session.loading ? 'Signing in…' : 'Sign in'}
        aria-label={$session.loading ? 'Signing in…' : 'Sign in'}
        onclick={() => openLoginDialog()}
      >
        {#if $session.loading}
          <span class="jump-busy-spinner" aria-hidden="true"></span>
        {:else}
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
            <path
              d="M10 4.5H5.5A1.5 1.5 0 0 0 4 6v12a1.5 1.5 0 0 0 1.5 1.5H10M13.5 16.5 18 12l-4.5-4.5M18 12H8"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        {/if}
      </button>
    {/if}
    {#if $session.pubkey}
      <button
        type="button"
        class="site-footer-btn site-footer-signout-wide"
        title="Sign out"
        aria-label="Sign out"
        onclick={() => session.signOut()}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M14 4.5h4.5A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5H14M10.5 16.5 15 12l-4.5-4.5M15 12H4"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    {/if}
  </div>
</footer>

<LoginDialog open={$loginDialogOpen} onClose={closeLoginDialog} />
