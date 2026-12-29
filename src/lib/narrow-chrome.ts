/** Phone / small-tablet chrome: top and footer menus become accordions. */
export const NARROW_CHROME_QUERY = '(max-width: 719px)';

export function observeNarrowChrome(onChange: (narrow: boolean) => void): () => void {
  if (typeof window === 'undefined') {
    onChange(false);
    return () => {};
  }
  const mq = window.matchMedia(NARROW_CHROME_QUERY);
  const apply = () => onChange(mq.matches);
  apply();
  mq.addEventListener('change', apply);
  return () => mq.removeEventListener('change', apply);
}
