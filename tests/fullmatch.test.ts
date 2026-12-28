import { describe, expect, it } from 'vitest';
import {
  buyGoods,
  redactFor,
  setPrices,
  tick,
  GOOD_IDS,
  RULES,
} from '../src/engine';
import type { GameState, GoodId } from '../src/engine';
import { expectCode, newMatch } from './helpers';

function partial(good: GoodId, qty: number): Partial<Record<GoodId, number>> {
  return { [good]: qty };
}

/** Simple deterministic bot: every player buys a few units of one good and sells at the reference price. */
function playBots(state: GameState): GameState {
  let s = state;
  const goods: readonly GoodId[] = GOOD_IDS;
  if (s.phase !== 'buy') return s;
  const priceAt = s.round!.deadline - 5000;
  for (const id of s.order) {
    const idx = (s.roundIndex + Number(id.slice(1))) % goods.length;
    const good = goods[idx];
    const qty = 4;
    const cost = qty * s.market.wholesale[good] * (1 + RULES.transportRate);
    if (s.players[id].cash > cost * 3) {
      try {
        s = buyGoods(s, id, partial(good, qty), priceAt);
      } catch {
        /* not enough cash or space this round */
      }
    }
    s = setPrices(s, id, partial(good, Math.round(s.market.wholesale[good] * RULES.referenceMarkup)), priceAt + 100);
  }
  return s;
}

function runFullMatch(seed: number, players = 3): GameState {
  let s = newMatch(players, { seed });
  let guard = 0;
  while (s.phase !== 'finished' && guard++ < 100) {
    if (s.phase === 'buy') {
      s = playBots(s);
      s = tick(s, s.round!.deadline);
    } else if (s.phase === 'season_report') {
      s = tick(s, s.reportDeadline!);
    }
  }
  return s;
}

