// End-to-end check against the deployed Supabase project (uses only public anon key).
// Two simulated players: session → create → join → ready → start → buy/price → ready → resolve ... → final standings.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const env = {};
try {
  for (const line of readFileSync(new URL('../.env.e2e', import.meta.url), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
} catch {}
const URL_ = env.SUPABASE_URL || 'https://zzbbcqrebtoasvilouaj.supabase.co';
const ANON = env.SUPABASE_ANON_KEY;
if (!ANON) throw new Error('SUPABASE_ANON_KEY missing');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}`, extra ?? '');
  }
}

async function fn(token, body) {
  const res = await fetch(`${URL_}/functions/v1/game`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ...json };
}

async function newPlayer(name) {
  // 1) try anonymous sign-in first (like the browser does)
  let res = await fetch(`${URL_}/auth/v1/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON },
    body: JSON.stringify({}),
  });
  let auth = await res.json().catch(() => ({}));
  if (!auth.access_token) {
    // 2) fallback: the game function's session action
    const s = await fn(ANON, { action: 'session' });
    if (!s.ok) throw new Error(`session failed: ${JSON.stringify(s)}`);
    res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON },
      body: JSON.stringify(s.data),
    });
    auth = await res.json();
    if (!auth.access_token) throw new Error(`sign-in failed: ${JSON.stringify(auth)}`);
  }
  console.log(`player ${name}: anon=${Boolean(auth.user?.is_anonymous)} uid=${auth.user?.id}`);
  return { name, token: auth.access_token, uid: auth.user.id, anon: auth.access_token };
}

const ts = Date.now();
const A = await newPlayer('أبو علي');
const B = await newPlayer('أم حسن');

// --- lobby
const created = await fn(A.token, { action: 'create', nickname: 'أبو علي', avatar: 'merchant' });
check('create lobby', created.ok === true, created);
const matchId = created.data?.matchId;
const code = created.data?.code;
console.log('  match', matchId, 'code', code);

const joined = await fn(B.token, { action: 'join', code, nickname: 'أم حسن', avatar: 'tea' });
check('join by code', joined.ok === true && joined.data?.state?.players?.[B.uid]?.nickname === 'أم حسن', joined);
check('lobby has 2 players', joined.data?.state?.order?.length === 2, joined.data?.state?.order);

// redaction: B must NOT see A's cash or prices
const bView = joined.data?.state;
check('B cannot see A cash', bView?.players?.[A.uid]?.cash === 0, bView?.players?.[A.uid]);
check('B cannot see A prices', JSON.stringify(bView?.players?.[A.uid]?.prices) === JSON.stringify({ spices: 0, fabric: 0, tea: 0, gold: 0, copper: 0, carpet: 0, dates: 0, appliance: 0 }) || Object.values(bView?.players?.[A.uid]?.prices ?? {}).every((v) => v === 0), bView?.players?.[A.uid]?.prices);

// RLS: B tries to read the authoritative table directly
const rawMatches = await fetch(`${URL_}/rest/v1/matches?select=*`, { headers: { apikey: ANON, Authorization: `Bearer ${B.token}` } });
const rawMatchesBody = await rawMatches.json().catch(() => null);
check(
  'RLS: matches not readable by players',
  rawMatches.status === 401 || rawMatches.status === 403 || (Array.isArray(rawMatchesBody) && rawMatchesBody.length === 0),
  { status: rawMatches.status, body: rawMatchesBody },
);
const rawSnaps = await fetch(`${URL_}/rest/v1/match_snapshots?select=player_id,match_id&match_id=eq.${matchId}`, {
  headers: { apikey: ANON, Authorization: `Bearer ${B.token}` },
});
const rawSnapsBody = await rawSnaps.json().catch(() => null);
check('RLS: snapshots limited to own row', Array.isArray(rawSnapsBody) && rawSnapsBody.length === 1 && rawSnapsBody[0].player_id === B.uid, rawSnapsBody);

