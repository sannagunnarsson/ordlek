import { useT } from '../lib/i18n';

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** GitHub-style activity grid, ~26 weeks, Monday-first columns. Colour plus a pattern, so it isn't colour-only. */
export function ActivityCalendar({ from, today, started, completed, active }: { from: string; today: string; started: string; completed: string[]; active: string[] }) {
  const { t, lang, n } = useT();
  const done = new Set(completed);
  const act = new Set(active);
  const startDow = (new Date(`${from}T12:00:00Z`).getUTCDay() + 6) % 7;
  const first = addDays(from, -startDow);
  const days: string[] = [];
  for (let d = first; d <= today; d = addDays(d, 1)) days.push(d);
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const fmt = new Intl.DateTimeFormat(lang === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' });
  const monthFmt = new Intl.DateTimeFormat(lang === 'sv' ? 'sv-SE' : 'en-GB', { month: 'short', timeZone: 'UTC' });
  const state = (d: string) => (done.has(d) ? 'completedDay' : act.has(d) ? 'activeDay' : d >= started && d < today ? 'missedDay' : null);
  return (
    <div>
      <div className="overflow-x-auto pb-2">
      <div className="mb-1 flex gap-[3px] text-xs text-ink-soft" aria-hidden="true">
        {weeks.map((w, i) => {
          const firstOfMonth = w.find((d) => d.endsWith('-01'));
          const label = i === 0 ? w[w.length - 1] : firstOfMonth;
          return <span key={w[0]} className="w-3.5 shrink-0 overflow-visible whitespace-nowrap">{label ? monthFmt.format(new Date(`${label}T12:00:00Z`)) : ''}</span>;
        })}
      </div>
      <div className="flex gap-[3px]" role="img" aria-label={`${t('calendar')}: ${n(completed.length, 'day')} ${t('completedDay').toLowerCase()}`}>
        {weeks.map((w) => (
          <div key={w[0]} className="flex flex-col gap-[3px]">
            {w.map((d) => {
              const s = d < from ? null : state(d);
              return (
                <span key={d} title={`${fmt.format(new Date(`${d}T12:00:00Z`))}${s ? ` · ${t(s)}` : ''}`}
                  className={`h-3.5 w-3.5 rounded-[4px] ${s === 'completedDay' ? 'bg-ink' : s === 'activeDay' ? 'bg-accent ring-1 ring-ink/40' : s === 'missedDay' ? 'bg-paper-deep' : 'bg-white/50'} ${d === today ? 'outline outline-2 outline-offset-1 outline-ink' : ''}`} />
              );
            })}
          </div>
        ))}
      </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-[3px] bg-ink" />{t('completedDay')}</span>
        <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-[3px] bg-accent ring-1 ring-ink/40" />{t('activeDay')}</span>
        <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-[3px] bg-paper-deep" />{t('missedDay')}</span>
      </div>
    </div>
  );
}
