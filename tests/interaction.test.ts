import { describe, expect, it } from 'vitest';
import {
  buyInsurance,
  buyTip,
  cancelTradeOffer,
  getNetWorth,
  getStandings,
  redactFor,
  repayLoan,
  respondTradeOffer,
  Rng,
  rollEnvironment,
  sendTradeOffer,
  submitAuctionBid,
  takeLoan,
  tick,
} from '../src/engine';
import type { GameState } from '../src/engine';
import { expectCode, newMatch, patchRound } from './helpers';

describe('sealed-bid auction', () => {
  it('opens in summer with 12 fans and a 150,000 reserve', () => {
    const s = newMatch(3, { seed: 31 });
    expect(s.auction).toMatchObject({ seasonIndex: 0, good: 'fans', qty: 12, space: 24, reserve: 150_000, status: 'open' });
  });

  it('awards the lot to the highest sealed bid', () => {
    let s = newMatch(3, { seed: 31 });
    s = submitAuctionBid(s, 'p1', 160_000, 1000);
    s = submitAuctionBid(s, 'p2', 200_000, 2000);
    s = submitAuctionBid(s, 'p3', 180_000, 3000);

    // bids are sealed: a viewer only sees their own bid
    const view = redactFor(s, 'p1');
    expect(Object.keys(view.auction!.bids)).toEqual(['p1']);
    expect(view.auction!.bids.p1.amount).toBe(160_000);
    // the full state still has all three
    expect(Object.keys(s.auction!.bids).sort()).toEqual(['p1', 'p2', 'p3']);

    s = tick(s, 40_000);
    expect(s.reports[0].auction).toMatchObject({
      good: 'fans',
      qty: 12,
      bidCount: 3,
      winnerId: 'p2',
      winningBid: 200_000,
      reserve: 150_000,
    });
    expect(s.players.p2.cash).toBe(1_000_000 - 200_000 - 10_000);
    expect(s.players.p2.stock.fans).toBe(12);
    expect(s.players.p1.cash).toBe(1_000_000 - 10_000);
    expect(s.players.p1.stock.fans).toBe(0);
    expect(s.players.p3.stock.fans).toBe(0);
    expect(s.reports[0].players.p2.notes.join(' ')).toContain('المزاد');
    // the auction is closed afterwards
    expectCode(() => submitAuctionBid(s, 'p1', 300_000, 41_000), 'NO_AUCTION');
  });

  it('replaces an earlier bid and breaks ties by the earlier bid', () => {
    let s = newMatch(2, { seed: 32 });
    s = submitAuctionBid(s, 'p1', 160_000, 1000);
    s = submitAuctionBid(s, 'p2', 200_000, 2000);
    s = submitAuctionBid(s, 'p1', 210_000, 3000); // replaces p1's bid
    let r = tick(s, 40_000).reports[0];
    expect(r.auction).toMatchObject({ winnerId: 'p1', winningBid: 210_000 });

    // equal bids: the earlier one wins
    let t = newMatch(2, { seed: 33 });
    t = submitAuctionBid(t, 'p2', 250_000, 1000);
    t = submitAuctionBid(t, 'p1', 250_000, 2000);
    r = tick(t, 40_000).reports[0];
    expect(r.auction).toMatchObject({ winnerId: 'p2', winningBid: 250_000 });
  });

  it('rejects bids below the reserve, above cash, or when the warehouse is too full', () => {
    let s = newMatch(2, { seed: 34 });
    expectCode(() => submitAuctionBid(s, 'p1', 100_000, 100), 'BID_BELOW_RESERVE');
    expectCode(() => submitAuctionBid(s, 'p1', 1_100_000, 100), 'NOT_ENOUGH_CASH');
    expectCode(() => submitAuctionBid(s, 'p1', 150_000.5, 100), 'BAD_BID');

    // 80 ice uses 80 space; the 24-space lot would need 104 > 100
    const t = newMatch(2, { seed: 34 });
    let u = structuredClone(t);
    u.players.p1.stock.ice = 80;
    expectCode(() => submitAuctionBid(u, 'p1', 160_000, 100), 'NO_SPACE');
  });

  it('stays unsold when nobody bids', () => {
    let s = newMatch(2, { seed: 35 });
    s = tick(s, 40_000);
    expect(s.reports[0].auction).toMatchObject({ bidCount: 0, winnerId: null, winningBid: null });
    expect(s.players.p2.stock.fans).toBe(0);
  });
});

