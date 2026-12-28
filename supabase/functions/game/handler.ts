// Edge Function «game»: the only trusted authority of «تاجر الشورجة».
// It owns the full game state (table matches), applies every engine rule on the server,
// and sends each player only their redacted view (redactFor) through match_snapshots.
//
// Requests: POST { action, matchId?, ...payload } with the user's Supabase JWT.
// Responses: { ok: true, data } or { ok: false, error: { code, message } }.

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buyGoods,
  buyInsurance,
  buyTip,
  buyWarehouseExpansion,
  createLobby,
  GameError,
  heartbeat,
  joinLobby,
  redactFor,
  repayLoan,
  respondTradeOffer,
  cancelTradeOffer,
  sendTradeOffer,
  setLobbyReady,
  setOnline,
  setPrices,
  setRoundReady,
  startMatch,
  submitAuctionBid,
  takeLoan,
  tick,
  updateProfile,
  type AvatarId,
  type GameState,
  type GoodId,
  type PlayerId,
  type PublicGameState,
} from '../../../src/engine/index.ts';

declare const Deno: {
  serve(handler: (req: Request) => Response | Promise<Response>): void;
  env: { get(name: string): string | undefined };
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

/** A player is considered offline after this long without a request; idle comes at 60 s (engine rule). */
const OFFLINE_AFTER_MS = 12_000;
const MAX_ATTEMPTS = 4;

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function ok(data: unknown): Response {
  return json({ ok: true, data });
}

function err(code: string, message: string, status = 400): Response {
  return json({ ok: false, error: { code, message } }, status);
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

async function userFromRequest(req: Request): Promise<{ id: string } | null> {
  const header = req.headers.get('Authorization') ?? '';
  const jwt = header.replace(/^Bearer\s+/i, '');
  if (!jwt) return null;
  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data, error } = await authClient.auth.getUser(jwt);
  if (error || !data?.user) return null;
  return { id: data.user.id as string };
}

/** Fallback sign-in when anonymous sign-ups are disabled: create a real user with random credentials. */
async function createSessionUser(): Promise<{ email: string; password: string }> {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  // Domain note: GoTrue rejects some synthetic TLDs/domains; shorja.app passes validation.
  // email_confirm: true means no confirmation e-mail is ever sent.
  const email = `player-${rand}@shorja.app`;
  // Keep it under GoTrue's 72-character password limit (36 + 1 + 18 = 55).
  const password = `${rand}-${crypto.randomUUID().slice(0, 18)}`;
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    console.error('createUser failed', (error as { code?: string }).code, error.message);
    throw new GameError('AUTH_FAILED', 'تعذّر إنشاء جلسة لاعب جديد.');
  }
  return { email, password };
}

// ---------------------------------------------------------------------------
// Storage helpers (optimistic concurrency on matches.version)
// ---------------------------------------------------------------------------

interface LoadedMatch {
  state: GameState;
  version: number;
}

async function loadMatch(matchId: string): Promise<LoadedMatch> {
  const { data, error } = await admin
    .from('matches')
    .select('state, version')
    .eq('match_id', matchId)
    .maybeSingle();
  if (error) throw new GameError('DB_ERROR', 'تعذّر قراءة المباراة.');
  if (!data) throw new GameError('MATCH_NOT_FOUND', 'المباراة غير موجودة.');
  return { state: data.state as GameState, version: data.version as number };
}

async function writeSnapshots(state: GameState, version: number): Promise<void> {
  const snapshots = state.order.map((pid) => ({
    match_id: state.matchId,
    player_id: pid,
    version,
    state: redactFor(state, pid),
    updated_at: new Date().toISOString(),
  }));
  const { error } = await admin.from('match_snapshots').upsert(snapshots, { onConflict: 'match_id,player_id' });
  if (error) throw new GameError('DB_ERROR', 'تعذّر حفظ اللقطات.');
}

async function saveMatch(state: GameState, expectedVersion: number): Promise<number> {
  const { data, error } = await admin
    .from('matches')
    .update({ state, version: expectedVersion + 1, updated_at: new Date().toISOString() })
    .eq('match_id', state.matchId)
    .eq('version', expectedVersion)
    .select('version');
  if (error) throw new GameError('DB_ERROR', 'تعذّر حفظ المباراة.');
  if (!data || data.length === 0) throw new GameError('CONFLICT', 'CONFLICT');
  const version = data[0].version as number;
  await writeSnapshots(state, version);
  return version;
}

