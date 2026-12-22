import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { useT, POS_LABEL, type Key } from '../lib/i18n';
import { useSession } from '../lib/session';
import { useUnread } from '../lib/notifications';
import { Avatar, Mascot } from './art';
import { flushQueue, queuedCount } from '../lib/api';
import { LANGUAGES, LANG_CODES } from '../../shared/languages';

// Derived from the language registry (shared/languages.ts): a new language appears here without further edits.
export const LANG_NAME: Record<string, { en: string; sv: string; native: string }> = Object.fromEntries(
  LANG_CODES.map((c) => [c, { en: LANGUAGES[c].names.en, sv: LANGUAGES[c].names.sv, native: LANGUAGES[c].nativeName }]),
);
export const LEVELS: Record<string, string[]> = Object.fromEntries(LANG_CODES.map((c) => [c, LANGUAGES[c].levels]));
export const isCjk = (lang?: string | null) => lang === 'zh' || lang === 'ja';

/** Target-language word with reading: furigana/pinyin as ruby. */
export function Headword({ lemma, reading, lang, traditional, className = '' }: { lemma: string; reading?: string | null; lang: string; traditional?: string | null; className?: string }) {
  const showRuby = isCjk(lang) && reading && reading !== lemma;
  return (
    <span lang={lang} className={`${isCjk(lang) ? 'cjk' : ''} ${className}`}>
      {showRuby ? (
        <ruby>
          {lemma}
          <rp>(</rp>
          <rt>{reading}</rt>
          <rp>)</rp>
        </ruby>
      ) : (
        lemma
      )}
      {traditional && traditional !== lemma && <span className="ml-2 align-middle text-[0.35em] opacity-60">{traditional}</span>}
    </span>
  );
}

export function PosLabel({ pos }: { pos: string }) {
  const { lang } = useT();
  return <>{POS_LABEL[pos]?.[lang] ?? pos}</>;
}

export function LevelBadge({ level, source }: { level: string; source: string }) {
  const { t } = useT();
  const k: Key = source === 'official' ? 'levelOfficial' : source === 'dataset' ? 'levelDataset' : 'levelEstimated';
  return (
    <span className="chip" title={t(k)}>
      <span className="font-semibold">{level}</span>
      <span className="opacity-70">{source === 'estimated' ? '≈' : ''}</span>
      <span className="sr-only">{t(k)}</span>
    </span>
  );
}

export function Spinner() {
  const { t } = useT();
  return (
    <div className="grid place-items-center py-16" role="status">
      <Mascot mood="thinking" size={72} className="motion-safe:animate-pulse" />
      <span className="mt-2 text-ink-soft">{t('loading')}</span>
    </div>
  );
}

export function ErrorNote({ code, onRetry }: { code: string; onRetry?: () => void }) {
  const { t, err } = useT();
  return (
    <div role="alert" className="flex items-center gap-3 rounded-2xl bg-white/70 p-4 ring-2 ring-bad/50">
      <Mascot mood="sad" size={48} />
      <p className="flex-1">{err(code)}</p>
      {onRetry && <button className="btn-quiet" onClick={onRetry}>{t('retry')}</button>}
    </div>
  );
}

