import { useEffect, useState, type ReactNode } from 'react';
import { AVATARS, GOODS, SEASONS, SEASON_IDS, type AvatarId, type GoodId, type SeasonId } from './engine/config';

export function money(n: number, sign = false): string {
  const s = n < 0 ? '−' : sign && n > 0 ? '+' : '';
  return `${s}${Math.abs(Math.round(n)).toLocaleString('en-US')} د.ع`;
}

export function num(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function seasonOf(roundIndex: number): SeasonId {
  return SEASON_IDS[Math.max(0, Math.min(3, Math.floor(roundIndex / 5)))];
}

export function av(avatar: string): string {
  return AVATARS[avatar as AvatarId]?.emoji ?? '🧔';
}

export function avName(avatar: string): string {
  return AVATARS[avatar as AvatarId]?.nameAr ?? 'تاجر';
}

export function goodLabel(good: GoodId): string {
  return `${GOODS[good].emoji} ${GOODS[good].nameAr}`;
}

/** Seconds left until a server timestamp (epoch ms), corrected by the clock skew. */
export function useCountdown(deadline: number | null | undefined, skew: number): number {
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    setNow(Date.now() + skew);
    const t = window.setInterval(() => setNow(Date.now() + skew), 250);
    return () => window.clearInterval(t);
  }, [skew, deadline]);
  if (!deadline) return 0;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function Avatar({ avatar, size = 'md' }: { avatar: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`avatar avatar-${size}`} title={avName(avatar)} aria-hidden>
      {av(avatar)}
    </span>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="إغلاق">
            ✕
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="center-col">
      <div className="spinner" />
      {label && <p className="muted">{label}</p>}
    </div>
  );
}

export function Toast({ text, onDone }: { text: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!text) return;
    const t = window.setTimeout(onDone, 3500);
    return () => window.clearTimeout(t);
  }, [text, onDone]);
  if (!text) return null;
  return (
    <div className="toast" role="alert">
      {text}
    </div>
  );
}

export function seasonName(season: SeasonId): string {
  return `${SEASONS[season].emoji} ${SEASONS[season].nameAr}`;
}

/** Small pill for a player's status. */
export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'bad' | 'info' | 'gold' }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}
