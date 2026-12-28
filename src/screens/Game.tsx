import { useEffect, useState } from 'react';
import { EVENTS, GOODS, GOOD_IDS, RULES, WEATHER, type EventId, type GoodId, type WeatherId } from '../engine/config';
import { describeWeather } from '../engine/environment';
import { computeDemand } from '../engine/market';
import type { PlayerState, PublicGameState, RoundReport } from '../engine/types';
import { money, num, Pill, Sheet, seasonName, seasonOf, useCountdown } from '../ui';
import Results, { StandingsTable } from './Results';

type Act = (type: string, payload?: Record<string, unknown>) => Promise<boolean>;
type Tab = 'market' | 'warehouse' | 'trade' | 'bank' | 'report';

function stockValue(p: PlayerState, wholesale: Record<GoodId, number>): number {
  let v = 0;
  for (const g of GOOD_IDS) v += p.stock[g] * wholesale[g] * RULES.netWorthStockRate;
  return v;
}

function pendingFor(state: PublicGameState, me: string, good?: GoodId): number {
  let q = 0;
  for (const d of state.pending) {
    if (d.playerId === me && (good === undefined || d.good === good)) q += d.qty;
  }
  return q;
}

function sideText(cash: number, goods: { good: GoodId; qty: number } | null): string {
  const parts: string[] = [];
  if (goods && goods.qty > 0) parts.push(`${goods.qty} × ${GOODS[goods.good].nameAr}`);
  if (cash > 0) parts.push(money(cash));
  return parts.join(' + ') || '—';
}

// ---------------------------------------------------------------------------
// Market tab
// ---------------------------------------------------------------------------

