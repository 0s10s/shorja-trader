import { describe, expect, it } from 'vitest';
import {
  buyGoods,
  buyTip,
  buyWarehouseExpansion,
  RULES,
  setOnline,
  setPrices,
  setRoundReady,
  tick,
  usedSpace,
} from '../src/engine';
import { expectCode, newMatch, patchRound } from './helpers';

describe('buying and delivery', () => {
  it('charges goods + 2% transport now and delivers at the start of the next round', () => {
    let s = newMatch(2, { seed: 7 });
    expect(s.round!.event).toBeNull();

    s = buyGoods(s, 'p1', { ice: 10 }, 1000);
    // 10 × 2000 = 20,000 goods + 400 transport
    expect(s.players.p1.cash).toBe(1_000_000 - 20_400);
    expect(s.players.p1.stock.ice).toBe(0);
    expect(s.pending).toHaveLength(1);
    expect(s.pending[0]).toMatchObject({ playerId: 'p1', good: 'ice', qty: 10, arriveRound: 1, unitCost: 2000 });
    expect(s.roundBuys.ice).toBe(10);

    s = tick(s, 40_000);
    // round 1 started: delivery arrived, rent of round 0 charged
    expect(s.roundIndex).toBe(1);
    expect(s.players.p1.stock.ice).toBe(10);
    expect(s.pending).toHaveLength(0);
    expect(s.players.p1.cash).toBe(1_000_000 - 20_400 - 10_000);
    expect(s.players.p2.cash).toBe(1_000_000 - 10_000);
    const r = s.reports[0];
    expect(r.kind).toBe('round');
    expect(r.players.p1.revenue).toBe(0);
    expect(r.players.p1.rent).toBe(10_000);
    expect(r.players.p1.cashBeforeRound).toBe(1_000_000);
    expect(r.players.p1.cashAfter).toBe(1_000_000 - 20_400 - 10_000);
  });

  it('road closure: transport is 8% and goods arrive after two rounds', () => {
    let s = patchRound(newMatch(2, { seed: 7 }), 'heatwave', 'road_closure');
    s = buyGoods(s, 'p1', { ice: 10 }, 1000);
    expect(s.players.p1.cash).toBe(1_000_000 - 20_000 - 1600);
    expect(s.pending[0].arriveRound).toBe(2);

    s = tick(s, 40_000);
    expect(s.roundIndex).toBe(1);
    expect(s.players.p1.stock.ice).toBe(0);
    expect(s.pending).toHaveLength(1);

    s = tick(s, s.round!.deadline);
    expect(s.roundIndex).toBe(2);
    expect(s.players.p1.stock.ice).toBe(10);
  });

  it('late supplier: transport stays 2% and goods arrive after two rounds', () => {
    let s = patchRound(newMatch(2, { seed: 7 }), 'heatwave', 'late_supplier');
    s = buyGoods(s, 'p1', { ice: 10 }, 1000);
    expect(s.players.p1.cash).toBe(1_000_000 - 20_400);
    expect(s.pending[0].arriveRound).toBe(2);
    s = tick(s, 40_000);
    expect(s.players.p1.stock.ice).toBe(0);
    s = tick(s, s.round!.deadline);
    expect(s.players.p1.stock.ice).toBe(10);
  });

  it('validates orders (empty, bad quantity, cash)', () => {
    const s = newMatch(2, { seed: 7 });
    expectCode(() => buyGoods(s, 'p1', {}, 100), 'EMPTY_ORDER');
    expectCode(() => buyGoods(s, 'p1', { ice: 0 }, 100), 'EMPTY_ORDER');
    expectCode(() => buyGoods(s, 'p1', { ice: -3 }, 100), 'BAD_QTY');
    expectCode(() => buyGoods(s, 'p1', { ice: 1.5 }, 100), 'BAD_QTY');
    // 25 fans = 625,000 + 12,500 transport; two orders of 25 fans exceed 1,000,000
    let t = buyGoods(s, 'p1', { fans: 25 }, 100);
    expectCode(() => buyGoods(t, 'p1', { fans: 25 }, 200), 'NOT_ENOUGH_CASH');
    expectCode(() => buyGoods(t, 'p9', { ice: 1 }, 200), 'PLAYER_NOT_FOUND');
  });
});