// --- ready + start
const notReadyStart = await fn(A.token, { action: 'action', matchId, type: 'start' });
check('cannot start before others ready', notReadyStart.ok === false, notReadyStart);
await fn(B.token, { action: 'action', matchId, type: 'lobbyReady', payload: { ready: true } });
const started = await fn(A.token, { action: 'action', matchId, type: 'start' });
check('host starts match', started.ok === true && started.data?.state?.phase === 'buy', started.error ?? started.data?.state?.phase);

// --- play rounds until finished
let roundsSeen = 0;
let seasonReports = 0;
let eventsSeen = new Set();
let lastRound = -1;
for (let step = 0; step < 200; step++) {
  const sa = await fn(A.token, { action: 'state', matchId });
  const sb = await fn(B.token, { action: 'state', matchId });
  if (!sa.ok || !sb.ok) {
    check('state poll', false, sa.error ?? sb.error);
    break;
  }
  const st = sa.data.state;
  if (st.phase === 'finished') break;
  if (st.phase === 'buy') {
    if (st.roundIndex !== lastRound) {
      lastRound = st.roundIndex;
      roundsSeen++;
      const r = st.round;
      if (r.event) eventsSeen.add(r.event);
      if (st.roundIndex === 0) console.log('  round 1 snapshot:', JSON.stringify({ forecast: r.forecast, event: r.event, deadline: r.deadline, auction: st.auction?.good, auctionQty: st.auction?.qty }));
      // A buys ice every round and prices everything at 1.3x wholesale (a fair-ish market price)
      {
        const w = st.market.wholesale;
        const myA = st.players[A.uid];
        const free = myA.warehouseCapacity - Object.entries(myA.stock).reduce((s, [g, q]) => s + q * ({ ice: 1, fans: 2, drinks: 1, school: 2, clothes: 3, heaters: 3, lentils: 2, blankets: 4 }[g] ?? 1), 0);
        const qty = st.roundIndex === 0 ? 20 : Math.min(6, Math.max(0, free));
        if (qty > 0 && myA.cash > w.ice * qty * 2) {
          const buy = await fn(A.token, { action: 'action', matchId, type: 'buy', payload: { items: { ice: qty } } });
          if (!buy.ok) console.log(`  [round ${st.roundIndex + 1}] buy A error`, buy.error);
        }
        const prices = {};
        for (const g of Object.keys(w)) prices[g] = Math.round(w[g] * 1.3);
        const pr = await fn(A.token, { action: 'action', matchId, type: 'prices', payload: { prices } });
        if (!pr.ok) console.log(`  [round ${st.roundIndex + 1}] prices A error`, pr.error);
      }
      if (st.roundIndex === 0) {
        const loan = await fn(A.token, { action: 'action', matchId, type: 'loan', payload: { amount: 100000 } });
        check('A takes a loan', loan.ok === true && loan.data.state.players[A.uid].debt === 100000, loan.error ?? loan.data?.state?.players?.[A.uid]?.debt);
        if (st.auction) {
          const bid = await fn(B.token, { action: 'action', matchId, type: 'bid', payload: { amount: st.auction.reserve + 1000 } });
          check('B bids on the auction', bid.ok === true, bid.error);
        }
        const tip = await fn(B.token, { action: 'action', matchId, type: 'tip' });
        check('B buys a weather tip', tip.ok === true && tip.data.state.tips.length === 1, tip.error);
        const ins = await fn(B.token, { action: 'action', matchId, type: 'insurance' });
        check('B buys fire insurance', ins.ok === true, ins.error);
        const wh = await fn(B.token, { action: 'action', matchId, type: 'warehouse' });
        check('B expands the warehouse', wh.ok === true && wh.data.state.players[B.uid].warehouseCapacity > 100, wh.error ?? wh.data?.state?.players?.[B.uid]?.warehouseCapacity);
      }
      if (st.roundIndex === 1) {
        // A sells some to B via trade offer
        const aNow = await fn(A.token, { action: 'state', matchId });
        const aStock = aNow.data.state.players[A.uid].stock;
        console.log('  A after round 1:', JSON.stringify({ cash: aNow.data.state.players[A.uid].cash, stock: aStock, reputation: aNow.data.state.players[A.uid].reputation }));
        check('A bought & priced goods (ice in stock or sold)', aStock.ice > 0 || aNow.data.state.players[A.uid].cash > 1000000, aStock);
        if (aStock.ice > 0) {
          const offer = await fn(A.token, {
            action: 'action',
            matchId,
            type: 'offer',
            payload: { to: B.uid, giveGoods: { good: 'ice', qty: 1 }, wantCash: 1500 },
          });
          if (!offer.ok) check('A sends trade offer', false, offer.error);
          else {
            const bNow = await fn(B.token, { action: 'state', matchId });
            const off = bNow.data.state.tradeOffers.find((o) => o.from === A.uid && o.status === 'open');
            check('B sees A trade offer', Boolean(off), bNow.data.state.tradeOffers);
            if (off) {
              const acc = await fn(B.token, { action: 'action', matchId, type: 'respond', payload: { offerId: off.id, accept: true } });
              check('B accepts trade offer', acc.ok === true, acc.error);
            }
          }
        }
      }
      if (st.roundIndex === 6) {
        const rep = await fn(A.token, { action: 'action', matchId, type: 'repay', payload: { amount: 50000 } });
        if (!rep.ok) console.log('  repay A error', rep.error);
      }
    }
    // both ready
    const r1 = await fn(A.token, { action: 'action', matchId, type: 'ready', payload: { ready: true } });
    const r2 = await fn(B.token, { action: 'action', matchId, type: 'ready', payload: { ready: true } });
    if (!r1.ok || !r2.ok) check('round ready', false, r1.error ?? r2.error);
  } else if (st.phase === 'season_report') {
    seasonReports = Math.max(seasonReports, Math.floor((st.roundIndex + 1) / 5));
    const lr = st.lastReport;
    if (lr) check(`season report after round ${st.roundIndex + 1} has standings`, Array.isArray(lr.standings) && lr.standings.length === 2);
    const r1 = await fn(A.token, { action: 'action', matchId, type: 'ready', payload: { ready: true } });
    const r2 = await fn(B.token, { action: 'action', matchId, type: 'ready', payload: { ready: true } });
    if (!r1.ok || !r2.ok) check('season_report ready', false, r1.error ?? r2.error);
  } else {
    await sleep(500);
  }
  await sleep(60);
}