describe('direct trade offers', () => {
  function tradeSetup(): GameState {
    const s = newMatch(2, { seed: 41 });
    s.players.p1.cash = 100_000;
    s.players.p1.stock.ice = 20;
    s.players.p2.cash = 200_000;
    s.players.p2.stock.fans = 4;
    return s;
  }

  it('swaps goods and cash when the receiver accepts', () => {
    let s = tradeSetup();
    s = sendTradeOffer(s, 'p1', { to: 'p2', giveGoods: { good: 'ice', qty: 20 }, wantCash: 150_000 }, 1000);
    expect(s.tradeOffers).toHaveLength(1);
    const id = s.tradeOffers[0].id;
    expect(s.tradeOffers[0].status).toBe('open');

    // only the receiver can answer
    expectCode(() => respondTradeOffer(s, 'p1', id, true, 1100), 'NOT_YOUR_OFFER');
    // offers are private to the two parties
    expect(redactFor(s, 'p2').tradeOffers).toHaveLength(1);

    const accepted = respondTradeOffer(s, 'p2', id, true, 1200);
    expect(accepted.players.p1.cash).toBe(250_000);
    expect(accepted.players.p2.cash).toBe(50_000);
    expect(accepted.players.p1.stock.ice).toBe(0);
    expect(accepted.players.p2.stock.ice).toBe(20);
    expect(accepted.players.p2.stock.fans).toBe(4);
    expect(accepted.tradeOffers[0].status).toBe('accepted');
    expect(accepted.tradeOffers[0].resolvedAt).toBe(1200);
    // the offer cannot be accepted twice
    expectCode(() => respondTradeOffer(accepted, 'p2', id, true, 1300), 'OFFER_CLOSED');
  });

  it('rejects and cancels offers', () => {
    let s = tradeSetup();
    s = sendTradeOffer(s, 'p1', { to: 'p2', giveCash: 50_000, wantGoods: { good: 'fans', qty: 2 } }, 1000);
    const id1 = s.tradeOffers[0].id;
    s = respondTradeOffer(s, 'p2', id1, false, 1100);
    expect(s.tradeOffers[0].status).toBe('rejected');

    s = sendTradeOffer(s, 'p2', { to: 'p1', giveGoods: { good: 'fans', qty: 2 }, wantCash: 40_000 }, 1200);
    const id2 = s.tradeOffers[1].id;
    expectCode(() => cancelTradeOffer(s, 'p1', id2, 1300), 'NOT_YOUR_OFFER');
    s = cancelTradeOffer(s, 'p2', id2, 1400);
    expect(s.tradeOffers[1].status).toBe('cancelled');
  });

  it('refuses to accept an offer the two sides cannot cover', () => {
    const s = tradeSetup();
    let t = sendTradeOffer(s, 'p1', { to: 'p2', giveGoods: { good: 'ice', qty: 30 }, wantCash: 10_000 }, 1000);
    const id = t.tradeOffers[0].id;
    expectCode(() => respondTradeOffer(t, 'p2', id, true, 1100), 'TRADE_INVALID');
    expect(t.tradeOffers[0].status).toBe('open');
    // cash shortage on the receiver side
    t = sendTradeOffer(s, 'p1', { to: 'p2', giveGoods: { good: 'ice', qty: 5 }, wantCash: 900_000 }, 1000);
    expectCode(() => respondTradeOffer(t, 'p2', t.tradeOffers[0].id, true, 1100), 'TRADE_INVALID');
  });

  it('validates offer shape and expires open offers at the end of the round', () => {
    let s = tradeSetup();
    expectCode(() => sendTradeOffer(s, 'p1', { to: 'p1', giveCash: 1, wantCash: 1 }, 100), 'SELF_TRADE');
    expectCode(() => sendTradeOffer(s, 'p1', { to: 'p2', wantCash: 1000 }, 100), 'EMPTY_OFFER');
    expectCode(() => sendTradeOffer(s, 'p1', { to: 'p2', giveCash: 1000 }, 100), 'EMPTY_OFFER');
    expectCode(() => sendTradeOffer(s, 'p1', { to: 'p2', giveCash: -5, wantCash: 100 }, 100), 'BAD_AMOUNT');
    expectCode(() => sendTradeOffer(s, 'p1', { to: 'p9', giveCash: 5, wantCash: 100 }, 100), 'PLAYER_NOT_FOUND');

    s = sendTradeOffer(s, 'p1', { to: 'p2', giveCash: 1000, wantCash: 2000 }, 100);
    s = tick(s, 40_000);
    expect(s.tradeOffers[0].status).toBe('expired');
    expect(s.tradeOffers[0].resolvedAt).toBe(40_000);
    expectCode(() => respondTradeOffer(s, 'p2', s.tradeOffers[0].id, true, 41_000), 'OFFER_CLOSED');
  });
});