describe('warehouse space', () => {
  it('counts stock, pending deliveries and blocks overflow', () => {
    let s = newMatch(2, { seed: 3 });
    s = buyGoods(s, 'p1', { ice: 90, fans: 4 }, 100);
    // space: 90 × 1 + 4 × 2 = 98; cost: 180,000 + 100,000 = 280,000 + 2% = 285,600
    expect(usedSpace(s, 'p1')).toBe(98);
    expect(s.players.p1.cash).toBe(1_000_000 - 285_600);
    expectCode(() => buyGoods(s, 'p1', { ice: 3 }, 200), 'NO_SPACE');
    // exactly 2 space left is fine
    s = buyGoods(s, 'p1', { ice: 2 }, 300);
    expect(usedSpace(s, 'p1')).toBe(100);
    expectCode(() => buyGoods(s, 'p1', { ice: 1 }, 400), 'NO_SPACE');
  });

  it('expands by 50 units for 150,000, at most twice', () => {
    let s = newMatch(2, { seed: 3 });
    s = buyGoods(s, 'p1', { ice: 90, fans: 4 }, 100);
    const before = s.players.p1.cash;

    s = buyWarehouseExpansion(s, 'p1', 200);
    expect(s.players.p1.cash).toBe(before - 150_000);
    expect(s.players.p1.warehouseCapacity).toBe(150);
    expect(usedSpace(s, 'p1')).toBe(98);

    s = buyGoods(s, 'p1', { ice: 30 }, 300);
    expect(usedSpace(s, 'p1')).toBe(128);

    s = buyWarehouseExpansion(s, 'p1', 400);
    expect(s.players.p1.warehouseCapacity).toBe(200);
    expectCode(() => buyWarehouseExpansion(s, 'p1', 500), 'WAREHOUSE_MAX');
  });
});

