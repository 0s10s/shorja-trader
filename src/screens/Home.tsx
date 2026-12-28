import { useState } from 'react';
import { AVATARS, AVATAR_IDS, type AvatarId } from '../engine/config';
import { Avatar } from '../ui';

interface Props {
  nickname: string;
  avatar: AvatarId;
  onProfile: (nickname: string, avatar: AvatarId) => void;
  onCreate: (nickname: string, avatar: AvatarId) => Promise<boolean>;
  onJoin: (code: string, nickname: string, avatar: AvatarId) => Promise<boolean>;
}

export default function Home({ nickname, avatar, onProfile, onCreate, onJoin }: Props) {
  const [nick, setNick] = useState(nickname);
  const [av, setAv] = useState<AvatarId>(avatar);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);

  const nickOk = nick.trim().length >= 1 && nick.trim().length <= 20;

  const pick = (nextAv: AvatarId) => {
    setAv(nextAv);
    onProfile(nick, nextAv);
  };

  const create = async () => {
    if (!nickOk || busy) return;
    onProfile(nick, av);
    setBusy('create');
    try {
      await onCreate(nick, av);
    } finally {
      setBusy(null);
    }
  };

  const join = async () => {
    const clean = code.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(clean) || !nickOk || busy) return;
    onProfile(nick, av);
    setBusy('join');
    try {
      await onJoin(clean, nick, av);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <header className="hero">
        <span className="lantern">🏮</span>
        <h1>تاجر الشورجة</h1>
        <p>سوق الشورجة، بغداد — 2 إلى 5 تجّار، 15 دقيقة، والربح من الذكاء.</p>
      </header>

      <section className="card">
        <div className="field">
          <label htmlFor="nick">اسمك في السوق</label>
          <input
            id="nick"
            className="input"
            value={nick}
            maxLength={20}
            placeholder="مثال: أبو علي"
            onChange={(e) => {
              setNick(e.target.value);
              onProfile(e.target.value, av);
            }}
          />
        </div>
        <div className="field">
          <label>اختر شخصيتك</label>
          <div className="row wrap">
            {AVATAR_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`avatar avatar-pick ${av === id ? 'on' : ''}`}
                title={AVATARS[id].nameAr}
                aria-label={AVATARS[id].nameAr}
                onClick={() => pick(id)}
              >
                {AVATARS[id].emoji}
              </button>
            ))}
          </div>
        </div>
        <button className="btn btn-primary btn-block" disabled={!nickOk || busy !== null} onClick={create}>
          {busy === 'create' ? 'جاري فتح الغرفة…' : '🏪 أنشئ غرفة جديدة'}
        </button>
      </section>

      <section className="card">
        <h3 style={{ marginBottom: 8 }}>أو انضم لغرفة صديق</h3>
        <div className="row">
          <input
            className="input grow"
            value={code}
            maxLength={4}
            placeholder="رمز الغرفة (4 أحرف)"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            style={{ textAlign: 'center', letterSpacing: '0.3em', fontWeight: 800, direction: 'ltr' }}
            onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 4))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void join();
            }}
          />
          <button className="btn btn-good" disabled={!/^[A-Z]{4}$/.test(code) || !nickOk || busy !== null} onClick={join}>
            {busy === 'join' ? '…' : 'انضم'}
          </button>
        </div>
      </section>

      <details className="card">
        <summary style={{ fontWeight: 800, cursor: 'pointer' }}>كيف تلعب؟ (اضغط للتفاصيل)</summary>
        <div className="muted small" style={{ marginTop: 8, lineHeight: 1.9 }}>
          <p>• المباراة 15 دقيقة: 4 فصول (صيف، خريف، شتاء، ربيع)، كل فصل 5 جولات، كل جولة 40 ثانية + تقرير موسم 25 ثانية.</p>
          <p>• تشتري بضاعة بسعر الجملة (تصل بعد جولة + 2% نقل)، تحدّد سعر البيع، والطلب يعتمد على الفصل والطقس والحدث وتسعيرتك مقابل السوق.</p>
          <p>• الأسعار العادلة ترفع سمعتك، الاستغلال ونفاد البضاعة ينزلها. راجع «التقرير» بعد كل جولة.</p>
          <p>• في كل موسم مزاد سرّي، وتقدر تتداول مع التجار، تقترض حتى 500,000، تؤمّن على مخزنك، وتشتري معلومة عن طقس الجولة القادمة.</p>
          <p>• الفائز: أعلى قيمة صافية = الكاش + 50% من البضاعة بسعر الجملة − الدين.</p>
        </div>
      </details>
    </div>
  );
}
