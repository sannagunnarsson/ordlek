import { useT } from '../lib/i18n';
import { ActivityCalendar } from './Calendar';
import { LANG_NAME } from './ui';

export interface Stats {
  xp: number; todayXp: number; level: number; into: number; span: number; streak: { current: number; longest: number }; today: string;
  calendar: { from: string; started: string; completed: string[]; active: string[] };
  wordsStudied: number; wordsKnown: number; wordAccuracy: number | null; translationAccuracy: number | null;
  wordAnswers?: { ok: number; n: number }; translationAnswers?: { ok: number; n: number };
  matchesPlayed: number; totalPoints: number; weeklyWins: number;
  wordsPerLang?: Record<string, number>;
  weeklyWords?: { start: string; words: number }[];
  recentMatches?: { day: string; lang: string; group: string; opponent: string; role: 'translator' | 'author'; result: 'won' | 'lost' | 'pending' }[];
}

const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** Everything here is computed from stored rows; nothing is estimated or invented. */
export function StatsBlock({ s }: { s: Stats }) {
  const { t, n, lang: ui } = useT();
  const locale = ui === 'sv' ? 'sv-SE' : 'en-GB';
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const left = Math.max(0, s.span - s.into);
  const weekly = s.weeklyWords ?? [];
  const maxWeek = Math.max(1, ...weekly.map((w) => w.words));
  const perLang = Object.entries(s.wordsPerLang ?? {}).sort((a, b) => b[1] - a[1]);
  const milestones: [string, boolean][] = [
    [t('msWords10'), s.wordsStudied >= 10], [t('msWords50'), s.wordsStudied >= 50], [t('msWords100'), s.wordsStudied >= 100],
    [t('msStreak7'), s.streak.longest >= 7], [t('msStreak30'), s.streak.longest >= 30],
    [t('msFirstDuel'), s.matchesPlayed >= 1], [t('msWeekWin'), s.weeklyWins >= 1],
  ];
  return (
    <div className="space-y-10">
      <div className="grid gap-4 sm:grid-cols-[1.2fr_1fr]">
        <div className="rounded-[28px] bg-ink p-6 text-white">
          <p className="text-white/70">{t('streakCurrent')}</p>
          <p className="text-[5.5rem] font-extrabold leading-none tracking-tight text-accent">{s.streak.current}</p>
          <p className="mt-1 text-white/70">{n(s.streak.current, 'day')} · {t('longest')} {s.streak.longest}</p>
        </div>
        <div className="rounded-[28px] bg-white p-6 ring-1 ring-line">
          <p className="text-ink-soft">{t('level')}</p>
          <p className="text-6xl font-extrabold tracking-tight">{s.level}</p>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-paper-deep" role="progressbar" aria-valuemin={0} aria-valuemax={s.span} aria-valuenow={s.into} aria-label={`${t('level')} ${s.level + 1}`}>
            <div className="h-full rounded-full bg-ink" style={{ width: `${Math.round((s.into / Math.max(1, s.span)) * 100)}%` }} />
          </div>
          <p className="mt-2 text-sm font-semibold">{fill(t('xpToNext'), { n: left, l: s.level + 1 })}</p>
          <p className="text-sm text-ink-soft">{t('xpTotalLabel')}: {s.xp.toLocaleString(locale)}</p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
        {([
          [s.wordsStudied, t('wordsStudied')], [s.wordsKnown, t('wordsKnown')], [pct(s.wordAccuracy), t('accuracyWords'), s.wordAnswers],
          [s.matchesPlayed, t('matchesPlayed')], [pct(s.translationAccuracy), t('accuracyTranslations'), s.translationAnswers], [s.weeklyWins, t('weeklyWins')],
        ] as [string | number, string, { ok: number; n: number }?][]).map(([v, l, c]) => (
          <div key={String(l)} className="border-t-2 border-ink pt-2">
            <dt className="text-sm text-ink-soft first-letter:uppercase">{l}</dt>
            <dd className="text-3xl font-extrabold tabular-nums">{v}</dd>
            {c && c.n > 0 && <dd className="text-xs text-ink-soft tabular-nums">{fill(t('statOfN'), { ok: c.ok, n: c.n })}</dd>}
          </div>
        ))}
      </dl>

      {weekly.length > 0 && (
        <section aria-labelledby="st-weekly">
          <h2 id="st-weekly" className="mb-3 text-xl font-bold">{t('wordsPerWeek')}</h2>
          <ol className="flex h-36 items-end gap-2">
            {weekly.map((w, i) => (
              <li key={w.start} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <span className="text-sm font-bold tabular-nums">{w.words}</span>
                <span className={`w-full rounded-t-lg ${i === weekly.length - 1 ? 'bg-accent ring-2 ring-ink' : 'bg-ink'}`} style={{ height: `${Math.max(4, (w.words / maxWeek) * 100)}%` }} aria-hidden="true" />
                <span className="truncate text-xs text-ink-soft" aria-hidden="true">{day(w.start)}</span>
                <span className="sr-only">{fill(t('weekOf'), { d: day(w.start) })}: {n(w.words, 'word')}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {perLang.length > 0 && (
        <section aria-labelledby="st-lang">
          <h2 id="st-lang" className="mb-3 text-xl font-bold">{t('wordsByLanguage')}</h2>
          <ul className="space-y-2">
            {perLang.map(([l, c]) => (
              <li key={l} data-lang={l} className="flex items-center gap-3">
                <span className="w-24 shrink-0 font-semibold">{LANG_NAME[l]?.[ui] ?? l}</span>
                <span className="h-4 min-w-0 flex-1 overflow-hidden rounded-full bg-paper-deep" aria-hidden="true">
                  <span className="block h-full rounded-full bg-accent ring-1 ring-ink" style={{ width: `${(c / Math.max(1, perLang[0][1])) * 100}%` }} />
                </span>
                <span className="w-20 shrink-0 text-right text-sm tabular-nums">{n(c, 'word')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="st-cal">
        <h2 id="st-cal" className="mb-3 text-xl font-bold">{t('calendar')}</h2>
        <ActivityCalendar from={s.calendar.from} today={s.today} started={s.calendar.started} completed={s.calendar.completed} active={s.calendar.active} />
      </section>

      {s.recentMatches && (
        <section aria-labelledby="st-duels">
          <h2 id="st-duels" className="mb-3 text-xl font-bold">{t('recentDuels')}</h2>
          {s.recentMatches.length === 0 ? (
            <p className="text-ink-soft">{t('noDuelsYet')}</p>
          ) : (
            <ul className="divide-y divide-line rounded-[24px] bg-white px-4 ring-1 ring-line">
              {s.recentMatches.map((m, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <span className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${m.result === 'won' ? 'bg-ink text-accent' : m.result === 'lost' ? 'bg-paper-deep' : 'ring-1 ring-line'}`}>
                    {m.result === 'won' ? t('duelWon') : m.result === 'lost' ? t('duelLost') : t('duelPendingShort')}
                  </span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fill(m.role === 'translator' ? t('youTranslated') : t('theyTranslated'), { name: m.opponent })}</span>
                  <span className="text-sm text-ink-soft">{m.group} · {day(m.day)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="st-ms">
        <h2 id="st-ms" className="mb-3 text-xl font-bold">{t('milestones')}</h2>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {milestones.map(([label, ok]) => (
            <li key={label} className={`flex items-center gap-2 rounded-2xl p-3 ${ok ? 'bg-ink text-white' : 'bg-white/60 text-ink-soft ring-1 ring-line'}`}>
              <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${ok ? 'bg-accent text-accent-ink' : 'ring-1 ring-current'}`}>{ok ? '✓' : ''}</span>
              <span className="min-w-0 font-semibold">{label}</span>
              <span className="sr-only">({ok ? t('achieved') : t('notYet')})</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