describe('sales, rent, spoil, reputation', () => {
  it('pays sellers, charges rent, updates reputation and publishes prices', () => {
    let s = patchRound(newMatch(2, { seed: 11 }), 'heatwave', null);
    s.players.p1.stock.ice = 90;
    s.players.p1.stock.fans = 4;
    s.players.p1.prices = { ice: 2800, fans: 35000 };

    const after = tick(s, 40_000);
    const r = after.reports[0];

    // ice: demand 10 × 2 × 3 (summer) × 1.6 (heatwave) = 96; price = reference → factor 1
    expect(r.referencePrice.ice).toBeCloseTo(2800);
    expect(r.demand.ice).toBeCloseTo(96);
    expect(r.demandFactor.ice).toBeCloseTo(1);
    // only 90 in stock: sells 90 and is out of stock
    expect(r.players.p1.goods.ice.sold).toBe(90);
    expect(r.players.p1.goods.ice.revenue).toBe(90 * 2800);
    expect(r.players.p1.goods.ice.unmetDemand).toBeCloseTo(6);
    expect(r.players.p1.goods.ice.leftover).toBe(0);
    // fans: demand 10 × 2 × 3 × 1.5 = 90, only 4 in stock
    expect(r.demand.fans).toBeCloseTo(90);
    expect(r.players.p1.goods.fans.sold).toBe(4);
    expect(r.players.p1.goods.fans.revenue).toBe(4 * 35000);

    // reputation: ice (+3 fair, −2 stockout) + fans (+3 fair, −2 stockout) = +2
    expect(r.players.p1.reputationBefore).toBe(50);
    expect(r.players.p1.reputationAfter).toBe(52);
    expect(after.players.p1.reputation).toBe(52);

    // cash: revenue 252,000 + 140,000 − rent 10,000
    expect(after.players.p1.cash).toBe(1_000_000 + 392_000 - 10_000);
    expect(after.players.p2.cash).toBe(1_000_000 - 10_000);
    expect(after.players.p2.reputation).toBe(50);

    // public sale prices after the round
    expect(r.publicPrices.p1).toEqual({ ice: 2800, fans: 35000 });
    expect(r.publicPrices.p2).toEqual({});
    expect(after.reports).toHaveLength(1);
    expect(after.lastReport).toBe(r);
  });

  it('gives a supply bonus when stock covers the demand share', () => {
    let s = patchRound(newMatch(2, { seed: 12 }), 'heatwave', null);
    s.players.p1.stock.ice = 200;
    s.players.p1.prices = { ice: 2800 };
    const after = tick(s, 40_000);
    const r = after.reports[0];
    expect(r.players.p1.goods.ice.sold).toBe(96);
    expect(r.players.p1.goods.ice.unmetDemand).toBeCloseTo(0);
    // 104 left after sales, then 30% of it spoils: floor(104 × 0.3) = 31
    expect(r.players.p1.goods.ice.spoiled).toBe(31);
    expect(r.players.p1.goods.ice.leftover).toBe(73);
    expect(after.players.p1.stock.ice).toBe(73);
    // fair price +3, supply bonus +1
    expect(r.players.p1.reputationAfter).toBe(54);
  });

  it('penalises gouging prices', () => {
    let s = patchRound(newMatch(2, { seed: 13 }), 'heatwave', null);
    s.players.p1.stock.ice = 200;
    s.players.p1.prices = { ice: 4200 }; // 1.5 × reference 2800
    const r = tick(s, 40_000).reports[0];
    // demand factor = clamp((2800/4200)^1.5) = 0.544...
    expect(r.demandFactor.ice).toBeCloseTo(Math.pow(2800 / 4200, 1.5));
    expect(r.players.p1.goods.ice.sold).toBe(Math.floor(96 * Math.pow(2800 / 4200, 1.5)));
    // −5 gouging +1 supply
    expect(r.players.p1.reputationAfter).toBe(46);
  });

  it('penalises withholding stock and applies spoil on leftovers', () => {
    let s = patchRound(newMatch(2, { seed: 14 }), 'heatwave', null);
    s.players.p1.stock.lentils = 100;
    // no price set → not offering
    const after = tick(s, 40_000);
    const r = after.reports[0];
    expect(r.players.p1.goods.lentils.sold).toBe(0);
    expect(r.players.p1.goods.lentils.spoiled).toBe(2); // floor(100 × 2%)
    expect(r.players.p1.goods.lentils.leftover).toBe(98);
    expect(r.players.p1.spoiledValue).toBe(2 * 5000);
    expect(after.players.p1.stock.lentils).toBe(98);
    expect(r.players.p1.rent).toBe(10_000);
    expect(after.players.p1.cash).toBe(1_000_000 - 10_000);
    expect(r.players.p1.reputationAfter).toBe(47); // −3 withholding
  });

  it('spoils ice by 30% and keeps non-perishable goods intact', () => {
    let s = patchRound(newMatch(2, { seed: 15 }), 'cold_snap', null);
    s.players.p1.stock.ice = 10;
    s.players.p1.stock.clothes = 10;
    // no prices: withholding, no sales
    const after = tick(s, 40_000);
    expect(after.players.p1.stock.ice).toBe(7); // 10 − floor(3)
    expect(after.players.p1.stock.clothes).toBe(10);
    expect(after.reports[0].players.p1.goods.ice.spoiled).toBe(3);
  });

  it('prices persist between rounds and 0 or null stops selling', () => {
    let s = newMatch(2, { seed: 16 });
    s = setPrices(s, 'p1', { ice: 3000, fans: 40000 }, 100);
    expect(s.players.p1.prices).toEqual({ ice: 3000, fans: 40000 });
    s = tick(s, 40_000);
    expect(s.players.p1.prices).toEqual({ ice: 3000, fans: 40000 });
    s = setPrices(s, 'p1', { ice: 0, fans: null }, 41_000);
    expect(s.players.p1.prices).toEqual({});
    expectCode(() => setPrices(s, 'p1', { ice: -1 }, 42_000), 'BAD_PRICE');
    expectCode(() => setPrices(s, 'p1', { ice: 1.5 }, 42_000), 'BAD_PRICE');
    expectCode(() => setPrices(s, 'p1', { ice: RULES.maxPrice + 1 }, 42_000), 'BAD_PRICE');
  });

  it('competition between sellers uses prices, reputation and stock caps', () => {
    let s = patchRound(newMatch(2, { seed: 17 }), 'heatwave', null);
    // both sell ice, p1 cheaper
    s.players.p1.stock.ice = 100;
    s.players.p1.prices = { ice: 2800 };
    s.players.p2.stock.ice = 100;
    s.players.p2.prices = { ice: 3360 };
    const r = tick(s, 40_000).reports[0];
    const s1 = r.players.p1.goods.ice;
    const s2 = r.players.p2.goods.ice;
    expect(s1.sold + s2.sold).toBeLessThanOrEqual(Math.floor(r.demand.ice));
    expect(s1.sold).toBeGreaterThan(s2.sold);
    expect(s1.sold).toBe(52);
    expect(s2.sold).toBe(30);
    // p2 expensive but still fair? 3360 / 2800 = 1.2 → neutral zone → +1 supply
    expect(r.players.p2.reputationAfter).toBe(51);
  });
});

