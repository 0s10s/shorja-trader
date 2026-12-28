import { GOODS, GOOD_IDS, RULES, type GoodId } from './config';
import { pickWrongWeather } from './environment';
import { fail } from './errors';
import {
  applyOfflineDraft,
  auctionReservedSpace,
  cloneState,
  pendingSpace,
  requireActive,
  requirePhase,
  requirePlayer,
  stockSpace,
  touch,
  usedSpace,
} from './helpers';
import { Rng } from './rng';
import type { GameState, GoodsTransfer, PlayerId, TipRecord, TradeOffer } from './types';

function begin(state: GameState, now: number): GameState {
  const draft = cloneState(state);
  applyOfflineDraft(draft, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Buying stock (delivery takes one round; transport 2% of purchases)
// ---------------------------------------------------------------------------

export function buyGoods(state: GameState, playerId: PlayerId, items: Partial<Record<GoodId, number>>, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  const round = draft.round;
  if (!round) fail('WRONG_PHASE', 'لا توجد جولة جارية.');

  const lines: { good: GoodId; qty: number }[] = [];
  for (const good of GOOD_IDS) {
    const qty = items[good];
    if (qty === undefined || qty === null) continue;
    if (!Number.isInteger(qty) || qty < 0) fail('BAD_QTY', 'الكمية يجب أن تكون عدداً صحيحاً غير سالب.');
    if (qty > 0) lines.push({ good, qty });
  }
  if (lines.length === 0) fail('EMPTY_ORDER', 'لم تحدد أي كمية للشراء.');

  const delayed = round.event === 'road_closure' || round.event === 'late_supplier';
  const transportRate = round.event === 'road_closure' ? RULES.roadClosureTransportRate : RULES.transportRate;

  let goodsCost = 0;
  let space = 0;
  for (const line of lines) {
    goodsCost += line.qty * draft.market.wholesale[line.good];
    space += line.qty * GOODS[line.good].space;
  }
  const transportCost = Math.round(goodsCost * transportRate);
  const total = goodsCost + transportCost;

  if (usedSpace(draft, playerId) + space > p.warehouseCapacity) fail('NO_SPACE', 'مساحة المخزن غير كافية.');
  if (total > p.cash) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ للشراء.');

  p.cash -= total;
  p.stats.purchasesSpent += goodsCost;
  p.stats.transportPaid += transportCost;

  const arriveRound = round.index + RULES.deliveryRounds + (delayed ? 1 : 0);
  for (const line of lines) {
    draft.pending.push({
      id: `d_${draft.nextDeliverySeq++}`,
      playerId,
      good: line.good,
      qty: line.qty,
      unitCost: draft.market.wholesale[line.good],
      arriveRound,
    });
    draft.roundBuys[line.good] += line.qty;
  }
  touch(p, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Asking prices (persist between rounds until changed; 0 or null = not selling)
// ---------------------------------------------------------------------------

export function setPrices(state: GameState, playerId: PlayerId, prices: Partial<Record<GoodId, number | null>>, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);

  for (const good of GOOD_IDS) {
    const value = prices[good];
    if (value === undefined) continue;
    if (value === null || value === 0) {
      delete p.prices[good];
      continue;
    }
    if (!Number.isInteger(value) || value < 0 || value > RULES.maxPrice) {
      fail('BAD_PRICE', 'السعر يجب أن يكون عدداً صحيحاً بين 0 و10,000,000 د.ع.');
    }
    p.prices[good] = value;
  }
  touch(p, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Loans (max 500,000 outstanding, 10% interest at the end of each season)
// ---------------------------------------------------------------------------

export function takeLoan(state: GameState, playerId: PlayerId, amount: number, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  if (!Number.isInteger(amount) || amount <= 0) fail('BAD_AMOUNT', 'مبلغ القرض يجب أن يكون عدداً صحيحاً موجباً.');
  if (p.debt + amount > RULES.maxLoan) fail('LOAN_LIMIT', 'الحد الأقصى للقرض 500,000 د.ع.');
  p.cash += amount;
  p.debt += amount;
  touch(p, now);
  return draft;
}

export function repayLoan(state: GameState, playerId: PlayerId, amount: number, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  if (!Number.isInteger(amount) || amount <= 0) fail('BAD_AMOUNT', 'مبلغ السداد يجب أن يكون عدداً صحيحاً موجباً.');
  if (amount > p.debt) fail('REPAY_TOO_MUCH', 'مبلغ السداد أكبر من الدين.');
  if (amount > p.cash) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ للسداد.');
  p.cash -= amount;
  p.debt -= amount;
  touch(p, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Fire insurance (30,000 per season) and warehouse expansion (+50 space for 150,000)
// ---------------------------------------------------------------------------

export function buyInsurance(state: GameState, playerId: PlayerId, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  const round = draft.round;
  if (!round) fail('WRONG_PHASE', 'لا توجد جولة جارية.');
  if (p.insuredSeason === round.seasonIndex) fail('ALREADY_INSURED', 'التأمين مفعّل لهذا الموسم.');
  if (p.cash < RULES.fireInsuranceCostPerSeason) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ للتأمين.');
  p.cash -= RULES.fireInsuranceCostPerSeason;
  p.insuredSeason = round.seasonIndex;
  p.stats.insurancePaid += RULES.fireInsuranceCostPerSeason;
  touch(p, now);
  return draft;
}

export function buyWarehouseExpansion(state: GameState, playerId: PlayerId, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  if (p.warehousePurchases >= RULES.warehouseMaxPurchases) fail('WAREHOUSE_MAX', 'لا يمكن توسيع المخزن أكثر من مرتين.');
  if (p.cash < RULES.warehouseExpandCost) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ لتوسيع المخزن.');
  p.cash -= RULES.warehouseExpandCost;
  p.warehouseCapacity += RULES.warehouseExpandUnits;
  p.warehousePurchases += 1;
  p.stats.warehousePaid += RULES.warehouseExpandCost;
  touch(p, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Sealed-bid auction (one lot per season, during the first round of the season)
// ---------------------------------------------------------------------------

export function submitAuctionBid(state: GameState, playerId: PlayerId, amount: number, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  const auction = draft.auction;
  if (!auction || auction.status !== 'open') fail('NO_AUCTION', 'لا يوجد مزاد مفتوح الآن.');
  if (!Number.isInteger(amount) || amount <= 0) fail('BAD_BID', 'قيمة المزايدة يجب أن تكون عدداً صحيحاً موجباً.');
  if (amount < auction.reserve) fail('BID_BELOW_RESERVE', 'المزايدة أقل من الحد الأدنى للمزاد.');
  if (amount > p.cash) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ للمزايدة.');
  if (stockSpace(p) + pendingSpace(draft, playerId) + auction.space > p.warehouseCapacity) {
    fail('NO_SPACE', 'مساحة المخزن غير كافية لاستلام بضاعة المزاد.');
  }
  auction.bids[playerId] = { amount, at: now, seq: draft.nextBidSeq++ };
  touch(p, now);
  return draft;
}

// ---------------------------------------------------------------------------
// Direct trade offers
// ---------------------------------------------------------------------------

export interface TradeOfferInput {
  to: PlayerId;
  giveCash?: number;
  giveGoods?: GoodsTransfer | null;
  wantCash?: number;
  wantGoods?: GoodsTransfer | null;
}

function normalizeTransfer(transfer: GoodsTransfer | null | undefined): GoodsTransfer | null {
  if (!transfer || transfer.qty === 0) return null;
  if (!(GOOD_IDS as readonly string[]).includes(transfer.good)) fail('BAD_GOODS', 'البضاعة غير معروفة.');
  if (!Number.isInteger(transfer.qty) || transfer.qty < 0) fail('BAD_QTY', 'الكمية يجب أن تكون عدداً صحيحاً موجباً.');
  return { good: transfer.good, qty: transfer.qty };
}

function normalizeCash(amount: number | undefined): number {
  const v = amount ?? 0;
  if (!Number.isInteger(v) || v < 0) fail('BAD_AMOUNT', 'المبلغ يجب أن يكون عدداً صحيحاً غير سالب.');
  return v;
}

export function sendTradeOffer(state: GameState, playerId: PlayerId, input: TradeOfferInput, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const from = requireActive(draft, playerId);
  if (input.to === playerId) fail('SELF_TRADE', 'لا يمكن أن تعرض على نفسك.');
  const to = requirePlayer(draft, input.to);
  if (to.idle) fail('TARGET_IDLE', 'اللاعب الآخر في وضع الخمول.');

  const giveCash = normalizeCash(input.giveCash);
  const wantCash = normalizeCash(input.wantCash);
  const giveGoods = normalizeTransfer(input.giveGoods);
  const wantGoods = normalizeTransfer(input.wantGoods);

  const givesSomething = giveCash > 0 || giveGoods !== null;
  const wantsSomething = wantCash > 0 || wantGoods !== null;
  if (!givesSomething || !wantsSomething) fail('EMPTY_OFFER', 'العرض يجب أن يتضمن شيئاً تقدمه وشيئاً تطلبه.');

  const open = draft.tradeOffers.filter((o) => o.from === playerId && o.status === 'open').length;
  if (open >= RULES.maxOpenOffersPerPlayer) fail('TOO_MANY_OFFERS', 'لديك الكثير من العروض المفتوحة.');

  const offer: TradeOffer = {
    id: `offer_${draft.nextOfferSeq++}`,
    from: playerId,
    to: input.to,
    giveCash,
    giveGoods,
    wantCash,
    wantGoods,
    status: 'open',
    createdAt: now,
    resolvedAt: null,
  };
  draft.tradeOffers.push(offer);
  touch(from, now);
  return draft;
}

/** Stock delta per good for a player receiving/giving the two sides of an offer. */
function stockDeltaAfter(receiving: GoodsTransfer | null, giving: GoodsTransfer | null): Record<GoodId, number> {
  const delta = {} as Record<GoodId, number>;
  for (const g of GOOD_IDS) {
    delta[g] = (receiving && receiving.good === g ? receiving.qty : 0) - (giving && giving.good === g ? giving.qty : 0);
  }
  return delta;
}

export function respondTradeOffer(state: GameState, playerId: PlayerId, offerId: string, accept: boolean, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const to = requireActive(draft, playerId);
  const offer = draft.tradeOffers.find((o) => o.id === offerId);
  if (!offer) fail('OFFER_NOT_FOUND', 'العرض غير موجود.');
  if (offer.status !== 'open') fail('OFFER_CLOSED', 'هذا العرض لم يعد مفتوحاً.');
  if (offer.to !== playerId) fail('NOT_YOUR_OFFER', 'هذا العرض ليس موجهاً إليك.');

  if (!accept) {
    offer.status = 'rejected';
    offer.resolvedAt = now;
    touch(to, now);
    return draft;
  }

  const from = requireActive(draft, offer.from);
  if (from.cash < offer.giveCash) fail('TRADE_INVALID', 'الطرف الآخر لا يملك الكاش الكافي.');
  if (to.cash < offer.wantCash) fail('TRADE_INVALID', 'لا تملك الكاش الكافي لقبول العرض.');

  const fromDelta = stockDeltaAfter(offer.wantGoods, offer.giveGoods);
  const toDelta = stockDeltaAfter(offer.giveGoods, offer.wantGoods);

  const check = (p: typeof from, delta: Record<GoodId, number>, pid: PlayerId): void => {
    let newSpace = 0;
    for (const g of GOOD_IDS) {
      if (p.stock[g] + delta[g] < 0) fail('TRADE_INVALID', `بضاعة ${GOODS[g].nameAr} غير كافية لدى أحد الطرفين.`);
      newSpace += (p.stock[g] + delta[g]) * GOODS[g].space;
    }
    newSpace += pendingSpace(draft, pid) + auctionReservedSpace(draft, pid);
    if (newSpace > p.warehouseCapacity) fail('TRADE_INVALID', 'مساحة المخزن غير كافية لأحد الطرفين.');
  };
  check(from, fromDelta, from.id);
  check(to, toDelta, to.id);

  from.cash = from.cash - offer.giveCash + offer.wantCash;
  to.cash = to.cash - offer.wantCash + offer.giveCash;
  for (const g of GOOD_IDS) {
    from.stock[g] += fromDelta[g];
    to.stock[g] += toDelta[g];
  }
  offer.status = 'accepted';
  offer.resolvedAt = now;
  touch(from, now);
  touch(to, now);
  return draft;
}

export function cancelTradeOffer(state: GameState, playerId: PlayerId, offerId: string, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  requireActive(draft, playerId);
  const offer = draft.tradeOffers.find((o) => o.id === offerId);
  if (!offer) fail('OFFER_NOT_FOUND', 'العرض غير موجود.');
  if (offer.from !== playerId) fail('NOT_YOUR_OFFER', 'لا يمكنك إلغاء عرض غيرك.');
  if (offer.status !== 'open') fail('OFFER_CLOSED', 'هذا العرض لم يعد مفتوحاً.');
  offer.status = 'cancelled';
  offer.resolvedAt = now;
  touch(draft.players[playerId], now);
  return draft;
}

// ---------------------------------------------------------------------------
// Paid tip: next round's weather, true 70% of the time, costs 5,000 IQD
// ---------------------------------------------------------------------------

export function buyTip(state: GameState, playerId: PlayerId, now: number): GameState {
  const draft = begin(state, now);
  requirePhase(draft, 'buy');
  const p = requireActive(draft, playerId);
  const round = draft.round;
  if (!round) fail('WRONG_PHASE', 'لا توجد جولة جارية.');
  const upcoming = draft.upcoming;
  if (!upcoming) fail('NO_NEXT_ROUND', 'لا توجد جولة قادمة.');
  if (draft.tips.some((t) => t.roundIndex === round.index && t.playerId === playerId)) {
    fail('ALREADY_TIPPED', 'اشتريت معلومة لهذه الجولة بالفعل.');
  }
  if (p.cash < RULES.tipCost) fail('NOT_ENOUGH_CASH', 'الكاش غير كافٍ للمعلومة.');

  const rng = new Rng(draft.rngState);
  const truthful = rng.next() < RULES.tipAccuracy;
  const claimed = truthful ? upcoming.weather : pickWrongWeather(rng, upcoming.seasonIndex, upcoming.weather);
  draft.rngState = rng.state;

  p.cash -= RULES.tipCost;
  p.stats.tipsPaid += RULES.tipCost;
  const tip: TipRecord = { roundIndex: round.index, playerId, cost: RULES.tipCost, claimed, truthful };
  draft.tips.push(tip);
  touch(p, now);
  return draft;
}
