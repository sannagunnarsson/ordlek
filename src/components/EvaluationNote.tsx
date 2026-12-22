// Explains how a meaning answer was evaluated (shared/evaluate.ts), and lets the learner report a wrong evaluation or
// another problem with a word. Used by the daily words and the practice exercises.
import { useId, useState } from 'react';
import { api } from '../lib/api';
import { useT, type Key } from '../lib/i18n';
import { useSession } from '../lib/session';
import { glossCandidates } from '../../shared/text';
import type { MeaningResult } from '../../shared/evaluate';
import type { ReportCategory } from '../../shared/reports';

export type Evaluation = Pick<MeaningResult, 'verdict' | 'reason' | 'matched' | 'near' | 'example'> & { taught?: string[] };

const clean = (s: string) => s.trim().replace(/[.!?]+$/, '');

/** What to say about an answer that was not simply the most common translation, else null. */
export function useEvaluationMessage() {
  const { t } = useT();
  return (ev: Evaluation | undefined | null, answer = '', word: { lemma: string; pos?: string } = { lemma: '' }): string | null => {
    if (!ev) return null;
    const first = ev.taught?.[0] ?? '';
    const said = clean(answer) || ev.matched || '';
    const fill = (k: Key, taught = first) => t(k).replaceAll('{taught}', taught).replaceAll('{matched}', ev.matched ?? first).replaceAll('{answer}', said).replaceAll('{lemma}', word.lemma).replaceAll('{other}', (ev.near?.other ?? '').split(', ').join(t('evOr')));
    if (ev.near) return fill(`evNear_${ev.near.kind}${ev.near.kind === 'possessive' && ev.near.other ? '_other' : ''}` as Key, ev.near.matched);
    // Without a different main translation there is nothing to compare with.
    const differs = first && first.toLowerCase() !== said.toLowerCase();
    switch (ev.reason) {
      // Right, but not the most common translation. (For pronouns and "my/your" words the forms are equals.)
      case 'exact': return differs && ev.matched && !first.toLowerCase().endsWith(ev.matched) && !['pronoun', 'determiner'].includes(word.pos ?? '') ? fill('evAlternative') : null;
      case 'grammatical_variant': return differs ? fill('evVariant') : null;
      case 'alternative': return differs ? fill('evAlternative') : null;
      case 'other_sense': return fill('evOtherSense');
      case 'typo': return fill('evTypo');
      case 'other_context': return t('evReview');
      default: return null;
    }
  };
}

/** One or two short sentences that show the difference ("Mon livre — My book"). */
export function EvaluationExamples({ ev, lang }: { ev: Evaluation | undefined | null; lang: string }) {
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  // Shown when the answer was right but not the most common translation, or nearly right.
  const uncommon = ev?.matched && ev.reason !== 'typo' && ev.taught?.[0] && !glossCandidates([ev.taught[0]], tl).includes(ev.matched);
  const list = ev?.near?.examples ?? (ev?.example && (ev.near || uncommon) ? [ev.example] : []);
  if (!list.length) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-sm">
      {list.map((x) => <li key={x.text}><span lang={lang} className={`font-semibold ${lang === 'zh' || lang === 'ja' ? 'cjk' : ''}`}>{x.text}</span> <span className="text-ink-soft">{x.translation?.[tl as 'en'] ?? x.translation?.en}</span></li>)}
    </ul>
  );
}

interface ReportProps { vocabId?: string; sentenceId?: string; lang?: string; exercise: string; answer?: string; verdict?: string; /** offered categories; with one, there is nothing to choose */ categories: ReportCategory[]; label: string }

/** Small disclosure: what is wrong → optional comment → stored for review. */
export function ReportProblem({ vocabId, sentenceId, lang, exercise, answer = '', verdict = '', categories, label }: ReportProps) {
  const { t } = useT();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ReportCategory>(categories[0]);
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  if (state === 'sent') return <p role="status" className="mt-2 text-sm text-ink-soft">{t('evReportSent')}</p>;
  const send = async () => {
    setState('busy');
    try {
      await api('/content-reports', { body: { category, vocabId, sentenceId, lang, exercise, answer: category === 'answer' ? answer : '', verdict, comment: comment.trim() || undefined } });
      setState('sent');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="mt-2 text-sm">
      {!open ? (
        <button type="button" className="min-h-11 font-semibold text-ink-soft underline underline-offset-4 hover:text-ink" onClick={() => setOpen(true)}>{label}</button>
      ) : (
        <form className="mt-1 space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {categories.length > 1 && (
            <fieldset>
              <legend className="label">{t('rpWhat')}</legend>
              {categories.map((c) => (
                <label key={c} className="flex min-h-11 items-center gap-3"><input type="radio" name={`${uid}c`} checked={category === c} onChange={() => setCategory(c)} className="size-5 accent-ink" />{t(`rpCat_${c}` as Key)}</label>
              ))}
            </fieldset>
          )}
          <div>
            <label className="mb-1 block text-ink-soft" htmlFor={`${uid}t`}>{t(categories.length > 1 ? 'rpComment' : 'evReportComment')}</label>
            <input id={`${uid}t`} className="field" value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost min-h-11" disabled={state === 'busy'}>{t('evReportSend')}</button>
            <button type="button" className="btn-quiet min-h-11" onClick={() => setOpen(false)}>{t('rpCancel')}</button>
          </div>
          {state === 'failed' && <p role="alert" className="text-bad">{t('evReportFailed')}</p>}
        </form>
      )}
    </div>
  );
}

/** After an answer that was not accepted: "My answer should be accepted". */
export function ReportEvaluation({ vocabId, exercise, answer, verdict }: { vocabId: string; exercise: string; answer: string; verdict: string }) {
  const { t } = useT();
  return answer.trim() ? <ReportProblem vocabId={vocabId} exercise={exercise} answer={answer} verdict={verdict} categories={['answer']} label={t('evReport')} /> : null;
}
export const WORD_PROBLEMS: ReportCategory[] = ['translation', 'missing', 'example', 'difficulty', 'other'];
