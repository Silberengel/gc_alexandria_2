import { writable } from 'svelte/store';

/** Narrow chrome: at most one of the top or footer accordions is open. */
export type ChromeMenu = 'top' | 'footer' | null;

export const chromeMenu = writable<ChromeMenu>(null);

export function toggleChromeMenu(which: Exclude<ChromeMenu, null>): void {
  chromeMenu.update((cur) => (cur === which ? null : which));
}

export function closeChromeMenu(): void {
  chromeMenu.set(null);
}
