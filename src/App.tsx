import { useCallback, useEffect, useRef, useState } from 'react';
import type { AvatarId } from './engine/config';
import {
  ApiError,
  createMatch,
  currentUserId,
  fetchState,
  hasSupabase,
  joinMatch,
  sendAction,
  setOnline,
  subscribeSnapshot,
  type Snapshot,
} from './lib/api';
import Game from './screens/Game';
import Home from './screens/Home';
import Lobby from './screens/Lobby';
import { Spinner, Toast } from './ui';

const K_MATCH = 'shorja.matchId';
const K_NICK = 'shorja.nickname';
const K_AVATAR = 'shorja.avatar';

export default function App() {
  const [boot, setBoot] = useState(true);
  const [me, setMe] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(() => localStorage.getItem(K_MATCH));
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [skew, setSkew] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [nickname, setNickname] = useState(() => localStorage.getItem(K_NICK) ?? '');
  const [avatar, setAvatar] = useState<AvatarId>(() => (localStorage.getItem(K_AVATAR) as AvatarId) || 'merchant');
  const matchRef = useRef<string | null>(matchId);
  matchRef.current = matchId;

  const apply = useCallback((s: Snapshot) => {
    setSnap(s);
    setSkew(s.serverNow - Date.now());
  }, []);

  const leaveLocal = useCallback(() => {
    localStorage.removeItem(K_MATCH);
    setMatchId(null);
    setSnap(null);
  }, []);

  // Boot: session + restore a running match.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!hasSupabase) throw new ApiError('CONFIG', 'إعدادات الخادم (Supabase) غير موجودة في نسخة البناء.');
        const uid = await currentUserId();
        if (cancelled) return;
        setMe(uid);
        const saved = localStorage.getItem(K_MATCH);
        if (saved) {
          try {
            const s = await fetchState(saved);
            if (!cancelled) apply(s);
          } catch {
            if (!cancelled) {
              localStorage.removeItem(K_MATCH);
              setMatchId(null);
            }
          }
        }
      } catch (e) {
        if (!cancelled) setToast(e instanceof Error ? e.message : 'تعذّر الاتصال بالخادم.');
      } finally {
        if (!cancelled) setBoot(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apply]);

  // In-match loop: realtime push + 1.5 s polling fallback (also drives the server clock).
  useEffect(() => {
    if (!matchId || !me) return;
    let stopped = false;
    let inFlight = false;

    const unsub = subscribeSnapshot(matchId, me, (s) => {
      if (!stopped) apply(s);
    });

    const poll = async () => {
      if (inFlight || stopped) return;
      inFlight = true;
      try {
        const s = await fetchState(matchId);
        if (!stopped) apply(s);
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && ['MATCH_NOT_FOUND', 'NOT_IN_MATCH', 'UNAUTHENTICATED'].includes(e.code)) {
          leaveLocal();
        }
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 1500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void poll();
      else void setOnline(matchId, false).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [matchId, me, apply, leaveLocal]);

  const act = useCallback(
    async (type: string, payload: Record<string, unknown> = {}): Promise<boolean> => {
      const id = matchRef.current;
      if (!id) return false;
      try {
        const s = await sendAction(id, type, payload);
        apply(s);
        return true;
      } catch (e) {
        setToast(e instanceof Error ? e.message : 'صار خطأ، حاول مرة أخرى.');
        return false;
      }
    },
    [apply],
  );

  const saveProfile = useCallback((nick: string, av: AvatarId) => {
    setNickname(nick);
    setAvatar(av);
    localStorage.setItem(K_NICK, nick);
    localStorage.setItem(K_AVATAR, av);
  }, []);

  const handleCreate = useCallback(
    async (nick: string, av: AvatarId): Promise<boolean> => {
      try {
        const res = await createMatch(nick.trim(), av);
        localStorage.setItem(K_MATCH, res.matchId);
        setMatchId(res.matchId);
        const s = await fetchState(res.matchId);
        apply(s);
        return true;
      } catch (e) {
        setToast(e instanceof Error ? e.message : 'تعذّر إنشاء الغرفة.');
        return false;
      }
    },
    [apply],
  );

  const handleJoin = useCallback(
    async (code: string, nick: string, av: AvatarId): Promise<boolean> => {
      try {
        const res = await joinMatch(code, nick.trim(), av);
        localStorage.setItem(K_MATCH, res.matchId);
        apply({ state: res.state, serverNow: res.serverNow });
        setMatchId(res.matchId);
        return true;
      } catch (e) {
        setToast(e instanceof Error ? e.message : 'تعذّر الانضمام للغرفة.');
        return false;
      }
    },
    [apply],
  );

  let screen;
  if (boot) {
    screen = <Spinner label="جاري تجهيز السوق…" />;
  } else if (matchId && !snap) {
    screen = <Spinner label="جاري الدخول للمباراة…" />;
  } else if (!matchId || !snap || !me) {
    screen = <Home nickname={nickname} avatar={avatar} onProfile={saveProfile} onCreate={handleCreate} onJoin={handleJoin} />;
  } else if (snap.state.phase === 'lobby') {
    screen = <Lobby state={snap.state} me={me} act={act} onExit={leaveLocal} />;
  } else {
    screen = <Game state={snap.state} me={me} skew={skew} act={act} onExit={leaveLocal} />;
  }

  return (
    <div className="app">
      {screen}
      <Toast text={toast} onDone={() => setToast(null)} />
    </div>
  );
}
