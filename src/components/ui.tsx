import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useT, POS_LABEL, type Key } from '../lib/i18n';
import { useSession, useSwitchLanguage } from '../lib/session';
import { fill } from '../lib/fill';
import { Icon, type IconName } from './kit';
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
    <div role="alert" className="surface flex items-center gap-3 p-4">
      <Mascot mood="sad" size={48} />
      <p className="flex-1">{err(code)}</p>
      {onRetry && <button className="btn-quiet" onClick={onRetry}>{t('retry')}</button>}
    </div>
  );
}

const NAV: { to: string; key: Key; icon: IconName; wide?: boolean }[] = [
  { to: '/today', key: 'navToday', icon: 'sun' },
  { to: '/practice', key: 'navPractice', icon: 'cards' },
  { to: '/groups', key: 'navGroups', icon: 'people' },
  { to: '/words', key: 'navWords', icon: 'book' },
  // Phones reach Progress from Profile and from the week on Today; the sidebar has room for it.
  { to: '/progress', key: 'navStats', icon: 'bars', wide: true },
];

/** Bell with the number of unread notifications; opens the notification centre. */
function Bell() {
  const { t } = useT();
  const { unread } = useUnread();
  return (
    <NavLink to="/notifications" aria-label={unread ? `${t('ntOpen')}, ${t('ntUnread').replace('{n}', String(unread))}` : t('ntOpen')}
      className={({ isActive }) => `btn-icon relative ${isActive ? 'bg-accent text-accent-ink' : ''}`}>
      <Icon name="bell" size={24} />
      {unread > 0 && <span aria-hidden="true" className="absolute right-0 top-0 grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1 text-xs font-bold leading-none text-white ring-2 ring-paper">{unread > 99 ? '99+' : unread}</span>}
    </NavLink>
  );
}

/** Short enough for a phone's header; the full names stay everywhere else. */
const SHORT: Record<string, { en: string; sv: string }> = { zh: { en: 'Mandarin', sv: 'Mandarin' } };
const GLYPH: Record<string, string> = { zh: '中', ja: 'あ' };

/**
 * The one place to see and change the learning language. It sits in the header of every page that depends on it, looks the
 * same everywhere, and always changes the same thing: the active language of the whole app.
 */
export function LangSwitch() {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const change = useSwitchLanguage();
  const nav = useNavigate();
  const [said, setSaid] = useState('');
  if (!me?.activeLang) return null;
  const cur = me.activeLang;
  const name = (l: string) => LANG_NAME[l]?.[ui] ?? l;
  return (
    <div className="relative min-w-0">
      <label className="pick max-w-full gap-1.5 !px-1.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2">
        <span aria-hidden="true" data-lang={cur} className={`grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-extrabold uppercase text-accent-ink ${GLYPH[cur] ? 'cjk' : ''}`}>{GLYPH[cur] ?? cur}</span>
        <span aria-hidden="true" className="truncate">{SHORT[cur]?.[ui] ?? name(cur)}</span>
        <Icon name="down" size={14} className="mr-1.5" weight={2.6} />
        <select aria-label={t('lsLabel')} value={cur} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
          onChange={(e) => { const l = e.target.value; if (l === '+') { e.target.value = cur; nav('/me/languages'); } else { void change(l); setSaid(fill(t('lsNow'), { lang: name(l) })); } }}>
          {me.languages.map((l) => <option key={l.lang} value={l.lang}>{name(l.lang)} · {l.level}</option>)}
          <option value="+">{t('lsManage')}</option>
        </select>
      </label>
      <span role="status" className="sr-only">{said}</span>
    </div>
  );
}

/**
 * App frame: a tab bar at the bottom on phones, a sidebar from `lg`. The header row holds the page title (or a way back),
 * the language switcher on pages that follow the language, and the bell.
 * `immersive` is a lesson or practice session: no navigation at all; the session brings its own way out.
 */
