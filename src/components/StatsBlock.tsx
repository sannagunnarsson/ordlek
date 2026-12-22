import { useT } from '../lib/i18n';
import { fill } from '../lib/fill';
import { ActivityCalendar } from './Calendar';
import { Icon, Meter } from './kit';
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

/** Fewer answers than this say more about chance than about the learner, so they are shown as they are, not as a share. */
export const ENOUGH = 10;

/** "80%", or "3 of 4 so far" while there are too few answers for a percentage to mean anything. */
export function Accuracy({ ok, n, label }: { ok: number; n: number; label: string }) {
  const { t } = useT();
  const enough = n >= ENOUGH;
  return (
    <div>
      <dt className="meta">{label}</dt>
      <dd className="text-2xl font-extrabold tabular-nums">{n === 0 ? '–' : enough ? `${Math.round((ok / n) * 100)}%` : fill(t('pgFew'), { ok, n })}</dd>
      <dd className="meta">{enough ? fill(t('statOfN'), { ok, n }) : t('pgFewHelp')}</dd>
    </div>
  );
}
export const Fact = ({ label, value, sub }: { label: string; value: string | number; sub?: string | false }) => (
  <div><dt className="meta">{label}</dt><dd className="text-2xl font-extrabold tabular-nums">{value}</dd>{sub && <dd className="meta">{sub}</dd>}</div>
);

