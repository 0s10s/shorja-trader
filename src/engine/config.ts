// Single source of truth for every number and Arabic label in «تاجر الشورجة».

export const GOOD_IDS = ['ice', 'drinks', 'fans', 'heaters', 'blankets', 'lentils', 'school', 'clothes'] as const;
export type GoodId = (typeof GOOD_IDS)[number];

export const SEASON_IDS = ['summer', 'autumn', 'winter', 'spring'] as const;
export type SeasonId = (typeof SEASON_IDS)[number];

export const WEATHER_IDS = ['heatwave', 'cold_snap', 'rain', 'dust_storm'] as const;
export type WeatherId = (typeof WEATHER_IDS)[number];

export const EVENT_IDS = ['road_closure', 'dollar_rise', 'warehouse_fire', 'pilgrimage', 'eid', 'late_supplier'] as const;
export type EventId = (typeof EVENT_IDS)[number];

export const AVATAR_IDS = ['merchant', 'spice', 'tea', 'gold', 'carpet', 'copper', 'dates', 'lamp'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

function goodMult(overrides: Partial<Record<GoodId, number>>, base = 1): Record<GoodId, number> {
  const out = {} as Record<GoodId, number>;
  for (const g of GOOD_IDS) out[g] = overrides[g] ?? base;
  return out;
}

function seasonMult(summer: number, autumn: number, winter: number, spring: number): Record<SeasonId, number> {
  return { summer, autumn, winter, spring };
}

// ---------------------------------------------------------------------------
// Goods
// ---------------------------------------------------------------------------

export interface GoodConfig {
  id: GoodId;
  nameAr: string;
  emoji: string;
  /** Wholesale price per unit in IQD (before market pressure / drift / shock). */
  wholesale: number;
  /** Warehouse space units per unit of goods. */
  space: number;
  /** Fraction of leftover stock lost at the end of each round. */
  spoilPerRound: number;
  /** Season demand multiplier, in order summer / autumn / winter / spring. */
  seasonDemand: Record<SeasonId, number>;
}

export const GOODS: Record<GoodId, GoodConfig> = {
  ice: { id: 'ice', nameAr: 'ثلج', emoji: '🧊', wholesale: 2000, space: 1, spoilPerRound: 0.3, seasonDemand: seasonMult(3, 1, 0.3, 1) },
  drinks: { id: 'drinks', nameAr: 'مشروبات', emoji: '🥤', wholesale: 3000, space: 1, spoilPerRound: 0.05, seasonDemand: seasonMult(2.5, 1, 0.5, 1.2) },
  fans: { id: 'fans', nameAr: 'مراوح', emoji: '🌀', wholesale: 25000, space: 2, spoilPerRound: 0, seasonDemand: seasonMult(3, 0.8, 0.2, 1.2) },
  heaters: { id: 'heaters', nameAr: 'دفايات', emoji: '🔥', wholesale: 35000, space: 2, spoilPerRound: 0, seasonDemand: seasonMult(0.1, 1, 3, 0.5) },
  blankets: { id: 'blankets', nameAr: 'بطاطين', emoji: '🛏️', wholesale: 15000, space: 2, spoilPerRound: 0, seasonDemand: seasonMult(0.2, 1, 2.5, 0.5) },
  lentils: { id: 'lentils', nameAr: 'عدس', emoji: '🫘', wholesale: 5000, space: 1, spoilPerRound: 0.02, seasonDemand: seasonMult(0.6, 1.2, 2, 1) },
  school: { id: 'school', nameAr: 'قرطاسية', emoji: '📚', wholesale: 8000, space: 1, spoilPerRound: 0, seasonDemand: seasonMult(0.3, 3, 1, 0.5) },
  clothes: { id: 'clothes', nameAr: 'ملابس', emoji: '👕', wholesale: 12000, space: 1, spoilPerRound: 0, seasonDemand: seasonMult(1, 1, 1.2, 2) },
};

// ---------------------------------------------------------------------------
// Seasons
// ---------------------------------------------------------------------------

export interface SeasonConfig {
  id: SeasonId;
  nameAr: string;
  emoji: string;
}

export const SEASONS: Record<SeasonId, SeasonConfig> = {
  summer: { id: 'summer', nameAr: 'الصيف', emoji: '☀️' },
  autumn: { id: 'autumn', nameAr: 'الخريف', emoji: '🍂' },
  winter: { id: 'winter', nameAr: 'الشتاء', emoji: '❄️' },
  spring: { id: 'spring', nameAr: 'الربيع', emoji: '🌸' },
};

// ---------------------------------------------------------------------------
// Weather (demand multipliers per good) and how likely it is per season
// ---------------------------------------------------------------------------

export interface WeatherConfig {
  id: WeatherId;
  nameAr: string;
  emoji: string;
  demand: Record<GoodId, number>;
}

export const WEATHER: Record<WeatherId, WeatherConfig> = {
  heatwave: {
    id: 'heatwave',
    nameAr: 'موجة حر',
    emoji: '🌡️',
    demand: goodMult({ ice: 1.6, drinks: 1.5, fans: 1.5, heaters: 0.6, blankets: 0.7, lentils: 0.95, clothes: 0.9 }),
  },
  cold_snap: {
    id: 'cold_snap',
    nameAr: 'موجة برد',
    emoji: '🥶',
    demand: goodMult({ ice: 0.5, drinks: 0.8, fans: 0.6, heaters: 1.6, blankets: 1.5, lentils: 1.1, clothes: 1.2 }),
  },
  rain: {
    id: 'rain',
    nameAr: 'أمطار',
    emoji: '🌧️',
    demand: goodMult({ ice: 0.8, drinks: 0.85, fans: 0.9, heaters: 1.05, blankets: 1.05, lentils: 1.15, clothes: 1.05 }),
  },
  dust_storm: {
    id: 'dust_storm',
    nameAr: 'عاصفة غبار',
    emoji: '🌪️',
    demand: goodMult({ ice: 1.1, drinks: 1.2, fans: 0.7, school: 0.85, clothes: 0.9 }),
  },
};

export const SEASON_WEATHERS: Record<SeasonId, { weather: WeatherId; weight: number }[]> = {
  summer: [
    { weather: 'heatwave', weight: 0.6 },
    { weather: 'dust_storm', weight: 0.3 },
    { weather: 'rain', weight: 0.1 },
  ],
  autumn: [
    { weather: 'rain', weight: 0.4 },
    { weather: 'dust_storm', weight: 0.35 },
    { weather: 'heatwave', weight: 0.25 },
  ],
  winter: [
    { weather: 'cold_snap', weight: 0.6 },
    { weather: 'rain', weight: 0.3 },
    { weather: 'dust_storm', weight: 0.1 },
  ],
  spring: [
    { weather: 'rain', weight: 0.45 },
    { weather: 'dust_storm', weight: 0.35 },
    { weather: 'cold_snap', weight: 0.2 },
  ],
};

// ---------------------------------------------------------------------------
// Events (demand multipliers and Arabic explanation of every effect)
// ---------------------------------------------------------------------------

export interface EventConfig {
  id: EventId;
  nameAr: string;
  emoji: string;
  effectAr: string;
  demand: Record<GoodId, number>;
}

export const EVENTS: Record<EventId, EventConfig> = {
  road_closure: {
    id: 'road_closure',
    nameAr: 'إغلاق الطريق',
    emoji: '🚧',
    effectAr: 'إغلاق الطريق: نقل البضائع المشتراة هذه الجولة 8% بدل 2%، وتصل بعد جولتين بدل جولة. الطلب −10%.',
    demand: goodMult({}, 0.9),
  },
  dollar_rise: {
    id: 'dollar_rise',
    nameAr: 'ارتفاع الدولار',
    emoji: '💵',
    effectAr: 'ارتفاع الدولار: أسعار الجملة ترتفع 20% لباقي المباراة.',
    demand: goodMult({}),
  },
  warehouse_fire: {
    id: 'warehouse_fire',
    nameAr: 'حريق في المخزن',
    emoji: '🔥',
    effectAr: 'حريق في المخزن: تاجر واحد يخسر 30% من بضاعته. التأمين يعوّض 80% من قيمة الخسارة نقداً.',
    demand: goodMult({}),
  },
  pilgrimage: {
    id: 'pilgrimage',
    nameAr: 'موسم الزيارة',
    emoji: '🕌',
    effectAr: 'موسم الزيارة: الطلب على الملابس والبطاطين والمشروبات والعدس +30%، وباقي البضائع +5%.',
    demand: goodMult({ clothes: 1.3, blankets: 1.3, drinks: 1.3, lentils: 1.3 }, 1.05),
  },
  eid: {
    id: 'eid',
    nameAr: 'العيد',
    emoji: '🌙',
    effectAr: 'العيد: الطلب على الملابس +50%، المشروبات +30%، العدس +25%، البطاطين +10%، وباقي البضائع +5%.',
    demand: goodMult({ clothes: 1.5, drinks: 1.3, lentils: 1.25, blankets: 1.1 }, 1.05),
  },
  late_supplier: {
    id: 'late_supplier',
    nameAr: 'تأخر المورّد',
    emoji: '🚚',
    effectAr: 'تأخر المورّد: البضائع المشتراة هذه الجولة تصل بعد جولتين بدل جولة.',
    demand: goodMult({}),
  },
};

// ---------------------------------------------------------------------------
// Sealed-bid auction lot for each season
// ---------------------------------------------------------------------------

export const AUCTION_LOTS: Record<SeasonId, { good: GoodId; qty: number }> = {
  summer: { good: 'fans', qty: 12 },
  autumn: { good: 'school', qty: 30 },
  winter: { good: 'heaters', qty: 10 },
  spring: { good: 'clothes', qty: 20 },
};

// ---------------------------------------------------------------------------
// Avatars
// ---------------------------------------------------------------------------

export const AVATARS: Record<AvatarId, { nameAr: string; emoji: string }> = {
  merchant: { nameAr: 'التاجر', emoji: '🧔' },
  spice: { nameAr: 'العطّار', emoji: '🌶️' },
  tea: { nameAr: 'صاحب الچاي', emoji: '🫖' },
  gold: { nameAr: 'الصايغ', emoji: '💍' },
  carpet: { nameAr: 'البساطچي', emoji: '🧶' },
  copper: { nameAr: 'النحّاس', emoji: '⚗️' },
  dates: { nameAr: 'التمّار', emoji: '🌴' },
  lamp: { nameAr: 'اللمباتي', emoji: '🏮' },
};

// ---------------------------------------------------------------------------
// Rules: every tunable number of the game
// ---------------------------------------------------------------------------

export const RULES = {
  // lobby & match flow
  minPlayers: 2,
  maxPlayers: 5,
  startCash: 1_000_000,
  startingWarehouse: 100,
  roundsPerSeason: 5,
  seasonsPerMatch: 4,
  roundsPerMatch: 20,
  roundSeconds: 40,
  seasonReportSeconds: 25,
  offlineIdleSeconds: 60,

  // economy
  baseDemandPerPlayer: 10,
  referenceMarkup: 1.4,
  demandElasticity: 1.5,
  demandFactorMin: 0.2,
  demandFactorMax: 1.3,
  sellerPriceExponent: 3,
  sellerBaseReputationWeight: 0.5,
  reputationStart: 50,
  reputationMin: 0,
  reputationMax: 100,
  reputationMaxRoundDelta: 8,
  fairPriceMaxRatio: 1.1,
  fairPriceBonus: 3,
  gougePriceMinRatio: 1.4,
  gougePenalty: -5,
  supplyBonus: 1,
  stockoutPenalty: -2,
  withholdingPenalty: -3,

  // costs
  rentPerRound: 10_000,
  warehouseExpandUnits: 50,
  warehouseExpandCost: 150_000,
  warehouseMaxPurchases: 2,
  transportRate: 0.02,
  roadClosureTransportRate: 0.08,
  deliveryRounds: 1,
  maxPrice: 10_000_000,

  // wholesale dynamics
  wholesalePressurePerDemandUnit: 0.15,
  wholesalePressureDecay: 0.6,
  wholesalePressureMax: 0.8,
  wholesaleDriftPct: 0.05,
  wholesaleDriftMin: 0.8,
  wholesaleDriftMax: 1.25,
  wholesaleShockOnDollarRise: 1.2,
  wholesaleShockMax: 2.0,
  wholesalePriceMinFactor: 0.7,
  wholesalePriceMaxFactor: 2.5,

  // loans
  maxLoan: 500_000,
  loanInterestPerSeason: 0.1,

  // insurance & fire
  fireInsuranceCostPerSeason: 30_000,
  fireStockLossRate: 0.3,
  fireInsuranceCoverage: 0.8,

  // auction, tips, forecasts, events
  auctionReserveRate: 0.5,
  tipCost: 5000,
  tipAccuracy: 0.7,
  forecastAccuracy: 0.75,
  eventChance: 0.3,

  // trade offers
  maxOpenOffersPerPlayer: 5,

  // scoring
  netWorthStockRate: 0.5,
} as const;