function MarketTab({ state, me, my, act }: { state: PublicGameState; me: string; my: PlayerState; act: Act }) {
  const round = state.round!;
  const season = seasonOf(state.roundIndex);
  const players = state.order.length;
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [buying, setBuying] = useState<{ good: GoodId; qty: number } | null>(null);
  const [busyGood, setBusyGood] = useState<GoodId | null>(null);

  const priceKey = JSON.stringify(my.prices);
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const g of GOOD_IDS) next[g] = my.prices[g] ? String(my.prices[g]) : '';
    setPrices(next);
  }, [priceKey]);

  const delayed = round.event === 'road_closure' || round.event === 'late_supplier';
  const transportRate = round.event === 'road_closure' ? RULES.roadClosureTransportRate : RULES.transportRate;
  const buyCost = buying ? Math.round(buying.qty * state.market.wholesale[buying.good] * (1 + transportRate)) : 0;
  const used = GOOD_IDS.reduce((s, g) => s + my.stock[g] * GOODS[g].space, 0) + pendingFor(state, me) + 0;
  const freeSpace = my.warehouseCapacity - used;
  const maxBuyQty = buying ? Math.max(0, Math.floor(freeSpace / GOODS[buying.good].space)) : 0;

  const savePrice = async (g: GoodId) => {
    const raw = (prices[g] ?? '').trim();
    const value = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) return;
    setBusyGood(g);
    await act('prices', { prices: { [g]: Math.round(value) } });
    setBusyGood(null);
  };

  const confirmBuy = async () => {
    if (!buying || buying.qty <= 0) return;
    const ok = await act('buy', { items: { [buying.good]: buying.qty } });
    if (ok) setBuying(null);
  };

  return (
    <div>
      {GOOD_IDS.map((g) => {
        const good = GOODS[g];
        const wholesale = state.market.wholesale[g];
        const ref = Math.round(wholesale * RULES.referenceMarkup);
        const demand = computeDemand(g, season, round.forecast, round.event, players);
        const incoming = pendingFor(state, me, g);
        const asking = my.prices[g];
        return (
          <div className="good-row" key={g}>
            <div className="row-between">
              <div className="row">
                <span className="good-emoji">{good.emoji}</span>
                <div>
                  <div className="good-name">{good.nameAr}</div>
                  <div className="muted small">
                    جملة {num(wholesale)} · مرجع {num(ref)} · طلب متوقّع {num(demand)}
                  </div>
                  <div className="muted small">
                    العادل ≤ {num(Math.floor(ref * RULES.fairPriceMaxRatio))} · الاستغلال ≥ {num(Math.ceil(ref * RULES.gougePriceMinRatio))}
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'left' }}>
                <div className="small">
                  مخزونك: <b>{my.stock[g]}</b>
                </div>
                {incoming > 0 && <div className="small muted">قادم: {incoming}</div>}
                {asking ? <Pill tone="gold">سعرك {num(asking)}</Pill> : my.stock[g] > 0 ? <Pill tone="bad">غير معروض</Pill> : null}
              </div>
            </div>
            <div className="price-line" style={{ marginTop: 8 }}>
              <input
                className="input grow"
                inputMode="numeric"
                placeholder="سعر البيع للوحدة"
                value={prices[g] ?? ''}
                onChange={(e) => setPrices((p) => ({ ...p, [g]: e.target.value.replace(/[^\d]/g, '') }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void savePrice(g);
                }}
              />
              <button className="btn btn-sm" disabled={busyGood === g} onClick={() => void savePrice(g)}>
                {busyGood === g ? '…' : 'تثبيت'}
              </button>
              <button className="btn btn-sm btn-primary" onClick={() => setBuying({ good: g, qty: Math.min(10, Math.max(1, freeSpace)) })}>
                شراء
              </button>
            </div>
          </div>
        );
      })}

      {buying && (
        <Sheet title={`شراء ${GOODS[buying.good].nameAr}`} onClose={() => setBuying(null)}>
          <p className="muted small" style={{ marginBottom: 10 }}>
            سعر الجملة {num(state.market.wholesale[buying.good])} + نقل {Math.round(transportRate * 100)}% ·{' '}
            {delayed ? 'يصل بعد جولتين (بسبب الحدث)' : 'يصل في بداية الجولة القادمة'} · مساحة فارغة {freeSpace}
          </p>
          <div className="stepper" style={{ marginBottom: 12 }}>
            <button onClick={() => setBuying((b) => (b ? { ...b, qty: Math.max(0, b.qty - 1) } : b))}>−</button>
            <input
              className="input grow"
              inputMode="numeric"
              value={buying.qty}
              onChange={(e) => {
                const q = Number(e.target.value.replace(/[^\d]/g, '') || '0');
                setBuying((b) => (b ? { ...b, qty: Math.min(maxBuyQty, Math.max(0, q)) } : b));
              }}
            />
            <button onClick={() => setBuying((b) => (b ? { ...b, qty: Math.min(maxBuyQty, b.qty + 1) } : b))}>+</button>
            {[5, 10, 25].map((n) => (
              <button key={n} className="btn btn-sm" onClick={() => setBuying((b) => (b ? { ...b, qty: Math.min(maxBuyQty, n) } : b))}>
                {n}
              </button>
            ))}
          </div>
          <div className="row-between" style={{ marginBottom: 12 }}>
            <span className="muted">الإجمالي (مع النقل)</span>
            <b style={{ fontSize: '1.15rem', color: 'var(--gold2)' }}>{money(buyCost)}</b>
          </div>
          <button className="btn btn-primary btn-block" disabled={buying.qty <= 0 || buyCost > my.cash} onClick={() => void confirmBuy()}>
            {buyCost > my.cash ? 'الكاش غير كافٍ' : buying.qty > maxBuyQty ? 'المساحة غير كافية' : `اشترِ ${buying.qty} وحدة`}
          </button>
        </Sheet>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Warehouse tab
// ---------------------------------------------------------------------------

function WarehouseTab({ state, me, my }: { state: PublicGameState; me: string; my: PlayerState }) {
  const used = GOOD_IDS.reduce((s, g) => s + my.stock[g] * GOODS[g].space, 0);
  const pending = pendingFor(state, me);
  const incoming = state.pending.filter((d) => d.playerId === me);
  const value = stockValue(my, state.market.wholesale);
  const seasonIndex = Math.floor(state.roundIndex / RULES.roundsPerSeason);

  return (
    <div>
      <section className="card">
        <div className="row-between">
          <h3>المخزن</h3>
          <Pill tone={used + pending > my.warehouseCapacity ? 'bad' : 'neutral'}>
            {used + pending} / {my.warehouseCapacity} مساحة
          </Pill>
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>
          قيمة البضاعة بسعر الجملة: <b>{money(value)}</b> · تُحسب في القيمة الصافية بـ 50% ({money(value * RULES.netWorthStockRate)})
        </div>
        {my.insuredSeason === seasonIndex && (
          <div style={{ marginTop: 6 }}>
            <Pill tone="good">🛡️ مؤمَّن هذا الموسم</Pill>
          </div>
        )}
        <div className="divider" />
        {GOOD_IDS.filter((g) => my.stock[g] > 0).length === 0 ? (
          <p className="muted small">لا توجد بضاعة في المخزن. اشترِ من «السوق» — البضاعة تصل بداية الجولة القادمة.</p>
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>البضاعة</th>
                  <th>الكمية</th>
                  <th>سعر البيع</th>
                  <th>قيمة الجملة</th>
                </tr>
              </thead>
              <tbody>
                {GOOD_IDS.filter((g) => my.stock[g] > 0).map((g) => (
                  <tr key={g}>
                    <td>
                      {GOODS[g].emoji} {GOODS[g].nameAr}
                    </td>
                    <td>{num(my.stock[g])}</td>
                    <td>{my.prices[g] ? num(my.prices[g]!) : <span className="muted">غير معروض</span>}</td>
                    <td>{num(my.stock[g] * state.market.wholesale[g])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 6 }}>طلبات قادمة</h3>
        {incoming.length === 0 ? (
          <p className="muted small">لا توجد طلبات قادمة.</p>
        ) : (
          incoming.map((d) => (
            <div className="row-between small" key={d.id} style={{ padding: '4px 0' }}>
              <span>
                {GOODS[d.good].emoji} {d.qty} × {GOODS[d.good].nameAr}
              </span>
              <span className="muted">تصل في الجولة {d.arriveRound + 1}</span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trade tab: sealed auction + direct offers
// ---------------------------------------------------------------------------

function TradeTab({ state, me, my, act }: { state: PublicGameState; me: string; my: PlayerState; act: Act }) {
  const auction = state.auction;
  const [bid, setBid] = useState('');
  const [showOffer, setShowOffer] = useState(false);
  const [offer, setOffer] = useState({
    to: '',
    giveGood: '' as '' | GoodId,
    giveQty: '',
    giveCash: '',
    wantGood: '' as '' | GoodId,
    wantQty: '',
    wantCash: '',
  });
  const others = state.order.filter((id) => id !== me);
  const openOffers = state.tradeOffers.filter((o) => o.status === 'open');

  useEffect(() => {
    setBid(auction?.bids[me] ? String(auction.bids[me].amount) : '');
  }, [auction?.seasonIndex, auction?.bids[me]?.amount, me]);

  const submitBid = async () => {
    const n = Number(bid);
    if (!Number.isFinite(n) || n <= 0) return;
    const ok = await act('bid', { amount: Math.round(n) });
    if (ok) setBid('');
  };

  const sendOffer = async () => {
    const giveQty = Number(offer.giveQty) || 0;
    const wantQty = Number(offer.wantQty) || 0;
    const payload = {
      to: offer.to,
      giveCash: Number(offer.giveCash) || 0,
      giveGoods: offer.giveGood && giveQty > 0 ? { good: offer.giveGood, qty: giveQty } : null,
      wantCash: Number(offer.wantCash) || 0,
      wantGoods: offer.wantGood && wantQty > 0 ? { good: offer.wantGood, qty: wantQty } : null,
    };
    const ok = await act('offer', payload);
    if (ok) {
      setShowOffer(false);
      setOffer({ to: '', giveGood: '', giveQty: '', giveCash: '', wantGood: '', wantQty: '', wantCash: '' });
    }
  };

  const auctionResult = state.lastReport?.auction;

  return (
    <div>
      <section className="card card-gold">
        <div className="row-between">
          <h3>🔨 المزاد المغلق</h3>
          {auction ? <Pill tone="gold">مفتوح</Pill> : auctionResult ? <Pill>انتهى</Pill> : <Pill>مغلق</Pill>}
        </div>
        {auction && (
          <>
            <p className="small" style={{ marginTop: 8 }}>
              البضاعة: <b>{auction.qty} × {GOODS[auction.good].emoji} {GOODS[auction.good].nameAr}</b> · تحتاج {auction.space} مساحة
            </p>
            <p className="muted small">الحد الأدنى للمزايدة: {money(auction.reserve)} — المزايدات سرّية، الأعلى يفوز عند إغلاق الجولة الأولى من الموسم.</p>
            <div className="price-line" style={{ marginTop: 10 }}>
              <input
                className="input grow"
                inputMode="numeric"
                placeholder="مزايدتك (د.ع)"
                value={bid}
                onChange={(e) => setBid(e.target.value.replace(/[^\d]/g, ''))}
              />
              <button className="btn btn-primary" onClick={() => void submitBid()}>
                {auction.bids[me] ? 'تعديل المزايدة' : 'زايد'}
              </button>
            </div>
            {auction.bids[me] && (
              <p className="small" style={{ marginTop: 6 }}>
                <Pill tone="info">مزايدتك الحالية: {money(auction.bids[me].amount)}</Pill>
              </p>
            )}
          </>
        )}
        {!auction && auctionResult && (
          <p className="small" style={{ marginTop: 8 }}>
            {auctionResult.winnerId
              ? `فاز ${state.players[auctionResult.winnerId]?.nickname ?? 'أحد التجار'} بـ ${auctionResult.qty} × ${GOODS[auctionResult.good].nameAr} مقابل ${money(auctionResult.winningBid ?? 0)}`
              : `لم يُبع المزاد (${auctionResult.bidCount} مزايدة، الحد الأدنى ${money(auctionResult.reserve)})`}
            {' — '}
            المزاد القادم في أول جولة من الموسم التالي.
          </p>
        )}
        {!auction && !auctionResult && <p className="muted small" style={{ marginTop: 8 }}>يُفتح مزاد جديد في أول جولة من كل موسم.</p>}
      </section>

      <section className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <h3>🤝 عروض التجارة</h3>
          <button className="btn btn-sm btn-primary" disabled={others.length === 0} onClick={() => setShowOffer(true)}>
            + عرض جديد
          </button>
        </div>
        {openOffers.length === 0 ? (
          <p className="muted small">لا توجد عروض مفتوحة. اعرض على تاجر: بضاعة مقابل كاش أو تبادل بضائع.</p>
        ) : (
          openOffers.map((o) => {
            const incoming = o.to === me;
            const otherId = incoming ? o.from : o.to;
            const other = state.players[otherId];
            return (
              <div key={o.id} className="good-row" style={{ marginBottom: 8 }}>
                <div className="row">
                  <span className="avatar avatar-sm">{other ? other.avatar && avatarEmoji(other.avatar) : '🧔'}</span>
                  <div className="grow">
                    <b>{other?.nickname ?? 'تاجر'}</b> <span className="muted small">{incoming ? 'يعرض عليك' : 'عرضك إلى ' + (other?.nickname ?? '')}</span>
                    <div className="small" style={{ marginTop: 2 }}>
                      يعطي: <b>{sideText(o.giveCash, o.giveGoods)}</b> ← يطلب: <b>{sideText(o.wantCash, o.wantGoods)}</b>
                    </div>
                  </div>
                </div>
                <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
                  {incoming ? (
                    <>
                      <button className="btn btn-sm btn-danger" onClick={() => void act('respond', { offerId: o.id, accept: false })}>
                        رفض
                      </button>
                      <button className="btn btn-sm btn-good" onClick={() => void act('respond', { offerId: o.id, accept: true })}>
                        قبول
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-sm" onClick={() => void act('cancelOffer', { offerId: o.id })}>
                      إلغاء العرض
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
        <p className="muted small" style={{ marginTop: 6 }}>
          مساحتك الفارغة: {my.warehouseCapacity - GOOD_IDS.reduce((s, g) => s + my.stock[g] * GOODS[g].space, 0) - pendingFor(state, me)} · العروض تنتهي بنهاية الجولة.
        </p>
      </section>

      {showOffer && (
        <Sheet title="عرض تجارة جديد" onClose={() => setShowOffer(false)}>
          <div className="field">
            <label>إلى مَن؟</label>
            <select className="input" value={offer.to} onChange={(e) => setOffer((o) => ({ ...o, to: e.target.value }))}>
              <option value="">اختر تاجراً…</option>
              {others.map((id) => (
                <option key={id} value={id}>
                  {state.players[id].nickname}
                </option>
              ))}
            </select>
          </div>
          <h4 style={{ marginBottom: 6 }}>أنت تعطي</h4>
          <div className="grid2">
            <div className="field">
              <label>بضاعة</label>
              <select className="input" value={offer.giveGood} onChange={(e) => setOffer((o) => ({ ...o, giveGood: e.target.value as GoodId | '' }))}>
                <option value="">بدون</option>
                {GOOD_IDS.map((g) => (
                  <option key={g} value={g}>
                    {GOODS[g].nameAr} (عندك {my.stock[g]})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>الكمية</label>
              <input className="input" inputMode="numeric" value={offer.giveQty} onChange={(e) => setOffer((o) => ({ ...o, giveQty: e.target.value.replace(/[^\d]/g, '') }))} />
            </div>
          </div>
          <div className="field">
            <label>كاش تدفعه (د.ع)</label>
            <input className="input" inputMode="numeric" value={offer.giveCash} onChange={(e) => setOffer((o) => ({ ...o, giveCash: e.target.value.replace(/[^\d]/g, '') }))} />
          </div>
          <h4 style={{ marginBottom: 6 }}>أنت تطلب</h4>
          <div className="grid2">
            <div className="field">
              <label>بضاعة</label>
              <select className="input" value={offer.wantGood} onChange={(e) => setOffer((o) => ({ ...o, wantGood: e.target.value as GoodId | '' }))}>
                <option value="">بدون</option>
                {GOOD_IDS.map((g) => (
                  <option key={g} value={g}>
                    {GOODS[g].nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>الكمية</label>
              <input className="input" inputMode="numeric" value={offer.wantQty} onChange={(e) => setOffer((o) => ({ ...o, wantQty: e.target.value.replace(/[^\d]/g, '') }))} />
            </div>
          </div>
          <div className="field">
            <label>كاش تطلبه (د.ع)</label>
            <input className="input" inputMode="numeric" value={offer.wantCash} onChange={(e) => setOffer((o) => ({ ...o, wantCash: e.target.value.replace(/[^\d]/g, '') }))} />
          </div>
          <button
            className="btn btn-primary btn-block"
            disabled={!offer.to || (Number(offer.giveCash) <= 0 && !(offer.giveGood && Number(offer.giveQty) > 0)) || (Number(offer.wantCash) <= 0 && !(offer.wantGood && Number(offer.wantQty) > 0))}
            onClick={() => void sendOffer()}
          >
            أرسل العرض
          </button>
        </Sheet>
      )}
    </div>
  );
}

function avatarEmoji(avatar: string): string {
  const map: Record<string, string> = { merchant: '🧔', spice: '🌶️', tea: '🫖', gold: '💍', carpet: '🧶', copper: '⚗️', dates: '🌴', lamp: '🏮' };
  return map[avatar] ?? '🧔';
}

// ---------------------------------------------------------------------------
// Bank tab: loans, insurance, warehouse expansion, paid tip
// ---------------------------------------------------------------------------

function BankTab({ state, me, my, act }: { state: PublicGameState; me: string; my: PlayerState; act: Act }) {
  const [loanAmount, setLoanAmount] = useState('');
  const [repayAmount, setRepayAmount] = useState('');
  const seasonIndex = Math.floor(state.roundIndex / RULES.roundsPerSeason);
  const insured = my.insuredSeason === seasonIndex;
  const myTip = state.tips.find((t) => t.roundIndex === state.roundIndex);
  const debtRoom = Math.max(0, RULES.maxLoan - my.debt);

  const doLoan = async () => {
    const n = Number(loanAmount);
    if (!Number.isFinite(n) || n <= 0) return;
    if (await act('loan', { amount: Math.round(n) })) setLoanAmount('');
  };
  const doRepay = async () => {
    const n = Number(repayAmount);
    if (!Number.isFinite(n) || n <= 0) return;
    if (await act('repay', { amount: Math.round(n) })) setRepayAmount('');
  };

  return (
    <div>
      <section className="card">
        <h3>🏦 القرض</h3>
        <div className="grid2" style={{ marginTop: 8 }}>
          <div className="stat">
            <span>دينك الحالي</span>
            <b>{num(my.debt)}</b>
          </div>
          <div className="stat">
            <span>المتاح للاقتراض</span>
            <b>{num(debtRoom)}</b>
          </div>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          الحد الأقصى 500,000 د.ع · فائدة 10% تُضاف على الدين في نهاية كل موسم.
        </p>
        <div className="price-line" style={{ marginTop: 10 }}>
          <input className="input grow" inputMode="numeric" placeholder="مبلغ القرض" value={loanAmount} onChange={(e) => setLoanAmount(e.target.value.replace(/[^\d]/g, ''))} />
          <button className="btn btn-primary" disabled={Number(loanAmount) <= 0 || Number(loanAmount) > debtRoom} onClick={() => void doLoan()}>
            خذ قرضاً
          </button>
        </div>
        {my.debt > 0 && (
          <div className="price-line" style={{ marginTop: 8 }}>
            <input className="input grow" inputMode="numeric" placeholder="مبلغ السداد" value={repayAmount} onChange={(e) => setRepayAmount(e.target.value.replace(/[^\d]/g, ''))} />
            <button className="btn" disabled={Number(repayAmount) <= 0 || Number(repayAmount) > my.debt || Number(repayAmount) > my.cash} onClick={() => void doRepay()}>
              سدّد
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <h3>🛡️ تأمين الحريق</h3>
        <p className="muted small" style={{ marginTop: 6 }}>
          {RULES.fireInsuranceCostPerSeason.toLocaleString('en-US')} د.ع للموسم. إذا احترق مخزنك تعوّض 80% من قيمة البضاعة المحترقة نقداً.
        </p>
        <div style={{ marginTop: 10 }}>
          {insured ? (
            <Pill tone="good">مؤمَّن هذا الموسم ✓</Pill>
          ) : (
            <button className="btn btn-block" disabled={my.cash < RULES.fireInsuranceCostPerSeason} onClick={() => void act('insurance')}>
              أمّن على مخزني لهذا الموسم ({money(RULES.fireInsuranceCostPerSeason)})
            </button>
          )}
        </div>
      </section>

      <section className="card">
        <h3>🏗️ توسعة المخزن</h3>
        <p className="muted small" style={{ marginTop: 6 }}>
          +{RULES.warehouseExpandUnits} مساحة مقابل {money(RULES.warehouseExpandCost)} — حتى {RULES.warehouseMaxPurchases} مرات (سعتك الآن {my.warehouseCapacity}).
        </p>
        <div style={{ marginTop: 10 }}>
          {my.warehousePurchases >= RULES.warehouseMaxPurchases ? (
            <Pill tone="info">وصلت الحد الأقصى للتوسعة</Pill>
          ) : (
            <button className="btn btn-block" disabled={my.cash < RULES.warehouseExpandCost} onClick={() => void act('warehouse')}>
              وسّع المخزن (+{RULES.warehouseExpandUnits} مساحة)
            </button>
          )}
        </div>
      </section>

      <section className="card">
        <h3>🗞️ معلومة مدفوعة</h3>
        <p className="muted small" style={{ marginTop: 6 }}>
          {RULES.tipCost.toLocaleString('en-US')} د.ع: تخبرك بطقس الجولة القادمة، صحيحة 70% من الوقت. مرة واحدة في الجولة.
        </p>
        <div style={{ marginTop: 10 }}>
          {myTip ? (
            <Pill tone="info">
              المعلومة: {WEATHER[myTip.claimed].emoji} {WEATHER[myTip.claimed].nameAr} (الجولة القادمة)
            </Pill>
          ) : state.upcoming === null && state.roundIndex >= RULES.roundsPerMatch - 1 ? (
            <Pill>لا توجد جولة قادمة</Pill>
          ) : (
            <button className="btn btn-block" disabled={my.cash < RULES.tipCost} onClick={() => void act('tip')}>
              اشترِ المعلومة ({money(RULES.tipCost)})
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report view
// ---------------------------------------------------------------------------

export function ReportView({ state, report, me }: { state: PublicGameState; report: RoundReport; me: string }) {
  const mine = report.players[me];
  const [openPlayer, setOpenPlayer] = useState<string | null>(null);
  return (
    <div>
      <section className="card">
        <div className="row-between">
          <h3>
            جولة {report.roundIndex + 1} — {seasonName(report.season)} ({report.roundInSeason + 1}/5)
          </h3>
          {report.kind !== 'round' && <Pill tone="gold">{report.kind === 'final' ? 'نهاية المباراة' : 'نهاية الموسم'}</Pill>}
        </div>
        <div className="news" style={{ marginTop: 8 }}>
          <div className="news-item">
            <span className="tag">الطقس:</span>
            <span>{report.weatherEffect}</span>
          </div>
          <div className="news-item">
            <span className="tag">التوقع:</span>
            <span className="muted">
              {WEATHER[report.forecast].emoji} {WEATHER[report.forecast].nameAr}
              {report.forecast === report.weather ? ' — كان صحيحاً ✓' : ' — لم يكن دقيقاً ✗'}
            </span>
          </div>
          {report.eventText && (
            <div className="news-item">
              <span className="tag">الحدث:</span>
              <span>{report.eventText}</span>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>النتائج حسب التاجر</h3>
        <div className="tbl-scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>التاجر</th>
                <th>الإيراد</th>
                <th>الإيجار</th>
                <th>صافي التغير</th>
                <th>السمعة</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.order.map((id) => {
                const r = report.players[id];
                const p = state.players[id];
                const repDelta = r.reputationAfter - r.reputationBefore;
                return (
                  <tr key={id} style={id === me ? { color: 'var(--gold2)' } : undefined}>
                    <td>
                      <b>{p?.nickname ?? id}</b>
                      {r.idle && <span className="muted small"> (خامل)</span>}
                    </td>
                    <td>{num(r.revenue)}</td>
                    <td>{num(r.rent)}</td>
                    <td style={{ color: r.netCashChange >= 0 ? '#9cf0bd' : '#ffb1a8' }}>{money(r.netCashChange, true)}</td>
                    <td>
                      {r.reputationAfter} {repDelta !== 0 && <span className="small">({repDelta > 0 ? '+' : ''}{repDelta})</span>}
                    </td>
                    <td>
                      <button className="btn btn-sm btn-ghost" onClick={() => setOpenPlayer(openPlayer === id ? null : id)}>
                        {openPlayer === id ? 'إخفاء' : 'تفاصيل'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {openPlayer && report.players[openPlayer] && (
          <div style={{ marginTop: 10 }}>
            <div className="divider" />
            <b>{state.players[openPlayer]?.nickname}</b>
            <div className="tbl-scroll" style={{ marginTop: 6 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>البضاعة</th>
                    <th>السعر</th>
                    <th>المُباع</th>
                    <th>الإيراد</th>
                    <th>تلف</th>
                    <th>متبقٍ</th>
                  </tr>
                </thead>
                <tbody>
                  {GOOD_IDS.filter((g) => report.players[openPlayer].goods[g].stockAtResolve > 0 || report.players[openPlayer].goods[g].sold > 0).map((g) => {
                    const d = report.players[openPlayer].goods[g];
                    return (
                      <tr key={g}>
                        <td>{GOODS[g].emoji} {GOODS[g].nameAr}</td>
                        <td>{d.price ? num(d.price) : '—'}</td>
                        <td>{num(d.sold)}</td>
                        <td>{num(d.revenue)}</td>
                        <td>{num(d.spoiled)}</td>
                        <td>{num(d.leftover)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {report.players[openPlayer].notes.length > 0 && (
              <ul className="muted small" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                {report.players[openPlayer].notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {mine.notes.length > 0 && openPlayer !== me && (
          <p className="muted small" style={{ marginTop: 8 }}>
            ملاحظاتك: {mine.notes.join(' · ')}
          </p>
        )}
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>أسعار البيع العلنية</h3>
        <div className="tbl-scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>البضاعة</th>
                {state.order.map((id) => (
                  <th key={id}>{state.players[id]?.nickname}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {GOOD_IDS.map((g) => (
                <tr key={g}>
                  <td>
                    {GOODS[g].emoji} {GOODS[g].nameAr}
                  </td>
                  {state.order.map((id) => (
                    <td key={id}>{report.publicPrices[id]?.[g] ? num(report.publicPrices[id][g]!) : '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>الترتيب بعد الجولة</h3>
        <StandingsTable standings={report.standings} me={me} />
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Game screen
// ---------------------------------------------------------------------------

export default function Game({
  state,
  me,
  skew,
  act,
  onExit,
}: {
  state: PublicGameState;
  me: string;
  skew: number;
  act: Act;
  onExit: () => void;
}) {
  const my = state.players[me];
  const [tab, setTab] = useState<Tab>('market');
  const round = state.round;
  const season = seasonOf(state.roundIndex);
  const roundInSeason = state.roundIndex % RULES.roundsPerSeason;
  const deadline = state.phase === 'buy' ? round?.deadline : state.phase === 'season_report' ? state.reportDeadline : null;
  const left = useCountdown(deadline, skew);
  const iAmReady = Boolean(state.roundReady[me]);
  const others = state.order.filter((id) => id !== me);
  const readyCount = state.order.filter((id) => !state.players[id].idle && state.roundReady[id]).length;
  const activeCount = state.order.filter((id) => !state.players[id].idle).length;

  if (state.phase === 'finished') {
    return <Results state={state} me={me} onExit={onExit} />;
  }

  const stockVal = stockValue(my, state.market.wholesale);
  const netWorth = Math.round(my.cash + stockVal - my.debt);
  const usedSpace = GOOD_IDS.reduce((s, g) => s + my.stock[g] * GOODS[g].space, 0) + pendingFor(state, me);
  const readyLabel = state.phase === 'season_report' ? 'جاهز للجولة القادمة' : 'جاهز للحل';

  const Header = (
    <>
      <div className="topbar">
        <div>
          <b>{seasonName(season)}</b>{' '}
          {state.phase === 'buy' && round ? <Pill tone="gold">الجولة {roundInSeason + 1}/5</Pill> : <Pill>تقرير الموسم</Pill>}{' '}
          <span className="muted small">جولة {Math.min(20, state.roundIndex + 1)} من 20</span>
        </div>
        <span className={`countdown ${left <= 10 ? 'warn' : ''}`}>⏱ {left} ث</span>
      </div>
      <div className="stats">
        <div className="stat">
          <span>الكاش</span>
          <b>{num(my.cash)}</b>
        </div>
        <div className="stat">
          <span>القيمة الصافية</span>
          <b style={{ color: 'var(--gold2)' }}>{num(netWorth)}</b>
        </div>
        <div className="stat">
          <span>السمعة</span>
          <b>{num(my.reputation)}</b>
        </div>
        <div className="stat">
          <span>المخزن</span>
          <b>
            {usedSpace}/{my.warehouseCapacity}
          </b>
        </div>
      </div>
    </>
  );

  if (state.phase === 'season_report') {
    const rep = state.lastReport;
    return (
      <>
        {Header}
        <div className="card card-gold">
          <div className="row-between">
            <h2>تقرير {seasonName(season)}</h2>
            <Pill tone="gold">🎉 انتهى الموسم</Pill>
          </div>
          <p className="muted small" style={{ marginTop: 6 }}>
            راجع النتائج والترتيب، ثم اضغط «{readyLabel}» عندما تكون مستعداً. إذا جهز الجميع نبدأ فوراً.
          </p>
        </div>
        {rep ? <ReportView state={state} report={rep} me={me} /> : null}
        <div className="ready-bar">
          <button
            className={`btn btn-block ${iAmReady ? '' : 'btn-primary'}`}
            onClick={() => void act('ready', { ready: !iAmReady })}
          >
            {iAmReady ? `جاهز ✓ — بانتظار البقية (${Math.max(0, activeCount - readyCount)} من ${activeCount})` : `✓ ${readyLabel}`}
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {Header}
      {round && (
        <div className="card news" style={{ padding: '10px 12px' }}>
          <div className="news-item">
            <span className="tag">توقع الطقس:</span>
            <span>{describeWeather(round.forecast)}</span>
          </div>
          {round.event && (
            <div className="news-item">
              <span className="tag">{EVENTS[round.event].emoji} {EVENTS[round.event].nameAr}:</span>
              <span>{EVENTS[round.event].effectAr}</span>
            </div>
          )}
          {round.event === 'warehouse_fire' && round.eventTarget && (
            <div className="news-item">
              <span className="tag">الهدف:</span>
              <span>مخزن {state.players[round.eventTarget]?.nickname ?? 'أحد التجار'} — إن لم تكن مؤمَّناً فخسارتك 30% من بضاعتك.</span>
            </div>
          )}
          <div className="muted small">دقة توقع الطقس 75% · {round.event ? 'الحدث مؤكد هذه الجولة' : 'لا يوجد حدث هذه الجولة'}</div>
        </div>
      )}

      <div className="ready-bar">
        <button className={`btn btn-block ${iAmReady ? '' : 'btn-good'}`} onClick={() => void act('ready', { ready: !iAmReady })}>
          {iAmReady ? `جاهز ✓ — بانتظار البقية (${Math.max(0, activeCount - readyCount)} من ${activeCount})` : `✓ ${readyLabel} (تنتهي الجولة مبكراً)`}
        </button>
      </div>

      {tab === 'market' && <MarketTab state={state} me={me} my={my} act={act} />}
      {tab === 'warehouse' && <WarehouseTab state={state} me={me} my={my} />}
      {tab === 'trade' && <TradeTab state={state} me={me} my={my} act={act} />}
      {tab === 'bank' && <BankTab state={state} me={me} my={my} act={act} />}
      {tab === 'report' && (state.lastReport ? <ReportView state={state} report={state.lastReport} me={me} /> : <div className="card muted">لا يوجد تقرير بعد — سيظهر هنا بعد أول جولة.</div>)}

      <nav className="tabbar" aria-label="أقسام اللعب">
        <div className="tabbar-inner">
          {(
            [
              ['market', '🛒', 'السوق'],
              ['warehouse', '📦', 'المخزن'],
              ['trade', '🤝', 'التفاوض'],
              ['bank', '🏦', 'البنك'],
              ['report', '📜', 'التقرير'],
            ] as [Tab, string, string][]
          ).map(([id, icon, label]) => (
            <button key={id} className={`tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>
              <span className="ti">{icon}</span>
              {label}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