const fin = await fn(A.token, { action: 'state', matchId });
const fstate = fin.data?.state;
check('match finished', fstate?.phase === 'finished', fstate?.phase);
console.log('  rounds seen:', roundsSeen, 'season reports:', seasonReports, 'events:', [...eventsSeen].join(',') || 'none');
if (fstate?.standings) {
  console.log('  standings:', JSON.stringify(fstate.standings, null, 1));
  check('standings ranked 1..N', fstate.standings.every((s, i) => s.rank === i + 1));
  check('winner is rank 1', fstate.winnerId === fstate.standings[0].playerId);
  const sum = fstate.standings.reduce((s, r) => s + r.netWorth, 0);
  check('netWorth = cash + 50% stock - debt', fstate.standings.every((r) => Math.abs(r.netWorth - (r.cash + r.stockValue - r.debt)) < 1), sum);
}
const lastRep = fstate?.lastReport;
check('final report kind=final', lastRep?.kind === 'final', lastRep?.kind);

// redaction at the end: B's view of A still hides cash
const finB = await fn(B.token, { action: 'state', matchId });
check('B still cannot see A cash', finB.data?.state?.players?.[A.uid]?.cash === 0, finB.data?.state?.players?.[A.uid]);

// invalid action is rejected cleanly
const bad = await fn(A.token, { action: 'action', matchId, type: 'nope' });
check('unknown action rejected', bad.ok === false && bad.error?.code === 'UNKNOWN_ACTION', bad);
const noAuth = await fn('invalid.jwt.token', { action: 'state', matchId });
check('bad JWT rejected', noAuth.ok === false || noAuth.status === 401, noAuth);

const summary = { matchId, code, failures, winner: fstate?.winnerId, standings: fstate?.standings };
writeFileSync(new URL('../e2e-result.json', import.meta.url), JSON.stringify(summary, null, 2));
console.log(failures === 0 ? '\nE2E PASSED' : `\nE2E FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