/** Streak, level, words, activity and milestones. Everything is computed from stored rows; nothing is estimated. */
export function Overview({ s }: { s: Stats }) {
  const { t, n, noun, lang: ui } = useT();
  const locale = ui === 'sv' ? 'sv-SE' : 'en-GB';
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekly = (s.weeklyWords ?? []).slice(-8);
  const maxWeek = Math.max(1, ...weekly.map((w) => w.words));
  const perLang = Object.entries(s.wordsPerLang ?? {}).sort((a, b) => b[1] - a[1]);
  const milestones: [string, boolean][] = [
    [t('msWords10'), s.wordsStudied >= 10], [t('msWords50'), s.wordsStudied >= 50], [t('msWords100'), s.wordsStudied >= 100],
    [t('msStreak7'), s.streak.longest >= 7], [t('msStreak30'), s.streak.longest >= 30],
    [t('msFirstDuel'), s.matchesPlayed >= 1], [t('msWeekWin'), s.weeklyWins >= 1],
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[repeat(2,minmax(0,1fr))] xl:items-start">
      <div className="space-y-4">
        <section className="surface grid grid-cols-[repeat(2,minmax(0,1fr))] divide-x divide-line py-5">
          <div className="px-5">
            <p className="text-5xl font-extrabold leading-none tracking-tight">{s.streak.current}</p>
            <p className="mt-1 font-semibold">{ui === 'sv' ? `${noun(s.streak.current, 'day')} i rad` : 'day streak'}</p>
            <p className="meta">{s.streak.current === 0 && s.streak.longest > 0 ? t('pgStreak0Help') : fill(t('pgLongest'), { n: n(s.streak.longest, 'day') })}</p>
          </div>
          <div className="px-5">
            <p className="text-5xl font-extrabold leading-none tracking-tight">{s.level}</p>
            <p className="mt-1 font-semibold">{t('level')}</p>
            <Meter value={s.into} max={s.span} label={`${t('level')} ${s.level + 1}`} className="mt-2" />
            <p className="meta mt-1">{fill(t('xpToNext'), { n: Math.max(0, s.span - s.into).toLocaleString(locale), l: s.level + 1 })}</p>
          </div>
        </section>

        <section aria-labelledby="st-words" className="surface p-5">
          <h2 id="st-words" className="sr-only">{t('pgLearned')}</h2>
          <dl className="grid grid-cols-2 gap-4">
            <Fact label={t('pgLearned')} value={s.wordsStudied} sub={s.wordsKnown > 0 && fill(t('pgKnown'), { n: s.wordsKnown })} />
            <Accuracy label={t('pgRight')} ok={s.wordAnswers?.ok ?? 0} n={s.wordAnswers?.n ?? 0} />
          </dl>
          {s.wordsStudied > 0 && weekly.length > 0 && (
            <figure className="mt-6">
              <figcaption className="font-semibold">{t('wordsPerWeek')}</figcaption>
              <ol className="mt-2 flex h-28 items-end gap-2">
                {weekly.map((w, i) => (
                  <li key={w.start} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                    {w.words > 0 && <span className="text-sm tabular-nums" aria-hidden="true">{w.words}</span>}
                    <span className={`w-full rounded-t-md ${i === weekly.length - 1 ? 'bg-ink' : 'bg-accent'}`} style={{ height: `${w.words ? Math.max(6, (w.words / maxWeek) * 74) : 2}%` }} aria-hidden="true" />
                    <span className="flex h-4 w-0 justify-center whitespace-nowrap text-xs text-ink-soft" aria-hidden="true">{(weekly.length - 1 - i) % 2 === 0 ? day(w.start) : ''}</span>
                    <span className="sr-only">{fill(t('weekOf'), { d: day(w.start) })}: {n(w.words, 'word')}</span>
                  </li>
                ))}
              </ol>
            </figure>
          )}
          {perLang.length > 1 && (
            <ul className="mt-5 space-y-2" aria-label={t('wordsByLanguage')}>
              {perLang.map(([l, c]) => (
                <li key={l} data-lang={l} className="flex items-center gap-3">
                  <span className="w-28 shrink-0 truncate">{LANG_NAME[l]?.[ui] ?? l}</span>
                  <span className="h-2.5 min-w-0 flex-1 rounded-full bg-paper" aria-hidden="true"><span className="block h-full rounded-full bg-accent" style={{ width: `${(c / Math.max(1, perLang[0][1])) * 100}%` }} /></span>
                  <span className="shrink-0 text-right text-sm tabular-nums">{n(c, 'word')}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="space-y-4">
        <section aria-labelledby="st-cal" className="surface p-5">
          <h2 id="st-cal" className="mb-3 font-semibold">{fill(t('pgAct'), { n: 16 })}</h2>
          <ActivityCalendar from={s.calendar.from} today={s.today} started={s.calendar.started} completed={s.calendar.completed} active={s.calendar.active} weeks={16} />
        </section>
        <section aria-labelledby="st-ms" className="surface p-5">
          <h2 id="st-ms" className="flex justify-between font-semibold">{t('pgMile')}<span className="meta">{fill(t('pgMileOf'), { a: milestones.filter((m) => m[1]).length, b: milestones.length })}</span></h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {milestones.map(([label, ok]) => (
              <li key={label} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ${ok ? 'bg-accent text-accent-ink' : 'text-ink-soft ring-1 ring-inset ring-ink/20'}`}>
                {ok && <Icon name="check" size={14} weight={3} />}{label}<span className="sr-only"> ({t(ok ? 'achieved' : 'notYet')})</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

export function DuelStats({ s }: { s: Stats }) {
  const { t, lang: ui } = useT();
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (s.matchesPlayed === 0 && !s.recentMatches?.length) return <p className="surface p-5 text-ink-soft">{t('noDuelsYet')}</p>;
  return (
    <div className="space-y-4">
      <section className="surface p-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Fact label={t('pgPlayed')} value={s.matchesPlayed} />
          <Fact label={t('pgWeeks')} value={s.weeklyWins} />
          <div className="col-span-2 sm:col-span-1"><Accuracy label={t('pgTrans')} ok={s.translationAnswers?.ok ?? 0} n={s.translationAnswers?.n ?? 0} /></div>
        </dl>
      </section>
      {s.recentMatches && s.recentMatches.length > 0 && (
        <section aria-labelledby="st-duels">
          <h2 id="st-duels" className="h2 mb-2">{t('recentDuels')}</h2>
          <ul className="surface divide-y divide-line px-5">
            {s.recentMatches.map((m, i) => (
              <li key={i} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fill(m.role === 'translator' ? t('youTranslated') : t('theyTranslated'), { name: m.opponent })}<span className="meta block">{m.group}, {day(m.day)}</span></span>
                <span className={`shrink-0 font-semibold ${m.result === 'won' ? 'rounded-full bg-accent px-3 py-1 text-sm text-accent-ink' : 'px-3 text-sm text-ink-soft'}`}>{t(m.result === 'won' ? 'duelWon' : m.result === 'lost' ? 'duelLost' : 'duelPendingShort')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
