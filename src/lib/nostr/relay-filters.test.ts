import { describe, expect, it } from 'vitest';
import {
  AGGR_RELAY,
  BRAINSTORM_SEARCH_RELAY_URL,
  MERCURY_WSS
} from '../constants';
import {
  isTorOrI2pRelay,
  normalizeWebSocketRelay,
  webSocketRelays,
  writeWebSocketRelays
} from './relay-filters';

describe('Tor and I2P relays', () => {
  it('detects onion and i2p hosts', () => {
    expect(isTorOrI2pRelay('ws://abc.onion:7778/')).toBe(true);
    expect(isTorOrI2pRelay('wss://relay.example.i2p/')).toBe(true);
    expect(isTorOrI2pRelay('wss://nostr.land/')).toBe(false);
  });

  it('rewrites the retired Wheat host and drops app-blocked relays', () => {
    expect(normalizeWebSocketRelay('wss://wheat.happytavern.co')).toBe('wss://wheat.oslim.dev');
    expect(normalizeWebSocketRelay('wss://nostr21.com')).toBeNull();
    expect(normalizeWebSocketRelay('wss://relay.nsec.app/')).toBeNull();
    expect(webSocketRelays(['wss://nostr.land', 'wss://nostr21.com', 'wss://wheat.happytavern.co/'])).toEqual([
      'wss://nostr.land',
      'wss://wheat.oslim.dev'
    ]);
  });

  it('drops them from normalized and stack lists', () => {
    expect(normalizeWebSocketRelay('ws://cwx3zhyyu3x64b7u5xj63toy56eyo35ohzsaxjs5ko2ackpapqi3qhyd.onion:7778/')).toBeNull();
    expect(normalizeWebSocketRelay('wss://foo.b32.i2p/')).toBeNull();
    expect(
      webSocketRelays([
        'wss://nostr.land/',
        'ws://cwx3zhyyu3x64b7u5xj63toy56eyo35ohzsaxjs5ko2ackpapqi3qhyd.onion:7778/',
        'wss://secret.i2p/'
      ])
    ).toEqual(['wss://nostr.land']);
  });
});

describe('writeWebSocketRelays', () => {
  it('drops Mercury, aggregator, and Brainstorm relays', () => {
    expect(
      writeWebSocketRelays([
        'wss://nostr.land/',
        MERCURY_WSS,
        `${MERCURY_WSS}/`,
        `${MERCURY_WSS}/relay`,
        AGGR_RELAY,
        BRAINSTORM_SEARCH_RELAY_URL,
        'wss://thecitadel.nostr1.com'
      ])
    ).toEqual(['wss://nostr.land', 'wss://thecitadel.nostr1.com']);
  });
});

describe('normalizeRelayFilters NIP-50 search', () => {
  it('preserves search on Brainstorm-style filters', async () => {
    const { normalizeRelayFilters } = await import('./relay-filters');
    const out = normalizeRelayFilters([
      {
        kinds: [30040],
        search: 'pride observer:aa sort:rank include:spam',
        limit: 80
      }
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.search).toContain('observer:aa');
    expect(out[0]?.kinds).toEqual([30040]);
  });
});