/**
 * Run a mutation against the match with optimistic retries.
 * `mutate` receives the ticked, presence-updated state and returns the new state.
 * Returns the new state and the stored version.
 */
async function mutateMatch(
  matchId: string,
  playerId: PlayerId,
  mutate: (state: GameState, now: number) => GameState,
): Promise<{ state: GameState; version: number }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { state, version } = await loadMatch(matchId);
    const now = Date.now();
    const next = mutate(withPresence(state, playerId, now), now);
    try {
      const newVersion = await saveMatch(next, version);
      return { state: next, version: newVersion };
    } catch (e) {
      if (e instanceof GameError && e.code === 'CONFLICT' && attempt < MAX_ATTEMPTS - 1) continue;
      throw e;
    }
  }
  throw new GameError('CONFLICT', 'الخادم مشغول، أعد المحاولة.');
}

/**
 * Presence: the caller is online now; any other player silent for OFFLINE_AFTER_MS
 * is marked offline (the engine then makes them idle 60 s after their last contact).
 */
function withPresence(state: GameState, playerId: PlayerId, now: number): GameState {
  const s = structuredClone(state);
  for (const id of s.order) {
    const p = s.players[id];
    if (!p) continue;
    if (id === playerId) {
      p.online = true;
      p.idle = false;
      p.lastSeenAt = now;
    } else if (p.online && !p.idle && now - p.lastSeenAt > OFFLINE_AFTER_MS) {
      p.online = false;
    }
  }
  return s;
}

function view(state: GameState, playerId: PlayerId, now: number): { state: PublicGameState; serverNow: number } {
  return { state: redactFor(state, playerId), serverNow: now };
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------

const AVATARS_OK = ['merchant', 'spice', 'tea', 'gold', 'carpet', 'copper', 'dates', 'lamp'];

function str(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new GameError('BAD_REQUEST', `الحقل ${field} مطلوب.`);
  return value;
}

function int(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new GameError('BAD_REQUEST', `الحقل ${field} مطلوب.`);
  return Math.trunc(value);
}

function randomCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion
  let code = '';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) code += letters[bytes[i] % letters.length];
  return code;
}

function applyAction(state: GameState, playerId: PlayerId, body: Record<string, unknown>, now: number): GameState {
  const type = str(body.type, 'type');
  const payload = (body.payload ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'lobbyReady':
      return setLobbyReady(state, playerId, Boolean(payload.ready), now);
    case 'profile':
      return updateProfile(
        state,
        playerId,
        {
          nickname: payload.nickname as string | undefined,
          avatar: payload.avatar as AvatarId | undefined,
        },
        now,
      );
    case 'start':
      return startMatch(state, playerId, now);
    case 'buy':
      return buyGoods(state, playerId, (payload.items ?? {}) as Partial<Record<GoodId, number>>, now);
    case 'prices':
      return setPrices(state, playerId, (payload.prices ?? {}) as Partial<Record<GoodId, number | null>>, now);
    case 'loan':
      return takeLoan(state, playerId, int(payload.amount, 'amount'), now);
    case 'repay':
      return repayLoan(state, playerId, int(payload.amount, 'amount'), now);
    case 'insurance':
      return buyInsurance(state, playerId, now);
    case 'warehouse':
      return buyWarehouseExpansion(state, playerId, now);
    case 'bid':
      return submitAuctionBid(state, playerId, int(payload.amount, 'amount'), now);
    case 'offer':
      return sendTradeOffer(
        state,
        playerId,
        {
          to: str(payload.to, 'to'),
          giveCash: payload.giveCash as number | undefined,
          giveGoods: (payload.giveGoods ?? null) as { good: GoodId; qty: number } | null,
          wantCash: payload.wantCash as number | undefined,
          wantGoods: (payload.wantGoods ?? null) as { good: GoodId; qty: number } | null,
        },
        now,
      );
    case 'respond':
      return respondTradeOffer(state, playerId, str(payload.offerId, 'offerId'), Boolean(payload.accept), now);
    case 'cancelOffer':
      return cancelTradeOffer(state, playerId, str(payload.offerId, 'offerId'), now);
    case 'tip':
      return buyTip(state, playerId, now);
    case 'ready':
      return setRoundReady(state, playerId, Boolean(payload.ready ?? true), now);
    case 'heartbeat':
      return heartbeat(state, playerId, now);
    default:
      throw new GameError('UNKNOWN_ACTION', 'إجراء غير معروف.');
  }
}

