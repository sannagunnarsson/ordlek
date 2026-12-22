// The day's lesson, one thing at a time over the whole screen: three words, then a sentence with one of them.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError, enqueue } from '../../lib/api';
import { useDraft } from '../../lib/draft';
import { fill } from '../../lib/fill';
import { useT } from '../../lib/i18n';
import { markLearned } from '../../lib/pwa';
import { nameOf, type Round } from '../../lib/round';
import { useSession } from '../../lib/session';
import { scriptProblem } from '../../../shared/ime/script';
import { EvaluationExamples, ReportEvaluation, ReportProblem, WORD_PROBLEMS, useEvaluationMessage, type Evaluation } from '../EvaluationNote';
import { TargetTextInput } from '../input/TargetTextInput';
import { Fold, Icon } from '../kit';
import { AboveLevelLabel, OtherSenseLabel, WordDetails, meanings, orderedExamples, type UserCard, type Word } from '../play';
import { SpeakIcon, useFinePointer } from '../practice/common';
import { ReadingText } from '../reading';
import { Headword, Shell, isCjk } from '../ui';
import { sentenceDraftKey, type MatchGroup, type Slot, type TodayData } from './types';

interface Props { data: TodayData; step: 'learn' | 'write'; duels: { g: MatchGroup; r: Round | null }[] | null; onData: (d: TodayData) => void; reload: () => Promise<void>; onSent: () => void }

