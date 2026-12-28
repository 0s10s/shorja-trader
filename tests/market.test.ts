import { describe, expect, it } from 'vitest';
import {
  allocateSales,
  computeDemand,
  computeDemandFactor,
  initialMarket,
  Rng,
  reputationDelta,
  sellerWeight,
  updateWholesale,
  zeroGoods,
  wholesalePrice,
  RULES,
} from '../src/engine';
import type { SellerInput } from '../src/engine';

describe('demand', () => {
  it('uses 10 × players × season × weather × event', () => {
    // ice, summer (3), heatwave (1.6), no event, 2 players
    expect(computeDemand('ice', 'summer', 'heatwave', null, 2)).toBeCloseTo(10 * 2 * 3 * 1.6);
    // ice, winter (0.3), cold snap (0.5), no event, 2 players
    expect(computeDemand('ice', 'winter', 'cold_snap', null, 2)).toBeCloseTo(10 * 2 * 0.3 * 0.5);
    // clothes, spring (2), rain (1.05), Eid (1.5), 3 players
    expect(computeDemand('clothes', 'spring', 'rain', 'eid', 3)).toBeCloseTo(10 * 3 * 2 * 1.05 * 1.5);
    // school, autumn (3), dust storm (0.85), 5 players
    expect(computeDemand('school', 'autumn', 'dust_storm', null, 5)).toBeCloseTo(10 * 5 * 3 * 0.85);
    // a larger market with more players means proportionally more demand
    expect(computeDemand('fans', 'summer', 'heatwave', null, 5)).toBeCloseTo(2.5 * computeDemand('fans', 'summer', 'heatwave', null, 2));
  });
});

describe('reference price and total demand factor', () => {
  it('the demand factor is clamp((ref/avg)^1.5, 0.2, 1.3)', () => {
    expect(computeDemandFactor(2800, 2800)).toBe(1);
    expect(computeDemandFactor(2800, 2500)).toBeCloseTo(Math.pow(2800 / 2500, 1.5), 10);
    expect(computeDemandFactor(2800, 3000)).toBeCloseTo(Math.pow(2800 / 3000, 1.5), 10);
    // cheap prices → factor capped at 1.3
    expect(computeDemandFactor(2800, 1000)).toBe(1.3);
    // very expensive prices → factor floored at 0.2
    expect(computeDemandFactor(2800, 10000)).toBe(0.2);
  });

  it('seller weight = (ref/price)^3 × (0.5 + reputation/100)', () => {
    expect(sellerWeight(2800, 2800, 50)).toBeCloseTo(1);
    expect(sellerWeight(2800, 3360, 50)).toBeCloseTo(Math.pow(2800 / 3360, 3));
    expect(sellerWeight(2800, 2800, 100)).toBeCloseTo(1.5);
    expect(sellerWeight(2800, 2800, 0)).toBeCloseTo(0.5);
    expect(sellerWeight(2800, 5600, 50)).toBeCloseTo(Math.pow(0.5, 3));
  });
});

describe('sales allocation', () => {
  const p1: SellerInput = { playerId: 'p1', price: 2800, stock: 100, reputation: 50 };
  const p2: SellerInput = { playerId: 'p2', price: 3360, stock: 100, reputation: 50 };

  it('splits demand by weight and floors unit counts', () => {
    const w1 = sellerWeight(2800, 2800, 50);
    const w2 = sellerWeight(2800, 3360, 50);
    const avg = (2800 + 3360) / 2;
    const factor = computeDemandFactor(2800, avg);
    const demand = 96 * factor;

    const alloc = allocateSales([p1, p2], 2800, 96);
    expect(alloc.averagePrice).toBeCloseTo(avg);
    expect(alloc.demandFactor).toBeCloseTo(factor);
    expect(alloc.effectiveDemand).toBeCloseTo(demand);
    expect(alloc.sellers[0].weight).toBeCloseTo(w1);
    expect(alloc.sellers[1].weight).toBeCloseTo(w2);
    expect(alloc.sellers[0].sold).toBe(Math.floor((demand * w1) / (w1 + w2)));
    expect(alloc.sellers[1].sold).toBe(Math.floor((demand * w2) / (w1 + w2)));
    // cheaper seller sells more
    expect(alloc.sellers[0].sold).toBeGreaterThan(alloc.sellers[1].sold);
    expect(alloc.sellers[0].stockout).toBe(false);
    expect(alloc.sellers[1].stockout).toBe(false);
  });

  it('caps sales by stock and redistributes leftover demand exactly once', () => {
    const small = { ...p1, stock: 10 };
    const w1 = sellerWeight(2800, 2800, 50);
    const w2 = sellerWeight(2800, 3360, 50);
    const avg = (2800 + 3360) / 2;
    const demand = 96 * computeDemandFactor(2800, avg);

    const alloc = allocateSales([small, p2], 2800, 96);
    const first1 = Math.min(10, Math.floor((demand * w1) / (w1 + w2)));
    const first2 = Math.min(100, Math.floor((demand * w2) / (w1 + w2)));
    const leftover = demand - first1 - first2;
    const second2 = Math.min(100 - first2, Math.floor(leftover));

    expect(alloc.sellers[0].sold).toBe(10);
    expect(alloc.sellers[1].sold).toBe(first2 + second2);
    expect(alloc.sellers[0].stockout).toBe(true);
    expect(alloc.sellers[1].stockout).toBe(false);
    expect(alloc.totalSold).toBeLessThanOrEqual(alloc.effectiveDemand);
    // after the single redistribution pass nothing more can be sold: p2 is the only one with stock
    expect(alloc.totalSold).toBe(10 + first2 + second2);
  });

  it('never sells more than the market demand or the stock', () => {
    const tiny = { playerId: 'p1', price: 2800, stock: 5, reputation: 50 };
    const alloc = allocateSales([tiny], 2800, 96);
    expect(alloc.effectiveDemand).toBeCloseTo(96);
    expect(alloc.sellers[0].sold).toBe(5);
    expect(alloc.sellers[0].stockout).toBe(true);
    expect(alloc.sellers[0].unmet).toBeCloseTo(91);
    expect(alloc.totalSold).toBe(5);
  });

  it('returns nothing when nobody offers the good', () => {
    const alloc = allocateSales([], 2800, 96);
    expect(alloc.averagePrice).toBeNull();
    expect(alloc.demandFactor).toBeNull();
    expect(alloc.effectiveDemand).toBe(0);
    expect(alloc.totalSold).toBe(0);
    expect(alloc.sellers).toEqual([]);
  });

  it('loses demand that cannot be served by anyone', () => {
    const a = { playerId: 'p1', price: 2800, stock: 20, reputation: 50 };
    const b = { playerId: 'p2', price: 3388, stock: 10, reputation: 50 };
    const alloc = allocateSales([a, b], 2800, 96);
    expect(alloc.sellers[0].sold).toBe(20);
    expect(alloc.sellers[1].sold).toBeLessThanOrEqual(10);
    expect(alloc.totalSold).toBeLessThan(96);
    expect(alloc.sellers[0].stockout).toBe(true);
    expect(alloc.sellers[1].stockout).toBe(true);
  });
});