// ---------------------------------------------------------------------------
// HTTP entry
// ---------------------------------------------------------------------------

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return err('METHOD_NOT_ALLOWED', 'استخدم POST فقط.', 405);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return err('BAD_REQUEST', 'طلب غير صالح.');
  }

  try {
    const action = str(body.action, 'action');

    // --- session fallback (no anonymous sign-ins available) -----------------
    // Runs before any user JWT exists: the caller only has the public anon key.
    if (action === 'session') {
      return ok(await createSessionUser());
    }

    const user = await userFromRequest(req);
    if (!user) return err('UNAUTHENTICATED', 'الجلسة غير صالحة. أعد تحميل الصفحة.', 401);
    const playerId = user.id;
    const now = Date.now();

    // --- create a new lobby --------------------------------------------------
    if (action === 'create') {
      const nickname = str(body.nickname, 'nickname');
      const avatar = str(body.avatar, 'avatar');
      if (!AVATARS_OK.includes(avatar)) throw new GameError('BAD_AVATAR', 'الصورة الرمزية غير معروفة.');
      let lastError: unknown = null;
      for (let i = 0; i < 6; i++) {
        const code = randomCode();
        try {
          const matchId = `m_${crypto.randomUUID()}`;
          const state = createLobby({ playerId, nickname, avatar: avatar as AvatarId }, { now, code, matchId });
          const { error } = await admin.from('matches').insert({ match_id: matchId, code, state, version: 1 });
          if (error) throw error;
          await writeSnapshots(state, 1);
          return ok({ matchId, code });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          lastError = e;
          // code collision → try another code; anything else → stop
          if (!msg.includes('duplicate') && !(e as { code?: string })?.code?.startsWith('23')) break;
        }
      }
      throw new GameError('CREATE_FAILED', `تعذّر إنشاء الغرفة. ${lastError instanceof Error ? lastError.message : ''}`.trim());
    }

    const matchId = str(body.matchId, 'matchId');

    // --- join by code --------------------------------------------------------
    if (action === 'join') {
      const code = str(body.code, 'code').trim().toUpperCase();
      const nickname = str(body.nickname, 'nickname');
      const avatar = str(body.avatar, 'avatar');
      const { data, error } = await admin.from('matches').select('match_id').eq('code', code).maybeSingle();
      if (error) throw new GameError('DB_ERROR', 'تعذّر البحث عن الغرفة.');
      if (!data) throw new GameError('MATCH_NOT_FOUND', 'لا توجد غرفة بهذا الرمز.');
      const targetId = data.match_id as string;
      const res = await mutateMatch(targetId, playerId, (state, at) => joinLobby(state, { playerId, nickname, avatar: avatar as AvatarId }, at));
      return ok({ matchId: targetId, ...view(res.state, playerId, Date.now()) });
    }

    // --- state poll (also advances the clock and presence) -------------------
    if (action === 'state') {
      const res = await mutateMatch(matchId, playerId, (state) => {
        if (!state.players[playerId]) throw new GameError('NOT_IN_MATCH', 'أنت لست في هذه المباراة.');
        return tick(state, Date.now());
      });
      return ok(view(res.state, playerId, Date.now()));
    }

    // --- leave / back online -------------------------------------------------
    if (action === 'online') {
      const res = await mutateMatch(matchId, playerId, (state, at) => {
        if (!state.players[playerId]) throw new GameError('NOT_IN_MATCH', 'أنت لست في هذه المباراة.');
        return tick(setOnline(state, playerId, Boolean(body.online), at), at);
      });
      return ok(view(res.state, playerId, Date.now()));
    }

    // --- every other action is a game action ----------------------------------
    const res = await mutateMatch(matchId, playerId, (state, at) => {
      if (!state.players[playerId]) throw new GameError('NOT_IN_MATCH', 'أنت لست في هذه المباراة.');
      const ticked = tick(state, at);
      return applyAction(ticked, playerId, body, at);
    });
    return ok(view(res.state, playerId, Date.now()));
  } catch (e) {
    if (e instanceof GameError) {
      if (e.code === 'CONFLICT') return err('CONFLICT', 'الخادم مشغول، أعد المحاولة.', 409);
      return err(e.code, e.message, 400);
    }
    console.error('game function error', e);
    return err('INTERNAL', 'حدث خطأ غير متوقع في الخادم.', 500);
  }
}

Deno.serve(handle);