const NAV: { to: string; key: Key; icon: ReactNode }[] = [
  { to: '/today', key: 'navToday', icon: <path d="M12 3v2M12 19v2M3 12h2M19 12h2M6 6l1.5 1.5M16.5 16.5 18 18M6 18l1.5-1.5M16.5 7.5 18 6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" /> },
  { to: '/practice', key: 'navPractice', icon: <path d="M3 8h13a3 3 0 0 1 3 3v8H6a3 3 0 0 1-3-3zM7 8V5h13v3M8 13h7M8 16h4" /> },
  { to: '/groups', key: 'navGroups', icon: <path d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15.5c.6-.3 1.3-.5 2-.5 3 0 6 2 6 5" /> },
  { to: '/words', key: 'navWords', icon: <path d="M4 5c3-1 5-1 8 1 3-2 5-2 8-1v14c-3-1-5-1-8 1-3-2-5-2-8-1zM12 6v14" /> },
  { to: '/progress', key: 'navStats', icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /> },
];

/** Bell with the number of unread notifications; opens the notification centre. */
function Bell({ className = '' }: { className?: string }) {
  const { t } = useT();
  const { unread } = useUnread();
  return (
    <NavLink to="/notifications" aria-label={unread ? `${t('ntOpen')}, ${t('ntUnread').replace('{n}', String(unread))}` : t('ntOpen')}
      className={({ isActive }) => `relative grid size-11 shrink-0 place-items-center rounded-full transition-colors ${isActive ? 'bg-accent text-accent-ink' : className}`}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15zM10 21h4M12 3v2" /></svg>
      {unread > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1 text-xs font-bold leading-none text-white ring-2 ring-paper lg:ring-ink">{unread > 99 ? '99+' : unread}</span>}
    </NavLink>
  );
}

/**
 * App frame. `immersive` is the practice-session layout: no primary navigation (the session brings its own exit button),
 * no bottom padding reserved for the floating bar, and the bottom safe area respected instead.
 */
export function Shell({ children, aside, immersive = false }: { children: ReactNode; aside?: ReactNode; immersive?: boolean }) {
  const { t } = useT();
  const { me } = useSession();
  const [online, setOnline] = useState(navigator.onLine);
  const [synced, setSynced] = useState(0);
  useEffect(() => {
    const on = async () => {
      setOnline(true);
      if (queuedCount()) setSynced(await flushQueue());
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => (window.removeEventListener('online', on), window.removeEventListener('offline', off));
  }, []);
  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `flex min-w-10 flex-col lg:flex-row items-center gap-1 lg:gap-3 rounded-full px-1.5 min-[360px]:px-3 py-2 lg:px-4 lg:py-3 text-[11px] min-[360px]:text-xs lg:text-base font-semibold transition-colors ${isActive ? 'bg-accent text-accent-ink' : 'text-white/80 hover:text-white'}`;
  return (
    <div className={`mx-auto flex min-h-dvh max-w-[1240px] gap-8 px-[max(1rem,env(safe-area-inset-left))] pt-[max(1.25rem,env(safe-area-inset-top))] lg:px-8 ${immersive ? 'pb-0' : 'pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-10'}`}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn-ink">Skip to content</a>
      {!immersive && <nav aria-label="Main" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 lg:sticky lg:inset-auto lg:top-5 lg:h-[calc(100dvh-40px)] lg:w-56 lg:shrink-0">
        <div className="flex items-center justify-around rounded-full bg-ink p-1.5 shadow-[0_8px_0_0_rgba(29,29,27,.15)] lg:h-full lg:flex-col lg:items-stretch lg:justify-start lg:gap-1 lg:rounded-[32px] lg:p-3">
          <div className="mb-6 hidden items-center justify-between pl-4 pr-1 pt-1 lg:flex">
            <NavLink to="/today" className="text-2xl font-extrabold tracking-tight text-white">{t('appName')}</NavLink>
            <Bell className="text-white/80 hover:text-white" />
          </div>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={linkCls}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{n.icon}</svg>
              {t(n.key)}
            </NavLink>
          ))}
          <NavLink to="/me" className={(s) => `${linkCls(s)} lg:mt-auto`}>
            <Avatar avatar={me?.avatar} color={me?.avatarColor} size={24} title="" />
            {t('navMe')}
          </NavLink>
        </div>
      </nav>}
      <main id="main" className="min-w-0 flex-1">
        {!immersive && (
          <div className="-mt-2 mb-2 flex items-center justify-between lg:hidden">
            <NavLink to="/today" className="text-xl font-extrabold tracking-tight">{t('appName')}</NavLink>
            <Bell className="hover:bg-paper-deep" />
          </div>
        )}
        {!online && <p role="status" className="mb-4 rounded-2xl bg-ink px-4 py-3 text-sm text-white">{t('offline')}</p>}
        {synced > 0 && <p role="status" className="mb-4 rounded-2xl bg-accent px-4 py-3 text-sm">{t('synced')}: {synced}</p>}
        <div className="flex gap-8">
          <div className="mx-auto w-full min-w-0 max-w-[680px]">{children}</div>
          {aside && <aside className="hidden w-[320px] shrink-0 xl:block">{aside}</aside>}
        </div>
      </main>
    </div>
  );
}

export function PageTitle({ children, sub, art }: { children: ReactNode; sub?: ReactNode; art?: ReactNode }) {
  return (
    <header className="mb-6 flex items-end justify-between gap-4">
      {/* min-w-0 lets the text column shrink; long names (no spaces, e.g. langt_anvandarnamn) wrap anywhere instead of widening the page */}
      <div className="min-w-0 flex-1">
        <h1 className="text-[clamp(2rem,8.5vw,2.75rem)] font-extrabold leading-[0.95] tracking-[-0.03em] [font-stretch:90%] [overflow-wrap:anywhere]">{children}</h1>
        {sub && <p className="mt-2 text-ink-soft [overflow-wrap:anywhere]">{sub}</p>}
      </div>
      {art && <div className="shrink-0">{art}</div>}
    </header>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-full bg-white/60 p-1 ring-1 ring-line">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${value === o.value ? 'bg-ink text-white' : 'hover:bg-paper-deep'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function timeAgo(iso: string, lang: 'en' | 'sv') {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(lang === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }).format(d);
}

/** Usernames like "langt_anvandarnamn" have no spaces: offer line breaks after "_" and "." so they wrap at natural points. */
export function BreakableName({ name }: { name: string }) {
  const parts = name.split(/(?<=[_.])/);
  return <>{parts.map((p, i) => <Fragment key={i}>{p}{i < parts.length - 1 && <wbr />}</Fragment>)}</>;
}
