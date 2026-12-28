import { EVENTS, GOODS, GOOD_IDS, RULES, WEATHER, type EventId, type GoodId, type SeasonId, type WeatherId } from './config';
import type { Rng } from './rng';
import type { MarketState, PlayerId } from './types';

// ---------------------------------------------------------------------------
// Wholesale prices
// ---------------------------------------------------------------------------

/**
 * wholesale = base × shock × (1 + pressure) × drift, clamped to 0.7×base .. 2.5×base.
 * Rounded to whole IQD.
 */
export function wholesalePrice(base: number, shock: number, pressure: number, drift: number): number {
  const raw = base * shock * (1 + pressure) * drift;
  const clamped = Math.min(base * RULES.wholesalePriceMaxFactor, Math.max(base * RULES.wholesalePriceMinFactor, raw));
  return Math.round(clamped);
}

export function recomputeWholesale(market: MarketState): void {
  for (const g of GOOD_IDS) {
    market.wholesale[g] = wholesalePrice(GOODS[g].wholesale, market.priceShock, market.pressure[g], market.drift[g]);
  }
}

export function initialMarket(): MarketState {
  const wholesale = {} as Record<GoodId, number>;
  const pressure = {} as Record<GoodId, number>;
  const drift = {} as Record<GoodId, number>;
  for (const g of GOOD_IDS) {
    wholesale[g] = GOODS[g].wholesale;
    pressure[g] = 0;
    drift[g] = 1;
  }
  return { wholesale, pressure, drift, priceShock: 1 };
}

/**
 * End-of-round wholesale update:
 *   pressure = clamp(pressure × 0.6 + 0.15 × bought / (10 × players), 0, 0.8)
 *   drift    = clamp(drift × uniform(0.95, 1.05), 0.8, 1.25)
 */
export function updateWholesale(
  market: MarketState,
  buys: Record<GoodId, number>,
  playerCount: number,
  rng: Rng,
): void {
  const denom = Math.max(1, RULES.baseDemandPerPlayer * playerCount);
  for (const g of GOOD_IDS) {
    const added = RULES.wholesalePressurePerDemandUnit * (buys[g] / denom);
    market.pressure[g] = Math.min(RULES.wholesalePressureMax, market.pressure[g] * RULES.wholesalePressureDecay + added);
    const step = 1 + (rng.next() * 2 - 1) * RULES.wholesaleDriftPct;
    market.drift[g] = Math.min(RULES.wholesaleDriftMax, Math.max(RULES.wholesaleDriftMin, market.drift[g] * step));
  }
  recomputeWholesale(market);
}

// ---------------------------------------------------------------------------
// Demand
// ---------------------------------------------------------------------------

/** Total market demand for one good before the price factor. */
export function computeDemand(
  good: GoodId,
  season: SeasonId,
  weather: WeatherId,
  event: EventId | null,
  playerCount: number,
): number {
  const eventMult = event ? EVENTS[event].demand[good] : 1;
  return (
    RULES.baseDemandPerPlayer *
    playerCount *
    GOODS[good].seasonDemand[season] *
    WEATHER[weather].demand[good] *
    eventMult
  );
}

/** clamp((referencePrice / averagePrice)^1.5, 0.2, 1.3) */
export function computeDemandFactor(referencePrice: number, averagePrice: number): number {
  if (averagePrice <= 0) return RULES.demandFactorMax;
  const f = Math.pow(referencePrice / averagePrice, RULES.demandElasticity);
  return Math.min(RULES.demandFactorMax, Math.max(RULES.demandFactorMin, f));
}

/** (referencePrice / price)^3 × (0.5 + reputation / 100) */
export function sellerWeight(referencePrice: number, price: number, reputation: number): number {
  if (price <= 0) return 0;
  return Math.pow(referencePrice / price, RULES.sellerPriceExponent) * (RULES.sellerBaseReputationWeight + reputation / 100);
}

// ---------------------------------------------------------------------------
// Sales allocation
// ---------------------------------------------------------------------------

export interface SellerInput {
  playerId: PlayerId;
  price: number;
  stock: number;
  reputation: number;
}