describe('reputation', () => {
  it('goes up for fair price and supply, down for gouging and stockouts', () => {
    const ref = 2800;
    // fair price, enough stock
    expect(reputationDelta({ offered: true, hasStock: true, price: 2800, referencePrice: ref, stockout: false })).toBe(4);
    // fair price (at the 1.1 limit)
    expect(reputationDelta({ offered: true, hasStock: true, price: 3080, referencePrice: ref, stockout: false })).toBe(4);
    // fair price but sold out
    expect(reputationDelta({ offered: true, hasStock: true, price: 2800, referencePrice: ref, stockout: true })).toBe(1);
    // neutral price zone: only the supply bonus
    expect(reputationDelta({ offered: true, hasStock: true, price: 3500, referencePrice: ref, stockout: false })).toBe(1);
    // gouging
    expect(reputationDelta({ offered: true, hasStock: true, price: 2800 * 1.4, referencePrice: ref, stockout: false })).toBe(-4);
    expect(reputationDelta({ offered: true, hasStock: true, price: 5000, referencePrice: ref, stockout: true })).toBe(-7);
    // holding stock and not offering it
    expect(reputationDelta({ offered: false, hasStock: true, price: null, referencePrice: ref, stockout: false })).toBe(-3);
    // no stock → nothing
    expect(reputationDelta({ offered: false, hasStock: false, price: null, referencePrice: ref, stockout: false })).toBe(0);
  });
});

describe('wholesale prices', () => {
  it('starts at the base wholesale price', () => {
    const market = initialMarket();
    expect(market.wholesale.ice).toBe(2000);
    expect(market.wholesale.fans).toBe(25000);
    expect(market.priceShock).toBe(1);
  });

  it('rises with total buying, decays toward base, drifts at most 5% per round', () => {
    const market = initialMarket();
    const rng = new Rng(1);
    const buys = zeroGoods();
    buys.ice = 40; // 0.15 × 40 / (10 × 2 players) = 0.3

    updateWholesale(market, buys, 2, rng);
    expect(market.pressure.ice).toBeCloseTo(0.3, 10);
    expect(market.pressure.drinks).toBe(0);
    expect(market.drift.ice).toBeGreaterThanOrEqual(0.95);
    expect(market.drift.ice).toBeLessThanOrEqual(1.05);
    expect(market.wholesale.ice).toBeGreaterThan(2000);
    expect(market.wholesale.ice).toBeGreaterThanOrEqual(Math.round(2000 * 1.3 * 0.95));
    expect(market.wholesale.ice).toBeLessThanOrEqual(Math.round(2000 * 1.3 * 1.05));
    expect(market.wholesale.fans).toBeGreaterThanOrEqual(Math.round(25000 * 0.95));
    expect(market.wholesale.fans).toBeLessThanOrEqual(Math.round(25000 * 1.05));

    // No buying next round: pressure decays ×0.6, drift keeps walking.
    updateWholesale(market, zeroGoods(), 2, rng);
    expect(market.pressure.ice).toBeCloseTo(0.18, 10);
  });

  it('keeps drift inside 0.8 .. 1.25 and price inside 0.7 .. 2.5 × base', () => {
    const market = initialMarket();
    const rng = new Rng(99);
    for (let i = 0; i < 500; i++) updateWholesale(market, zeroGoods(), 2, rng);
    for (const g of ['ice', 'fans', 'clothes'] as const) {
      expect(market.drift[g]).toBeGreaterThanOrEqual(0.8);
      expect(market.drift[g]).toBeLessThanOrEqual(1.25);
    }
    expect(wholesalePrice(2000, 2, 0.8, 1.25)).toBe(Math.round(2000 * 2.5));
    expect(wholesalePrice(2000, 1, 0, 0.8)).toBe(Math.round(2000 * 0.8));
    expect(wholesalePrice(2000, 0.1, 0, 0.8)).toBe(Math.round(2000 * 0.7));
  });

  it('pressure is capped at 0.8', () => {
    const market = initialMarket();
    const rng = new Rng(5);
    const buys = zeroGoods();
    buys.drinks = 100_000;
    updateWholesale(market, buys, 2, rng);
    expect(market.pressure.drinks).toBe(RULES.wholesalePressureMax);
  });
});
