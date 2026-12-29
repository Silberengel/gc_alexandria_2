import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { firstTag } from './nostr/verify';

export const AUDIOBOOK_TYPE = 'audiobook';

/** Kind 30040 audiobook: `type=audiobook`. */
export function isAudiobookPublication(event: Event): boolean {
  if (event.kind !== KIND.PUBLICATION) return false;
  return (firstTag(event, 'type') ?? '').trim().toLowerCase() === AUDIOBOOK_TYPE;
}
