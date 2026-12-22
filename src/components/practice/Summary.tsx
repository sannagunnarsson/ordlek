import { useEffect } from 'react';
import { useT } from '../../lib/i18n';
import { markLearned } from '../../lib/pwa';
import { useSession } from '../../lib/session';
import { Mascot } from '../art';
import { Headword } from '../ui';
import { meanings } from '../play';
import { fill } from './common';
import type { FinishData } from './types';

/** "2 min 5 s" / "45 s" */
export function formatDuration(ms: number, t: (k: 'prMinSec' | 'prSec') => string): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return total >= 60 ? fill(t('prMinSec'), { m: Math.floor(total / 60), s: total % 60 }) : fill(t('prSec'), { s: total });
}

export function Summary({ data, onRepeatMistakes, onMore, onEnd }: { data: FinishData; onRepeatMistakes: () => void; onMore: () => void; onEnd: () => void }) {
  const { t, n } = useT();
  const { me } = useSession();
  useEffect(() => { if (data.answered) markLearned(); }, [data.answered]);
  const tl = me?.translationLang ?? 'en';
  const goalDone = data.goal.doneToday >= data.goal.dailyCards;
  const stat = (label: string, value: string | number, tone = '') => (
    <div className={`rounded-3xl p-3 ring-2 ring-ink ${tone}`}>
      <dt className="text-sm font-semibold">{label}</dt>
      <dd className="text-3xl font-extrabold tabular-nums">{value}</dd>
    </div>
  );
  const up = data.upcoming;
  const scheduled = up.soon + up.week + up.later;
  return (
    <section aria-labelledby="pr-done" className="space-y-6">
      <div className="ticket px-6 pb-9 pt-6 text-center">
        <Mascot mood="happy" size={72} className="mx-auto" />
        <h1 id="pr-done" tabIndex={-1} className="mt-2 text-3xl font-extrabold">{data.replay ? t('prSumTitleReplay') : t('prSumTitle')}</h1>
        <p className="mt-1 text-xl">{fill(t('prScore'), { a: data.correct, b: data.answered })}</p>
        <p className="mt-1 text-white/80">{data.replay ? t('prSumReplayNote') : data.xp > 0 ? fill(t('prXp'), { n: data.xp }) : t('prXpNone')}</p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stat(t('prSumStudied'), data.answered, 'bg-paper-deep')}
        {stat(t('prSumRemembered'), data.remembered, 'bg-good/15')}
        {stat(t('prSumDifficult'), data.difficult, 'bg-accent/50')}
        {stat(t('prSumIncorrect'), data.incorrect, 'bg-bad/15')}
      </dl>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        <div className="border-t-2 border-ink pt-2"><dt className="text-sm text-ink-soft">{t('prSumTime')}</dt><dd className="text-xl font-extrabold tabular-nums">{formatDuration(data.durationMs, t)}</dd></div>
        {!data.replay && <div className="border-t-2 border-ink pt-2"><dt className="text-sm text-ink-soft">{t('prSumNew')}</dt><dd className="text-xl font-extrabold tabular-nums">{data.newCards}</dd></div>}
        <div className="col-span-2 border-t-2 border-ink pt-2 sm:col-span-1">
          <dt className="text-sm text-ink-soft">{t('prSumUpcoming')}</dt>
          <dd className="text-base font-semibold">
            {data.replay || scheduled === 0 ? t('prUpNone') : [up.soon && fill(t('prUpSoon'), { n: up.soon }), up.week && fill(t('prUpWeek'), { n: up.week }), up.later && fill(t('prUpLater'), { n: up.later })].filter(Boolean).join(' · ')}
            {up.dueNow > 0 && <span className="block text-sm font-normal text-ink-soft">{fill(t('prUpDueNow'), { n: n(up.dueNow, 'card') })}</span>}
          </dd>
        </div>
      </dl>

      <div className="panel p-4">
        <p className="font-semibold">{goalDone ? t('prGoalReached') : fill(t('prGoalToday'), { done: data.goal.doneToday, goal: data.goal.dailyCards })}</p>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-paper-deep" role="progressbar" aria-valuemin={0} aria-valuemax={data.goal.dailyCards} aria-valuenow={Math.min(data.goal.dailyCards, data.goal.doneToday)} aria-label={t('prGoalLabel')}>
          <div className="h-full rounded-full bg-ink" style={{ width: `${Math.min(100, (data.goal.doneToday / data.goal.dailyCards) * 100)}%` }} />
        </div>
      </div>

      {data.mistakes.length === 0 ? (
        <p className="text-lg font-semibold">{t('prNoMistakes')}</p>
      ) : (
        <div>
          <h2 className="mb-2 text-xl font-extrabold">{t('prMistakesList')} · {n(data.mistakes.length, 'word')}</h2>
          <ul className="divide-y divide-ink/10 rounded-[var(--radius-chunk)] bg-white/60 ring-1 ring-line">
            {data.mistakes.map((w) => (
              <li key={w.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3">
                <Headword lemma={w.lemma} reading={w.reading} lang={w.lang} traditional={w.traditional} className="text-2xl font-extrabold" />
                <span className="text-ink-soft">{meanings(w, tl).slice(0, 2).join(', ')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row">
        {data.mistakes.length > 0 && <button type="button" className="btn-accent min-h-12 flex-1" onClick={onRepeatMistakes}>{t('prRepeatMistakes')}</button>}
        <button type="button" className="btn-ink min-h-12 flex-1" onClick={onMore}>{t('prMoreWords')}</button>
        <button type="button" className="btn-ghost min-h-12 flex-1" onClick={onEnd}>{t('prEnd')}</button>
      </div>
    </section>
  );
}
