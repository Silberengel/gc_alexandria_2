/**
 * Insert a found event into a compose draft as a `nostr:` citation.
 */
import { nip19, type Event } from 'nostr-tools';
import { KIND } from './constants';
import { isAddressableKind } from './nostr/replaceable';
import { firstTag } from './nostr/verify';

export const DEFAULT_EMBED_SEARCH_KINDS: readonly number[] = [
  KIND.TEXT_NOTE,
  KIND.DJOT,
  KIND.COMMENT
];

export const EMBED_SEARCH_KINDS: readonly number[] = [
  ...DEFAULT_EMBED_SEARCH_KINDS,
  KIND.LONG_FORM,
  KIND.WIKI,
  KIND.PUBLICATION,
  KIND.SECTION
];

export function normalizeEmbedSearchKinds(kinds: readonly number[] | undefined): number[] {
  const allowed = new Set(EMBED_SEARCH_KINDS);
  const selected = [...new Set((kinds ?? []).filter((kind) => allowed.has(kind)))];
  return selected.length ? selected : [...DEFAULT_EMBED_SEARCH_KINDS];
}

/** `nostr:naddr…` for addressable events, otherwise `nostr:nevent…`. */
export function embedReferenceLine(event: Event): string | null {
  try {
    if (isAddressableKind(event.kind)) {
      const identifier = firstTag(event, 'd') ?? '';
      return `nostr:${nip19.naddrEncode({
        kind: event.kind,
        pubkey: event.pubkey,
        identifier
      })}`;
    }
    if (!/^[0-9a-f]{64}$/i.test(event.id)) return null;
    return `nostr:${nip19.neventEncode({
      id: event.id.toLowerCase(),
      author: event.pubkey,
      kind: event.kind
    })}`;
  } catch {
    return null;
  }
}

/** Put the citation on its own line so the body renders as an embed. */
export function appendEmbedReference(content: string, event: Event): string {
  const ref = embedReferenceLine(event);
  if (!ref) return content;
  if (!content.trim()) return ref;
  if (content.includes(ref)) return content;
  return `${content.trimEnd()}\n\n${ref}`;
}
