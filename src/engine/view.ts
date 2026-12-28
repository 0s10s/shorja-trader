import { cloneState, zeroGoods } from './helpers';
import type { GameState, PlayerId, PublicGameState } from './types';

/**
 * Build the state one player is allowed to see. Secrets are removed:
 *  - RNG state and the pre-rolled next-round environment,
 *  - the real weather of a round that has not resolved yet,
 *  - other players' sealed auction bids (own bid stays visible),
 *  - other players' tips and their truthfulness,
 *  - trade offers the viewer is not part of,
 *  - other players' ready flags, prices, cash, debt and stock.
 * Public sale prices are published in `lastReport.publicPrices` after each round.
 */
export function redactFor(state: GameState, viewerId: PlayerId): PublicGameState {
  const c = cloneState(state);

  const roundReady: Record<PlayerId, boolean> = {};
  if (c.roundReady[viewerId] !== undefined) roundReady[viewerId] = c.roundReady[viewerId];

  const players: GameState['players'] = {};
  for (const id of c.order) {
    const p = c.players[id];
    players[id] = id === viewerId ? p : { ...p, cash: 0, debt: 0, prices: {}, stock: zeroGoods() };
  }

  let auction = c.auction;
  if (auction) {
    const bids: typeof auction.bids = {};
    if (auction.bids[viewerId]) bids[viewerId] = auction.bids[viewerId];
    auction = { ...auction, bids };
  }

  return {
    ...c,
    rngState: 0,
    upcoming: null,
    round: c.round ? { ...c.round, weather: null } : null,
    auction,
    roundReady,
    tips: c.tips
      .filter((t) => t.playerId === viewerId)
      .map(({ truthful: _truthful, ...rest }) => rest),
    tradeOffers: c.tradeOffers.filter((o) => o.from === viewerId || o.to === viewerId),
    players,
  };
}