describe('loans', () => {
  it('allows up to 500,000 outstanding and repayment from cash', () => {
    let s = newMatch(2, { seed: 51 });
    s = takeLoan(s, 'p1', 500_000, 100);
    expect(s.players.p1.cash).toBe(1_500_000);
    expect(s.players.p1.debt).toBe(500_000);
    expectCode(() => takeLoan(s, 'p1', 1, 200), 'LOAN_LIMIT');
    expectCode(() => takeLoan(s, 'p1', 0, 200), 'BAD_AMOUNT');
    expectCode(() => takeLoan(s, 'p1', -100, 200), 'BAD_AMOUNT');

    s = repayLoan(s, 'p1', 200_000, 300);
    expect(s.players.p1.debt).toBe(300_000);
    expect(s.players.p1.cash).toBe(1_300_000);
    s = takeLoan(s, 'p1', 200_000, 400); // 300,000 + 200,000 = 500,000 is allowed again
    expect(s.players.p1.debt).toBe(500_000);
    expectCode(() => repayLoan(s, 'p1', 600_000, 450), 'REPAY_TOO_MUCH');
  });

  it('charges 10% interest at the end of each season only', () => {
    let s = newMatch(2, { seed: 52 });
    s = takeLoan(s, 'p1', 500_000, 100);
    // rounds 0..3 (season 1 not finished yet)
    for (let i = 0; i < 4; i++) {
      s = tick(s, s.round!.deadline);
      expect(s.players.p1.debt).toBe(500_000);
    }
    expect(s.roundIndex).toBe(4);
    // end of round 4 = end of summer
    s = tick(s, s.round!.deadline);
    expect(s.phase).toBe('season_report');
    expect(s.players.p1.debt).toBe(550_000);
    // 10% of 500,000 = 50,000 interest added to the debt
    expect(s.reports[4].players.p1.notes.join(' ')).toContain('50000');
    // p2 never borrowed
    expect(s.players.p2.debt).toBe(0);
    // debt counts against net worth
    expect(getNetWorth(s, 'p1')).toBe(s.players.p1.cash + 0 - 550_000);
  });
});

