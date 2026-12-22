import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { api } from './api';
import { useSession } from './session';
import { checkDevice } from './push';

interface Unread { unread: number; setUnread: (n: number) => void; refresh: () => Promise<void>; /** changes when a push arrived while the app is open */ tick: number }
const Ctx = createContext<Unread>({ unread: 0, setUnread: () => {}, refresh: async () => {}, tick: 0 });
export const useUnread = () => useContext(Ctx);

const MIN_GAP_MS = 60_000;

/**
 * The bell's counter. No polling: it is read when the app opens, and again at most once a minute when the user moves to
 * another page or returns to the tab. A push that arrives while the app is open updates it at once.
 */
export function UnreadProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [tick, setTick] = useState(0);
  const last = useRef(0);
  const id = me?.id;

  const refresh = useCallback(async () => {
    if (!id) return;
    last.current = Date.now();
    try { setUnread((await api<{ unread: number }>('/notifications/unread')).unread); } catch { /* keep the last number */ }
  }, [id]);
  const refreshIfOld = useCallback(() => { if (document.visibilityState === 'visible' && Date.now() - last.current > MIN_GAP_MS) void refresh(); }, [refresh]);

  useEffect(() => { if (id) void refresh(); else { setUnread(0); last.current = 0; } }, [id, refresh]);
  useEffect(() => { if (id) void checkDevice(); }, [id]);
  useEffect(() => { if (last.current) refreshIfOld(); }, [pathname, refreshIfOld]);
  useEffect(() => {
    const onPush = (e: MessageEvent) => { if (e.data?.type === 'notification') { void refresh(); setTick((n) => n + 1); } };
    document.addEventListener('visibilitychange', refreshIfOld);
    navigator.serviceWorker?.addEventListener('message', onPush);
    return () => { document.removeEventListener('visibilitychange', refreshIfOld); navigator.serviceWorker?.removeEventListener('message', onPush); };
  }, [refresh, refreshIfOld]);

  return <Ctx.Provider value={{ unread, setUnread, refresh, tick }}>{children}</Ctx.Provider>;
}