export function Shell({ children, title, back, lang = false, end, width = 'text', immersive = false }: {
  children: ReactNode; title?: ReactNode; back?: { to: string; label: string }; lang?: boolean; end?: ReactNode; width?: 'text' | 'wide'; immersive?: boolean;
}) {
  const { t } = useT();
  const { me } = useSession();
  const { pathname } = useLocation();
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
  const status = (
    <>
      {!online && <p role="status" className="mb-4 rounded-2xl bg-ink px-4 py-3 text-sm text-white">{t('offline')}</p>}
      {synced > 0 && <p role="status" className="mb-4 rounded-2xl bg-accent px-4 py-3 text-sm text-accent-ink">{t('synced')}: {synced}</p>}
    </>
  );
  if (immersive) return <main id="main" className="mx-auto min-h-dvh w-full max-w-[680px] px-[max(1rem,env(safe-area-inset-left))] pt-[env(safe-area-inset-top)]">{status}{children}</main>;

  const tab = (active: boolean) => `group/tab flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl pb-1.5 pt-1.5 text-[min(0.75rem,3.5vw)] font-semibold lg:min-h-12 lg:flex-none lg:flex-row lg:gap-3 lg:rounded-full lg:px-3 lg:py-2 lg:text-base ${active ? 'text-ink lg:bg-accent lg:text-accent-ink' : 'text-ink-soft hover:text-ink lg:hover:bg-ink/5'}`;
  const bubble = (active: boolean) => `grid h-8 w-full max-w-14 place-items-center rounded-full transition-colors lg:h-auto lg:w-auto lg:bg-transparent ${active ? 'bg-accent text-accent-ink' : ''}`;
  const inProfile = pathname.startsWith('/me') || pathname === `/u/${me?.username}`;
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1280px] px-[max(1rem,env(safe-area-inset-left))] pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6 lg:gap-10 lg:px-8 lg:pb-12 lg:pt-6">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn-ink">{t('skip')}</a>
      <nav aria-label={t('mainNav')} className="tabbar fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:sticky lg:inset-auto lg:top-6 lg:h-[calc(100dvh-3rem)] lg:w-48 lg:shrink-0 lg:border-0 lg:bg-transparent lg:pb-0">
        <div className="mx-auto flex max-w-[34rem] px-1 pt-1 lg:h-full lg:flex-col lg:gap-1 lg:p-0">
          <div className="mb-5 hidden items-center justify-between pl-3 lg:flex">
            <NavLink to="/today" className="text-2xl font-extrabold tracking-tight">{t('appName')}</NavLink>
            <Bell />
          </div>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => `${tab(isActive)} ${n.wide ? 'max-lg:hidden' : ''}`}>
              {({ isActive }) => <><span className={bubble(isActive)}><Icon name={n.icon} /></span>{t(n.key)}</>}
            </NavLink>
          ))}
          <NavLink to="/me" className={`${tab(inProfile)} lg:mt-auto`} aria-current={inProfile ? 'page' : undefined}>
            <span className={`${bubble(inProfile)} ${pathname === '/progress' ? 'max-lg:bg-accent' : ''}`}><Avatar avatar={me?.avatar} color={me?.avatarColor} size={26} title="" /></span>
            {t('navProfile')}
          </NavLink>
        </div>
      </nav>
      <main id="main" tabIndex={-1} className={`min-w-0 flex-1 ${width === 'text' ? 'max-w-[720px]' : ''}`}>
        <header className="mb-3 flex min-h-12 flex-wrap items-center gap-1 lg:mb-6">
          {back && <Link to={back.to} className="btn-icon -ml-2.5" aria-label={back.label}><Icon name="back" /></Link>}
          <div className="min-w-[min(5.5rem,50%)] flex-1">{title && (typeof title === 'string' ? <h1 className="h1">{title}</h1> : title)}</div>
          {end}
          {lang && <LangSwitch />}
          <span className="-mr-2 lg:hidden"><Bell /></span>
        </header>
        {status}
        {children}
      </main>
    </div>
  );
}

/** One of a few: radio semantics with arrow keys, equal widths, never wider than its container. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    onChange(options[(i + d + options.length) % options.length].value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div ref={ref} role="radiogroup" aria-label={label} onKeyDown={onKey} className="flex max-w-full flex-wrap gap-1 rounded-[1.5rem] bg-paper-deep p-1 sm:inline-flex">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} onClick={() => onChange(o.value)}
          className={`min-h-10 flex-auto rounded-full px-4 py-2 text-sm font-semibold leading-tight transition-colors ${value === o.value ? 'bg-ink text-white' : 'hover:bg-white/70'}`}>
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