export interface SellerAllocation {
  playerId: PlayerId;
  weight: number;
  /** Demand share before stock cap. */
  share: number;
  sold: number;
  /** Demand this seller could not serve. */
  unmet: number;
  /** True when the seller sold out and still had unmet demand. */
  stockout: boolean;
}

export interface AllocationResult {
  averagePrice: number | null;
  demandFactor: number | null;
  /** Market demand after the price factor (= total units sold plus lost leftovers). */
  effectiveDemand: number;
  sellers: SellerAllocation[];
  totalSold: number;
}

/**
 * Allocate market demand between sellers for one good.
 *  1. Every seller gets floor(D × weight / Σweight), capped by stock.
 *  2. Leftover demand is redistributed exactly once to sellers with remaining stock,
 *     proportional to their weights, again capped by stock.
 * Whatever is still left after that second pass is lost.
 */
export function allocateSales(sellers: SellerInput[], referencePrice: number, totalDemand: number): AllocationResult {
  if (sellers.length === 0) {
    return { averagePrice: null, demandFactor: null, effectiveDemand: 0, sellers: [], totalSold: 0 };
  }
  const averagePrice = sellers.reduce((s, x) => s + x.price, 0) / sellers.length;
  const demandFactor = computeDemandFactor(referencePrice, averagePrice);
  const demand = totalDemand * demandFactor;

  const weights = sellers.map((s) => sellerWeight(referencePrice, s.price, s.reputation));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) {
    return { averagePrice, demandFactor, effectiveDemand: demand, sellers: sellers.map((s) => ({ playerId: s.playerId, weight: 0, share: 0, sold: 0, unmet: 0, stockout: false })), totalSold: 0 };
  }

  const shares = weights.map((w) => (demand * w) / totalWeight);
  const sold = sellers.map((s, i) => Math.min(s.stock, Math.floor(shares[i])));
  const firstPass = sold.reduce((a, b) => a + b, 0);

  let leftover = demand - firstPass;
  if (leftover > 0) {
    const remaining = sellers.map((s, i) => s.stock - sold[i]);
    const remWeight = weights.reduce((acc, w, i) => (remaining[i] > 0 ? acc + w : acc), 0);
    if (remWeight > 0) {
      for (let i = 0; i < sellers.length; i++) {
        if (remaining[i] <= 0) continue;
        const extra = Math.min(remaining[i], Math.floor((leftover * weights[i]) / remWeight));
        sold[i] += extra;
      }
      leftover = demand - sold.reduce((a, b) => a + b, 0);
    }
  }

  const allocations: SellerAllocation[] = sellers.map((s, i) => {
    const unmet = Math.max(0, shares[i] - sold[i]);
    return {
      playerId: s.playerId,
      weight: weights[i],
      share: shares[i],
      sold: sold[i],
      unmet,
      stockout: s.stock - sold[i] === 0 && unmet > 1e-9,
    };
  });

  return {
    averagePrice,
    demandFactor,
    effectiveDemand: demand,
    sellers: allocations,
    totalSold: sold.reduce((a, b) => a + b, 0),
  };
}

// ---------------------------------------------------------------------------
// Reputation
// ---------------------------------------------------------------------------

export interface ReputationInput {
  offered: boolean;
  hasStock: boolean;
  price: number | null;
  referencePrice: number;
  stockout: boolean;
}

/**
 * Per good, per round reputation change:
 *  - no stock                     → 0
 *  - has stock but did not offer  → withholdingPenalty (-3)
 *  - price ≤ 1.1 × reference      → fairPriceBonus (+3)
 *  - price ≥ 1.4 × reference      → gougePenalty (-5)
 *  - sold out with unmet demand   → stockoutPenalty (-2), otherwise supplyBonus (+1)
 * The sum over all goods is clamped to [-8, +8] per round.
 */
export function reputationDelta(input: ReputationInput): number {
  if (!input.hasStock) return 0;
  if (!input.offered || input.price == null || input.price <= 0) return RULES.withholdingPenalty;
  const ratio = input.price / input.referencePrice;
  let delta = 0;
  if (ratio <= RULES.fairPriceMaxRatio) delta += RULES.fairPriceBonus;
  else if (ratio >= RULES.gougePriceMinRatio) delta += RULES.gougePenalty;
  delta += input.stockout ? RULES.stockoutPenalty : RULES.supplyBonus;
  return delta;
}
