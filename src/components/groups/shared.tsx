import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { en as gEn, sv as gSv } from '../../lib/i18n/groups';
import { api, ApiError } from '../../lib/api';
import { LANGUAGES, type LangCode } from '../../../shared/languages';

export { fill } from '../../lib/fill';
import { fill } from '../../lib/fill';

/** Error text for a server code: group-specific message first, then the app-wide one. */
export function useGerr() {
  const { err, lang } = useT();
  return (code: string | null | undefined) => {
    if (!code) return '';
    const d = (lang === 'sv' ? gSv : gEn) as Record<string, string>;
    return d[`ge_${code}`] ?? err(code);
  };
}

export const langName = (lang: string | null | undefined, ui: 'en' | 'sv') => (lang && lang in LANGUAGES ? LANGUAGES[lang as LangCode].names[ui] : '');
export const levelsOf = (lang: string | null | undefined) => (lang && lang in LANGUAGES ? LANGUAGES[lang as LangCode].levels : []);

/** "A1–A2", "N5–N3", a single level, or the "all levels" label. */
export function levelText(min: string | null, max: string | null, allLabel: string) {
  if (!min || !max) return allLabel;
  return min === max ? min : `${min}–${max}`;
}

export function relTime(iso: string | null, ui: 'en' | 'sv', justNow: string) {
  if (!iso) return null;
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return justNow;
  const rtf = new Intl.RelativeTimeFormat(ui === 'sv' ? 'sv-SE' : 'en-GB', { numeric: 'auto' });
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 86400 * 60) return rtf.format(-Math.round(s / 86400), 'day');
  return rtf.format(-Math.round(s / (86400 * 30)), 'month');
}

export interface PublicGroup {
  id: string; name: string; description: string; lang: string; levelMin: string | null; levelMax: string | null;
  members: number; maxMembers: number; joinPolicy: 'open' | 'request'; lastActivityAt: string | null; state: 'member' | 'requested' | 'none';
}

/** Typography-led group card: language accent, name, level, capacity, activity. No images. */
export function GroupCard({ g, onJoined, onRequested }: { g: PublicGroup; onJoined: (id: string) => void; onRequested: () => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const full = g.members >= g.maxMembers;
  // Coarse activity buckets only: no exact times, and never "active now" (last activity is not presence).
  const age = g.lastActivityAt ? (Date.now() - Date.parse(g.lastActivityAt)) / 86_400_000 : null;
  const activity = age == null ? t('gNoActivity') : age < 1 ? t('gActToday') : age < 7 ? t('gActWeek') : age < 30 ? t('gActMonth') : t('gActInactive');
  async function act() {
    setBusy(true);
    setFail(null);
    try {
      if (g.joinPolicy === 'open') {
        await api(`/groups/${g.id}/join`, { body: {} });
        onJoined(g.id);
      } else {
        await api(`/groups/${g.id}/request`, { body: {} });
        onRequested();
      }
    } catch (e) {
      setFail((e as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li data-lang={g.lang} className="surface flex flex-col p-5">
      <h3 className="h2 [overflow-wrap:anywhere]">{g.name}</h3>
      <p className="meta">{langName(g.lang, ui)}, {g.levelMin ? levelText(g.levelMin, g.levelMax, '') : t('gAllLevels').toLowerCase()}</p>
      {g.description && <p className="mt-2 line-clamp-2 [overflow-wrap:anywhere]">{g.description}</p>}
      <div className="mt-auto flex flex-wrap items-end justify-between gap-3 pt-4">
        <p className="meta">{fill(t('gMembersOf'), { n: g.members, max: g.maxMembers })}<br />{activity}</p>
        {g.state === 'member' ? <span className="chip">{t('gYouAreIn')}</span>
          : g.state === 'requested' ? <span className="chip">{t('gRequested')}</span>
          : full ? <span className="chip">{t('gFull')}</span>
          : <button className="btn-ghost max-w-full" onClick={act} disabled={busy} aria-label={`${g.joinPolicy === 'open' ? t('join') : t('gRequestBtn')}: ${g.name}`}>{g.joinPolicy === 'open' ? t('join') : t('gRequestBtn')}</button>}
      </div>
      {fail && <p role="alert" className="mt-2 text-sm text-bad">{gerr(fail)}</p>}
    </li>
  );
}

export function EmptyState({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="surface p-6">
      <h3 className="h2">{title}</h3>
      <p className="mt-1 max-w-[60ch] text-ink-soft">{children}</p>
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Views of one page. All tabs share the row, so none is ever cut off or hidden behind a scroll (checked at 320px). */
export function TabBar<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; badge?: number; badgeLabel?: string }[]; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((x) => x.value === value);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (j === null) return;
    e.preventDefault();
    onChange(tabs[(j + tabs.length) % tabs.length].value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div ref={ref} role="tablist" aria-label={label} onKeyDown={onKey} className="mb-5 flex flex-wrap gap-1 rounded-[1.5rem] bg-paper-deep p-1 sm:max-w-lg">
      {tabs.map((tb) => (
        <button key={tb.value} type="button" role="tab" aria-selected={value === tb.value} tabIndex={value === tb.value ? 0 : -1} onClick={() => onChange(tb.value)}
          className={`relative flex min-h-10 flex-auto items-center justify-center rounded-full px-1.5 text-[0.9rem] font-semibold leading-tight transition-colors min-[360px]:px-2.5 sm:text-base ${value === tb.value ? 'bg-ink text-white' : 'hover:bg-white/70'}`}>
          {tb.label}
          {!!tb.badge && <span aria-label={tb.badgeLabel} className="ml-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-extrabold text-accent-ink">{tb.badge > 99 ? '99+' : tb.badge}</span>}
        </button>
      ))}
    </div>
  );
}
