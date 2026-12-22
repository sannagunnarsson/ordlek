import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { EvaluationExamples, ReportEvaluation, useEvaluationMessage } from '../EvaluationNote';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { ApiError } from '../../lib/api';
import { isImeComposing } from '../input/composition';
import { TargetTextInput } from '../input/TargetTextInput';
import { AccentBar, specialCharsFor, useInsertAtCursor } from '../input/AccentBar';
import { Headword } from '../ui';
import { WordDetails, meanings, type Word } from '../play';
import type { AnswerResult, Item } from './types';

export { fill } from '../../lib/fill';

// --- speech (free: the browser's own speechSynthesis; hidden when the device has no voice for the language) ---------------
// Language codes are BCP-47 primary subtags, so every code in shared/languages.ts works without a map.
const BCP: Record<string, string> = {};
export function useVoice(lang: string) {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!supported) return;
    const check = () => setHas(speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(BCP[lang] ?? lang)));
    check();
    speechSynthesis.addEventListener?.('voiceschanged', check);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', check);
  }, [lang, supported]);
  const speak = useCallback((text: string) => {
    if (!supported) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(BCP[lang] ?? lang));
    if (voice) (u.voice = voice), (u.lang = voice.lang);
    else u.lang = lang === 'zh' ? 'zh-CN' : lang === 'ja' ? 'ja-JP' : lang;
    u.rate = 0.9;
    speechSynthesis.speak(u);
  }, [lang, supported]);
  return { has, speak };
}

/** Round, icon only: for the word on an ink ticket. */
export function SpeakIcon({ text, lang, className = '' }: { text: string; lang: string; className?: string }) {
  const { t } = useT();
  const { has, speak } = useVoice(lang);
  if (!has) return null;
  return (
    <button type="button" className={`btn-icon ${className}`} aria-label={t('prListen')} onClick={() => speak(text)}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
    </button>
  );
}

export function SpeakButton({ text, lang, label }: { text: string; lang: string; label?: string }) {
  const { t } = useT();
  const { has, speak } = useVoice(lang);
  if (!has) return null;
  return (
    <button type="button" className="btn-ghost min-h-11" onClick={() => speak(text)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
      {label ?? t('prListen')}
    </button>
  );
}

// --- typing ---------------------------------------------------------------------------------------------------------------
/**
 * Typed answer field. Enter submits, except while an input method (Chinese/Japanese keyboard) is composing.
 * `target` = the answer is target-language text: Mandarin/Japanese then use the shared TargetTextInput (pinyin/romaji
 * assistance when no native keyboard is installed). Word tiles are never offered here: they would give the answer away.
 */
export function AnswerField({ value, onChange, onSubmit, lang, label, disabled, autoFocus = true, target = false, onPending }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void; lang: string; label: string; disabled?: boolean; autoFocus?: boolean;
  target?: boolean; onPending?: (pending: boolean) => void;
}) {
  if (target && (lang === 'zh' || lang === 'ja')) {
    return <TargetTextInput id="pr-answer" lang={lang} value={value} onChange={onChange} onSubmit={onSubmit} onPendingChange={onPending} label={label} disabled={disabled} showReading={false} />;
  }
  return <PlainAnswer value={value} onChange={onChange} onSubmit={onSubmit} lang={lang} label={label} disabled={disabled} autoFocus={autoFocus} />;
}

/** Latin-script answer field with the optional accent bar (es, it, fr, sv). */
function PlainAnswer({ value, onChange, onSubmit, lang, label, disabled, autoFocus }: { value: string; onChange: (v: string) => void; onSubmit: () => void; lang: string; label: string; disabled?: boolean; autoFocus: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const insert = useInsertAtCursor(ref, value, onChange, 300);
  return (
    <div>
      <label className="label" htmlFor="pr-answer">{label}</label>
      <input
        ref={ref} id="pr-answer" className="field" value={value} lang={lang} disabled={disabled} autoFocus={autoFocus} enterKeyHint="done"
        autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'center' })}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || isImeComposing(e)) return;
          e.preventDefault();
          onSubmit();
        }}
      />
      {specialCharsFor(lang).length > 0 && <AccentBar lang={lang} onInsert={insert} disabled={disabled} className="mt-2" />}
    </div>
  );
}

// --- answer lifecycle -------------------------------------------------------------------------------------------------------
export type Submit = (body: Record<string, unknown>) => Promise<AnswerResult>;
export interface ExerciseProps { item: Item; lang: string; submit: Submit; onNext: () => void; last: boolean }

