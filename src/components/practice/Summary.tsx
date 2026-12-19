import { Link } from 'react-router';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { Mascot } from '../art';
import { Headword } from '../ui';
import { meanings } from '../play';
import { fill } from './common';
import type { FinishData } from './types';

export function Summary({ data, onAgain, onNew }: { data: FinishData; onAgain: () => void; onNew: () => void }) {
  const { t, n } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const goalDone = data.goal.doneToday >= data.goal.dailyCards;
  return (
    <section aria-labelledby="pr-done" className="space-y-6">
      <div className="ticket px-6 pb-9 pt-6 text-center">
        <Mascot mood="happy" size={72} className="mx-auto" />
        <h1 id="pr-done" tabIndex={-1} className="mt-2 text-3xl font-extrabold">{t('prDone')}</h1>
        <p className="mt-1 text-xl">{fill(t('prScore'), { a: data.correct, b: data.answered })}</p>
        <p className="mt-1 text-white/80">{data.xp > 0 ? fill(t('prXp'), { n: data.xp }) : t('prXpNone')}</p>
      </div>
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
          <h2 className="mb-2 text-xl font-extrabold">{t('prMistakes')} · {n(data.mistakes.length, 'word')}</h2>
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
        {data.mistakes.length > 0 && <button type="button" className="btn-accent flex-1" onClick={onAgain}>{t('prMistakesAgain')}</button>}
        <button type="button" className="btn-ink flex-1" onClick={onNew}>{t('prNewSession')}</button>
        <Link to="/today" className="btn-ghost flex-1">{t('prBackToday')}</Link>
      </div>
    </section>
  );
}
