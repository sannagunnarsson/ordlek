// Review of reports about words, translations and sentences, and the corrections made from them. Only for site
// administrators (the server checks that on every request).
import { useState } from 'react';
import { api, type ApiError } from '../../lib/api';
import { useT, type Key } from '../../lib/i18n';
import { useApi } from '../../lib/session';
import { LANG_CODES } from '../../../shared/languages';
import { REPORT_CATEGORIES, REPORT_STATUSES, type ReportCategory, type ReportStatus } from '../../../shared/reports';
import { ErrorNote, Spinner, timeAgo } from '../ui';
import { fill, langName, useGerr } from './shared';

interface Row {
  id: string; category: ReportCategory; vocabId: string | null; lemma: string | null; pos: string | null; sentenceId: string | null; sentence: string | null; lang: string; translationLang: string; level: string;
  exercise: string; answer: string; expected: string; verdict: string; comment: string | null; status: ReportStatus; at: string; reporter: string; shown: string[]; alsoAccepted: string[];
}
interface Data { reports: Row[]; top: { vocabId: string; lemma: string; lang: string; count: number }[] }

export function ContentReports() {
  const { t, lang: ui } = useT();
  const [status, setStatus] = useState<ReportStatus>('open');
  const [lang, setLang] = useState('');
  const [category, setCategory] = useState('');
  const { data, error, reload } = useApi<Data>(`/admin/content/reports?${new URLSearchParams({ status, lang, category })}`);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className="label">{t('rpStatus')}</span>
          <select className="field" value={status} onChange={(e) => setStatus(e.target.value as ReportStatus)}>{REPORT_STATUSES.map((s) => <option key={s} value={s}>{t(`rpSt_${s}` as Key)}</option>)}</select></label>
        <label className="block"><span className="label">{t('rpLang')}</span>
          <select className="field" value={lang} onChange={(e) => setLang(e.target.value)}><option value="">{t('rpAllLangs')}</option>{LANG_CODES.map((l) => <option key={l} value={l}>{langName(l, ui)}</option>)}</select></label>
        <label className="block"><span className="label">{t('rpCategory')}</span>
          <select className="field" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">{t('rpAllCats')}</option>{REPORT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`rpCat_${c}` as Key)}</option>)}</select></label>
      </div>
      {error ? <ErrorNote code={error.code} onRetry={reload} /> : !data ? <Spinner /> : (
        <>
          {data.top.length > 0 && <p className="text-sm"><span className="font-semibold">{t('rpTop')}: </span>{data.top.map((x, i) => <span key={x.vocabId}>{i > 0 && ', '}<span lang={x.lang}>{x.lemma}</span> ({x.count})</span>)}</p>}
          {data.reports.length === 0 && <p className="text-ink-soft">{t('rpNone')}</p>}
          <ul className="space-y-3">{data.reports.map((r) => <li key={r.id}><ReportCard r={r} onDone={reload} /></li>)}</ul>
        </>
      )}
    </div>
  );
}

function ReportCard({ r, onDone }: { r: Row; onDone: () => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const [value, setValue] = useState(r.answer);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const act = async (action: 'accept' | 'primary' | 'reject' | 'resolve') => {
    setBusy(true);
    setFail(null);
    try {
      await api(`/admin/content/reports/${r.id}`, { body: { action, value: value.trim() || undefined } });
      onDone();
    } catch (e) {
      setFail((e as ApiError).code);
      setBusy(false);
    }
  };
  return (
    <div className="rounded-[22px] bg-white p-4 ring-1 ring-line [overflow-wrap:anywhere]">
      <p className="text-sm text-ink-soft"><span className="chip mr-2">{t(`rpCat_${r.category}` as Key)}</span>{langName(r.lang, ui)} {r.level} · <time dateTime={r.at}>{timeAgo(r.at, ui)}</time> · {fill(t('grBy'), { name: r.reporter })}</p>
      {r.lemma && <p className="mt-2 text-xl font-bold" lang={r.lang}>{r.lemma}</p>}
      {r.sentence && <p className="mt-2 text-lg font-semibold" lang={r.lang}>{r.sentence}</p>}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {r.answer && <><dt className="text-ink-soft">{t('rpAnswered')}</dt><dd className="font-semibold">{r.answer}</dd></>}
        <dt className="text-ink-soft">{t('rpShown')} ({r.translationLang})</dt><dd>{(r.shown.length ? r.shown.join(', ') : r.expected) || '–'}</dd>
        {r.alsoAccepted.length > 0 && <><dt className="text-ink-soft">{t('rpAccepts')}</dt><dd>{r.alsoAccepted.join(', ')}</dd></>}
      </dl>
      {r.comment && <blockquote className="mt-2 whitespace-pre-wrap border-l-4 border-line pl-3">{r.comment}</blockquote>}
      {r.status === 'open' ? (
        <div className="mt-3 space-y-3">
          {r.vocabId && (
            <div>
              <label className="label" htmlFor={`v-${r.id}`}>{t('rpValue')} ({r.translationLang})</label>
              <input id={`v-${r.id}`} className="field" value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn-ink" disabled={busy || !value.trim()} onClick={() => act('accept')}>{t('rpAccept')}</button>
                <button type="button" className="btn-ghost" disabled={busy || !value.trim()} onClick={() => act('primary')}>{t('rpPrimary')}</button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-quiet min-h-11" disabled={busy} onClick={() => act('resolve')}>{t('rpResolve')}</button>
            <button type="button" className="btn-quiet min-h-11" disabled={busy} onClick={() => act('reject')}>{t('rpReject')}</button>
          </div>
          {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
        </div>
      ) : <p className="mt-2 text-sm font-semibold">{t(`rpSt_${r.status}` as Key)}</p>}
    </div>
  );
}

export function Corrections() {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const { data, error, reload } = useApi<{ corrections: { id: string; lemma: string | null; vocabId: string; translationLang: string; kind: 'accept' | 'primary'; value: string; at: string }[] }>('/admin/content/corrections');
  const [fail, setFail] = useState<string | null>(null);
  if (error) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  const undo = async (id: string) => {
    try {
      await api(`/admin/content/corrections/${id}`, { method: 'DELETE' });
      reload();
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  return (
    <div className="space-y-3">
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      {data.corrections.length === 0 && <p className="text-ink-soft">{t('rpNoCorrections')}</p>}
      <ul className="divide-y divide-line">
        {data.corrections.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <p><b lang={c.vocabId.split(':')[0]}>{c.lemma ?? c.vocabId}</b> – {c.value} <span className="text-sm text-ink-soft">({c.translationLang}, {t(`rpKind_${c.kind}` as Key)}, {timeAgo(c.at, ui)})</span></p>
            {c.kind === 'accept' && <button type="button" className="btn-quiet min-h-11" onClick={() => undo(c.id)}>{t('rpUndo')}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
