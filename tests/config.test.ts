import { describe, expect, it } from 'vitest';
import { AUCTION_LOTS, EVENTS, GOOD_IDS, GOODS, RULES, SEASONS, SEASON_IDS, WEATHER, WEATHER_IDS } from '../src/engine';

describe('config: goods (spec section 4)', () => {
  it('has the eight goods with wholesale, space and spoil values', () => {
    expect(GOOD_IDS).toEqual(['ice', 'drinks', 'fans', 'heaters', 'blankets', 'lentils', 'school', 'clothes']);
    const rows: [keyof typeof GOODS, number, number, number][] = [
      ['ice', 2000, 1, 0.3],
      ['drinks', 3000, 1, 0.05],
      ['fans', 25000, 2, 0],
      ['heaters', 35000, 2, 0],
      ['blankets', 15000, 2, 0],
      ['lentils', 5000, 1, 0.02],
      ['school', 8000, 1, 0],
      ['clothes', 12000, 1, 0],
    ];
    for (const [id, wholesale, space, spoil] of rows) {
      expect(GOODS[id].wholesale).toBe(wholesale);
      expect(GOODS[id].space).toBe(space);
      expect(GOODS[id].spoilPerRound).toBe(spoil);
    }
  });

  it('has the season demand multipliers in order summer/autumn/winter/spring', () => {
    const rows: [keyof typeof GOODS, number, number, number, number][] = [
      ['ice', 3, 1, 0.3, 1],
      ['drinks', 2.5, 1, 0.5, 1.2],
      ['fans', 3, 0.8, 0.2, 1.2],
      ['heaters', 0.1, 1, 3, 0.5],
      ['blankets', 0.2, 1, 2.5, 0.5],
      ['lentils', 0.6, 1.2, 2, 1],
      ['school', 0.3, 3, 1, 0.5],
      ['clothes', 1, 1, 1.2, 2],
    ];
    for (const [id, summer, autumn, winter, spring] of rows) {
      expect(GOODS[id].seasonDemand).toEqual({ summer, autumn, winter, spring });
    }
  });
});

describe('config: rules and timing', () => {
  it('matches the economy numbers of the spec', () => {
    expect(RULES.startCash).toBe(1_000_000);
    expect(RULES.startingWarehouse).toBe(100);
    expect(RULES.baseDemandPerPlayer).toBe(10);
    expect(RULES.referenceMarkup).toBe(1.4);
    expect(RULES.demandElasticity).toBe(1.5);
    expect(RULES.demandFactorMin).toBe(0.2);
    expect(RULES.demandFactorMax).toBe(1.3);
    expect(RULES.sellerPriceExponent).toBe(3);
    expect(RULES.sellerBaseReputationWeight).toBe(0.5);
    expect(RULES.reputationStart).toBe(50);
    expect(RULES.reputationMin).toBe(0);
    expect(RULES.reputationMax).toBe(100);
    expect(RULES.rentPerRound).toBe(10_000);
    expect(RULES.warehouseExpandUnits).toBe(50);
    expect(RULES.warehouseExpandCost).toBe(150_000);
    expect(RULES.transportRate).toBe(0.02);
    expect(RULES.deliveryRounds).toBe(1);
    expect(RULES.maxLoan).toBe(500_000);
    expect(RULES.loanInterestPerSeason).toBe(0.1);
    expect(RULES.fireInsuranceCostPerSeason).toBe(30_000);
    expect(RULES.tipAccuracy).toBe(0.7);
    expect(RULES.forecastAccuracy).toBe(0.75);
    expect(RULES.wholesaleDriftPct).toBe(0.05);
    expect(RULES.netWorthStockRate).toBe(0.5);
    expect(RULES.minPlayers).toBe(2);
    expect(RULES.maxPlayers).toBe(5);
  });

  it('a full match lasts exactly 15 minutes', () => {
    expect(RULES.roundsPerSeason).toBe(5);
    expect(RULES.seasonsPerMatch).toBe(4);
    expect(RULES.roundsPerMatch).toBe(20);
    expect(RULES.roundSeconds).toBe(40);
    expect(RULES.seasonReportSeconds).toBe(25);
    const total = RULES.roundsPerMatch * RULES.roundSeconds + RULES.seasonsPerMatch * RULES.seasonReportSeconds;
    expect(total).toBe(15 * 60);
    expect(RULES.offlineIdleSeconds).toBe(60);
  });
});

describe('config: weather, events, auction', () => {
  it('covers all seasons, weathers and events with positive multipliers', () => {
    expect(SEASON_IDS).toEqual(['summer', 'autumn', 'winter', 'spring']);
    expect(SEASON_IDS.every((s) => SEASONS[s].nameAr.length > 0)).toBe(true);
    expect(WEATHER_IDS).toEqual(['heatwave', 'cold_snap', 'rain', 'dust_storm']);
    for (const w of WEATHER_IDS) {
      for (const g of GOOD_IDS) expect(WEATHER[w].demand[g]).toBeGreaterThan(0);
    }
    expect(Object.keys(EVENTS)).toEqual([
      'road_closure',
      'dollar_rise',
      'warehouse_fire',
      'pilgrimage',
      'eid',
      'late_supplier',
    ]);
    for (const e of Object.values(EVENTS)) {
      expect(e.effectAr.length).toBeGreaterThan(5);
      for (const g of GOOD_IDS) expect(e.demand[g]).toBeGreaterThan(0);
    }
    for (const s of SEASON_IDS) {
      expect(GOODS[AUCTION_LOTS[s].good]).toBeDefined();
      expect(AUCTION_LOTS[s].qty).toBeGreaterThan(0);
    }
  });
});
