import { useState, type FormEvent } from 'react';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi } from '../lib/session';
import { ErrorNote, Headword, Spinner, isCjk } from './ui';

interface Item { id: string; lemma: string; reading: string | null; pos: string; level: string }

/** Placement test: one level (4 words) per screen; stops early once a level is mostly unknown. Graded server-side against the dictionary. */
export function Placement({ lang, onResult }: { lang: string; onResult: (level: string) => void }) {
  const { t, err } = useT();
  const { data, error } = useApi<{ items: Item[] }>(`/placement/${lang}`);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  if (error) return <ErrorNote code={error.code} />;
  if (!data) return <Spinner />;
  const levels = [...new Set(data.items.map((i) => i.level))];
  const items = data.items.filter((i) => i.level === levels[page]);
  const blanks = items.filter((i) => !answers[i.id]?.trim()).length;

  async function finish() {
    setBusy(true);
    try {
      const r = await api<{ recommended: string }>(`/placement/${lang}`, { body: { answers } });
      setResult(r.recommended);
    } catch (e) {
      setFail((e as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  function next(e: FormEvent) {
    e.preventDefault();
    // Three or more blanks on a level: they've found their edge, stop here.
    if (page + 1 >= levels.length || blanks >= 3) void finish();
    else setPage(page + 1);
  }

  if (result)
    return (
      <div className="ticket px-6 py-8 text-white">
        <p className="text-white/70">{t('placementResult')}</p>
        <p className="text-7xl font-extrabold text-accent">{result}</p>
        <button className="btn-accent mt-6" onClick={() => onResult(result)}>{t('useLevel')}</button>
      </div>
    );

  return (
    <form onSubmit={next} className="space-y-4">
      <p className="text-ink-soft">{t('placementIntro')}</p>
      <div className="flex gap-1" aria-hidden="true">
        {levels.map((l, i) => <span key={l} className={`h-2 flex-1 rounded-full ${i <= page ? 'bg-ink' : 'bg-paper-deep'}`} />)}
      </div>
      <p className="text-sm text-ink-soft">{levels[page]} · {page + 1} {t('of')} {levels.length}</p>
      {items.map((i) => (
        <div key={i.id} className="flex items-center gap-4 rounded-[22px] bg-white p-3 pl-5 ring-1 ring-line">
          <label htmlFor={`p-${i.id}`} className={`w-28 shrink-0 text-2xl font-bold ${isCjk(lang) ? 'cjk' : ''}`}>
            <Headword lemma={i.lemma} reading={lang === 'ja' ? i.reading : i.reading} lang={lang} />
          </label>
          <input id={`p-${i.id}`} className="field py-2 text-base" autoComplete="off" value={answers[i.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [i.id]: e.target.value })} maxLength={100} />
        </div>
      ))}
      {fail && <p role="alert" className="text-bad">{err(fail)}</p>}
      <button className="btn-ink" disabled={busy}>{t('continue')}</button>
    </form>
  );
}