describe('fire insurance', () => {
  it('costs 30,000 per season and pays 80% of the burned stock value', () => {
    let s = newMatch(2, { seed: 61 });
    s.players.p1.stock.fans = 10;
    s = buyInsurance(s, 'p1', 1000);
    expect(s.players.p1.cash).toBe(1_000_000 - 30_000);
    expect(s.players.p1.insuredSeason).toBe(0);
    expectCode(() => buyInsurance(s, 'p1', 1100), 'ALREADY_INSURED');

    s = patchRound(s, 'heatwave', 'warehouse_fire', 'p1');
    const after = tick(s, 40_000);
    const r = after.reports[0];
    // fire burns floor(10 × 30%) = 3 fans → 3 × 25,000 = 75,000; insurance pays 80% = 60,000
    expect(r.fire).toEqual({ targetId: 'p1', lossValue: 75_000, payout: 60_000, insured: true });
    expect(r.players.p1.fireLossValue).toBe(75_000);
    expect(r.players.p1.firePayout).toBe(60_000);
    expect(after.players.p1.stock.fans).toBe(7);
    // 970,000 + 60,000 payout − 10,000 rent (no sales, no price set, withholding −3)
    expect(after.players.p1.cash).toBe(1_020_000);
    expect(r.players.p1.reputationAfter).toBe(47);
    expect(r.eventText).toContain('التأمين');
    // p2 was not the target
    expect(after.players.p2.stock.fans).toBe(0);
    expect(r.players.p2.firePayout).toBe(0);
  });

  it('without insurance the burned stock is a total loss', () => {
    let s = newMatch(2, { seed: 62 });
    s.players.p1.stock.fans = 10;
    s = patchRound(s, 'heatwave', 'warehouse_fire', 'p1');
    const after = tick(s, 40_000);
    const r = after.reports[0];
    expect(r.fire).toEqual({ targetId: 'p1', lossValue: 75_000, payout: 0, insured: false });
    expect(after.players.p1.stock.fans).toBe(7);
    expect(after.players.p1.cash).toBe(1_000_000 - 10_000);
  });

  it('insurance bought in summer does not cover the next season', () => {
    let s = newMatch(2, { seed: 63 });
    s.players.p1.stock.fans = 10;
    s.players.p2.stock.fans = 10;
    s = buyInsurance(s, 'p1', 1000);
    // finish summer and start autumn (round 5)
    while (s.phase === 'buy') s = tick(s, s.round!.deadline);
    s = tick(s, s.reportDeadline!);
    expect(s.roundIndex).toBe(5);
    expect(s.round!.seasonIndex).toBe(1);
    // autumn fire hits p1: no cover any more
    s = patchRound(s, 'heatwave', 'warehouse_fire', 'p1');
    const after = tick(s, s.round!.deadline);
    const r = after.reports[5];
    expect(r.fire).not.toBeNull();
    expect(r.fire!.insured).toBe(false);
    expect(r.fire!.payout).toBe(0);
  });
});

describe('paid tips', () => {
  it('costs 5,000, is limited to one per round, and only the buyer sees it', () => {
    let s = newMatch(2, { seed: 71 });
    const realNextWeather = s.upcoming!.weather;
    s = buyTip(s, 'p1', 500);
    expect(s.players.p1.cash).toBe(1_000_000 - 5000);
    const tip = s.tips[0];
    expect(tip.cost).toBe(5000);
    expect(tip.claimed === realNextWeather).toBe(tip.truthful);
    expectCode(() => buyTip(s, 'p1', 600), 'ALREADY_TIPPED');

    const own = redactFor(s, 'p1');
    expect(own.tips).toHaveLength(1);
    expect('truthful' in own.tips[0]).toBe(false);
    const other = redactFor(s, 'p2');
    expect(other.tips).toEqual([]);
    expect(s.tips[0].truthful).toBeTypeOf('boolean');
  });

  it('is not available in the final round or with insufficient cash', () => {
    let s = newMatch(2, { seed: 72 });
    s.players.p1.cash = 1000;
    expectCode(() => buyTip(s, 'p1', 100), 'NOT_ENOUGH_CASH');

    // walk to round 19
    let t = newMatch(2, { seed: 73 });
    while (t.roundIndex < 19 || t.phase === 'season_report') {
      if (t.phase === 'buy') t = tick(t, t.round!.deadline);
      else t = tick(t, t.reportDeadline!);
    }
    expect(t.roundIndex).toBe(19);
    expect(t.upcoming).toBeNull();
    expectCode(() => buyTip(t, 'p1', t.round!.startedAt + 100), 'NO_NEXT_ROUND');
  });

  it('tells the truth about 70% of the time', () => {
    let truthful = 0;
    let total = 0;
    for (let seed = 1; seed <= 400; seed++) {
      let s = newMatch(2, { seed });
      s = buyTip(s, 'p1', 100);
      const tip = s.tips[0];
      total++;
      if (tip.truthful) {
        truthful++;
        expect(tip.claimed).toBe(s.upcoming!.weather);
      } else {
        expect(tip.claimed).not.toBe(s.upcoming!.weather);
      }
    }
    const ratio = truthful / total;
    expect(ratio).toBeGreaterThan(0.62);
    expect(ratio).toBeLessThan(0.78);
  });
});

