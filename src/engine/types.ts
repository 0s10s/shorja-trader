import type { AvatarId, EventId, GoodId, SeasonId, WeatherId } from './config';

export type PlayerId = string;
export type Phase = 'lobby' | 'buy' | 'season_report' | 'finished';

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

export interface MarketState {
  /** Current wholesale price per good (integer IQD). */
  wholesale: Record<GoodId, number>;
  /** Buying pressure per good, 0 .. 0.8. */
  pressure: Record<GoodId, number>;
  /** Random-walk multiplier per good, 0.8 .. 1.25. */
  drift: Record<GoodId, number>;
  /** Permanent multiplier from "dollar rise" events, 1 .. 2. */
  priceShock: number;
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export interface PlayerStats {
  unitsSold: number;
  revenue: number;
  purchasesSpent: number;
  transportPaid: number;
  rentPaid: number;
  insurancePaid: number;
  interestCharged: number;
  auctionSpent: number;
  tipsPaid: number;
  warehousePaid: number;
}

export interface PlayerState {
  id: PlayerId;
  nickname: string;
  avatar: AvatarId;
  joinedAt: number;
  isHost: boolean;
  /** Lobby ready flag. */
  ready: boolean;
  online: boolean;
  lastSeenAt: number;
  /** True after 60 s offline during a match: stock frozen, no actions, rejoin allowed. */
  idle: boolean;
  cash: number;
  debt: number;
  reputation: number;
  warehouseCapacity: number;
  warehousePurchases: number;
  stock: Record<GoodId, number>;
  /** Asking price per unit for the current round. Missing = not offering. */
  prices: Partial<Record<GoodId, number>>;
  /** Season index for which fire insurance is active, or null. */
  insuredSeason: number | null;
  stats: PlayerStats;
}

// ---------------------------------------------------------------------------
// Deliveries, pending orders
// ---------------------------------------------------------------------------

export interface PendingDelivery {
  id: string;
  playerId: PlayerId;
  good: GoodId;
  qty: number;
  unitCost: number;
  /** Absolute round index (0..19) at which the goods arrive. */
  arriveRound: number;
}

// ---------------------------------------------------------------------------
// Rounds
// ---------------------------------------------------------------------------

export interface RoundEnvironment {
  roundIndex: number;
  seasonIndex: number;
  forecast: WeatherId;
  /** Real weather. Secret until the round resolves. */
  weather: WeatherId;
  event: EventId | null;
  eventTarget: PlayerId | null;
}

export interface RoundState {
  index: number;
  seasonIndex: number;
  season: SeasonId;
  roundInSeason: number;
  forecast: WeatherId;
  /** Secret until the round resolves. */
  weather: WeatherId;
  event: EventId | null;
  eventTarget: PlayerId | null;
  startedAt: number;
  /** Buy/set-prices phase ends at this timestamp. */
  deadline: number;
  cashAtStart: Record<PlayerId, number>;
  reputationAtStart: Record<PlayerId, number>;
}

// ---------------------------------------------------------------------------
// Sealed-bid auction
// ---------------------------------------------------------------------------

export interface AuctionBid {
  amount: number;
  at: number;
  seq: number;
}

export interface AuctionState {
  seasonIndex: number;
  good: GoodId;
  qty: number;
  /** Warehouse space the lot needs. */
  space: number;
  /** Minimum accepted winning bid. */
  reserve: number;
  /** Sealed: never shown to other players while open. */
  bids: Record<PlayerId, AuctionBid>;
  status: 'open' | 'awarded' | 'unsold';
  winnerId: PlayerId | null;
  winningBid: number | null;
}

export interface AuctionResult {
  good: GoodId;
  qty: number;
  reserve: number;
  bidCount: number;
  winnerId: PlayerId | null;
  winningBid: number | null;
}

// ---------------------------------------------------------------------------
// Direct trade offers
// ---------------------------------------------------------------------------

export interface GoodsTransfer {
  good: GoodId;
  qty: number;
}

export interface TradeOffer {
  id: string;
  from: PlayerId;
  to: PlayerId;
  giveCash: number;
  giveGoods: GoodsTransfer | null;
  wantCash: number;
  wantGoods: GoodsTransfer | null;
  status: 'open' | 'accepted' | 'rejected' | 'cancelled' | 'expired';
  createdAt: number;
  resolvedAt: number | null;
}

// ---------------------------------------------------------------------------
// Paid tips
// ---------------------------------------------------------------------------

export interface TipRecord {
  roundIndex: number;
  playerId: PlayerId;
  cost: number;
  /** What the tip claims the next round's weather will be. */
  claimed: WeatherId;
  /** True when the tip told the truth. Secret from players. */
  truthful: boolean;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export interface GoodSaleReport {
  price: number | null;
  stockAtResolve: number;
  sold: number;
  revenue: number;
  leftover: number;
  spoiled: number;
  unmetDemand: number;
}

export interface PlayerRoundReport {
  playerId: PlayerId;
  idle: boolean;
  goods: Record<GoodId, GoodSaleReport>;
  revenue: number;
  rent: number;
  cashBeforeRound: number;
  cashAfter: number;
  netCashChange: number;
  debtAfter: number;
  reputationBefore: number;
  reputationAfter: number;
  spoiledValue: number;
  fireLossValue: number;
  firePayout: number;
  notes: string[];
}

export interface FireEffect {
  targetId: PlayerId;
  lossValue: number;
  payout: number;
  insured: boolean;
}

export interface RoundReport {
  kind: 'round' | 'season' | 'final';
  roundIndex: number;
  seasonIndex: number;
  season: SeasonId;
  roundInSeason: number;
  forecast: WeatherId;
  weather: WeatherId;
  weatherEffect: string;
  event: EventId | null;
  eventTarget: PlayerId | null;
  eventText: string | null;
  demand: Record<GoodId, number>;
  demandFactor: Record<GoodId, number>;
  averagePrice: Record<GoodId, number | null>;
  referencePrice: Record<GoodId, number>;
  wholesaleBefore: Record<GoodId, number>;
  wholesaleAfter: Record<GoodId, number>;
  publicPrices: Record<PlayerId, Partial<Record<GoodId, number>>>;
  players: Record<PlayerId, PlayerRoundReport>;
  auction: AuctionResult | null;
  fire: FireEffect | null;
  standings: Standing[];
  generatedAt: number;
}

export interface Standing {
  rank: number;
  playerId: PlayerId;
  nickname: string;
  cash: number;
  stockValue: number;
  debt: number;
  netWorth: number;
  reputation: number;
}

// ---------------------------------------------------------------------------
// Match state
// ---------------------------------------------------------------------------

export interface GameState {
  version: 1;
  matchId: string;
  /** Four-letter room code (A-Z). */
  code: string;
  seed: number;
  rngState: number;
  phase: Phase;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  hostId: PlayerId;
  order: PlayerId[];
  players: Record<PlayerId, PlayerState>;
  /** Index of the active round, or the last finished round (-1 in lobby). */
  roundIndex: number;
  round: RoundState | null;
  /** Pre-rolled environment for the next round (secret). */
  upcoming: RoundEnvironment | null;
  auction: AuctionState | null;
  tradeOffers: TradeOffer[];
  pending: PendingDelivery[];
  tips: TipRecord[];
  market: MarketState;
  /** Units bought by all players during the current round (drives wholesale pressure). */
  roundBuys: Record<GoodId, number>;
  /** Ready flags for the current buy phase or season report. */
  roundReady: Record<PlayerId, boolean>;
  reportDeadline: number | null;
  lastReport: RoundReport | null;
  reports: RoundReport[];
  winnerId: PlayerId | null;
  standings: Standing[] | null;
  nextOfferSeq: number;
  nextDeliverySeq: number;
  nextBidSeq: number;
}

// ---------------------------------------------------------------------------
// Redacted views (safe to send to a specific player)
// ---------------------------------------------------------------------------

export type PublicTip = Omit<TipRecord, 'truthful'>;
export type PublicRound = Omit<RoundState, 'weather'> & { weather: WeatherId | null };

export type PublicGameState = Omit<GameState, 'rngState' | 'upcoming' | 'round' | 'tips'> & {
  rngState: 0;
  upcoming: null;
  round: PublicRound | null;
  tips: PublicTip[];
};
