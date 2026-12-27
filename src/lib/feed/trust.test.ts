import { describe, expect, it } from 'vitest';
import { filterEventsByFeedTrust } from './trust';

const SPAM = 'b'.repeat(64);
const FOLLOW = 'c'.repeat(64);

describe('filterEventsByFeedTrust', () => {
  it('hides unknown and low-rank authors once scores are ready', () => {
    const events = [{ pubkey: SPAM }, { pubkey: FOLLOW }];
    const kept = filterEventsByFeedTrust(
      events,
      {
        trustFilterEnabled: true,
        rankCutoff: 10,
        followPubkeySet: new Set([FOLLOW]),
        getScore: () => null
      },
      true
    );
    expect(kept.map((e) => e.pubkey)).toEqual([FOLLOW]);
  });

  it('does not hide anyone before scores are ready', () => {
    const events = [{ pubkey: SPAM }];
    expect(
      filterEventsByFeedTrust(
        events,
        { trustFilterEnabled: true, rankCutoff: 10, getScore: () => null },
        false
      )
    ).toHaveLength(1);
  });
});