export function Lesson({ data, step, duels, onData, reload, onSent }: Props) {
  const { t } = useT();
  const nav = useNavigate();
  const { state } = useLocation() as { state: { hub?: boolean } | null };
  const attempted = data.words.every((w) => w.status !== 'new');
  const firstNew = data.words.findIndex((w) => w.status === 'new');
  const [index, setIndex] = useState(firstNew >= 0 ? firstNew : 0);
  const writing = step === 'write' && attempted;
  const at = writing ? 3 : index;
  const close = () => (state?.hub ? nav(-1) : nav('/today', { replace: true }));
  const go = (i: number) => {
    window.scrollTo(0, 0);
    if (i < 3) setIndex(i);
    if (i === 3 !== writing) nav(`/today?step=${i === 3 ? 'write' : 'learn'}`, { replace: true, state });
  };
  const nextNew = data.words.findIndex((w, i) => i !== index && w.status === 'new');
  const patch = (slot: number, p: Partial<Slot>) => {
    const words = data.words.map((w) => (w.slot === slot ? { ...w, ...p } : w));
    onData({ ...data, words });
    if (words.every((w) => w.status !== 'new')) void reload(); // XP and completion come from the server
  };
  const s = data.words[index];
  // Who gets the sentence: the opponent in this language, never one from a group that plays in another.
  const first = duels?.flatMap((d) => d.g.exchanges).find((e) => e.role === 'author' && (e.lang ?? data.lang) === data.lang)?.translator ?? null;
  const onward = nextNew >= 0 ? { label: t('lsnNext'), go: () => go(nextNew) } : !data.sentence ? { label: t('lsnToWrite'), go: () => go(3) } : index < 2 ? { label: t('lsnNext'), go: () => go(index + 1) } : { label: t('lsnBackToday'), go: close };

  return (
    <Shell immersive>
      <div className="flex min-h-[calc(100dvh-env(safe-area-inset-top))] flex-col">
        <div className="sticky top-0 z-30 -mx-4 flex items-center gap-2 bg-paper px-4 py-2">
          <button type="button" className="btn-icon -ml-2" onClick={close} aria-label={t('lsnClose')}><Icon name="close" /></button>
          <ol className="flex flex-1 gap-1.5" aria-label={t('lsnProgress')}>
            {[0, 1, 2, 3].map((i) => {
              const done = i < 3 ? data.words[i]?.status !== 'new' : Boolean(data.sentence);
              const now = at === i;
              const label = `${i < 3 ? fill(t('lsnWord'), { n: i + 1 }) : t('lsnSentence')}, ${t(now ? 'lsnState_now' : done ? 'lsnState_done' : 'lsnState_todo')}`;
              return (
                <li key={i} className="flex-1">
                  <button type="button" className="grid min-h-11 w-full items-center disabled:cursor-default" aria-label={label} aria-current={now ? 'step' : undefined} disabled={i === 3 && !attempted} onClick={() => go(i)}>
                    <span className={`h-2.5 w-full rounded-full transition-colors duration-300 ${done ? 'bg-ink' : now ? 'bg-accent ring-[1.5px] ring-ink' : 'bg-paper-deep'} ${done && now ? 'outline outline-2 outline-offset-2 outline-ink' : ''}`} />
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        {writing ? (
          data.sentence ? <Sent data={data} onClose={close} /> : <Write key={data.lang} data={data} to={first} onSent={onSent} />
        ) : s && <WordStep key={s.word.id} s={s} lang={data.lang} onPatch={(p) => patch(s.slot, p)} onReplaced={() => void reload()} onward={onward} />}
      </div>
    </Shell>
  );
}

/** The one action of the moment, always in the same place above the thumb. */
const Dock = ({ children }: { children: ReactNode }) => <div className="sticky bottom-0 z-20 -mx-4 mt-auto flex gap-2 bg-paper px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{children}</div>;

// ---------------------------------------------------------------------------
// One word

type Tone = 'right' | 'near' | 'wrong' | 'shown';
const TONE: Record<Tone, { box: string; dot: string; icon: 'check' | 'close' | 'eye' | null }> = {
  right: { box: 'bg-good/12', dot: 'bg-good', icon: 'check' }, near: { box: 'bg-accent/30', dot: 'bg-ink', icon: null },
  wrong: { box: 'bg-bad/8', dot: 'bg-bad', icon: 'close' }, shown: { box: 'bg-white', dot: 'bg-ink', icon: 'eye' },
};

function WordStep({ s, lang, onPatch, onReplaced, onward }: { s: Slot; lang: string; onPatch: (p: Partial<Slot>) => void; onReplaced: () => void; onward: { label: string; go: () => void } }) {
  const { t, err } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const fine = useFinePointer();
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [unsure, setUnsure] = useState<Word | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [judged, setJudged] = useState<{ answer: string; verdict: string; evaluation?: Evaluation } | null>(null);
  const message = useEvaluationMessage();
  const nextRef = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  const done = s.status !== 'new';
  useEffect(() => { if (done && answered.current) nextRef.current?.focus({ preventScroll: true }); }, [done]);

  async function call(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError((e as ApiError).code); } finally { setBusy(false); }
  }
  const check = (e: FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) return;
    const clientKey = `${s.word.id}:${Date.now()}`;
    void call(async () => {
      try {
        const r = await api<{ verdict: Slot['status'] | 'unsure'; method: string; explanation: string | null; answer?: string; word: Word; evaluation?: Evaluation }>(`/today/words/${s.slot}/answer`, { body: { answer, clientKey, lang } });
        answered.current = true;
        if (r.verdict === 'unsure') {
          if (r.answer) setAnswer(r.answer); // the answer locked in before the meaning was shown
          setUnsure(r.word);
          return;
        }
        setNote(r.method === 'ai' ? `${t('aiJudged')}${r.explanation ? ': ' + r.explanation : ''}` : message(r.evaluation, answer, r.word) ?? (r.method === 'dictionary_typo' ? t('typoNote') : null));
        setJudged({ answer, verdict: r.evaluation?.verdict ?? r.verdict, evaluation: r.evaluation });
        onPatch({ status: r.verdict, lastAnswer: answer, word: r.word });
      } catch (e2) {
        if ((e2 as ApiError).status !== 0) throw e2;
        enqueue({ path: `/today/words/${s.slot}/answer`, body: { answer, clientKey, lang } });
        setQueued(true);
      }
    });
  };
  const self = (correct: boolean) => call(async () => {
    const r = await api<{ verdict: Slot['status']; word: Word }>(`/today/words/${s.slot}/self`, { body: { correct, lang } });
    setUnsure(null);
    onPatch({ status: r.verdict, lastAnswer: answer, word: r.word });
  });
  const reveal = () => call(async () => {
    const r = await api<{ word: Word }>(`/today/words/${s.slot}/reveal`, { body: { lang } });
    answered.current = true;
    onPatch({ status: 'revealed', word: r.word });
  });
  const known = () => call(async () => { await api(`/today/words/${s.slot}/known`, { body: { lang } }); onReplaced(); });

  const near = judged?.verdict === 'near_miss' || judged?.verdict === 'review';
  const tone: Tone = s.status === 'correct' ? 'right' : s.status === 'revealed' ? 'shown' : near ? 'near' : 'wrong';
  const title = s.status === 'correct' ? t('lsnRight') : s.status === 'revealed' ? t('lsnShown') : near ? t('lsnAlmost') : t('lsnWrong');
  const shown = unsure ?? (done && s.word.translations ? s.word : null);
  const means = shown ? meanings(shown, tl) : [];
  const ex = shown ? orderedExamples(shown, tl)[0] : undefined;
  const wrote = judged?.answer ?? s.lastAnswer ?? '';
  const cjk = isCjk(lang);

  return (
    <div className="anim-step flex flex-1 flex-col">
      <div className="ticket on-ink relative mt-1 flex min-h-36 items-center px-14 py-6 lg:mt-[7vh] [@media(max-height:620px)]:min-h-24 [@media(max-height:620px)]:py-3 sm:min-h-52">
        <h1 className={`min-w-0 flex-1 text-center font-extrabold leading-tight tracking-tight text-accent [overflow-wrap:anywhere] ${cjk ? 'text-[clamp(3.25rem,15vw,5.5rem)]' : s.word.lemma.length > 11 ? 'text-[clamp(2rem,9vw,4rem)]' : 'text-[clamp(2.75rem,13vw,5rem)]'}`}>
          <Headword lemma={s.word.lemma} reading={s.word.reading} lang={lang} traditional={s.word.traditional} />
        </h1>
        <SpeakIcon text={s.word.lemma} lang={lang} className="absolute right-3 top-3 text-white hover:bg-white/15" />
      </div>

      {!done && !unsure && (
        <form onSubmit={check} className="mt-6">
          <label htmlFor={`a-${s.slot}`} className="label text-lg">{t('lsnAsk')}</label>
          <div className="flex gap-2">
            <input id={`a-${s.slot}`} className="field min-w-0 flex-1" value={answer} onChange={(e) => setAnswer(e.target.value)} autoFocus={fine} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120} enterKeyHint="done" />
            <button className="btn-ink min-h-13 shrink-0" disabled={busy || !answer.trim()}>{t('check')}</button>
          </div>
          <div className="-ml-3 mt-2 flex flex-wrap">
            <button type="button" onClick={reveal} disabled={busy} className="btn-quiet">{t('showAnswer')}</button>
            <button type="button" onClick={known} disabled={busy} className="btn-quiet">{t('iKnowThis')}</button>
          </div>
          {s.replaced && <p className="meta">{t('replacedWord')}</p>}
        </form>
      )}

      <div aria-live="polite" className="mt-4 space-y-3 pb-3">
        {queued && !done && <p className="surface p-4 font-semibold">{t('lsnOffline')}</p>}
        {error && <p role="alert" className="text-bad">{err(error)}</p>}
        {shown && (
          <>
            <div className={`${done ? 'anim-pop' : ''} rounded-[1.375rem] p-5 ${done ? TONE[tone].box : 'bg-white'}`}>
              <p className="flex items-center gap-2.5 text-lg font-extrabold">
                {done && <span aria-hidden="true" className={`grid size-7 place-items-center rounded-full text-white ${TONE[tone].dot}`}>{TONE[tone].icon ? <Icon name={TONE[tone].icon!} size={16} weight={3} /> : '≈'}</span>}
                {done ? title : t('lsnSelf')}
              </p>
              {wrote && s.status !== 'correct' && <p className="mt-1 text-ink-soft">{fill(t('lsnYou'), { answer: wrote || answer })}</p>}
              {unsure && !done && answer && <p className="mt-1 text-ink-soft">{fill(t('lsnYou'), { answer })}</p>}
              <p className="mt-3 text-ink-soft">{t('lsnMeans')}</p>
              <p className="text-2xl font-bold leading-tight [overflow-wrap:anywhere]">{means[0] ?? '–'}</p>
              {means.length > 1 && <p className="mt-0.5 text-ink-soft">{means.slice(1, 4).join(', ')}</p>}
              {note && <p className="mt-3">{note}</p>}
              {judged && <EvaluationExamples ev={judged.evaluation} lang={lang} />}
            </div>
            {ex && !judged?.evaluation?.near && (
              <div className="px-5">
                <OtherSenseLabel ex={ex} tl={tl} /><AboveLevelLabel ex={ex} />
                <ReadingText text={ex.text} lang={lang} pinyin={ex.pinyin} ruby={ex.ruby} className="text-lg font-semibold" />
                <p className="text-ink-soft">{ex.translations?.[tl] ?? ex.translation}</p>
              </div>
            )}
          </>
        )}
        {done && s.word.translations && (
          <div className="px-5">
            {judged && s.status === 'incorrect' && <ReportEvaluation vocabId={s.word.id} exercise="daily_meaning" answer={judged.answer} verdict={judged.verdict} />}
            <Fold title={t('moreAboutWord')} className="border-t border-line">
              <h2 className="sr-only">{t('moreAboutWord')}</h2>
              <WordDetails word={s.word} meaning={false} />
              <ReportProblem vocabId={s.word.id} exercise="daily_word" categories={WORD_PROBLEMS} label={t('rpProblem')} />
            </Fold>
          </div>
        )}
      </div>

      {unsure && !done && (
        <Dock>
          <button className="btn-ink min-h-13 flex-1" disabled={busy} onClick={() => void self(true)}>{t('iGotIt')}</button>
          <button className="btn-ghost min-h-13 flex-1" disabled={busy} onClick={() => void self(false)}>{t('iMissedIt')}</button>
        </Dock>
      )}
      {(done || queued) && <Dock><button ref={nextRef} className="btn-ink min-h-14 flex-1 text-lg" onClick={onward.go}>{onward.label}</button></Dock>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The sentence

interface CheckResult {
  word: { found: boolean; matched?: string };
  grammar: { hasIssues: boolean; corrected: string; summary: string; issues: { original: string; suggestion: string; explanation: string }[] } | null;
  grammarStatus: 'ok' | 'unavailable' | 'quota' | 'error' | 'skipped';
}

function Write({ data, to, onSent }: { data: TodayData; to: UserCard | null; onSent: () => void }) {
  const { t, err } = useT();
  const { me } = useSession();
  const tl = me?.translationLang ?? 'en';
  const [d, set, clear] = useDraft(sentenceDraftKey(me?.id, data), { vocabId: data.words[0]?.word.id ?? '', text: '', intended: '', original: null as string | null });
  const vocabId = data.words.some((w) => w.word.id === d.vocabId) ? d.vocabId : data.words[0]?.word.id ?? '';
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const chosen = data.words.find((w) => w.word.id === vocabId)?.word;
  const todayLemmas = useMemo(() => data.words.map((w) => w.word.lemma), [data.words]);
  const targetWords = useMemo(() => data.words.map((w) => ({ lemma: w.word.lemma, traditional: w.word.traditional, reading: w.word.reading })), [data.words]);
  // zh needs confirmed characters, ja kana/kanji; unconverted pinyin/romaji or an open IME composition blocks sending.
  const script = d.text.trim() ? scriptProblem(data.lang, d.text) : null;
  const blocked = pending || Boolean(script);
  const name = to ? nameOf(to) : null;
  const g = check?.grammar;

  async function runCheck() {
    setBusy(true);
    setError(null);
    try {
      setCheck(await api<CheckResult>('/sentences/check', { body: { vocabId, text: d.text, intendedTranslation: d.intended, grammar: true, lang: data.lang } }));
    } catch (e) { setError((e as ApiError).code); } finally { setBusy(false); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api('/sentences', { body: { vocabId, text: d.text, originalText: d.original ?? undefined, intendedTranslation: d.intended, feedback: check?.grammar ?? null, lang: data.lang } });
      clear();
      markLearned();
      onSent();
    } catch (e2) {
      setError((e2 as ApiError).code);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={send} className="anim-step flex flex-1 flex-col">
      <div className="space-y-6 pb-6 pt-2">
        <div>
          <h1 className="h1">{t('wrTitle')}</h1>
          <p className="mt-1 text-ink-soft">{name ? fill(t('wrFor'), { name }) : t('wrForNone')}</p>
        </div>
        <fieldset>
          <legend className="label">{t('wrWord')}</legend>
          <div className="flex flex-wrap gap-2">
            {data.words.map((w) => (
              <label key={w.word.id} className={`pick has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 ${vocabId === w.word.id ? 'pick-on' : ''}`}>
                <input type="radio" name="word" value={w.word.id} checked={vocabId === w.word.id} onChange={() => { set({ vocabId: w.word.id }); setCheck(null); }} className="sr-only" />
                <span lang={data.lang} className={`text-lg font-extrabold ${isCjk(data.lang) ? 'cjk' : ''}`}>{w.word.lemma}</span>
                <span className="text-sm font-medium opacity-80">{meanings(w.word, tl)[0]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TargetTextInput
          id="sentence" lang={data.lang} label={t('writeSentence')} value={d.text} placeholder={t('sentencePlaceholder')}
          onChange={(v) => { set({ text: v }); setCheck(null); }} onPendingChange={setPending} maxLength={400} required
          tiles={isCjk(data.lang)} boost={todayLemmas} targetWords={isCjk(data.lang) ? targetWords : undefined}
        />
        <button type="button" className="btn-ghost" onClick={runCheck} disabled={busy || blocked || d.text.trim().length < 2}>{t('checkSentence')}</button>
        <div aria-live="polite" className="space-y-3 empty:hidden">
          {check && (
            <>
              <p className="flex items-start gap-2 font-semibold">
                <span aria-hidden="true" className={`grid size-6 shrink-0 place-items-center rounded-full text-white ${check.word.found ? 'bg-good' : 'bg-bad'}`}><Icon name={check.word.found ? 'check' : 'close'} size={14} weight={3} /></span>
                {check.word.found ? `${t('wordFound')}${check.word.matched && check.word.matched !== chosen?.lemma ? ` (${check.word.matched})` : ''}` : t('wordMissing')}
              </p>
              {check.grammarStatus !== 'ok' && check.grammarStatus !== 'skipped' && <p className="meta">{t(check.grammarStatus === 'quota' ? 'grammarQuota' : check.grammarStatus === 'error' ? 'grammarError' : 'grammarUnavailable')}</p>}
              {g && !g.hasIssues && <p>{t('noIssues')} <span className="meta">({t('aiJudged')})</span></p>}
              {g?.hasIssues && (
                <div className="surface p-4">
                  <p className="meta">{t('suggestion')} · {t('aiJudged')}</p>
                  <p lang={data.lang} className="text-xl font-semibold">{g.corrected}</p>
                  {g.summary && <p className="mt-1">{g.summary}</p>}
                  <ul className="mt-2 space-y-1 text-sm">{g.issues.map((i, k) => <li key={k}><s>{i.original}</s> → <strong>{i.suggestion}</strong>: {i.explanation}</li>)}</ul>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-ink" onClick={() => { set({ original: d.text, text: g.corrected }); setCheck({ ...check, grammar: { ...g, hasIssues: false } }); }}>{t('useSuggestion')}</button>
                    <button type="button" className="btn-ghost" onClick={() => setCheck({ ...check, grammar: null, grammarStatus: 'skipped' })}>{t('keepMine')}</button>
                  </div>
                </div>
              )}
            </>
          )}
          {(pending || script) && <p className="font-semibold">{pending ? t('pendingBlock') : script === 'ja_needs_kana' ? t('needKana') : t('needHanzi')}</p>}
          {error && <p role="alert" className="text-bad">{err(error)}</p>}
        </div>
        <div>
          <label className="label" htmlFor="intended">{t('wrMeaning')}</label>
          <textarea id="intended" rows={2} className="field" value={d.intended} onChange={(e) => set({ intended: e.target.value })} maxLength={600} required aria-describedby="intended-help" />
          <p id="intended-help" className="meta mt-1">{name ? fill(t('wrMeaningHelp'), { name }) : t('wrMeaningHelpNone')}</p>
        </div>

      </div>
      <Dock>
        <button className="btn-ink min-h-14 min-w-0 flex-1 text-lg" disabled={busy || blocked || d.text.trim().length < 2 || !d.intended.trim()}>{name ? fill(t('wrSend'), { name }) : t('wrSave')}</button>
      </Dock>
    </form>
  );
}

function Sent({ data, onClose }: { data: TodayData; onClose: () => void }) {
  const { t } = useT();
  const s = data.sentence!;
  const w = data.words.find((x) => x.word.id === s.vocabId)?.word;
  return (
    <div className="anim-step flex flex-1 flex-col">
      <h1 className="h1 mb-4 mt-2">{t('hbYourSentence')}</h1>
      <div className="ticket on-ink px-6 py-6">
        <p lang={data.lang} className={`text-2xl font-semibold leading-snug text-accent [overflow-wrap:anywhere] ${isCjk(data.lang) ? 'cjk' : ''}`}>{s.text}</p>
        <p className="mt-2 text-white/80">{s.intendedTranslation}</p>
        {w && <p className="mt-3 text-sm text-white/65"><Headword lemma={w.lemma} reading={w.reading} lang={data.lang} /></p>}
      </div>
      <Dock><button className="btn-ink min-h-14 flex-1 text-lg" onClick={onClose}>{t('lsnBackToday')}</button></Dock>
    </div>
  );
}
