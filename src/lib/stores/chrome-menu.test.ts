import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import { chromeMenu, closeChromeMenu, toggleChromeMenu } from './chrome-menu';

describe('chromeMenu', () => {
  it('opens one accordion and closes the other', () => {
    closeChromeMenu();
    toggleChromeMenu('top');
    expect(get(chromeMenu)).toBe('top');
    toggleChromeMenu('footer');
    expect(get(chromeMenu)).toBe('footer');
    toggleChromeMenu('footer');
    expect(get(chromeMenu)).toBe(null);
  });
});
