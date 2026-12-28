import { AVATAR_IDS, GOODS, GOOD_IDS, RULES, type AvatarId, type GoodId } from './config';
import { fail } from './errors';
import type { GameState, PlayerId, PlayerState, Standing } from './types';

export function zeroGoods(): Record<GoodId, number> {
  const out = {} as Record<GoodId, number>;
  for (const g of GOOD_IDS) out[g] = 0;
  return out;
}

export function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

export function requirePlayer(state: GameState, playerId: PlayerId): PlayerState {
  const p = state.players[playerId];
  if (!p) fail('PLAYER_NOT_FOUND', 'اللاعب غير موجود في المباراة.');
  return p;
}

export function requirePhase(state: GameState, ...phases: GameState['phase'][]): void {
  if (!phases.includes(state.phase)) fail('WRONG_PHASE', 'هذا الإجراء غير متاح في هذه المرحلة.');
}

export function requireActive(state: GameState, playerId: PlayerId): PlayerState {
  const p = requirePlayer(state, playerId);
  if (p.idle) fail('PLAYER_IDLE', 'أنت في وضع الخمول. أعد الاتصال للمتابعة.');
  return p;
}

export function stockSpace(p: PlayerState): number {
  let s = 0;
  for (const g of GOOD_IDS) s += p.stock[g] * GOODS[g].space;
  return s;
}

export function pendingSpace(state: GameState, playerId: PlayerId): number {
  let s = 0;
  for (const d of state.pending) {
    if (d.playerId === playerId) s += d.qty * GOODS[d.good].space;
  }
  return s;
}

/** Space reserved by this player's open sealed bid (so they cannot overfill their warehouse). */
export function auctionReservedSpace(state: GameState, playerId: PlayerId): number {
  const a = state.auction;
  if (!a || a.status !== 'open') return 0;
  return a.bids[playerId] ? a.space : 0;
}

export function usedSpace(state: GameState, playerId: PlayerId): number {
  return stockSpace(state.players[playerId]) + pendingSpace(state, playerId) + auctionReservedSpace(state, playerId);
}

/** Mark players idle when they have been offline for 60 seconds or more during a match. */
export function applyOfflineDraft(state: GameState, now: number): void {
  if (state.phase !== 'buy' && state.phase !== 'season_report') return;
  const limit = RULES.offlineIdleSeconds * 1000;
  for (const id of state.order) {
    const p = state.players[id];
    if (!p.online && !p.idle && now - p.lastSeenAt >= limit) {
      p.idle = true;
    }
  }
}

/** True when at least one active player exists and every active player is ready. */
export function allActiveReady(state: GameState): boolean {
  const active = state.order.filter((id) => !state.players[id].idle);
  return active.length > 0 && active.every((id) => state.roundReady[id] === true);
}

export function netWorthOf(state: GameState, playerId: PlayerId): { netWorth: number; stockValue: number } {
  const p = state.players[playerId];
  let stockValue = 0;
  for (const g of GOOD_IDS) {
    stockValue += p.stock[g] * state.market.wholesale[g] * RULES.netWorthStockRate;
  }
  const netWorth = Math.round(p.cash + stockValue - p.debt);
  return { netWorth, stockValue: Math.round(stockValue) };
}

export function computeStandings(state: GameState): Standing[] {
  const rows = state.order.map((id) => {
    const p = state.players[id];
    const { netWorth, stockValue } = netWorthOf(state, id);
    return {
      rank: 0,
      playerId: id,
      nickname: p.nickname,
      cash: p.cash,
      stockValue,
      debt: p.debt,
      netWorth,
      reputation: p.reputation,
    };
  });
  const order = state.order;
  rows.sort((a, b) => {
    return (
      b.netWorth - a.netWorth ||
      b.reputation - a.reputation ||
      b.cash - a.cash ||
      order.indexOf(a.playerId) - order.indexOf(b.playerId)
    );
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

export function touch(p: PlayerState, now: number): void {
  p.lastSeenAt = now;
}

export function normalizeNickname(raw: string): string {
  if (typeof raw !== 'string') fail('BAD_NICKNAME', 'الاسم المستعار مطلوب.');
  const nick = raw.trim().replace(/\s+/g, ' ');
  if (nick.length < 1 || nick.length > 20) fail('BAD_NICKNAME', 'الاسم المستعار يجب أن يكون بين 1 و20 حرفاً.');
  return nick;
}

export function normalizeAvatar(raw: string): AvatarId {
  if (!(AVATAR_IDS as readonly string[]).includes(raw)) fail('BAD_AVATAR', 'الصورة الرمزية غير معروفة.');
  return raw as AvatarId;
}

export function makePlayer(
  input: { playerId: PlayerId; nickname: string; avatar: AvatarId },
  now: number,
  isHost: boolean,
): PlayerState {
  return {
    id: input.playerId,
    nickname: input.nickname,
    avatar: input.avatar,
    joinedAt: now,
    isHost,
    ready: false,
    online: true,
    lastSeenAt: now,
    idle: false,
    cash: RULES.startCash,
    debt: 0,
    reputation: RULES.reputationStart,
    warehouseCapacity: RULES.startingWarehouse,
    warehousePurchases: 0,
    stock: zeroGoods(),
    prices: {},
    insuredSeason: null,
    stats: {
      unitsSold: 0,
      revenue: 0,
      purchasesSpent: 0,
      transportPaid: 0,
      rentPaid: 0,
      insurancePaid: 0,
      interestCharged: 0,
      auctionSpent: 0,
      tipsPaid: 0,
      warehousePaid: 0,
    },
  };
}
