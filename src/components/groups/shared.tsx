import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { en as gEn, sv as gSv } from '../../lib/i18n/groups';
import { api, ApiError } from '../../lib/api';
import { LANGUAGES, type LangCode } from '../../../shared/languages';

export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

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
  const pct = Math.min(100, Math.round((g.members / g.maxMembers) * 100));
  return (
    <li data-lang={g.lang} className="flex flex-col rounded-[28px] bg-white p-5 ring-2 ring-ink">
      <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
        <span className="rounded-full bg-accent px-3 py-1 text-accent-ink">{langName(g.lang, ui)}</span>
        <span>{levelText(g.levelMin, g.levelMax, t('gAllLevels'))}</span>
      </p>
      <h3 className="mt-3 text-2xl font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere]">{g.name}</h3>
      {g.description && <p className="mt-1 line-clamp-2 text-ink-soft [overflow-wrap:anywhere]">{g.description}</p>}
      <div className="mt-4">
        <p className="flex items-baseline justify-between text-sm">
          <span className="font-semibold">{fill(t('gMembersOf'), { n: g.members, max: g.maxMembers })}</span>
          <span className="text-ink-soft">{g.joinPolicy === 'open' ? t('gOpen') : t('gByRequest')}</span>
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-deep" aria-hidden="true"><div className="h-full rounded-full bg-ink" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">{activity}</p>
        {g.state === 'member' ? <span className="chip">{t('gYouAreIn')}</span>
          : g.state === 'requested' ? <span className="chip">{t('gRequested')}</span>
          : full ? <span className="chip">{t('gFull')}</span>
          : <button className="btn-ink" onClick={act} disabled={busy}>{g.joinPolicy === 'open' ? t('join') : t('gRequestBtn')}</button>}
      </div>
      {fail && <p role="alert" className="mt-2 text-sm text-bad">{gerr(fail)}</p>}
    </li>
  );
}

export function EmptyState({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="rounded-[28px] bg-white/70 p-6 ring-1 ring-line">
      <h3 className="text-xl font-extrabold">{title}</h3>
      <p className="mt-1 max-w-[60ch] text-ink-soft">{children}</p>
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function TabBar<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; badge?: number; badgeLabel?: string }[]; label: string }) {
  // Up to three tabs share the row equally and may wrap onto two lines, so none is ever clipped (320 px). Longer tab
  // lists scroll sideways; the selected tab is scrolled into view and the edges fade to show there is more.
  const fit = tabs.length <= 3;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (fit) return;
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value, fit]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((x) => x.value === value);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (j === null) return;
    e.preventDefault();
    onChange(tabs[(j + tabs.length) % tabs.length].value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div ref={ref} role="tablist" aria-label={label} onKeyDown={onKey}
      className={fit ? 'mb-6 grid auto-cols-fr grid-flow-col gap-1' : 'scroll-fade -mx-1 mb-6 flex gap-1 overflow-x-auto px-1 pb-1'}>
      {tabs.map((tb) => (
        <button key={tb.value} role="tab" aria-selected={value === tb.value} tabIndex={value === tb.value ? 0 : -1} onClick={() => onChange(tb.value)}
          className={`relative min-h-11 rounded-full px-3 py-2 text-[15px] font-semibold leading-tight transition-colors sm:px-5 sm:py-2.5 sm:text-base ${fit ? 'text-center' : 'shrink-0'} ${value === tb.value ? 'bg-ink text-white' : 'bg-white/70 ring-1 ring-line hover:bg-paper-deep'}`}>
          {tb.label}
          {!!tb.badge && <span aria-label={tb.badgeLabel} className="ml-2 inline-grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-extrabold text-accent-ink">{tb.badge > 99 ? '99+' : tb.badge}</span>}
        </button>
      ))}
    </div>
  );
}
