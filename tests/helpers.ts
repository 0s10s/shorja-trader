import { createLobby, GameError, joinLobby, setLobbyReady, startMatch } from '../src/engine';
import type { EventId, GameState, GoodId, PlayerId, WeatherId } from '../src/engine';

export function newLobby(n: number, opts: { now?: number; seed?: number } = {}): GameState {
  const now = opts.now ?? 0;
  let s = createLobby(
    { playerId: 'p1', nickname: 'تاجر 1', avatar: 'merchant' },
    { now, seed: opts.seed ?? 42, code: 'ABCD', matchId: 'test' },
  );
  for (let i = 2; i <= n; i++) {
    s = joinLobby(s, { playerId: `p${i}`, nickname: `تاجر ${i}`, avatar: 'spice' }, now);
  }
  return s;
}

export function newMatch(n = 2, opts: { now?: number; seed?: number } = {}): GameState {
  const now = opts.now ?? 0;
  let s = newLobby(n, { now, seed: opts.seed ?? 42 });
  for (let i = 2; i <= n; i++) s = setLobbyReady(s, `p${i}`, true, now);
  return startMatch(s, 'p1', now);
}

/** Force the weather/event of the active round (for deterministic tests). */
export function patchRound(
  s: GameState,
  weather: WeatherId,
  event: EventId | null = null,
  eventTarget: PlayerId | null = null,
): GameState {
  const c = structuredClone(s);
  if (!c.round) throw new Error('no active round');
  c.round.weather = weather;
  c.round.event = event;
  c.round.eventTarget = eventTarget;
  return c;
}

export function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof GameError)) throw e;
    if (e.code !== code) throw new Error(`expected GameError ${code}, got ${e.code}: ${e.message}`);
    return;
  }
  throw new Error(`expected GameError ${code}, but nothing was thrown`);
}

export function partialGood(good: GoodId, qty: number): Partial<Record<GoodId, number>> {
  return { [good]: qty };
}
