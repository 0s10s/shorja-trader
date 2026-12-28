import { RULES } from '../engine/config';
import type { PublicGameState, Standing } from '../engine/types';
import { Avatar, money, num } from '../ui';

export function StandingsTable({
  standings,
  me,
  highlight = true,
}: {
  standings: Standing[];
  me?: string;
  highlight?: boolean;
}) {
  return (
    <div className="tbl-scroll">
      <table className="tbl">
        <thead>
          <tr>
            <th>#</th>
            <th>التاجر</th>
            <th>القيمة الصافية</th>
            <th>الكاش</th>
            <th>البضاعة (50%)</th>
            <th>الدين</th>
            <th>السمعة</th>
          </tr>
        </thead>
        <tbody>
          {standings.map((r) => (
            <tr key={r.playerId} style={highlight && r.playerId === me ? { color: 'var(--gold2)' } : undefined}>
              <td className="rank">{r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank}</td>
              <td>
                <b>{r.nickname}</b>
              </td>
              <td>
                <b>{num(r.netWorth)}</b>
              </td>
              <td>{num(r.cash)}</td>
              <td>{num(r.stockValue)}</td>
              <td style={r.debt > 0 ? { color: '#ffb1a8' } : undefined}>{num(r.debt)}</td>
              <td>{r.reputation}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Results({ state, me, onExit }: { state: PublicGameState; me: string; onExit: () => void }) {
  const standings = state.standings ?? [];
  const winner = standings.find((s) => s.playerId === state.winnerId);
  const myRow = standings.find((s) => s.playerId === me);
  const iWon = state.winnerId === me;

  return (
    <div>
      <section className="card card-gold award">
        <div style={{ fontSize: '2.4rem' }}>{iWon ? '🏆' : '🏮'}</div>
        <h2>{iWon ? 'مبروك! أنت تاجر الشورجة' : `الفائز: ${winner?.nickname ?? '—'}`}</h2>
        <p className="muted">
          {myRow ? `ترتيبك: ${myRow.rank} من ${standings.length} — قيمتك الصافية ${money(myRow.netWorth)}` : ''}
        </p>
        <p className="muted small" style={{ marginTop: 6 }}>
          القيمة الصافية = الكاش + 50% من البضاعة بسعر الجملة − الدين
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>الترتيب النهائي</h3>
        <StandingsTable standings={standings} me={me} />
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>نتيجتك</h3>
        {myRow && (
          <div className="grid2">
            <div className="stat">
              <span>الكاش</span>
              <b>{num(myRow.cash)}</b>
            </div>
            <div className="stat">
              <span>قيمة البضاعة (50%)</span>
              <b>{num(myRow.stockValue)}</b>
            </div>
            <div className="stat">
              <span>الدين</span>
              <b>{num(myRow.debt)}</b>
            </div>
            <div className="stat">
              <span>السمعة</span>
              <b>{num(myRow.reputation)}</b>
            </div>
          </div>
        )}
        <div className="divider" />
        <p className="muted small">
          عدد الجولات: {RULES.roundsPerMatch} • المدة: 15 دقيقة • التاريخ: {new Date().toLocaleDateString('ar-IQ')}
        </p>
      </section>

      <button className="btn btn-primary btn-block" onClick={onExit}>
        🏪 العب مرة أخرى
      </button>
    </div>
  );
}
