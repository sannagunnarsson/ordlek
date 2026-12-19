import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { api } from '../../lib/api';
import { Headword, PosLabel, isCjk } from '../ui';
import { WordDetails, type Word } from '../play';
import { MemoryAids, FavoriteButton } from '../memory';
import { isImeComposing } from '../input/composition';
import { SpeakButton, useAnswer, Prompt, type ExerciseProps } from './common';

interface Back { vocabId: string; word: Word; note: { note: string; mnemonic: string } | null }

/** Self-graded flashcard. The back (meaning, examples) is fetched on flip, so it is never in the session payload. */
export function Flashcard({ item, lang, submit, onNext, sessionId }: ExerciseProps & { sessionId: string }) {
  const { t } = useT();
  const { result, busy, send } = useAnswer(submit);
  const [back, setBack] = useState<Back | null>(null);
  const [flipping, setFlipping] = useState(false);
  const [hint, setHint] = useState(false);
  const [reading, setReading] = useState(false);
  const front = item.front as { text?: string; gloss?: string; reading?: string | null; pos: string; asReading?: boolean };
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const flip = useCallback(async () => {
    if (back || flipping) return;
    setFlipping(true);
    try {
      setBack(await api<Back>(`/practice/sessions/${sessionId}/reveal`, { body: { item: item.n } }));
    } finally {
      setFlipping(false);
    }
  }, [back, flipping, item.n, sessionId]);

  const grade = useCallback(async (g: 1 | 2 | 3 | 4) => {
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
      else if (back && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); void grade(Number(e.key) as 1 | 2 | 3 | 4); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, flip, grade]);

  const cjk = isCjk(lang);
  const speakText = back?.word.lemma ?? (front.text && !front.asReading ? front.text : undefined);
  const GRADES: [1 | 2 | 3 | 4, string, string][] = [[1, t('prGradeAgain'), 'bg-bad/15'], [2, t('prGradeHard'), 'bg-paper-deep'], [3, t('prGradeGood'), 'bg-good/15'], [4, t('prGradeEasy'), 'bg-accent']];

  return (
    <div
      ref={root}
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
      <Prompt>
        <p className="mb-1 text-xs uppercase tracking-wide text-white/60"><PosLabel pos={front.pos} /> · {item.level}</p>
        {front.gloss ? (
          <p className="text-3xl font-extrabold leading-tight sm:text-4xl">{front.gloss}</p>
        ) : (
          <p lang={lang} className={`${cjk ? 'cjk' : ''} break-words text-5xl font-extrabold leading-tight sm:text-6xl`}>
            {reading && front.reading && cjk ? <Headword lemma={front.text!} reading={front.reading} lang={lang} /> : front.text}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-center gap-2 text-sm">
          {front.reading && cjk && !front.asReading && (
            <button type="button" className="chip bg-white/10 text-white ring-white/30 min-h-9" aria-pressed={reading} onClick={() => setReading((v) => !v)}>{t('prShowReading')}</button>
          )}
          {!back && item.hint && (
            <button type="button" className="chip bg-white/10 text-white ring-white/30 min-h-9" aria-expanded={hint} onClick={() => setHint((v) => !v)}>{t('prHint')}</button>
          )}
          {speakText && <SpeakButton text={speakText} lang={lang} />}
        </div>
        {hint && !back && <p lang={item.direction === 'target_meaning' ? lang : undefined} className="mt-3 text-white/80">{item.hint}</p>}
      </Prompt>

      {!back ? (
        <div className="mt-5">
          <button type="button" className="btn-ink w-full min-h-14 text-lg" disabled={flipping} onClick={() => void flip()}>{t('prFlip')}</button>
          <p className="mt-2 hidden text-center text-sm text-ink-soft sm:block">{t('prGradeHelp')}</p>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="panel p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Headword lemma={back.word.lemma} reading={back.word.reading} lang={lang} traditional={back.word.traditional} className="text-3xl font-extrabold" />
              </div>
              <FavoriteButton vocabId={back.vocabId} />
            </div>
            <div className="mt-3"><WordDetails word={back.word} compact /></div>
            {back.note && (back.note.note || back.note.mnemonic) && (
              <div className="mt-3 rounded-2xl bg-accent/30 p-3 text-sm">
                <p className="font-semibold">{t('prYourNote')}</p>
                {back.note.mnemonic && <p>{back.note.mnemonic}</p>}
                {back.note.note && <p>{back.note.note}</p>}
              </div>
            )}
            <div className="mt-3"><MemoryAids vocabId={back.vocabId} lang={lang} initiallyOpen={false} /></div>
          </div>
          {/* Sticky so the grade buttons stay reachable above a mobile keyboard / below a long card */}
          <div className="sticky bottom-24 z-10 grid grid-cols-4 gap-2 rounded-3xl bg-paper/90 p-1 backdrop-blur lg:bottom-4" role="group" aria-label={t('prGradeHelp')}>
            {GRADES.map(([g, label, tone]) => (
              <button key={g} type="button" disabled={busy} onClick={() => void grade(g)} className={`btn min-h-14 flex-col gap-0 px-1 ring-2 ring-ink ${tone}`}>
                <span className="text-base font-bold">{label}</span>
                <span className="text-xs opacity-60" aria-hidden="true">{g}</span>
              </button>
            ))}
          </div>
          <p className="text-center text-xs text-ink-soft">{t('prSwipeHelp')}</p>
        </div>
      )}
    </div>
  );
}
