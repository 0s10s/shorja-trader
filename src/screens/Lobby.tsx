import { useState } from 'react';
import { RULES } from '../engine/config';
import type { PublicGameState } from '../engine/types';
import { Avatar, Pill } from '../ui';

type Act = (type: string, payload?: Record<string, unknown>) => Promise<boolean>;

export default function Lobby({
  state,
  me,
  act,
  onExit,
}: {
  state: PublicGameState;
  me: string;
  act: Act;
  onExit: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const my = state.players[me];
  const isHost = state.hostId === me;
  const others = state.order.filter((id) => id !== me);
  const allOthersReady = others.length > 0 && others.every((id) => state.players[id].ready);
  const canStart = isHost && state.order.length >= RULES.minPlayers && allOthersReady;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard may be unavailable; the code stays visible
    }
  };

  return (
    <div>
      <div className="row-between" style={{ marginBottom: 10 }}>
        <h2>غرفة الانتظار</h2>
        <button className="btn btn-ghost btn-sm" onClick={onExit}>
          خروج
        </button>
      </div>

      <section className="card card-gold code-box">
        <div className="muted small">رمز الغرفة — شاركه مع أصدقائك</div>
        <div className="code">{state.code}</div>
        <button className="btn btn-sm" onClick={copy}>
          {copied ? '✓ تم النسخ' : '📋 انسخ الرمز'}
        </button>
      </section>

      <section className="card">
        <div className="row-between" style={{ marginBottom: 6 }}>
          <h3>التجّار ({state.order.length}/{RULES.maxPlayers})</h3>
          <span className="muted small">المطلوب {RULES.minPlayers} على الأقل</span>
        </div>
        {state.order.map((id) => {
          const p = state.players[id];
          return (
            <div className="player-row" key={id}>
              <Avatar avatar={p.avatar} />
              <div className="grow">
                <b>{p.nickname}</b> {id === me && <span className="muted small">(أنت)</span>}
                <div className="row wrap" style={{ gap: 4, marginTop: 2 }}>
                  {p.isHost && <Pill tone="gold">👑 المضيف</Pill>}
                  {id === me ? (
                    !p.isHost &&
                    (p.ready ? (
                      <Pill tone="good">جاهز ✓</Pill>
                    ) : (
                      <Pill>غير جاهز</Pill>
                    ))
                  ) : p.ready ? (
                    <Pill tone="good">جاهز ✓</Pill>
                  ) : (
                    <Pill>غير جاهز…</Pill>
                  )}
                </div>
              </div>
              {!p.online && <Pill tone="bad">غير متصل</Pill>}
            </div>
          );
        })}
        {state.order.length < RULES.maxPlayers && (
          <p className="muted small" style={{ marginTop: 8 }}>
            بانتظار انضمام باقي اللاعبين… شارك الرمز <b>{state.code}</b>
          </p>
        )}
      </section>

      {isHost ? (
        <button className="btn btn-primary btn-block" disabled={!canStart} onClick={() => void act('start')}>
          {state.order.length < RULES.minPlayers
            ? 'تحتاج تاجراً ثانياً على الأقل'
            : allOthersReady
              ? '🚀 ابدأ المباراة'
              : 'بانتظار جاهزية الجميع…'}
        </button>
      ) : (
        <button
          className={`btn btn-block ${my.ready ? '' : 'btn-good'}`}
          onClick={() => void act('lobbyReady', { ready: !my.ready })}
        >
          {my.ready ? 'إلغاء الجاهزية' : '✓ أنا جاهز'}
        </button>
      )}

      <p className="muted small" style={{ marginTop: 12, textAlign: 'center' }}>
        المباراة 15 دقيقة: 4 فصول × 5 جولات. ابدأ بعد اكتمال الجاهزية.
      </p>
    </div>
  );
}
