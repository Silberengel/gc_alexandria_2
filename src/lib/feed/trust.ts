import type { Event } from 'nostr-tools';
import { shouldHideEventByGrapevine, type GrapevineTrustContext } from '../grapevine-rank';
import { followPubkeysFromMetadata } from '../mute';
import { getFollowsOfFollowsSet } from '../follows-of-follows';
import { hasKnownRank } from '../nip85-trusted-assertions';
import { session } from '../stores/session';
import { trust } from '../stores/trust';
import { trustedAssertions } from '../trusted-assertions';

/** Current GrapeRank gate for feed timelines and thread comments. */
export function currentFeedTrustContext(): GrapevineTrustContext {
  const snap = trust.snapshot();
  const viewerPubkey = session.getPubkey();
  return {
    trustFilterEnabled: snap.enabled,
    rankCutoff: snap.rankMin,
    viewerPubkey,
    followPubkeySet: followPubkeysFromMetadata(session.getMetadata()),
    followsOfFollowsSet: getFollowsOfFollowsSet(viewerPubkey),
    getScore: (pk) => trustedAssertions.getScore(pk)
  };
}

/**
 * Deny-by-default only after at least one GrapeRank score is known.
 * A dead scores relay must not empty the feed.
 */
export function feedTrustScoresReady(
  events: readonly { pubkey: string }[],
  ctx: GrapevineTrustContext = currentFeedTrustContext()
): boolean {
  if (!ctx.trustFilterEnabled) return false;
  if (trustedAssertions.hasKnownScores()) return true;
  return events.some((event) => hasKnownRank(ctx.getScore?.(event.pubkey)));
}

export function filterEventsByFeedTrust<T extends { pubkey: string }>(
  events: T[],
  ctx: GrapevineTrustContext,
  scoresReady: boolean
): T[] {
  if (!ctx.trustFilterEnabled || !scoresReady) return events;
  return events.filter((event) => !shouldHideEventByGrapevine(event, ctx));
}

export function feedAuthorPubkeys(events: readonly Event[]): string[] {
  return [...new Set(events.map((event) => event.pubkey.trim().toLowerCase()).filter(Boolean))];
}
