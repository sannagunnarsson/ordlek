// Iteration 5: explains how a meaning answer was evaluated (shared/evaluate.ts) and lets the learner report a wrong
// evaluation. Used by the daily words and the practice exercises.
import { useState } from 'react';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';

export type EvalVerdict = 'correct' | 'correct_alternative' | 'almost' | 'incorrect' | 'review';
export interface Evaluation { verdict: EvalVerdict; reason?: string; matched?: string; taught?: string[] }

/** One short sentence for an accepted answer that was not an exact match of the taught translation, else null. */
export function useEvaluationMessage() {
  const { t } = useT();
  return (ev: Evaluation | undefined | null): string | null => {
    if (!ev) return null;
    const taught = (ev.taught ?? []).slice(0, 2).join(', ');
    const fill = (s: string) => s.replace('{taught}', taught).replace('{matched}', ev.matched ?? taught);
    switch (ev.reason) {
      case 'grammatical_variant': return taught ? fill(t('evVariant')) : null;
      case 'alternative': return fill(t('evAlternative'));
      case 'other_sense': return fill(t('evOtherSense'));
      case 'typo': return fill(t('evTypo'));
      case 'form': return fill(t('evForm'));
      case 'other_context': return t('evReview');
      default: return null;
    }
  };
}

/** Small disclosure: "Report this evaluation" → optional comment → stored server-side for review. */
export function ReportEvaluation({ vocabId, source, exercise, answer, expected, verdict }: {
  vocabId: string; source: 'daily' | 'practice'; exercise: string; answer: string; expected?: string; verdict: string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  if (!answer.trim()) return null;
  if (state === 'sent') return <p role="status" className="mt-2 text-sm text-ink-soft">{t('evReportSent')}</p>;
  const send = async () => {
    setState('busy');
    try {
      await api('/evaluation-reports', { body: { vocabId, source, exercise, answer, expected: expected ?? '', verdict, comment: comment.trim() || undefined } });
      setState('sent');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="mt-2 text-sm">
      {!open ? (
        <button type="button" className="min-h-11 font-semibold text-ink-soft underline underline-offset-4 hover:text-ink" onClick={() => setOpen(true)}>{t('evReport')}</button>
      ) : (
        <form className="mt-1 space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label className="block text-ink-soft" htmlFor={`evr-${vocabId}-${exercise}`}>{t('evReportComment')}</label>
          <input id={`evr-${vocabId}-${exercise}`} className="field" value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
          <button className="btn-ghost min-h-11" disabled={state === 'busy'}>{t('evReportSend')}</button>
          {state === 'failed' && <p role="alert" className="text-bad">{t('evReportFailed')}</p>}
        </form>
      )}
    </div>
  );
}