export function useAnswer(submit: Submit) {
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(Date.now());
  const send = async (body: Record<string, unknown>) => {
    if (busy || result) return;
    setBusy(true);
    setError(null);
    try {
      const r = await submit({ ...body, durationMs: Date.now() - started.current });
      setResult(typeof body.answer === 'string' ? { ...r, submitted: body.answer } : r);
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'server_error');
    } finally {
      setBusy(false);
    }
  };
  return { result, busy, error, send };
}

/** Result panel: verdict, the right answer, the word card; Enter moves on. */
export function Feedback({ result, onNext, last, lang }: { result: AnswerResult; onNext: () => void; last: boolean; lang: string }) {
  const { t } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const evaluationMessage = useEvaluationMessage();
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { btn.current?.focus(); ref.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const w = result.word;
  const fb = result.feedback ?? result.note;
  const evMsg = evaluationMessage(result.evaluation, result.submitted, w ?? undefined);
  const note = evMsg ?? (fb === 'accent' ? t('prAccentNote') : fb === 'reading_only' ? t('prReadingNote') : fb === 'typo' ? t('typoNote') : fb === 'regional' ? t('prFbRegional') : fb === 'form' ? t('prFbForm') : null);
  const verdict = result.evaluation?.verdict;
  const review = verdict === 'review';
  // the verdict is spelled out and marked with a symbol, never shown by colour alone
  const near = verdict === 'near_miss';
  const [mark, title] = review ? ['≈', t('evReviewTitle')] : near ? ['≈', t('evNear')] : !result.correct ? ['✗', t('prWrong')] : verdict === 'almost' ? ['≈', t('evAlmost')] : ['✓', t('prRight')];
  const canReport = Boolean(w && result.submitted && result.exercise && !result.wrong && !result.correct);
  return (
    <div ref={ref} role="status" aria-live="polite" className={`anim-pop mt-5 rounded-[1.375rem] p-5 ${review || near ? 'bg-accent/30' : result.correct ? 'bg-good/12' : 'bg-bad/8'}`}>
      <p className="flex items-center gap-2 text-lg font-extrabold"><span aria-hidden="true" className={`grid size-7 place-items-center rounded-full text-base text-white ${review || near ? 'bg-ink' : result.correct ? 'bg-good' : 'bg-bad'}`}>{mark}</span>{title}{result.total && result.total > 1 ? ` · ${result.right}/${result.total}` : ''}</p>
      {note && <p className="mt-1 text-sm text-ink-soft">{note}</p>}
      <EvaluationExamples ev={result.evaluation} lang={lang} />
      {!result.correct && result.expected && w && !result.wrong && <p className="mt-1">{t('prAnswerWas')}: <b lang={/[\u3000-\u9fff]/.test(result.expected) ? lang : undefined}>{result.expected}</b></p>}
      {result.wrong && result.wrong.length > 0 && (
        <div className="mt-2">
          <p className="text-sm">{t('prMatchWrong')}</p>
          <ul className="mt-1 space-y-1">{result.wrong.map((x) => <li key={x.id}><Headword lemma={x.lemma} reading={x.reading} lang={x.lang} className="font-bold" /> — {meanings(x, tl).slice(0, 2).join(', ')}</li>)}</ul>
        </div>
      )}
      {w && !result.wrong && (
        <details className="mt-3">
          <summary className="cursor-pointer font-semibold"><Headword lemma={w.lemma} reading={w.reading} lang={w.lang} traditional={w.traditional} className="text-xl font-extrabold" /> · {meanings(w, tl).slice(0, 2).join(', ')}</summary>
          <div className="mt-3"><WordDetails word={w as Word} compact /></div>
        </details>
      )}
      {canReport && w && <ReportEvaluation vocabId={w.id} exercise={result.exercise!} answer={result.submitted!} verdict={verdict ?? 'incorrect'} />}
      <button ref={btn} type="button" className="btn-ink mt-4 min-h-13 w-full" onClick={onNext}>{last ? t('prFinish') : t('prNext')}</button>
    </div>
  );
}

export function Prompt({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="ticket on-ink px-6 pb-8 pt-6 text-center">
      {label && <p className="mb-2 text-sm text-white/70">{label}</p>}
      {children}
    </div>
  );
}

// --- input capability ---------------------------------------------------------------------------------------------------------
/** True when the primary pointer is a mouse/trackpad with hover: keyboard hints and number badges are only shown there. */
export function useFinePointer(): boolean {
  const q = '(hover: hover) and (pointer: fine)';
  const [fine, setFine] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(q).matches === true);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setFine(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return fine;
}
