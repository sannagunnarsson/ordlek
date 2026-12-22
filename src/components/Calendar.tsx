import { useT } from '../lib/i18n';

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** The last weeks, one column each, Monday first, the current one to the right. Finished days are filled, practised days outlined. */
export function ActivityCalendar({ from, today, started, completed, active, weeks: count }: { from: string; today: string; started: string; completed: string[]; active: string[]; weeks: number }) {
  const { t, lang, n } = useT();
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  const done = new Set(completed);
  const act = new Set(active);
  const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const weeks = Array.from({ length: count }, (_, i) => { const w = addDays(monday, (i - count + 1) * 7); return Array.from({ length: 7 }, (_, d) => addDays(w, d)); });
  const fmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const state = (d: string) => (d < from || d > today ? null : done.has(d) ? 'completedDay' : act.has(d) ? 'activeDay' : d >= started && d < today ? 'missedDay' : null);
  const shown = weeks.flat().filter((d) => done.has(d)).length;
  return (
    <div>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }} role="img" aria-label={`${t('calendar')}: ${n(shown, 'day')} ${t('completedDay').toLowerCase()}`}>
        {weeks.map((w, i) => {
          const first = w.find((d) => d.endsWith('-01'));
          return (
            <div key={w[0]} className="flex min-w-0 flex-col gap-[3px]">
              <span className="h-4 whitespace-nowrap text-xs leading-4 text-ink-soft">{first && i < count - 1 ? month.format(new Date(`${first}T12:00:00Z`)) : ''}</span>
              {w.map((d) => {
                const s = state(d);
                return <span key={d} title={`${fmt.format(new Date(`${d}T12:00:00Z`))}${s ? `, ${t(s)}` : ''}`}
                  className={`aspect-square w-full rounded-[4px] ${s === 'completedDay' ? 'bg-accent' : s === 'activeDay' ? 'ring-2 ring-inset ring-accent' : d > today ? '' : 'bg-paper'} ${d === today ? 'outline outline-2 outline-ink' : ''}`} />;
              })}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-soft first-letter:uppercase">
        <span className="flex items-center gap-1.5"><span className="size-3 rounded-[3px] bg-accent" />{t('completedDay')}</span>
        <span className="flex items-center gap-1.5"><span className="size-3 rounded-[3px] ring-2 ring-inset ring-accent" />{t('activeDay')}</span>
      </div>
    </div>
  );
}
