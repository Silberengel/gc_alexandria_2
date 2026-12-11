/**
 * URLs that arrive in Nostr events are untrusted.
 *
 * A token can hide an https address inside another scheme
 * (`javascript:…//https://player.example/abc`). A regex that only looks for the
 * host will match, and using that whole token as an href or iframe src runs
 * the script. Accept a value only when the URL parser says the entire string
 * is http(s).
 */

export function parseSafeHttpUrl(raw: string | null | undefined): URL | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url;
}

/** Canonical http(s) href, or null. Never the raw event string. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  return parseSafeHttpUrl(raw)?.href ?? null;
}
