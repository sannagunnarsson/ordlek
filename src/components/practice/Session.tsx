import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { api, ApiError } from '../../lib/api';
import { ErrorNote } from '../ui';
import { Flashcard } from './Flashcard';
import { Build, Characters, Gap, Listen, Match, Tones, Translate } from './Exercises';
import { fill, type Submit } from './common';
import type { AnswerResult, FinishData, SessionData } from './types';

const TIMED_SECONDS = 90;

export function Session({ session, onFinished, onQuit }: { session: SessionData; onFinished: (f: FinishData) => void; onQuit: () => void }) {
  const { t } = useT();
  const [i, setI] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const answered = useRef(0);
  const finishing = useRef(false);
  const timed = session.mode === 'timed';
  const [left, setLeft] = useState(TIMED_SECONDS);
  const total = session.items.length;
  const item = session.items[i];
  const heading = useRef<HTMLHeadingElement>(null);

  const finish = useCallback(async () => {
    if (finishing.current) return;
    finishing.current = true;
    try {
      if (answered.current === 0) return onQuit();
      onFinished(await api<FinishData>(`/practice/sessions/${session.id}/finish`, { body: {} }));
    } catch (e) {
      finishing.current = false;
      setError(e instanceof ApiError ? e.code : 'server_error');
    }
  }, [onFinished, onQuit, session.id]);

  useEffect(() => {
    if (!timed) return;
    const id = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(id);
  }, [timed]);
  useEffect(() => { if (timed && left <= 0) void finish(); }, [timed, left, finish]);
  useEffect(() => { heading.current?.focus(); }, [i]);

  const submit: Submit = useCallback(async (body) => {
    const r = await api<AnswerResult>(`/practice/sessions/${session.id}/answer`, { body });
    if (!r.alreadyAnswered) answered.current += 1;
    return r;
  }, [session.id]);
  const next = useCallback(() => (i + 1 >= total ? void finish() : setI((x) => x + 1)), [i, total, finish]);

  // Enter moves on from a result panel only through its own (focused) button; no global handler, so typing never skips ahead.
  const props = { item, lang: session.lang, submit, onNext: next, last: i + 1 >= total };
  return (
    <section aria-labelledby="pr-progress">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 id="pr-progress" ref={heading} tabIndex={-1} className="text-sm font-semibold text-ink-soft">{fill(t('prQuestion'), { i: i + 1, n: total })}</h1>
        {timed && <p className={`font-extrabold tabular-nums ${left <= 10 ? 'text-bad' : ''}`} role="timer" aria-label={t('prTimeLeft')}>{Math.max(0, left)} s</p>}
        <button type="button" className="btn-quiet" onClick={() => void finish()}>{t('prQuit')}</button>
      </div>
      <div className="mb-5 h-2 overflow-hidden rounded-full bg-paper-deep" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={i} aria-label={fill(t('prQuestion'), { i: i + 1, n: total })}>
        <div className="h-full rounded-full bg-ink transition-[width]" style={{ width: `${(i / total) * 100}%` }} />
      </div>
      {error && <ErrorNote code={error} />}
      {timed && left <= 0 && <p role="alert" className="mb-3 font-bold">{t('prTimeUp')}</p>}
      <div key={item.n}>
        {item.kind === 'flashcard' && <Flashcard {...props} sessionId={session.id} />}
        {item.kind === 'translate' && <Translate {...props} />}
        {item.kind === 'gap' && <Gap {...props} />}
        {item.kind === 'build' && <Build {...props} />}
        {item.kind === 'match' && <Match {...props} />}
        {item.kind === 'tones' && <Tones {...props} />}
        {item.kind === 'characters' && <Characters {...props} />}
        {(item.kind === 'listen' || item.kind === 'dictation') && <Listen {...props} />}
      </div>
    </section>
  );
}
