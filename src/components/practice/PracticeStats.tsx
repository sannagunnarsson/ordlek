import { Link } from 'react-router';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { api } from '../../lib/api';
import { useApi } from '../../lib/session';
import { Accuracy, ENOUGH, Fact } from '../StatsBlock';
import { Meter } from '../kit';
import { ErrorNote, Headword, LANG_NAME, Spinner } from '../ui';
import { fill } from './common';

interface PStats {
  reviewedTotal: number; reviewedToday: number; goal: number; accuracy: number | null; reviews30: number; correct30?: number;
  perLang: Record<string, { cards: number; learned: number; mature: number; due: number; retention: number | null; retentionSample: number; retentionOk?: number }>;
  difficult: { vocabId: string; lemma: string; lang: string; lapses: number; wrong: number }[];
  recent: { id: string; lang: string; mode: string; answered: number; correct: number; xp: number; startedAt: string }[];
}
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const MODE_KEY = { flashcards: 'mFlashcards', review: 'mReview', match: 'mMatch', translate: 'mTranslate', gap: 'mGap', build: 'mBuild', tones: 'mTones', characters: 'mCharacters', listening: 'mListening', dictation: 'mDictation', timed: 'mTimed', mixed: 'mMixed' } as const;

/** The daily card goal lives here: a change shows on the practice page straight away. */
function GoalSetting({ goal, onSaved }: { goal: number; onSaved: () => void }) {
  const { t } = useT();
  const [saved, setSaved] = useState(false);
  return (
    <div className="surface flex items-center justify-between gap-4 p-5">
      <div className="min-w-0">
        <label className="font-semibold" htmlFor="pr-goal">{t('prGoalLabel')}</label>
        <p className="meta">{saved ? <span role="status">{t('prGoalSaved')}</span> : t('prGoalHelp')}</p>
      </div>
      <select id="pr-goal" className="field !w-auto !py-2" value={goal} onChange={async (e) => { setSaved(false); await api('/practice/goal', { method: 'PUT', body: { dailyCards: Number(e.target.value) } }); setSaved(true); onSaved(); }}>
        {[...new Set([10, 20, 30, 50, 100, goal])].sort((a, b) => a - b).map((g) => <option key={g} value={g}>{g}</option>)}
      </select>
    </div>
  );
}

/** Practice numbers. Everything is read from stored reviews; nothing is estimated. */
export function PracticeStats() {
  const { t, n, lang: ui } = useT();
  const { data: s, error, reload } = useApi<PStats>('/practice/stats');
  if (error && !s) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!s) return <Spinner />;
  const locale = ui === 'sv' ? 'sv-SE' : 'en-GB';
  const empty = s.reviewedTotal === 0 && s.recent.length === 0;
  const langs = Object.entries(s.perLang);
  if (empty) return (
    <div className="space-y-4">
      <div className="surface p-5"><p>{t('prStatsEmpty')}</p><Link to="/practice" className="btn-ink mt-4">{t('prPractise')}</Link></div>
      <GoalSetting goal={s.goal} onSaved={reload} />
    </div>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
      <div className="space-y-4">
        <section className="surface p-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
            <Fact label={t('prStatsToday')} value={`${s.reviewedToday} / ${s.goal}`} />
            <Fact label={t('prStatsDue')} value={langs.reduce((a, [, v]) => a + v.due, 0)} />
            <Fact label={t('prStatsReviewed')} value={s.reviewedTotal.toLocaleString(locale)} />
            <Accuracy label={t('prStatsAccuracy')} ok={s.correct30 ?? 0} n={s.reviews30} />
          </dl>
        </section>
        <GoalSetting goal={s.goal} onSaved={reload} />
        {s.difficult.length > 0 && (
          <section aria-labelledby="ps-hard" className="surface p-5">
            <h2 id="ps-hard" className="font-semibold">{t('prStatsDifficult')}</h2>
            <ul className="mt-2 flex flex-wrap gap-2">
              {s.difficult.map((d) => <li key={d.vocabId}><Link to={`/words?open=${encodeURIComponent(d.vocabId)}`} className="inline-flex min-h-11 items-center rounded-full bg-paper px-4 hover:bg-paper-deep"><Headword lemma={d.lemma} lang={d.lang} className="text-lg font-bold" /></Link></li>)}
            </ul>
            <Link to="/practice?source=difficult" className="btn-ghost mt-4">{t('prPracticeDifficult')}</Link>
          </section>
        )}
      </div>
      <div className="space-y-4">
        {langs.length > 0 && (
          <section aria-labelledby="ps-ret" className="surface p-5">
            <h2 id="ps-ret" className="font-semibold">{t('prStatsRetention')}</h2>
            <p className="meta">{t('prStatsRetentionHelp')}</p>
            <ul className="mt-3 space-y-4">
              {langs.map(([l, v]) => (
                <li key={l} data-lang={l}>
                  <div className="flex items-baseline justify-between gap-3"><span className="font-semibold">{LANG_NAME[l]?.[ui] ?? l}</span><span className="text-sm tabular-nums">{v.retentionSample >= ENOUGH ? `${pct(v.retention)}, ${fill(t('statOfN'), { ok: v.retentionOk ?? 0, n: v.retentionSample })}` : t('prStatsNotEnough')}</span></div>
                  {v.retentionSample >= ENOUGH && <Meter value={Math.round((v.retention ?? 0) * 100)} max={100} label={`${t('prStatsRetention')}, ${LANG_NAME[l]?.[ui] ?? l}`} className="mt-1.5" tone="bg-accent" />}
                  <p className="meta mt-1">{n(v.cards, 'card')}, {v.learned} {t('prStatsLearned')}, {v.mature} {t('prStatsMature')}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
        {s.recent.length > 0 && (
          <section aria-labelledby="ps-rec" className="surface p-5">
            <h2 id="ps-rec" className="font-semibold">{t('prStatsRecent')}</h2>
            <ul className="mt-1 divide-y divide-line">
              {s.recent.map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span>{t(MODE_KEY[r.mode as keyof typeof MODE_KEY] ?? 'mMixed')}<span className="meta block">{LANG_NAME[r.lang]?.[ui] ?? r.lang}, {new Date(r.startedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span></span>
                  <span className="shrink-0 text-sm tabular-nums">{fill(t('prScore'), { a: r.correct, b: r.answered })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