describe('weather forecast and events', () => {
  it('the forecast is accurate about 75% of the time', () => {
    const base = newMatch(2, { seed: 1 });
    let accurate = 0;
    let total = 0;
    for (let seed = 1; seed <= 300; seed++) {
      for (let r = 0; r < 20; r++) {
        const env = rollEnvironment(base, r, new Rng(seed * 7919 + r));
        total++;
        if (env.forecast === env.weather) accurate++;
        if (r === 0) expect(env.event).toBeNull();
      }
    }
    const ratio = accurate / total;
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(0.8);
  });

  it('events happen about 30% of rounds and the dollar rise raises wholesale prices by 20%', () => {
    const base = newMatch(2, { seed: 1 });
    let events = 0;
    let total = 0;
    let dollarSample: ReturnType<typeof rollEnvironment> | null = null;
    for (let seed = 1; seed <= 300; seed++) {
      for (let r = 1; r < 20; r++) {
        const env = rollEnvironment(base, r, new Rng(seed * 104729 + r));
        total++;
        if (env.event) events++;
        if (env.event === 'dollar_rise' && !dollarSample) dollarSample = env;
      }
    }
    expect(events / total).toBeGreaterThan(0.27);
    expect(events / total).toBeLessThan(0.33);
    expect(dollarSample).not.toBeNull();

    // force the next round to start with a dollar-rise event: prices rise 20% at its start
    const s = newMatch(2, { seed: 81 });
    const mid = structuredClone(s);
    mid.upcoming = { ...mid.upcoming!, event: 'dollar_rise' };
    const shockBefore = mid.market.priceShock;
    const nextStart = tick(mid, mid.round!.deadline);
    expect(nextStart.round!.event).toBe('dollar_rise');
    expect(nextStart.market.priceShock).toBeCloseTo(shockBefore * 1.2);
    const report = nextStart.reports[nextStart.roundIndex - 1];
    // wholesale right after the shock is 20% above the previous round's closing level (rounded)
    expect(nextStart.market.wholesale.ice / report.wholesaleAfter.ice).toBeCloseTo(1.2, 1);
    // wholesale never drops below the floor nor exceeds 2.5 × base
    expect(nextStart.market.wholesale.ice).toBeGreaterThanOrEqual(Math.round(2000 * 0.7));
    expect(nextStart.market.wholesale.ice).toBeLessThanOrEqual(Math.round(2000 * 2.5));
  });

  it('the fire event targets an active player, and the report explains every event', () => {
    const base = newMatch(3, { seed: 5 });
    let fire = 0;
    for (let seed = 1; seed <= 200; seed++) {
      for (let r = 1; r < 20; r++) {
        const env = rollEnvironment(base, r, new Rng(seed * 31 + r));
        if (env.event === 'warehouse_fire') {
          fire++;
          expect(['p1', 'p2', 'p3']).toContain(env.eventTarget);
        } else {
          expect(env.eventTarget).toBeNull();
        }
      }
    }
    expect(fire).toBeGreaterThan(0);

    // report text for a non-fire event
    let s = patchRound(newMatch(2, { seed: 82 }), 'heatwave', 'eid');
    s = tick(s, 40_000);
    expect(s.reports[0].eventText).toContain('العيد');
    expect(s.reports[0].event).toBe('eid');
    expect(s.reports[0].weatherEffect).toContain('موجة حر');
  });
});

describe('net worth and standings', () => {
  it('net worth = cash + 50% of stock at wholesale − debt', () => {
    let s = newMatch(2, { seed: 91 });
    s.players.p1.cash = 500_000;
    s.players.p1.debt = 100_000;
    s.players.p1.stock.fans = 4; // 4 × 25,000 × 50% = 50,000
    s.players.p1.stock.ice = 10; // 10 × 2,000 × 50% = 10,000

    expect(getNetWorth(s, 'p1')).toBe(500_000 + 60_000 - 100_000);
    const standings = getStandings(s);
    expect(standings[0].playerId).toBe('p2'); // 1,000,000
    const row = standings.find((r) => r.playerId === 'p1')!;
    expect(row).toMatchObject({ rank: 2, cash: 500_000, stockValue: 60_000, debt: 100_000, netWorth: 460_000, reputation: 50 });
    expect(standings.map((r) => r.rank)).toEqual([1, 2]);
  });
});
