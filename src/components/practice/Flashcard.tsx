import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { api } from '../../lib/api';
import { Headword, PosLabel, isCjk } from '../ui';
import { meanings, orderedExamples, OtherSenseLabel, type Word } from '../play';
import { MemoryAids, FavoriteButton } from '../memory';
import { ReadingText } from '../reading';
import { isImeComposing } from '../input/composition';
import { SpeakButton, useAnswer, useFinePointer, Prompt, fill, type ExerciseProps } from './common';
import { WordMore } from './WordMore';
import { formatInterval } from './interval';

interface Back { vocabId: string; word: Word; note: { note: string; mnemonic: string } | null; intervals: Record<1 | 2 | 3 | 4, number> | null; replay: boolean }
type G = 1 | 2 | 3 | 4;

/**
 * Self-graded flashcard. Front: the prompt only. Back: word, pronunciation, main meaning, one example, the memory aid and the
 * four grades with the real next interval; everything else sits under "Mer om ordet". The back is fetched on flip, so it is
 * never in the session payload. The grade bar is a sticky last child (not an overlay), so it reserves its own space and never
 * hides content, and it clears the bottom safe area.
 */
export function Flashcard({ item, lang, submit, onNext, sessionId }: ExerciseProps & { sessionId: string }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const fine = useFinePointer();
  const { result, busy, send } = useAnswer(submit);
  const [back, setBack] = useState<Back | null>(null);
  const [flipping, setFlipping] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hint, setHint] = useState(false);
  const [reading, setReading] = useState(false);
  const front = item.front as { text?: string; gloss?: string; reading?: string | null; pos: string; asReading?: boolean };
  const touch = useRef<{ x: number; y: number } | null>(null);
  const backRef = useRef<HTMLDivElement>(null);

  const flip = useCallback(async () => {
    if (back || flipping) return;
    setFlipping(true);
    setFailed(false);
    try {
      setBack(await api<Back>(`/practice/sessions/${sessionId}/reveal`, { body: { item: item.n } }));
    } catch {
      setFailed(true);
    } finally {
      setFlipping(false);
    }
  }, [back, flipping, item.n, sessionId]);
  useEffect(() => { if (back) backRef.current?.focus({ preventScroll: true }); }, [back]);

  const grade = useCallback(async (g: G) => {
    if (!back || busy || result) return;
    await send({ item: item.n, grade: g });
    onNext();
  }, [back, busy, result, send, item.n, onNext]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isImeComposing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, button, a, summary, [contenteditable="true"]')) return;
      if ((e.key === ' ' || e.key === 'Enter') && !back) { e.preventDefault(); void flip(); }
      else if (back && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); void grade(Number(e.key) as G); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, flip, grade]);

  const cjk = isCjk(lang);
  const speakText = back?.word.lemma ?? (front.text && !front.asReading ? front.text : undefined);
  const GRADES: [G, string, string][] = [[1, t('prGradeAgain'), 'bg-bad/20'], [2, t('prGradeHard'), 'bg-paper-deep'], [3, t('prGradeGood'), 'bg-good/25'], [4, t('prGradeEasy'), 'bg-accent']];
  const w = back?.word;
  const ex = w ? orderedExamples(w, tl)[0] : undefined;
  const exTr = ex ? ex.translations?.[tl] ?? ex.translation : null;

  return (
    <div
      className="flex flex-1 flex-col"
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const s = touch.current;
        touch.current = null;
        if (!s || !back) return;
        const dx = e.changedTouches[0].clientX - s.x;
        const dy = e.changedTouches[0].clientY - s.y;
        if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 2) void grade(dx > 0 ? 3 : 1);
      }}
    >
      <div className="flex-1 space-y-4 pb-4">
        <div onClick={() => { if (!back) void flip(); }}>
          <Prompt>
            <p className="mb-1 text-sm text-white/70"><PosLabel pos={front.pos} /> · {item.level}</p>
            {front.gloss ? (
              <p className="text-3xl font-extrabold leading-tight sm:text-4xl">{front.gloss}</p>
            ) : (
              <p lang={lang} className={`${cjk ? 'cjk' : ''} break-words text-5xl font-extrabold leading-tight sm:text-6xl`}>
                {reading && front.reading && cjk ? <Headword lemma={front.text!} reading={front.reading} lang={lang} /> : front.text}
              </p>
            )}
            <div className="mt-4 flex flex-wrap justify-center gap-2 text-sm" onClick={(e) => e.stopPropagation()}>
              {front.reading && cjk && !front.asReading && !back && (
                <button type="button" className="btn min-h-11 bg-white/15 text-white" aria-pressed={reading} onClick={() => setReading((v) => !v)}>{t('prShowReading')}</button>
              )}
              {!back && item.hint && (
                <button type="button" className="btn min-h-11 bg-white/15 text-white" aria-expanded={hint} onClick={() => setHint((v) => !v)}>{t('prHint')}</button>
              )}
              {speakText && <SpeakButton text={speakText} lang={lang} />}
            </div>
            {hint && !back && <p lang={item.direction === 'target_meaning' ? lang : undefined} className="mt-3 text-white/80">{item.hint}</p>}
          </Prompt>
        </div>

        {back && w && (
          <div ref={backRef} tabIndex={-1} aria-label={t('prMeaningLabel')} className="space-y-3">
            <div className="panel space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Headword lemma={w.lemma} reading={w.reading} lang={lang} traditional={w.traditional} className="text-3xl font-extrabold" />
                  <p className="mt-1 text-xl font-bold leading-snug">{meanings(w, tl)[0] ?? '—'}</p>
                </div>
                <FavoriteButton vocabId={back.vocabId} icon />
              </div>
              {ex && (
                <div className="well p-4">
                  <OtherSenseLabel ex={ex} tl={tl} className="mb-1" />
                  <ReadingText text={ex.text} lang={w.lang} pinyin={ex.pinyin} ruby={ex.ruby} className="text-lg" />
                  {exTr && <p className="text-ink-soft">{exTr}</p>}
                </div>
              )}
            </div>
            <MemoryAids vocabId={back.vocabId} lang={lang} initiallyOpen={false} />
            <details className="group surface px-4">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold">
                {t('prMoreAbout')}
                <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true" className="chev"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              </summary>
              <div className="pb-4 pt-1"><WordMore word={w} note={back.note} /></div>
            </details>
          </div>
        )}
      </div>

      {/* Sticky last child: takes its own space in the flow, so nothing scrolls underneath it. */}
      <div className="sticky bottom-0 z-20 -mx-4 bg-paper px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        {!back ? (
          <>
            {failed && <p role="alert" className="mb-2 text-center font-semibold text-bad">{t('prFlipFailed')}</p>}
            <button type="button" className="btn-ink min-h-14 w-full text-lg" disabled={flipping} onClick={() => void flip()}>{t(failed ? 'retry' : 'prFlip')}</button>
            <p className="mt-1 text-center text-xs text-ink-soft">{fine ? t('prKeysHint') : t('prFlipHint')}</p>
          </>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2" role="group" aria-label={t('prGradeHelp')}>
              {GRADES.map(([g, label, tone]) => {
                const next = back.intervals ? formatInterval(back.intervals[g], ui) : null;
                return (
                  <button key={g} type="button" disabled={busy} onClick={() => void grade(g)} aria-label={next ? `${label}, ${fill(t('prNextIn'), { t: next })}` : label}
                    className={`btn min-h-16 min-w-0 flex-col gap-0 px-1 ${tone}`}>
                    <span className="text-base font-bold leading-tight">{label}</span>
                    {next && <span className="text-xs font-medium tabular-nums opacity-70" aria-hidden="true">{next}</span>}
                    {fine && <span className="text-xs opacity-70" aria-hidden="true">{g}</span>}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-center text-xs text-ink-soft">{back.replay ? t('prNoSchedule') : fine ? t('prKeysHint') : t('prSwipeHint2')}</p>
          </>
        )}
      </div>
    </div>
  );
}
