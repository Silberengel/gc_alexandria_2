import type { Event } from 'nostr-tools';
import { GRAPEVINE_RANK_MIN_DEFAULT } from './constants';
import { shouldHideByGrapevineRank } from './grapevine-rank';
import { hasKnownRank, type TrustedAssertionScore } from './nip85-trusted-assertions';

/** Author-source chips on search / wiki listings. */
export type AuthorResultScope = 'all' | 'mine' | 'follows' | 'trusted';

export type AuthorScopeContext = {
  viewerPubkey?: string | null;
  followPubkeySet?: ReadonlySet<string> | Set<string>;
  /** Soft-pass unknown-rank FoF when Trust scope is on (search.feature). */
  followsOfFollowsSet?: ReadonlySet<string> | Set<string>;
  rankMin?: number;
  getScore?: (pubkey: string) => TrustedAssertionScore | null | undefined;
};

/** Default audience filter for search / wiki listings. */
export const DEFAULT_AUTHOR_RESULT_SCOPE: AuthorResultScope = 'trusted';

/** When the Settings Trust filter is off, listings start on All so every hit stays visible. */
export function defaultAuthorResultScope(trustEnabled: boolean): AuthorResultScope {
  return trustEnabled ? DEFAULT_AUTHOR_RESULT_SCOPE : 'all';
}

export function parseAuthorResultScope(raw: string | null | undefined): AuthorResultScope {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return DEFAULT_AUTHOR_RESULT_SCOPE;
  if (v === 'all' || v === 'anyone') return 'all';
  if (v === 'mine' || v === 'me') return 'mine';
  if (v === 'follows' || v === 'follow') return 'follows';
  if (v === 'trusted' || v === 'trust') return 'trusted';
  return DEFAULT_AUTHOR_RESULT_SCOPE;
}

/** True when Brainstorm/GrapeRank is known and ≥ the configured minimum. */
export function meetsMinimumTrustedRank(
  pubkey: string,
  getScore: ((pk: string) => TrustedAssertionScore | null | undefined) | undefined,
  rankMin = GRAPEVINE_RANK_MIN_DEFAULT
): boolean {
  const pk = pubkey.trim().toLowerCase();
  if (!pk || !getScore) return false;
  const score = getScore(pk);
  return hasKnownRank(score) && (score!.rank as number) >= rankMin;
}

export function filterEventsByAuthorScope(
  events: Event[],
  scope: AuthorResultScope,
  ctx: AuthorScopeContext
): Event[] {
  if (scope === 'all') return events;
  const me = (ctx.viewerPubkey ?? '').trim().toLowerCase();
  if (scope === 'mine') {
    if (!me) return [];
    return events.filter((e) => e.pubkey.toLowerCase() === me);
  }
  if (scope === 'follows') {
    const follows = ctx.followPubkeySet;
    if (!follows?.size) return [];
    return events.filter((e) => follows.has(e.pubkey.toLowerCase()));
  }
  // Trust chip = grapevine gate: self + follows never hidden; FoF soft-pass when unknown.
  return events.filter(
    (e) =>
      !shouldHideByGrapevineRank(e.pubkey, {
        trustFilterEnabled: true,
        rankCutoff: ctx.rankMin ?? GRAPEVINE_RANK_MIN_DEFAULT,
        viewerPubkey: ctx.viewerPubkey,
        followPubkeySet: ctx.followPubkeySet,
        followsOfFollowsSet: ctx.followsOfFollowsSet,
        getScore: ctx.getScore
      })
  );
}
