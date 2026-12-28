import { RULES, type AvatarId } from './config';
import { rollEnvironment } from './environment';
import { fail } from './errors';
import {
  applyOfflineDraft,
  cloneState,
  computeStandings,
  makePlayer,
  normalizeAvatar,
  normalizeNickname,
  requireActive,
  requirePhase,
  requirePlayer,
  touch,
} from './helpers';
import { beginRoundDraft, tickDraft } from './lifecycle';
import { initialMarket } from './market';
import { randomSeed, Rng } from './rng';
import type { GameState, PlayerId, PlayerState, Standing } from './types';

export interface PlayerInput {
  playerId: PlayerId;
  nickname: string;
  avatar: AvatarId;
}

export interface CreateLobbyOptions {
  now?: number;
  seed?: number;
  code?: string;
  matchId?: string;
}

function randomCode(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
  return code;
}

function cleanInput(input: { nickname: string; avatar: string }): { nickname: string; avatar: AvatarId } {
  return { nickname: normalizeNickname(input.nickname), avatar: normalizeAvatar(input.avatar) };
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

export function createLobby(host: PlayerInput, opts: CreateLobbyOptions = {}): GameState {
  const now = opts.now ?? Date.now();
  const seed = (opts.seed ?? randomSeed()) >>> 0;
  const code = (opts.code ?? randomCode()).toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) fail('BAD_CODE', 'رمز الغرفة يجب أن يكون 4 أحرف إنجليزية.');
  const matchId = opts.matchId ?? `m_${seed.toString(36)}_${now.toString(36)}`;
  const clean = cleanInput(host);
  const hostPlayer = makePlayer({ playerId: host.playerId, nickname: clean.nickname, avatar: clean.avatar }, now, true);

  return {
    version: 1,
    matchId,
    code,
    seed,
    rngState: seed,
    phase: 'lobby',
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    hostId: host.playerId,
    order: [host.playerId],
    players: { [host.playerId]: hostPlayer },
    roundIndex: -1,
    round: null,
    upcoming: null,
    auction: null,
    tradeOffers: [],
    pending: [],
    tips: [],
    market: initialMarket(),
    roundBuys: { ice: 0, drinks: 0, fans: 0, heaters: 0, blankets: 0, lentils: 0, school: 0, clothes: 0 },
    roundReady: {},
    reportDeadline: null,
    lastReport: null,
    reports: [],
    winnerId: null,
    standings: null,
    nextOfferSeq: 1,
    nextDeliverySeq: 1,
    nextBidSeq: 1,
  };
}

/** Join a lobby. Joining again with the same playerId is a no-op that refreshes presence. */
export function joinLobby(state: GameState, input: PlayerInput, now: number): GameState {
  const draft = cloneState(state);
  requirePhase(draft, 'lobby');

  const existing = draft.players[input.playerId];
  if (existing) {
    existing.online = true;
    existing.lastSeenAt = now;
    return draft;
  }

  const clean = cleanInput(input);
  if (draft.order.length >= RULES.maxPlayers) fail('LOBBY_FULL', 'الغرفة ممتلئة (الحد 5 لاعبين).');

  draft.players[input.playerId] = makePlayer({ playerId: input.playerId, nickname: clean.nickname, avatar: clean.avatar }, now, false);
  draft.order.push(input.playerId);
  return draft;
}

export function updateProfile(state: GameState, playerId: PlayerId, changes: { nickname?: string; avatar?: AvatarId }, now: number): GameState {
  const draft = cloneState(state);
  requirePhase(draft, 'lobby');
  const p = requirePlayer(draft, playerId);
  if (changes.nickname !== undefined) p.nickname = normalizeNickname(changes.nickname);
  if (changes.avatar !== undefined) p.avatar = normalizeAvatar(changes.avatar);
  p.lastSeenAt = now;
  return draft;
}

export function setLobbyReady(state: GameState, playerId: PlayerId, ready: boolean, now: number): GameState {
  const draft = cloneState(state);
  requirePhase(draft, 'lobby');
  const p = requirePlayer(draft, playerId);
  p.ready = ready;
  p.lastSeenAt = now;
  return draft;
}

/** Host starts the match: 2–5 players, every player except the host must be ready. */
export function startMatch(state: GameState, playerId: PlayerId, now: number): GameState {
  const draft = cloneState(state);
  requirePhase(draft, 'lobby');
  if (playerId !== draft.hostId) fail('NOT_HOST', 'المضيف فقط يبدأ المباراة.');
  if (draft.order.length < RULES.minPlayers) fail('NOT_ENOUGH_PLAYERS', 'تحتاج لاعبين اثنين على الأقل.');
  if (draft.order.length > RULES.maxPlayers) fail('TOO_MANY_PLAYERS', 'الحد الأقصى 5 لاعبين.');
  for (const id of draft.order) {
    if (id !== draft.hostId && !draft.players[id].ready) fail('NOT_ALL_READY', 'ليس كل اللاعبين جاهزين.');
  }

  for (const id of draft.order) {
    const p = draft.players[id];
    p.idle = false;
    p.online = true;
    p.lastSeenAt = now;
  }

  const rng = new Rng(draft.rngState);
  draft.startedAt = now;
  draft.phase = 'buy';
  const first = rollEnvironment(draft, 0, rng);
  beginRoundDraft(draft, first, now, rng);
  draft.rngState = rng.state;
  return draft;
}

// ---------------------------------------------------------------------------
// Presence, clock, ready
// ---------------------------------------------------------------------------

/** Advance the match clock to `now` (see tickDraft). Safe to call as often as you like. */
export function tick(state: GameState, now: number): GameState {
  const draft = cloneState(state);
  const rng = new Rng(draft.rngState);
  tickDraft(draft, now, rng);
  draft.rngState = rng.state;
  return draft;
}

/** Mark a player online/offline. Going offline starts the 60 s idle timer; coming back lifts idle. */
export function setOnline(state: GameState, playerId: PlayerId, online: boolean, now: number): GameState {
  const draft = cloneState(state);
  const p = requirePlayer(draft, playerId);
  p.online = online;
  p.lastSeenAt = now;
  if (online) p.idle = false;
  return draft;
}

/** Heartbeat: proves the player is still connected. */
export function heartbeat(state: GameState, playerId: PlayerId, now: number): GameState {
  return setOnline(state, playerId, true, now);
}

/**
 * Mark a player ready for the current buy phase or season report.
 * When every active (non-idle) player is ready, the phase ends early.
 */
export function setRoundReady(state: GameState, playerId: PlayerId, ready: boolean, now: number): GameState {
  const draft = cloneState(state);
  applyOfflineDraft(draft, now);
  requirePhase(draft, 'buy', 'season_report');
  const p = requireActive(draft, playerId);
  draft.roundReady[playerId] = ready;
  touch(p, now);
  if (ready) {
    const rng = new Rng(draft.rngState);
    tickDraft(draft, now, rng);
    draft.rngState = rng.state;
  }
  return draft;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function getStandings(state: GameState): Standing[] {
  return computeStandings(state);
}

export function getPlayer(state: GameState, playerId: PlayerId): PlayerState {
  return requirePlayer(state, playerId);
}

export function getNetWorth(state: GameState, playerId: PlayerId): number {
  const row = computeStandings(state).find((r) => r.playerId === playerId);
  if (!row) fail('PLAYER_NOT_FOUND', 'اللاعب غير موجود في المباراة.');
  return row.netWorth;
}
