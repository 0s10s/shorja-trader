import type { PublicGameState } from '../engine/types';
import { hasSupabase, supabase } from './supabase';

export { hasSupabase };

export interface Snapshot {
  state: PublicGameState;
  serverNow: number;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let sessionPromise: Promise<void> | null = null;

/**
 * Make sure the browser has a Supabase session:
 *  1. reuse the stored session,
 *  2. try anonymous sign-in (spec: Anonymous Auth),
 *  3. if anonymous sign-in is disabled on the project, ask the game function for
 *     credentials of a freshly created player user and sign in with them.
 */
async function ensureSession(): Promise<void> {
  const current = await supabase.auth.getSession();
  if (current.data.session) return;

  try {
    const anon = await supabase.auth.signInAnonymously();
    if (!anon.error && anon.data.session) return;
  } catch {
    // anonymous sign-in disabled → fallback below
  }

  const { data, error } = await supabase.functions.invoke('game', { body: { action: 'session' } });
  const res = data as { ok?: boolean; data?: { email: string; password: string } } | null;
  if (error || !res?.ok || !res.data) throw new ApiError('AUTH_FAILED', 'تعذّر إنشاء جلسة لاعب.');
  const login = await supabase.auth.signInWithPassword(res.data);
  if (login.error) throw new ApiError('AUTH_FAILED', 'تعذّر تسجيل الدخول.');
}

export function ready(): Promise<void> {
  if (!sessionPromise) {
    sessionPromise = ensureSession().catch((e) => {
      sessionPromise = null;
      throw e;
    });
  }
  return sessionPromise;
}

export async function currentUserId(): Promise<string> {
  await ready();
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new ApiError('UNAUTHENTICATED', 'الجلسة غير صالحة.');
  return data.user.id;
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  await ready();
  const { data, error } = await supabase.functions.invoke('game', { body });
  if (error) {
    let code = 'NETWORK';
    let message = 'تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = (await ctx.json()) as { error?: { code?: string; message?: string } };
        if (parsed?.error) {
          code = parsed.error.code ?? code;
          message = parsed.error.message ?? message;
        }
      } catch {
        // keep default message
      }
    }
    throw new ApiError(code, message);
  }
  const res = data as { ok?: boolean; data?: T; error?: { code: string; message: string } } | null;
  if (!res?.ok) throw new ApiError(res?.error?.code ?? 'UNKNOWN', res?.error?.message ?? 'خطأ غير معروف.');
  return res.data as T;
}

export function createMatch(nickname: string, avatar: string): Promise<{ matchId: string; code: string }> {
  return invoke({ action: 'create', nickname, avatar });
}

export function joinMatch(code: string, nickname: string, avatar: string): Promise<{ matchId: string } & Snapshot> {
  return invoke({ action: 'join', code, nickname, avatar });
}

export function fetchState(matchId: string): Promise<Snapshot> {
  return invoke({ action: 'state', matchId });
}

export function sendAction(matchId: string, type: string, payload: Record<string, unknown> = {}): Promise<Snapshot> {
  return invoke({ action: 'action', matchId, type, payload });
}

export function setOnline(matchId: string, online: boolean): Promise<Snapshot> {
  return invoke({ action: 'online', matchId, online });
}

/** Realtime push: the player's own redacted snapshot changes after every server update. */
export function subscribeSnapshot(matchId: string, playerId: string, onState: (s: Snapshot) => void): () => void {
  const channel = supabase
    .channel(`snapshot:${matchId}:${playerId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'match_snapshots', filter: `player_id=eq.${playerId}` },
      (payload) => {
        const row = payload.new as { match_id?: string; state?: PublicGameState } | null;
        if (row?.match_id === matchId && row.state) onState({ state: row.state, serverNow: Date.now() });
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
