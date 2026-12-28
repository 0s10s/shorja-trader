import {
  AUCTION_LOTS,
  EVENTS,
  GOODS,
  GOOD_IDS,
  RULES,
  SEASON_IDS,
  type GoodId,
  type SeasonId,
  type WeatherId,
} from './config';
import { describeWeather, rollEnvironment } from './environment';
import { fail } from './errors';
import {
  allActiveReady,
  applyOfflineDraft,
  auctionReservedSpace,
  cloneState,
  computeStandings,
  pendingSpace,
  stockSpace,
  zeroGoods,
} from './helpers';
import { allocateSales, computeDemand, reputationDelta, updateWholesale, type SellerInput } from './market';
import { Rng } from './rng';
import type {
  AuctionResult,
  FireEffect,
  GameState,
  GoodSaleReport,
  PendingDelivery,
  PlayerId,
  PlayerRoundReport,
  RoundEnvironment,
  RoundReport,
  RoundState,
} from './types';

interface PlayerAcc {
  idle: boolean;
  goods: Record<GoodId, GoodSaleReport>;
  revenue: number;
  rent: number;
  spoilValue: number;
  fireLossValue: number;
  firePayout: number;
  repDelta: number;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Round start
// ---------------------------------------------------------------------------

/**
 * Start the round described by `env` at time `now`:
 *  - deliver pending orders due this round,
 *  - apply the dollar-rise shock (if the round's event is dollar_rise),
 *  - publish forecast and event, reset ready flags and prices timer,
 *  - open the sealed auction on the first round of each season,
 *  - pre-roll the environment of the next round.
 */
export function beginRoundDraft(state: GameState, env: RoundEnvironment, now: number, rng: Rng): void {
  const roundIndex = env.roundIndex;
  const seasonIndex = env.seasonIndex;
  const season: SeasonId = SEASON_IDS[seasonIndex];
  const roundInSeason = roundIndex % RULES.roundsPerSeason;

  state.roundIndex = roundIndex;
  state.phase = 'buy';

  // 1. Deliveries that arrive this round.
  const stillPending: PendingDelivery[] = [];
  for (const d of state.pending) {
    if (d.arriveRound <= roundIndex) {
      const p = state.players[d.playerId];
      if (p) p.stock[d.good] += d.qty;
    } else {
      stillPending.push(d);
    }
  }
  state.pending = stillPending;

  // 2. Dollar rise: wholesale rises 20% for the rest of the match.
  if (env.event === 'dollar_rise') {
    state.market.priceShock = Math.min(RULES.wholesaleShockMax, state.market.priceShock * RULES.wholesaleShockOnDollarRise);
  }
  // Refresh prices (no-op unless the shock changed).
  for (const g of GOOD_IDS) {
    const base = GOODS[g].wholesale;
    const raw = base * state.market.priceShock * (1 + state.market.pressure[g]) * state.market.drift[g];
    state.market.wholesale[g] = Math.round(
      Math.min(base * RULES.wholesalePriceMaxFactor, Math.max(base * RULES.wholesalePriceMinFactor, raw)),
    );
  }

  // 3. Fresh round flags.
  state.roundBuys = zeroGoods();
  state.roundReady = {};

  const cashAtStart: Record<PlayerId, number> = {};
  const reputationAtStart: Record<PlayerId, number> = {};
  for (const id of state.order) {
    cashAtStart[id] = state.players[id].cash;
    reputationAtStart[id] = state.players[id].reputation;
  }

  const round: RoundState = {
    index: roundIndex,
    seasonIndex,
    season,
    roundInSeason,
    forecast: env.forecast,
    weather: env.weather,
    event: env.event,
    eventTarget: env.eventTarget,
    startedAt: now,
    deadline: now + RULES.roundSeconds * 1000,
    cashAtStart,
    reputationAtStart,
  };
  state.round = round;

  // 4. Sealed auction on the first round of every season.
  if (roundInSeason === 0) {
    const lot = AUCTION_LOTS[season];
    state.auction = {
      seasonIndex,
      good: lot.good,
      qty: lot.qty,
      space: lot.qty * GOODS[lot.good].space,
      reserve: Math.ceil(lot.qty * state.market.wholesale[lot.good] * RULES.auctionReserveRate),
      bids: {},
      status: 'open',
      winnerId: null,
      winningBid: null,
    };
  } else {
    state.auction = null;
  }

  // 5. Pre-roll the next round (used by tips and by the next beginRound).
  state.upcoming = roundIndex + 1 < RULES.roundsPerMatch ? rollEnvironment(state, roundIndex + 1, rng) : null;
}

// ---------------------------------------------------------------------------
// Round resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the current buy phase at time `now`:
 * sales → fire → auction award → rent → spoil → loan interest → reputation →
 * wholesale update → report → next round or season report.
 */
export function resolveRoundDraft(state: GameState, now: number, rng: Rng): void {
  const round = state.round;
  if (!round || state.phase !== 'buy') fail('WRONG_PHASE', 'لا توجد جولة جارية.');

  const seasonIndex = round.seasonIndex;
  const season = round.season;
  const numPlayers = state.order.length;
  const wholesaleBefore: Record<GoodId, number> = { ...state.market.wholesale };

  const acc: Record<PlayerId, PlayerAcc> = {};
  for (const id of state.order) {
    const p = state.players[id];
    const goods = {} as Record<GoodId, GoodSaleReport>;
    for (const g of GOOD_IDS) {
      goods[g] = { price: null, stockAtResolve: p.stock[g], sold: 0, revenue: 0, leftover: p.stock[g], spoiled: 0, unmetDemand: 0 };
    }
    acc[id] = { idle: p.idle, goods, revenue: 0, rent: 0, spoilValue: 0, fireLossValue: 0, firePayout: 0, repDelta: 0, notes: [] };
  }

  const demandReport = zeroGoods();
  const demandFactorReport = zeroGoods();
  const referencePrice = zeroGoods();
  const averagePrice = {} as Record<GoodId, number | null>;

  // --- Sales, revenue, reputation -----------------------------------------
  for (const g of GOOD_IDS) {
    const reference = wholesaleBefore[g] * RULES.referenceMarkup;
    referencePrice[g] = reference;
    const totalDemand = computeDemand(g, season, round.weather, round.event, numPlayers);

    const sellers: SellerInput[] = [];
    for (const id of state.order) {
      const p = state.players[id];
      if (p.idle) continue;
      const price = p.prices[g] ?? 0;
      if (price > 0 && p.stock[g] > 0) {
        sellers.push({ playerId: id, price, stock: p.stock[g], reputation: p.reputation });
      }
    }

    const alloc = allocateSales(sellers, reference, totalDemand);
    demandReport[g] = alloc.effectiveDemand;
    demandFactorReport[g] = alloc.demandFactor ?? 0;
    averagePrice[g] = alloc.averagePrice;

    for (const id of state.order) {
      const p = state.players[id];
      const a = acc[id];
      const price = p.prices[g] ?? 0;
      const sale = alloc.sellers.find((s) => s.playerId === id) ?? null;
      const offered = !p.idle && price > 0 && p.stock[g] > 0 && sale !== null;
      const sold = offered && sale ? sale.sold : 0;
      const revenue = sold * price;

      if (offered && sale) {
        a.repDelta += reputationDelta({ offered: true, hasStock: true, price, referencePrice: reference, stockout: sale.stockout });
      } else if (!p.idle && p.stock[g] > 0) {
        a.repDelta += reputationDelta({ offered: false, hasStock: true, price: null, referencePrice: reference, stockout: false });
      }

      a.revenue += revenue;
      a.goods[g] = {
        price: offered ? price : null,
        stockAtResolve: p.stock[g],
        sold,
        revenue,
        leftover: p.stock[g] - sold,
        spoiled: 0,
        unmetDemand: sale && offered ? Math.max(0, sale.share - sold) : 0,
      };

      if (sold > 0) {
        p.stock[g] -= sold;
        p.cash += revenue;
        p.stats.unitsSold += sold;
        p.stats.revenue += revenue;
      }
    }
  }

  // --- Warehouse fire -------------------------------------------------------
  let fire: FireEffect | null = null;
  if (round.event === 'warehouse_fire' && round.eventTarget) {
    const p = state.players[round.eventTarget];
    if (p && !p.idle) {
      let lossValue = 0;
      for (const g of GOOD_IDS) {
        const loss = Math.floor(p.stock[g] * RULES.fireStockLossRate);
        if (loss > 0) {
          p.stock[g] -= loss;
          lossValue += loss * wholesaleBefore[g];
          acc[p.id].goods[g].leftover = p.stock[g];
        }
      }
      const insured = p.insuredSeason === seasonIndex;
      const payout = insured ? Math.round(lossValue * RULES.fireInsuranceCoverage) : 0;
      p.cash += payout;
      acc[p.id].fireLossValue = lossValue;
      acc[p.id].firePayout = payout;
      fire = { targetId: p.id, lossValue, payout, insured };
      acc[p.id].notes.push(
        insured
          ? `حريق: خسرت بضاعة بقيمة ${lossValue} د.ع، وعوّض التأمين ${payout} د.ع.`
          : `حريق: خسرت بضاعة بقيمة ${lossValue} د.ع بدون تأمين.`,
      );
    }
  }

  // --- Sealed-bid auction award (round 1 of each season) ---------------------
  let auctionResult: AuctionResult | null = null;
  const auction = state.auction;
  if (auction && auction.status === 'open') {
    const entries = Object.entries(auction.bids).map(([pid, b]) => ({ pid, amount: b.amount, at: b.at, seq: b.seq }));
    entries.sort((x, y) => y.amount - x.amount || x.at - y.at || x.seq - y.seq);

    let winner: { pid: PlayerId; amount: number } | null = null;
    const lotSpace = auction.space;
    for (const e of entries) {
      if (e.amount < auction.reserve) continue;
      const p = state.players[e.pid];
      if (!p || p.idle) continue;
      if (p.cash < e.amount) continue;
      if (stockSpace(p) + pendingSpace(state, e.pid) + lotSpace > p.warehouseCapacity) continue;
      winner = { pid: e.pid, amount: e.amount };
      break;
    }

    if (winner) {
      const p = state.players[winner.pid];
      p.cash -= winner.amount;
      p.stock[auction.good] += auction.qty;
      p.stats.auctionSpent += winner.amount;
      auction.status = 'awarded';
      auction.winnerId = winner.pid;
      auction.winningBid = winner.amount;
      acc[winner.pid].notes.push(`فزت بالمزاد: ${auction.qty} × ${GOODS[auction.good].nameAr} مقابل ${winner.amount} د.ع.`);
    } else {
      auction.status = 'unsold';
    }

    auctionResult = {
      good: auction.good,
      qty: auction.qty,
      reserve: auction.reserve,
      bidCount: entries.length,
      winnerId: auction.winnerId,
      winningBid: auction.winningBid,
    };
  }

  // --- Rent and spoil --------------------------------------------------------
  for (const id of state.order) {
    const p = state.players[id];
    const a = acc[id];
    if (p.idle) continue;

    a.rent = RULES.rentPerRound;
    p.cash -= a.rent;
    p.stats.rentPaid += a.rent;

    for (const g of GOOD_IDS) {
      const rate = GOODS[g].spoilPerRound;
      const spoiled = rate > 0 ? Math.floor(p.stock[g] * rate) : 0;
      if (spoiled > 0) {
        p.stock[g] -= spoiled;
        a.goods[g].spoiled += spoiled;
        a.spoilValue += spoiled * wholesaleBefore[g];
      }
      a.goods[g].leftover = p.stock[g];
    }
  }

  // --- Loan interest at the end of each season -------------------------------
  if (round.roundInSeason === RULES.roundsPerSeason - 1) {
    for (const id of state.order) {
      const p = state.players[id];
      if (p.debt > 0) {
        const interest = Math.round(p.debt * RULES.loanInterestPerSeason);
        p.debt += interest;
        p.stats.interestCharged += interest;
        acc[id].notes.push(`فوائد القرض (10%): +${interest} د.ع على الدين.`);
      }
    }
  }

  // --- Reputation and player reports ----------------------------------------
  const playerReports = {} as Record<PlayerId, PlayerRoundReport>;
  for (const id of state.order) {
    const p = state.players[id];
    const a = acc[id];
    if (!p.idle) {
      const delta = Math.max(-RULES.reputationMaxRoundDelta, Math.min(RULES.reputationMaxRoundDelta, a.repDelta));
      p.reputation = Math.max(RULES.reputationMin, Math.min(RULES.reputationMax, p.reputation + delta));
    }
    const cashBeforeRound = round.cashAtStart[id] ?? p.cash;
    playerReports[id] = {
      playerId: id,
      idle: a.idle,
      goods: a.goods,
      revenue: a.revenue,
      rent: a.rent,
      cashBeforeRound,
      cashAfter: p.cash,
      netCashChange: p.cash - cashBeforeRound,
      debtAfter: p.debt,
      reputationBefore: round.reputationAtStart[id] ?? p.reputation,
      reputationAfter: p.reputation,
      spoiledValue: a.spoilValue,
      fireLossValue: a.fireLossValue,
      firePayout: a.firePayout,
      notes: a.notes,
    };
  }

  // --- Wholesale update -------------------------------------------------------
  const buys = { ...state.roundBuys };
  updateWholesale(state.market, buys, numPlayers, rng);

  // --- Open trade offers expire with the end of the buy phase -----------------
  for (const offer of state.tradeOffers) {
    if (offer.status === 'open') {
      offer.status = 'expired';
      offer.resolvedAt = now;
    }
  }

  // --- Public prices of this round --------------------------------------------
  const publicPrices = {} as Record<PlayerId, Partial<Record<GoodId, number>>>;
  for (const id of state.order) {
    const prices: Partial<Record<GoodId, number>> = {};
    for (const g of GOOD_IDS) {
      const v = state.players[id].prices[g];
      if (v && v > 0) prices[g] = v;
    }
    publicPrices[id] = prices;
  }

  // --- Event text -------------------------------------------------------------
  let eventText: string | null = null;
  if (round.event === 'warehouse_fire') {
    if (fire) {
      const tp = state.players[fire.targetId];
      eventText = fire.insured
        ? `حريق في مخزن «${tp.nickname}»: خسر بضاعة بقيمة ${fire.lossValue} د.ع، وعوّض التأمين ${fire.payout} د.ع.`
        : `حريق في مخزن «${tp.nickname}»: خسر بضاعة بقيمة ${fire.lossValue} د.ع بدون تأمين.`;
    } else {
      eventText = 'حريق في المخزن: لم يتأثر أي تاجر هذه الجولة.';
    }
  } else if (round.event) {
    eventText = EVENTS[round.event].effectAr;
  }

  // --- Report -----------------------------------------------------------------
  const kind: RoundReport['kind'] =
    round.index === RULES.roundsPerMatch - 1 ? 'final' : round.roundInSeason === RULES.roundsPerSeason - 1 ? 'season' : 'round';
  const standings = computeStandings(state);

  const report: RoundReport = {
    kind,
    roundIndex: round.index,
    seasonIndex,
    season,
    roundInSeason: round.roundInSeason,
    forecast: round.forecast,
    weather: round.weather,
    weatherEffect: describeWeather(round.weather),
    event: round.event,
    eventTarget: round.eventTarget,
    eventText,
    demand: demandReport,
    demandFactor: demandFactorReport,
    averagePrice,
    referencePrice,
    wholesaleBefore,
    wholesaleAfter: { ...state.market.wholesale },
    publicPrices,
    players: playerReports,
    auction: auctionResult,
    fire,
    standings,
    generatedAt: now,
  };

  state.lastReport = report;
  state.reports.push(report);
  state.standings = standings;
  state.round = null;
  state.roundReady = {};
  state.roundBuys = zeroGoods();

  // --- Next phase -------------------------------------------------------------
  if (kind === 'round') {
    const next = state.upcoming;
    if (!next) fail('INTERNAL', 'لا توجد بيانات للجولة القادمة.');
    beginRoundDraft(state, next, now, rng);
  } else {
    state.auction = null;
    state.phase = 'season_report';
    state.reportDeadline = now + RULES.seasonReportSeconds * 1000;
  }
}

// ---------------------------------------------------------------------------
// Season report → next season or finish
// ---------------------------------------------------------------------------

export function advanceAfterReportDraft(state: GameState, now: number, rng: Rng): void {
  if (state.phase !== 'season_report') fail('WRONG_PHASE', 'لا يوجد تقرير موسم جارٍ.');
  state.reportDeadline = null;

  if (state.roundIndex >= RULES.roundsPerMatch - 1) {
    state.phase = 'finished';
    state.finishedAt = now;
    state.roundReady = {};
    state.standings = computeStandings(state);
    state.winnerId = state.standings[0]?.playerId ?? null;
    return;
  }

  const next = state.upcoming;
  if (!next) fail('INTERNAL', 'لا توجد بيانات للجولة القادمة.');
  beginRoundDraft(state, next, now, rng);
}

// ---------------------------------------------------------------------------
// Clock driver
// ---------------------------------------------------------------------------

/**
 * Advance the match clock to `now`:
 *  - mark players idle after 60 s offline,
 *  - resolve the buy phase when its 40 s deadline passed or all active players are ready,
 *  - close the season report when its 25 s deadline passed or all active players are ready.
 * Deadlines stay on a fixed schedule anchored to the previous deadline, so a late tick
 * does not shift the 15-minute match length.
 */
export function tickDraft(state: GameState, now: number, rng: Rng): void {
  applyOfflineDraft(state, now);

  for (let guard = 0; guard < 64; guard++) {
    if (state.phase === 'buy' && state.round) {
      if (now >= state.round.deadline) {
        resolveRoundDraft(state, state.round.deadline, rng);
        continue;
      }
      if (allActiveReady(state)) {
        resolveRoundDraft(state, now, rng);
        continue;
      }
      return;
    }
    if (state.phase === 'season_report') {
      if (state.reportDeadline != null && now >= state.reportDeadline) {
        advanceAfterReportDraft(state, state.reportDeadline, rng);
        continue;
      }
      if (allActiveReady(state)) {
        advanceAfterReportDraft(state, now, rng);
        continue;
      }
      return;
    }
    return;
  }
  fail('TICK_LOOP', 'تجاوز عدد الخطوات المسموح.');
}

/** Convenience helper used by the public API functions. */
export function tickState(state: GameState, now: number): GameState {
  const draft = cloneState(state);
  const rng = new Rng(draft.rngState);
  tickDraft(draft, now, rng);
  draft.rngState = rng.state;
  return draft;
}
