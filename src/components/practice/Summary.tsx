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
  const up = data.upcoming;
  const scheduled = up.soon + up.week + up.later;
  const line = (label: string, value: string | number) => <div className="flex items-baseline justify-between gap-4 py-2.5"><dt className="text-ink-soft">{label}</dt><dd className="text-right font-semibold tabular-nums">{value}</dd></div>;
  return (
    <section aria-labelledby="pr-done" className="space-y-6 py-6">
      <div className="ticket !bg-accent px-6 pb-8 pt-6 text-center !text-accent-ink">
        <Mascot mood={data.replay ? 'happy' : 'celebrate'} size={88} className="mx-auto [--accent:#fff]" />
        <h1 id="pr-done" tabIndex={-1} className="h1 mt-3">{data.replay ? t('prSumTitleReplay') : t('prSumTitle')}</h1>
        <p className="mt-2 text-xl font-semibold">{fill(t('prScore'), { a: data.correct, b: data.answered })}</p>
        <p className="mt-1">{data.replay ? t('prSumReplayNote') : data.xp > 0 ? fill(t('prXp'), { n: data.xp }) : t('prXpNone')}</p>
      </div>

      <div className="surface px-5 py-2">
        <dl className="divide-y divide-line">
          {data.difficult > 0 && line(t('prSumDifficult'), data.difficult)}
          {line(t('prSumTime'), formatDuration(data.durationMs, t))}
          {!data.replay && data.newCards > 0 && line(t('prSumNew'), data.newCards)}
          {!data.replay && scheduled > 0 && line(t('prSumUpcoming'), [up.soon && fill(t('prUpSoon'), { n: up.soon }), up.week && fill(t('prUpWeek'), { n: up.week }), up.later && fill(t('prUpLater'), { n: up.later })].filter(Boolean).join(' · '))}
          {up.dueNow > 0 && line(fill(t('prUpDueNow'), { n: n(up.dueNow, 'card') }), '')}
          {line(t('prGoalLabel'), goalDone ? t('prGoalReached') : `${data.goal.doneToday} / ${data.goal.dailyCards}`)}
        </dl>
      </div>

      {data.mistakes.length === 0 ? (
        <p className="text-lg font-semibold">{t('prNoMistakes')}</p>
      ) : (
        <div>
          <h2 className="h2 mb-2">{t('prMistakesList')} · {n(data.mistakes.length, 'word')}</h2>
          <ul className="divide-y divide-ink/10 surface">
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
        {data.mistakes.length > 0 && <button type="button" className="btn-ghost min-h-13 flex-1" onClick={onRepeatMistakes}>{t('prRepeatMistakes')}</button>}
        <button type="button" className="btn-ghost min-h-13 flex-1" onClick={onMore}>{t('prMoreWords')}</button>
        <button type="button" className="btn-ink min-h-13 flex-1" onClick={onEnd}>{t('done')}</button>
      </div>
    </section>
  );
}