describe('idle players (60 seconds offline)', () => {
  it('freezes stock and rent for an offline player, and lets them rejoin', () => {
    let s = patchRound(newMatch(2, { seed: 21 }), 'heatwave', null);
    s.players.p1.stock.lentils = 100;
    s.players.p1.prices = { lentils: 7000 };

    s = setOnline(s, 'p1', false, 0);
    // 59 s: still treated as active → round 0 resolves normally at t = 40 s
    const early = tick(s, 59_000);
    expect(early.reports[0].players.p1.idle).toBe(false);
    expect(early.reports[0].players.p1.goods.lentils.sold).toBeGreaterThan(0);

    // 60 s: player becomes idle before round 0 resolves
    const idleState = tick(s, 60_000);
    const r0 = idleState.reports[0];
    expect(r0.players.p1.idle).toBe(true);
    expect(r0.players.p1.goods.lentils.sold).toBe(0);
    expect(r0.players.p1.rent).toBe(0);
    expect(r0.players.p1.goods.lentils.spoiled).toBe(0);
    expect(r0.players.p1.goods.lentils.leftover).toBe(100);
    expect(idleState.players.p1.cash).toBe(1_000_000);
    expect(idleState.players.p1.stock.lentils).toBe(100);
    expect(idleState.players.p1.reputation).toBe(50);
    expect(idleState.players.p1.idle).toBe(true);

    // round 1 also resolves without touching the idle player's stock (deadline 80 s)
    const r1 = tick(idleState, idleState.round!.deadline);
    expect(r1.reports[1].players.p1.idle).toBe(true);
    expect(r1.players.p1.stock.lentils).toBe(100);
    expect(r1.players.p1.cash).toBe(1_000_000);
    expect(r1.roundIndex).toBe(2);

    // idle player cannot act
    expectCode(() => setPrices(r1, 'p1', { ice: 2500 }, r1.round!.startedAt + 1), 'PLAYER_IDLE');
    expectCode(() => buyGoods(r1, 'p1', { ice: 1 }, r1.round!.startedAt + 1), 'PLAYER_IDLE');

    // rejoining lifts idle immediately and the saved prices work again
    let back = setOnline(r1, 'p1', true, r1.round!.startedAt + 5000);
    expect(back.players.p1.idle).toBe(false);
    back = tick(back, back.round!.deadline);
    const r2 = back.reports[2];
    expect(r2.players.p1.idle).toBe(false);
    expect(r2.players.p1.goods.lentils.sold).toBeGreaterThan(0);
    expect(back.players.p1.cash).toBeGreaterThan(1_000_000);
  });

  it('an online player never becomes idle', () => {
    let s = newMatch(2, { seed: 22 });
    s = tick(s, 100_000);
    expect(s.players.p1.idle).toBe(false);
    expect(s.players.p2.idle).toBe(false);
  });
});

