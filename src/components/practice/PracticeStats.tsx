import { Link } from 'react-router';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { api } from '../../lib/api';
import { useApi } from '../../lib/session';
import { Headword, LANG_NAME } from '../ui';
import { fill } from './common';

interface PStats {
  reviewedTotal: number; reviewedToday: number; goal: number; accuracy: number | null; reviews30: number; correct30?: number;
  perLang: Record<string, { cards: number; learned: number; mature: number; due: number; retention: number | null; retentionSample: number; retentionOk?: number }>;
  difficult: { vocabId: string; lemma: string; lang: string; lapses: number; wrong: number }[];
  recent: { id: string; lang: string; mode: string; answered: number; correct: number; xp: number; startedAt: string }[];
}
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const MODE_KEY = { flashcards: 'mFlashcards', review: 'mReview', match: 'mMatch', translate: 'mTranslate', gap: 'mGap', build: 'mBuild', tones: 'mTones', characters: 'mCharacters', listening: 'mListening', dictation: 'mDictation', timed: 'mTimed', mixed: 'mMixed' } as const;

/** The daily card goal lives here (moved from the practice home): a change shows on the practice home straight away. */
function GoalSetting({ goal, onSaved }: { goal: number; onSaved: () => void }) {
  const { t } = useT();
  const [saved, setSaved] = useState(false);
  return (
    <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <label className="font-bold" htmlFor="pr-goal">{t('prGoalLabel')}</label>
        <p className="text-sm text-ink-soft">{t('prGoalHelp')}</p>
      </div>
      <div className="flex items-center gap-3">
        {saved && <span role="status" className="text-sm font-semibold text-good">{t('prGoalSaved')}</span>}
        <select id="pr-goal" className="field !w-auto !py-2" value={goal} onChange={async (e) => { setSaved(false); await api('/practice/goal', { method: 'PUT', body: { dailyCards: Number(e.target.value) } }); setSaved(true); onSaved(); }}>
          {[...new Set([10, 20, 30, 50, 100, goal])].sort((a, b) => a - b).map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </div>
    </div>
  );
}

/** Practice numbers for the Progress page. Everything is read from stored reviews; nothing is estimated. */
export function PracticeStats() {
  const { t, n, lang: ui } = useT();
  const { data: s, reload } = useApi<PStats>('/practice/stats');
  if (!s) return null;
  const locale = ui === 'sv' ? 'sv-SE' : 'en-GB';
  const empty = s.reviewedTotal === 0 && s.recent.length === 0;
  const langs = Object.entries(s.perLang);
  return (
    <section aria-labelledby="pr-stats" className="mt-10 space-y-6">
      <div className="flex items-end justify-between gap-3">
        <h2 id="pr-stats" className="text-2xl font-extrabold tracking-tight">{t('prStatsTitle')}</h2>
        <Link to="/practice" className="btn-ghost min-h-11">{t('prPractise')}</Link>
      </div>
      <GoalSetting goal={s.goal} onSaved={reload} />
      {empty ? <p className="text-ink-soft">{t('prStatsEmpty')}</p> : (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {[
              [s.reviewedTotal, `${t('prStatsReviewed')}`],
              [`${s.reviewedToday}/${s.goal}`, `${t('prStatsGoal')} (${t('prStatsToday')})`],
              [langs.reduce((a, [, v]) => a + v.due, 0), t('prStatsDue')],
              [s.reviews30 >= 5 ? pct(s.accuracy) : '—', t('prStatsAccuracy'), s.reviews30 > 0 ? fill(t('statOfN'), { ok: s.correct30 ?? 0, n: s.reviews30 }) : null],
            ].map(([v, l, c]) => (
              <div key={String(l)} className="border-t-2 border-ink pt-2">
                <dt className="text-sm text-ink-soft first-letter:uppercase">{l}</dt>
                <dd className="text-3xl font-extrabold tabular-nums">{v}</dd>
                {c && <dd className="text-xs text-ink-soft tabular-nums">{c}</dd>}
              </div>
            ))}
          </dl>
          {s.reviews30 > 0 && s.reviews30 < 5 && <p className="text-sm text-ink-soft">{t('prStatsNotEnough')}</p>}

          {langs.length > 0 && (
            <div>
              <h3 className="mb-1 font-bold">{t('prStatsRetention')}</h3>
              <p className="mb-2 text-sm text-ink-soft">{t('prStatsRetentionHelp')}</p>
              <ul className="space-y-2">
                {langs.map(([l, v]) => (
                  <li key={l} className="rounded-2xl bg-white/60 p-3 ring-1 ring-line">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="font-bold">{LANG_NAME[l]?.[ui] ?? l}</span>
                      <span className="text-sm text-ink-soft">{n(v.cards, 'card')} · {v.learned} {t('prStatsLearned')} · {v.mature} {t('prStatsMature')}</span>
                    </div>
                    {v.retentionSample >= 5 ? (
                      <div className="mt-2 flex items-center gap-3">
                        <div className="h-3 flex-1 overflow-hidden rounded-full bg-paper-deep" role="img" aria-label={`${t('prStatsRetention')} ${pct(v.retention)}`}>
                          <div className="h-full rounded-full bg-ink" style={{ width: pct(v.retention) }} />
                        </div>
                        <span className="text-right text-sm font-semibold tabular-nums">{pct(v.retention)} <span className="font-normal text-ink-soft">({fill(t('statOfN'), { ok: v.retentionOk ?? 0, n: v.retentionSample })})</span></span>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-ink-soft">{t('prStatsNotEnough')}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {s.difficult.length > 0 && (
            <div>
              <h3 className="mb-2 font-bold">{t('prStatsDifficult')}</h3>
              <ul className="flex flex-wrap gap-2">
                {s.difficult.map((d) => (
                  <li key={d.vocabId} className="chip py-1.5">
                    <Headword lemma={d.lemma} lang={d.lang} className="text-lg font-bold" />
                    <span className="text-xs opacity-70">{[d.lapses ? fill(t('prStatsLapses'), { n: d.lapses }) : '', d.wrong ? fill(t('prStatsWrong'), { n: d.wrong }) : ''].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ul>
              <Link to="/practice?source=difficult" className="btn-quiet mt-2">{t('prPracticeDifficult')}</Link>
            </div>
          )}

          {s.recent.length > 0 && (
            <div>
              <h3 className="mb-2 font-bold">{t('prStatsRecent')}</h3>
              <ul className="divide-y divide-ink/10 rounded-[var(--radius-chunk)] bg-white/60 ring-1 ring-line">
                {s.recent.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-2.5 text-sm">
                    <span className="font-semibold">{t(MODE_KEY[r.mode as keyof typeof MODE_KEY] ?? 'mMixed')} · {LANG_NAME[r.lang]?.[ui] ?? r.lang}</span>
                    <span className="text-ink-soft">{fill(t('prScore'), { a: r.correct, b: r.answered })} · {new Date(r.startedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