describe('full match', () => {
  it('plays 4 seasons × 5 rounds and lasts exactly 15 minutes (900 seconds)', () => {
    let s = newMatch(3, { seed: 2026 });
    const deadlines: number[] = [];
    const reportDeadlines: number[] = [];
    let guard = 0;

    while (s.phase !== 'finished' && guard++ < 100) {
      if (s.phase === 'buy') {
        deadlines.push(s.round!.deadline);
        const expected = (s.roundIndex + 1) * RULES.roundSeconds * 1000 + Math.floor(s.roundIndex / RULES.roundsPerSeason) * RULES.seasonReportSeconds * 1000;
        expect(s.round!.deadline).toBe(expected);
        s = playBots(s);
        s = tick(s, s.round!.deadline);
      } else if (s.phase === 'season_report') {
        reportDeadlines.push(s.reportDeadline!);
        s = tick(s, s.reportDeadline!);
      }
    }

    expect(s.phase).toBe('finished');
    expect(s.roundIndex).toBe(19);
    expect(s.finishedAt).toBe(900_000);
    expect(s.startedAt).toBe(0);
    expect(deadlines).toHaveLength(20);
    expect(reportDeadlines).toEqual([225_000, 450_000, 675_000, 900_000]);
    expect(s.round).toBeNull();
    expect(s.upcoming).toBeNull();
    expect(s.auction).toBeNull();

    // 4 seasons
    expect(s.reports).toHaveLength(20);
    expect(s.reports.map((r) => r.season)).toEqual([
      ...Array(5).fill('summer'),
      ...Array(5).fill('autumn'),
      ...Array(5).fill('winter'),
      ...Array(5).fill('spring'),
    ]);
    expect(s.reports.map((r) => r.kind)).toEqual([
      'round', 'round', 'round', 'round', 'season',
      'round', 'round', 'round', 'round', 'season',
      'round', 'round', 'round', 'round', 'season',
      'round', 'round', 'round', 'round', 'final',
    ]);

    // each season had one sealed auction (rounds 0, 5, 10, 15)
    for (const i of [0, 5, 10, 15]) expect(s.reports[i].auction).not.toBeNull();
    for (const i of [1, 2, 3, 4, 6, 7, 8, 9]) expect(s.reports[i].auction).toBeNull();

    // the bots actually traded and made money
    const totalRevenue = s.reports.reduce(
      (sum, r) => sum + Object.values(r.players).reduce((m, p) => m + p.revenue, 0),
      0,
    );
    expect(totalRevenue).toBeGreaterThan(0);
    for (const id of s.order) expect(s.players[id].stats.unitsSold).toBeGreaterThan(0);

    // winner and standings
    expect(s.winnerId).toBeTruthy();
    expect(s.standings).toHaveLength(3);
    expect(s.standings!.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(s.standings![0].playerId).toBe(s.winnerId);
    expect(s.standings![0].netWorth).toBeGreaterThanOrEqual(s.standings![1].netWorth);
    // final report standings match the final state
    expect(s.reports[19].standings).toEqual(s.standings);

    // nothing is allowed after the match ended
    expectCode(() => buyGoods(s, 'p1', { ice: 1 }, 900_001), 'WRONG_PHASE');
    expectCode(() => setPrices(s, 'p1', { ice: 2500 }, 900_001), 'WRONG_PHASE');
    expect(tick(s, 950_000)).toEqual(s);
  });

  it('works with the minimum and maximum player counts (2 and 5)', () => {
    const two = runFullMatch(11, 2);
    expect(two.phase).toBe('finished');
    expect(two.finishedAt).toBe(900_000);
    expect(two.standings).toHaveLength(2);

    const five = runFullMatch(12, 5);
    expect(five.phase).toBe('finished');
    expect(five.finishedAt).toBe(900_000);
    expect(five.standings).toHaveLength(5);

    // more players → more base demand → more units sold in the whole match
    const sold2 = Object.values(two.players).reduce((s, p) => s + p.stats.unitsSold, 0);
    const sold5 = Object.values(five.players).reduce((s, p) => s + p.stats.unitsSold, 0);
    expect(sold5).toBeGreaterThan(sold2);
  });

  it('is deterministic: the same seed and the same actions give the same match', () => {
    const a = runFullMatch(777, 3);
    const b = runFullMatch(777, 3);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));

    const c = runFullMatch(778, 3);
    expect(JSON.stringify(c.reports[0].weather)).toBeTypeOf('string');
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a));
  });

  it('a late tick catches up through every missed phase', () => {
    let s = newMatch(2, { seed: 55 });
    expect(s.roundIndex).toBe(0);
    // jump straight to 480 s: rounds 0..9 resolved, 2 season reports closed, round 10 active
    s = tick(s, 480_000);
    // 10 rounds (400 s) + 2 reports (50 s) = 450 s → round 10 started, 30 s in
    expect(s.roundIndex).toBe(10);
    expect(s.phase).toBe('buy');
    expect(s.reports).toHaveLength(10);
    expect(s.round!.startedAt).toBe(450_000);
    expect(s.round!.deadline).toBe(490_000);
  });

  it('the redacted view hides every secret at every phase of the match', () => {
    let s = newMatch(2, { seed: 123 });
    const checkSecrets = (state: GameState, viewer: string): void => {
      const v = redactFor(state, viewer);
      expect(v.rngState).toBe(0);
      expect(v.upcoming).toBeNull();
      if (v.round) expect(v.round.weather).toBeNull();
      const other = state.order.find((id) => id !== viewer)!;
      expect(v.players[other].cash).toBe(0);
      expect(v.players[other].debt).toBe(0);
      expect(v.players[other].prices).toEqual({});
      expect(v.tips.every((t) => t.playerId === viewer)).toBe(true);
      expect(v.tradeOffers.every((o) => o.from === viewer || o.to === viewer)).toBe(true);
      if (v.auction) expect(Object.keys(v.auction.bids).every((id) => id === viewer)).toBe(true);
      // the real state is untouched
      expect(state.upcoming).not.toBeNull();
    };

    checkSecrets(s, 'p1');
    s = playBots(s);
    checkSecrets(s, 'p2');
    s = tick(s, s.round!.deadline);
    checkSecrets(s, 'p1');

    while (s.phase === 'buy') {
      s = tick(s, s.round!.deadline);
      checkSecrets(s, 'p1');
    }
    s = tick(s, s.reportDeadline!);
    checkSecrets(s, 'p2');
  });
});
