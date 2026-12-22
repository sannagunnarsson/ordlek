import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { I18nContext, type UiLang } from './i18n';

export interface Me {
  id: string; username: string; email: string; displayName: string; avatar: string; avatarColor: string;
  uiLang: UiLang; translationLang: 'en' | 'sv'; timezone: string; activeLang: string | null; profileVisibility: string;
  onboarded: boolean; primaryGroupId: string | null;
  languages: { lang: string; level: string; setBy: string }[];
  notifications: { enabled: boolean; reminderTime: string; matchUpdates: boolean };
}

interface Session {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<Me | null>;
  setMe: (m: Me | null) => void;
}
const Ctx = createContext<Session>({ me: null, loading: true, refresh: async () => null, setMe: () => {} });

const guessUi = (): UiLang => (navigator.language?.toLowerCase().startsWith('sv') ? 'sv' : 'en');

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>('/me');
      setMe(m);
      localStorage.setItem('ordlek:me', JSON.stringify({ uiLang: m.uiLang, activeLang: m.activeLang }));
      return m;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        // offline: keep the cached theme/lang so the shell still renders cached pages
        const cached = JSON.parse(localStorage.getItem('ordlek:me') ?? 'null');
        if (cached) setMe((prev) => prev);
      } else setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const lang = me?.activeLang ?? JSON.parse(localStorage.getItem('ordlek:me') ?? 'null')?.activeLang ?? 'fr'; // logged out: Ordlek's lavender
    document.documentElement.dataset.lang = lang;
    // The browser's own bars take the page colour, so the header has no seam.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--paper').trim());
    document.documentElement.lang = me?.uiLang ?? guessUi();
  }, [me?.activeLang, me?.uiLang]);
  return (
    <Ctx.Provider value={{ me, loading, refresh, setMe }}>
      <I18nContext.Provider value={me?.uiLang ?? (JSON.parse(localStorage.getItem('ordlek:me') ?? 'null')?.uiLang as UiLang) ?? guessUi()}>{children}</I18nContext.Provider>
    </Ctx.Provider>
  );
}

export const useSession = () => useContext(Ctx);

/** Changes the one language the whole app follows (Today, Practice, Words). Only ever called from a visible choice. */
export function useSwitchLanguage() {
  const { me, setMe } = useSession();
  return useCallback(async (lang: string) => {
    if (!me || lang === me.activeLang) return;
    try {
      const m = await api<Me>('/me', { method: 'PATCH', body: { activeLang: lang } });
      setMe(m);
      localStorage.setItem('ordlek:me', JSON.stringify({ uiLang: m.uiLang, activeLang: m.activeLang }));
    } catch { /* stays on the current language; the switcher shows it */ }
  }, [me, setMe]);
}

/** Small data hook: load on mount/deps, expose reload. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}