describe('round timing and early finish', () => {
  it('resolves immediately when every active player is ready', () => {
    let s = newMatch(2, { seed: 33 });
    s = setRoundReady(s, 'p1', true, 5000);
    expect(s.roundIndex).toBe(0); // p2 is not ready yet
    expect(s.phase).toBe('buy');

    s = setRoundReady(s, 'p2', true, 6000);
    expect(s.roundIndex).toBe(1);
    expect(s.lastReport!.roundIndex).toBe(0);
    expect(s.lastReport!.generatedAt).toBe(6000);
    expect(s.round!.startedAt).toBe(6000);
    expect(s.round!.deadline).toBe(6000 + 40_000);
    // ready flags reset for the new round
    expect(s.roundReady).toEqual({});
  });

  it('a ready flag can be withdrawn before everyone is ready', () => {
    let s = newMatch(2, { seed: 34 });
    s = setRoundReady(s, 'p1', true, 1000);
    s = setRoundReady(s, 'p2', true, 2000);
    expect(s.roundIndex).toBe(1);
    s = setRoundReady(s, 'p1', true, 3000);
    s = setRoundReady(s, 'p1', false, 3100);
    s = setRoundReady(s, 'p2', true, 3200);
    expect(s.roundIndex).toBe(1); // p1 withdrew → not everyone ready
  });

  it('ends the season report early when all are ready, and the 25 s report starts after round 5', () => {
    let s = newMatch(2, { seed: 35 });
    while (s.phase === 'buy') s = tick(s, s.round!.deadline);

    expect(s.phase).toBe('season_report');
    expect(s.roundIndex).toBe(4);
    expect(s.lastReport!.kind).toBe('season');
    expect(s.reportDeadline).toBe(200_000 + 25_000);
    expect(s.reports).toHaveLength(5);
    expect(s.reports.map((r) => r.roundIndex)).toEqual([0, 1, 2, 3, 4]);
    // actions are closed during the season report
    expectCode(() => buyGoods(s, 'p1', { ice: 1 }, 201_000), 'WRONG_PHASE');
    expectCode(() => setPrices(s, 'p1', { ice: 2500 }, 201_000), 'WRONG_PHASE');

    s = setRoundReady(s, 'p1', true, 210_000);
    expect(s.phase).toBe('season_report');
    s = setRoundReady(s, 'p2', true, 211_000);
    expect(s.phase).toBe('buy');
    expect(s.roundIndex).toBe(5);
    expect(s.round!.season).toBe('autumn');
    expect(s.round!.seasonIndex).toBe(1);
    expect(s.round!.startedAt).toBe(211_000);
    expect(s.round!.deadline).toBe(211_000 + 40_000);
    // autumn auction opened: 30 school supplies
    expect(s.auction).toMatchObject({ good: 'school', qty: 30, status: 'open' });
    // tip is still available in the new round
    expect(s.tips.length).toBe(0);
  });

  it('without early finish the season report closes after 25 seconds', () => {
    let s = newMatch(2, { seed: 36 });
    while (s.phase === 'buy') s = tick(s, s.round!.deadline);
    expect(s.phase).toBe('season_report');
    expect(tick(s, 224_999).phase).toBe('season_report');
    const next = tick(s, 225_000);
    expect(next.phase).toBe('buy');
    expect(next.roundIndex).toBe(5);
    expect(next.round!.startedAt).toBe(225_000);
    expect(next.round!.deadline).toBe(265_000);
  });
});
