// Three sentences a day to translate at the learner's level. Moved here from Today, where they made a finished day look
// unfinished.
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useApi } from '../../lib/session';
import { ReportProblem } from '../EvaluationNote';
import { Icon } from '../kit';
import { ReadingText, ReadingToggle } from '../reading';
import { ErrorNote, Spinner } from '../ui';

interface Challenge { id: string; text: string; pinyin?: string; ruby?: [string, string | null][]; done: boolean; answer?: string; verdict?: string; method?: string; feedback?: { explanation?: string; suggested?: string } | null; references?: string[] }

export function Solo({ lang }: { lang: string }) {
  const { t } = useT();
  const { data, error, reload } = useApi<{ challenges: Challenge[]; empty?: 'none_at_level' | 'all_done' | null }>('/solo', [lang]);
  if (error && !data) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  if (data.challenges.length === 0) return <p className="surface p-5">{t(data.empty === 'all_done' ? 'soloAllDone' : 'soloNoneAtLevel')}</p>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4"><p className="text-ink-soft">{t('soloHelp')}</p><ReadingToggle lang={lang} /></div>
      <ul className="space-y-3">{data.challenges.map((c) => <li key={c.id}><SoloCard c={c} lang={lang} onDone={reload} /></li>)}</ul>
    </div>
  );
}

function SoloCard({ c, lang, onDone }: { c: Challenge; lang: string; onDone: () => void }) {
  const { t, err } = useT();
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<{ verdict: string; method: string; feedback: Challenge['feedback']; references: string[] } | null>(
    c.done ? { verdict: c.verdict!, method: c.method!, feedback: c.feedback ?? null, references: c.references ?? [] } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError((e as ApiError).code); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => setResult(await api(`/solo/${encodeURIComponent(c.id)}`, { body: { answer, lang } }))); };
  // The server answers with the stored verdict (also when this is a retry), so the card shows what was saved.
  const self = (correct: boolean) => run(async () => {
    const r = await api<{ verdict: string; method: string }>(`/solo/${encodeURIComponent(c.id)}/self`, { body: { correct } });
    setResult({ ...result!, verdict: r.verdict, method: r.method });
    onDone();
  });
  const wrong = result?.verdict.endsWith('incorrect');
  return (
    <div className="surface p-5">
      <ReadingText text={c.text} lang={lang} pinyin={c.pinyin} ruby={c.ruby} className="text-xl font-semibold" />
      {!result ? (
        <form onSubmit={submit} className="mt-3 flex gap-2">
          <label className="sr-only" htmlFor={`solo-${c.id}`}>{t('yourAnswer')}</label>
          <input id={`solo-${c.id}`} className="field min-w-0 flex-1 !py-2" value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={600} autoComplete="off" enterKeyHint="done" />
          <button className="btn-ghost shrink-0" disabled={busy || !answer.trim()}>{t('check')}</button>
        </form>
      ) : (
        <div className="mt-3 space-y-2" aria-live="polite">
          {result.verdict !== 'pending' && (
            <p className="flex items-center gap-2 font-bold">
              <span aria-hidden="true" className={`grid size-6 place-items-center rounded-full text-white ${wrong ? 'bg-bad' : 'bg-good'}`}><Icon name={wrong ? 'close' : 'check'} size={14} weight={3} /></span>
              {t(wrong ? 'lsnWrong' : 'lsnRight')}
            </p>
          )}
          {(c.answer || answer) && <p className="text-ink-soft">{t('yourAnswer')}: {c.answer ?? answer}</p>}
          {result.feedback?.explanation && <p>{result.feedback.explanation}</p>}
          <p className="meta">{t('references')}</p>
          <ul className="!mt-0 text-lg">{result.references.map((r) => <li key={r}>{r}</li>)}</ul>
          {result.verdict === 'pending' ? (
            <div>
              <p className="meta">{t('soloSelfAssess')}</p>
              <div className="mt-2 flex gap-2">
                <button className="btn-ink" disabled={busy} onClick={() => void self(true)}>{t('iGotIt')}</button>
                <button className="btn-ghost" disabled={busy} onClick={() => void self(false)}>{t('iMissedIt')}</button>
              </div>
            </div>
          ) : <ReportProblem sentenceId={c.id} lang={lang} exercise="solo_sentence" answer={c.answer ?? answer} verdict={result.verdict} label={t('rpProblem')}
            categories={[...(wrong ? ['answer' as const] : []), 'translation', 'difficulty', 'other']} />}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-bad">{err(error)}</p>}
    </div>
  );
}
