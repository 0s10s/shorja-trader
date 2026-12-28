import { describe, expect, it } from 'vitest';
import {
  createLobby,
  joinLobby,
  setLobbyReady,
  startMatch,
  updateProfile,
  RULES,
} from '../src/engine';
import { expectCode, newLobby } from './helpers';

const host = { playerId: 'p1', nickname: 'أبو علي', avatar: 'merchant' as const };

describe('lobby', () => {
  it('creates a lobby with the host and a 4-letter code', () => {
    const s = createLobby(host, { now: 1000, seed: 7, code: 'shrj' });
    expect(s.phase).toBe('lobby');
    expect(s.code).toBe('SHRJ');
    expect(s.hostId).toBe('p1');
    expect(s.order).toEqual(['p1']);
    expect(s.players.p1).toMatchObject({
      nickname: 'أبو علي',
      avatar: 'merchant',
      isHost: true,
      ready: false,
      cash: RULES.startCash,
      debt: 0,
      reputation: RULES.reputationStart,
      warehouseCapacity: RULES.startingWarehouse,
    });
    expect(s.players.p1.stock.ice).toBe(0);
    expect(s.market.wholesale.ice).toBe(2000);
    expect(s.roundIndex).toBe(-1);
    expect(s.round).toBeNull();
  });

  it('generates random 4-letter codes by default', () => {
    for (let i = 0; i < 20; i++) {
      const s = createLobby(host, { seed: i });
      expect(s.code).toMatch(/^[A-Z]{4}$/);
    }
  });

  it('rejects invalid codes, nicknames and avatars', () => {
    expectCode(() => createLobby(host, { code: 'ABC' }), 'BAD_CODE');
    expectCode(() => createLobby(host, { code: 'AB1D' }), 'BAD_CODE');
    expectCode(() => createLobby({ ...host, nickname: '   ' }), 'BAD_NICKNAME');
    expectCode(() => createLobby({ ...host, nickname: 'x'.repeat(21) }), 'BAD_NICKNAME');
    expectCode(() => createLobby({ ...host, avatar: 'pirate' as never }), 'BAD_AVATAR');
  });

  it('joins players up to 5 and rejects the 6th', () => {
    let s = newLobby(5, { seed: 1 });
    expect(s.order).toHaveLength(5);
    expectCode(
      () => joinLobby(s, { playerId: 'p6', nickname: 'زائد', avatar: 'tea' }, 0),
      'LOBBY_FULL',
    );
    // joining again with the same id is idempotent (reconnect)
    s = joinLobby(s, { playerId: 'p2', nickname: 'اسم ثاني', avatar: 'gold' }, 500);
    expect(s.order).toHaveLength(5);
    expect(s.players.p2.nickname).toBe('تاجر 2');
    expect(s.players.p2.lastSeenAt).toBe(500);
  });

  it('updates nickname and avatar in the lobby only', () => {
    let s = newLobby(2);
    s = updateProfile(s, 'p2', { nickname: '  أبو   محمد ', avatar: 'gold' }, 10);
    expect(s.players.p2.nickname).toBe('أبو محمد');
    expect(s.players.p2.avatar).toBe('gold');
    expectCode(() => updateProfile(s, 'p2', { nickname: '' }, 10), 'BAD_NICKNAME');
    expectCode(() => updateProfile(s, 'ghost', { nickname: 'x' }, 10), 'PLAYER_NOT_FOUND');
  });

  it('sets and clears ready', () => {
    let s = newLobby(2);
    s = setLobbyReady(s, 'p2', true, 100);
    expect(s.players.p2.ready).toBe(true);
    s = setLobbyReady(s, 'p2', false, 200);
    expect(s.players.p2.ready).toBe(false);
    expectCode(() => setLobbyReady(s, 'ghost', true, 200), 'PLAYER_NOT_FOUND');
  });
});

describe('start match', () => {
  it('needs 2 players, a host, and all non-host players ready', () => {
    const hostOnly = newLobby(1);
    expectCode(() => startMatch(hostOnly, 'p1', 0), 'NOT_ENOUGH_PLAYERS');

    let s = newLobby(3);
    expectCode(() => startMatch(s, 'p1', 0), 'NOT_ALL_READY');
    s = setLobbyReady(s, 'p2', true, 0);
    expectCode(() => startMatch(s, 'p1', 0), 'NOT_ALL_READY');
    s = setLobbyReady(s, 'p3', true, 0);
    expectCode(() => startMatch(s, 'p2', 0), 'NOT_HOST');

    const started = startMatch(s, 'p1', 5000);
    expect(started.phase).toBe('buy');
    expect(started.startedAt).toBe(5000);
    expect(started.roundIndex).toBe(0);
    expect(started.round).not.toBeNull();
    expect(started.round!.index).toBe(0);
    expect(started.round!.season).toBe('summer');
    expect(started.round!.roundInSeason).toBe(0);
    expect(started.round!.startedAt).toBe(5000);
    expect(started.round!.deadline).toBe(5000 + 40_000);
    // round 0 never has an event
    expect(started.round!.event).toBeNull();
    // the next round is pre-rolled (secret)
    expect(started.upcoming).not.toBeNull();
    expect(started.upcoming!.roundIndex).toBe(1);
    // summer auction is open: 12 fans
    expect(started.auction).toMatchObject({ good: 'fans', qty: 12, space: 24, reserve: 150_000, status: 'open' });
    // lobby actions are now closed
    expectCode(() => joinLobby(started, { playerId: 'p9', nickname: 'متأخر', avatar: 'tea' }, 6000), 'WRONG_PHASE');
    expectCode(() => setLobbyReady(started, 'p2', false, 6000), 'WRONG_PHASE');
  });

  it('everyone starts with 1,000,000 cash, 100 space and reputation 50', () => {
    const s = startMatch(setLobbyReady(newLobby(2, { seed: 3 }), 'p2', true, 0), 'p1', 0);
    for (const id of ['p1', 'p2']) {
      expect(s.players[id].cash).toBe(1_000_000);
      expect(s.players[id].warehouseCapacity).toBe(100);
      expect(s.players[id].reputation).toBe(50);
      expect(s.players[id].idle).toBe(false);
    }
    expect(s.order).toEqual(['p1', 'p2']);
  });
});
