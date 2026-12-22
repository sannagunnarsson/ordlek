import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { InstallBanner, PushInvite } from '../components/Install';
import { hasLearned } from '../lib/pwa';
import { isInstalled } from '../lib/platform';
import { EvaluationExamples, ReportEvaluation, ReportProblem, WORD_PROBLEMS, useEvaluationMessage, type Evaluation } from '../components/EvaluationNote';
import { Link } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError, enqueue } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Avatar, Mascot } from '../components/art';
import { LangScene } from '../components/scenes';
import { ReadingText, ReadingToggle } from '../components/reading';
import { ErrorNote, Headword, LANG_NAME, Shell, Spinner, isCjk } from '../components/ui';
import { ExchangeCard, WordDetails, meanings, type Exchange, type UserCard, type Word } from '../components/play';
import type { Stats } from '../components/StatsBlock';
import { TargetTextInput } from '../components/input/TargetTextInput';
import { scriptProblem } from '../../shared/ime/script';

interface Slot { slot: number; status: 'new' | 'correct' | 'incorrect' | 'revealed'; lastAnswer: string | null; replaced: boolean; word: Word }
interface TodayData {
  lang: string; day: string; level: string; source: string; groupId: string | null; groupName?: string | null; words: Slot[]; completed: boolean; streakToday: boolean; ai: boolean;
  sentence: { id: string; text: string; intendedTranslation: string; vocabId: string; wordFound: boolean } | null;
  progress: { xp: number; todayXp: number; level: number; into: number; span: number; streak: { current: number; longest: number } };
}
interface MatchGroup {
  group: { id: string; name: string; members: number }; day: string; week: string; scores: Record<string, number>; msLeft: number;
  exchanges: Exchange[]; unmatchedReason: string | null;
}
type StageKey = 'learn' | 'create' | 'duel' | 'results';
type StageState = 'done' | 'open' | 'waiting' | 'locked';
type DuelState = 'loading' | 'error' | 'none' | 'alone' | 'nomatch' | 'turn' | 'waitingThem' | 'pending' | 'disputed' | 'complete';

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
const nameOf = (u: UserCard) => u.displayName || u.username;

/** The group whose duel is shown first: the one with a match today, else the first. */
function primaryGroup(groups: MatchGroup[]) {
  return groups.find((g) => g.exchanges.length > 0) ?? groups[0] ?? null;
}

function duelStateOf(groups: MatchGroup[] | null, failed: boolean): DuelState {
  if (failed) return 'error';
  if (!groups) return 'loading';
  const g = primaryGroup(groups);
  if (!g) return 'none';
  if (g.exchanges.length === 0) return g.group.members <= 1 ? 'alone' : 'nomatch';
  const mine = g.exchanges.find((e) => e.role === 'translator');
  const theirs = g.exchanges.find((e) => e.role === 'author');
  if (mine && mine.sentence && !mine.translation) return 'turn';
  const all = [mine, theirs].filter(Boolean) as Exchange[];
  if (all.some((e) => e.appeals.some((a) => a.status !== 'resolved'))) return 'disputed';
  if (all.some((e) => e.evaluation?.verdict === 'pending')) return 'pending';
  if ((mine && !mine.translation) || (theirs && !theirs.translation)) return 'waitingThem';
  return 'complete';
}

/**
 * Where today's sentence is, from the server's matches (never from the mere fact that it was saved):
 *   delivered - assigned to an opponent who will translate it (names them)
 *   saved     - stored; no opponent has it (alone in the group, no compatible partner, or no group)
 *   unknown   - matches still loading or failed
 */
type Delivery = { kind: 'delivered'; to: string[] } | { kind: 'saved' } | { kind: 'unknown' };
function deliveryOf(groups: MatchGroup[] | null): Delivery {
  if (!groups) return { kind: 'unknown' };
  const to = groups.flatMap((g) => g.exchanges.filter((e) => e.role === 'author' && e.sentence).map((e) => nameOf(e.translator)));
  return to.length ? { kind: 'delivered', to: [...new Set(to)] } : { kind: 'saved' };
}

export function Today() {
  const { t, lang: ui } = useT();
  const { me, setMe } = useSession();
  const today = useApi<TodayData>('/today', [me?.activeLang]);
  const matches = useApi<{ groups: MatchGroup[] }>('/matches/today', [me?.activeLang]);
  const stats = useApi<Stats>('/stats', [today.data?.completed]);
  const [stage, setStage] = useState<StageKey | null>(null);
  const data = today.data;

  const duel = duelStateOf(matches.data?.groups ?? null, Boolean(matches.error && !matches.data));
  const attempted = data ? data.words.every((w) => w.status !== 'new') : false;
  const states: Record<StageKey, StageState> = {
    learn: attempted ? 'done' : 'open',
    create: data?.sentence ? 'done' : attempted ? 'open' : 'locked',
    duel: duel === 'complete' ? 'done' : duel === 'waitingThem' || duel === 'pending' || duel === 'disputed' ? 'waiting' : 'open',
    results: data?.completed ? 'done' : 'open',
  };
  const firstOpen: StageKey = !attempted ? 'learn' : !data?.sentence ? 'create' : duel === 'turn' ? 'duel' : 'results';
  const current = stage ?? firstOpen;

  // Switching language starts the flow over at that language's first open step.
  useEffect(() => setStage(null), [me?.activeLang]);

  if (today.loading && !data) return <Shell><Spinner /></Shell>;
  if (today.error && !data) return <Shell><div className="space-y-3"><p className="font-bold">{t('loadFailedToday')}</p><ErrorNote code={today.error.code} onRetry={today.reload} /></div></Shell>;
  if (!data) return null;
  const p = data.progress;
  const idle = data.completed || data.words.every((w) => w.status === 'new');
  const patchSlot = (slot: number, patch: Partial<Slot>) => {
    // stay on Learn so the last answer's feedback stays visible; the learner moves on with its Next button
    setStage((cur) => cur ?? 'learn');
    const words = data.words.map((w) => (w.slot === slot ? { ...w, ...patch } : w));
    today.setData({ ...data, words });
    if (words.every((w) => w.status !== 'new')) today.reload(); // refresh XP and completion from the server
  };
  const reloadAll = () => { today.reload(); matches.reload(); };

  async function switchLang(l: string) {
    if (!me || l === me.activeLang) return;
    try {
      setMe(await api('/me', { method: 'PATCH', body: { activeLang: l } }));
    } catch {
      /* stays on the current language; the selector shows it */
    }
  }

  const headline = data.completed ? t('personalDone') : t('todayTitle');
  const mood = data.completed ? (duel === 'complete' ? 'celebrate' : 'happy') : attempted ? 'thinking' : 'wave';

  const aside = (
    <div className="sticky top-5 space-y-4">
      <div className="rounded-[28px] bg-deep p-5 text-white">
        <p className="text-white/70">{t('streak')}</p>
        <p className="text-6xl font-extrabold tracking-tight">{p.streak.current}<span className="ml-2 text-xl font-semibold text-white/70">{noun(p.streak.current)}</span></p>
        <p className="mt-1 text-sm text-white/70">{data.streakToday ? t('streakSafe') : fill(t('longestStreak'), { n: p.streak.longest })}</p>
      </div>
      <LevelCard p={p} />
      {stats.data && <WeekStrip stats={stats.data} />}
    </div>
  );
  function noun(c: number) {
    return ui === 'sv' ? (c === 1 ? 'dag' : 'dagar') : c === 1 ? 'day' : 'days';
  }

  return (
    <Shell aside={aside}>
      <LangScene lang={data.lang} className="mb-5 min-h-[168px] sm:min-h-[200px]">
        <div className="p-4 sm:p-5">
          <LangPicker value={data.lang} langs={me?.languages ?? []} onChange={switchLang} level={data.level} />
        </div>
      </LangScene>
      <div className="relative">
        <Mascot mood={mood} size={76} className="pointer-events-none absolute -top-[6rem] right-3 sm:right-8" />
      </div>
      <h1 className="mb-1 text-[clamp(2rem,8.5vw,2.75rem)] font-extrabold leading-[1.05] tracking-tight [overflow-wrap:anywhere]">{headline}</h1>
      <p className="mb-5 text-ink-soft">
        {fill(t('xpToday'), { n: p.todayXp })} · {t('streak')}: {p.streak.current}
      </p>
      <div className="mb-5 xl:hidden">{stats.data && <WeekStrip stats={stats.data} compact />}</div>

      {/* Suggestions wait until something has been finished and nothing is in progress. */}
      {idle && <InstallBanner ready={hasLearned() || p.streak.longest > 0} />}
      {current === 'duel' && duel === 'waitingThem' ? <PushInvite reason="waiting" /> : idle && isInstalled() && <PushInvite reason="installed" />}

      <StageBar current={current} states={states} onSelect={setStage} />

      <div className="mt-6">
        {current === 'learn' && (
          <LearnStage data={data} onPatch={patchSlot} onReplaced={today.reload} onNext={() => setStage('create')} />
        )}
        {current === 'create' && (
          data.sentence ? (
            <SentSentence s={data.sentence} lang={data.lang} words={data.words} delivery={deliveryOf(matches.data?.groups ?? null)} onNext={() => setStage('duel')} />
          ) : attempted ? (
            <SentenceWriter data={data} opponent={opponentOf(matches.data?.groups ?? null)} onSent={() => { reloadAll(); setStage('duel'); }} />
          ) : (
            <Locked onGo={() => setStage('learn')} />
          )
        )}
        {current === 'duel' && (
          <DuelStage state={duel} groups={matches.data?.groups ?? []} lang={data.lang} error={matches.error} onChange={matches.reload} />
        )}
        {current === 'results' && (
          <ResultsStage data={data} duel={duel} delivery={deliveryOf(matches.data?.groups ?? null)} onStage={setStage} />
        )}
      </div>
    </Shell>
  );
}

function opponentOf(groups: MatchGroup[] | null): UserCard | null {
  const g = groups && primaryGroup(groups);
  const ex = g?.exchanges[0];
  if (!ex) return null;
  return ex.role === 'author' ? ex.translator : ex.author;
}

// ---------------------------------------------------------------------------
// Header pieces

function LangPicker({ value, langs, onChange, level }: { value: string; langs: { lang: string; level: string }[]; onChange: (l: string) => void; level: string }) {
  const { t, lang: ui } = useT();
  const label = <span className="text-lg font-extrabold">{LANG_NAME[value]?.[ui] ?? value} <span className="font-semibold opacity-70">{level}</span></span>;
  if (langs.length < 2) return <span className="rounded-full bg-white/90 px-4 py-2 ring-2 ring-ink">{label}</span>;
  return (
    <label className="relative inline-flex items-center rounded-full bg-white/90 ring-2 ring-ink focus-within:outline focus-within:outline-3">
      <span className="sr-only">{t('switchLanguage')}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="min-h-11 cursor-pointer appearance-none rounded-full bg-transparent py-2 pl-4 pr-10 text-lg font-extrabold focus:outline-none">
        {langs.map((l) => <option key={l.lang} value={l.lang}>{LANG_NAME[l.lang]?.[ui] ?? l.lang} · {l.level}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-3" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </label>
  );
}

function LevelCard({ p }: { p: TodayData['progress'] }) {
  const { t } = useT();
  const left = Math.max(0, p.span - p.into);
  return (
    <div className="rounded-[28px] bg-white p-5 ring-1 ring-line">
      <div className="flex items-baseline justify-between gap-2"><span className="font-semibold">{t('level')} {p.level}</span><span className="text-sm text-ink-soft">{fill(t('xpTotal'), { n: p.xp })}</span></div>
      <div className="mt-2 h-3 overflow-hidden rounded-full bg-paper-deep" role="progressbar" aria-valuemin={0} aria-valuemax={p.span} aria-valuenow={p.into} aria-label={`${t('level')} ${p.level + 1}`}>
        <div className="h-full rounded-full bg-ink" style={{ width: `${Math.round((p.into / Math.max(1, p.span)) * 100)}%` }} />
      </div>
      <p className="mt-2 text-sm text-ink-soft">{fill(t('xpToNext'), { n: left, l: p.level + 1 })}</p>
    </div>
  );
}

/** Mon–Sun of the current week, filled from real day_completions. */
function WeekStrip({ stats, compact = false }: { stats: Stats; compact?: boolean }) {
  const { t, lang: ui } = useT();
  const days = useMemo(() => {
    const [y, m, d] = stats.today.split('-').map(Number);
    const base = new Date(Date.UTC(y, m - 1, d));
    const dow = (base.getUTCDay() + 6) % 7; // Monday = 0
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(base.getTime() + (i - dow) * 86400000);
      const iso = dt.toISOString().slice(0, 10);
      return { iso, label: dt.toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { weekday: 'narrow', timeZone: 'UTC' }), done: stats.calendar.completed.includes(iso), isToday: iso === stats.today, future: iso > stats.today };
    });
  }, [stats, ui]);
  return (
    <div className={compact ? '' : 'rounded-[28px] bg-white p-5 ring-1 ring-line'}>
      {!compact && <p className="mb-3 font-semibold">{t('weekStrip')}</p>}
      <ol className="flex justify-between gap-1" aria-label={t('weekStrip')}>
        {days.map((d) => (
          <li key={d.iso} className="flex flex-col items-center gap-1">
            <span className={`text-xs ${d.isToday ? 'font-bold text-ink' : 'text-ink-soft'}`} aria-hidden="true">{d.label}</span>
            <span className={`grid h-8 w-8 place-items-center rounded-full text-sm ${d.done ? 'bg-ink text-accent' : d.future ? 'ring-1 ring-line' : 'bg-white ring-2 ring-ink/15'} ${d.isToday ? 'outline outline-2 outline-offset-2 outline-ink' : ''}`}>
              {d.done && <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.5l2.6 2.6L11 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              {!d.future && <span className="sr-only">{new Date(d.iso + 'T12:00:00Z').toLocaleDateString(ui === 'sv' ? 'sv-SE' : 'en-GB', { weekday: 'long', timeZone: 'UTC' })}: {d.done ? t('dayDone') : d.isToday ? t('dayToday') : t('dayMissed')}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const STAGES: { key: StageKey; label: 'stageLearn' | 'stageCreate' | 'stageDuel' | 'stageResults' }[] = [
  { key: 'learn', label: 'stageLearn' }, { key: 'create', label: 'stageCreate' }, { key: 'duel', label: 'stageDuel' }, { key: 'results', label: 'stageResults' },
];

function StageBar({ current, states, onSelect }: { current: StageKey; states: Record<StageKey, StageState>; onSelect: (s: StageKey) => void }) {
  const { t } = useT();
  return (
    <nav aria-label={t('stagesLabel')}>
      <ol className="grid grid-cols-4 gap-1 rounded-[26px] bg-ink p-1.5 sm:rounded-full">
        {STAGES.map((s, i) => {
          const st = states[s.key];
          const active = current === s.key;
          const stateLabel = st === 'done' ? t('stageDone') : st === 'waiting' ? t('stageWaiting') : st === 'locked' ? t('stageLocked') : '';
          return (
            <li key={s.key} className="min-w-0">
              <button type="button" onClick={() => onSelect(s.key)} disabled={st === 'locked'} aria-current={active ? 'step' : undefined}
                className={`flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-[20px] px-1 py-1.5 text-xs font-bold transition-colors sm:min-h-11 sm:flex-row sm:gap-1.5 sm:rounded-full sm:px-3 sm:text-base ${
                  active ? 'bg-accent text-accent-ink' : st === 'locked' ? 'cursor-not-allowed text-white/35' : 'text-white hover:bg-white/10'}`}>
                <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${active ? 'bg-ink text-accent' : st === 'done' ? 'bg-accent text-accent-ink' : 'ring-1 ring-current'}`}>
                  {st === 'done' ? '✓' : st === 'waiting' ? '…' : i + 1}
                </span>
                <span className="max-w-full truncate">{t(s.label)}</span>
                {stateLabel && <span className="sr-only">({stateLabel})</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Locked({ onGo }: { onGo: () => void }) {
  const { t } = useT();
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-[28px] bg-white/70 p-5 ring-1 ring-line">
      <Mascot mood="waiting" size={56} animate={false} />
      <p className="min-w-0 flex-1">{t('createLocked')}</p>
      <button className="btn-ink" onClick={onGo}>{t('goToWords')}</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 1: Learn

function LearnStage({ data, onPatch, onReplaced, onNext }: { data: TodayData; onPatch: (slot: number, p: Partial<Slot>) => void; onReplaced: () => void; onNext: () => void }) {
  const { t } = useT();
  const { me } = useSession();
  const firstNew = data.words.findIndex((w) => w.status === 'new');
  const [index, setIndex] = useState(firstNew >= 0 ? firstNew : 0);
  const s = data.words[Math.min(index, data.words.length - 1)];
  const allDone = data.words.every((w) => w.status !== 'new');
  const nextNew = data.words.findIndex((w, i) => i !== index && w.status === 'new');
  const tl = me?.translationLang ?? 'en';
  if (!s) return null;
  return (
    <section aria-labelledby="s-learn">
      <h2 id="s-learn" className="sr-only">{t('stageLearn')}</h2>
      <p className="mb-4 text-ink-soft">{t('learnIntro')}</p>
      {data.source === 'group' && data.groupId && (
        <p className="mb-4 inline-flex max-w-full items-center gap-2 rounded-full bg-accent/50 px-4 py-1.5 text-sm font-semibold ring-1 ring-ink">
          <span aria-hidden="true">●</span>
          <span className="truncate">{t('grpSharedWordsFrom').replace('{name}', data.groupName ?? '')}</span>
        </p>
      )}
      <div className="mb-5 grid grid-cols-3 gap-2" role="tablist" aria-label={t('stepWords')}>
        {data.words.map((w, i) => {
          const done = w.status !== 'new';
          return (
            <button key={w.slot} role="tab" aria-selected={i === index} onClick={() => setIndex(i)}
              className={`min-w-0 rounded-2xl px-3 py-2 text-left ring-2 transition-colors ${i === index ? 'bg-ink text-accent ring-ink' : 'bg-white ring-line hover:ring-ink'}`}>
              <span className="flex items-center justify-between gap-1 text-xs opacity-70">
                <span>{i + 1}</span>
                <span aria-hidden="true">{w.status === 'correct' ? '✓' : w.status === 'incorrect' ? '✗' : w.status === 'revealed' ? '◐' : ''}</span>
              </span>
              <span lang={data.lang} className={`block truncate text-xl font-extrabold ${isCjk(data.lang) ? 'cjk' : ''}`}>{w.word.lemma}</span>
              <span className="hidden truncate text-sm md:block">{done ? meanings(w.word, tl)[0] ?? '' : '\u00a0'}</span>
              <span className="sr-only">{done ? (w.status === 'correct' ? t('correct') : w.status === 'incorrect' ? t('incorrect') : t('revealed')) : ''}</span>
            </button>
          );
        })}
      </div>
      <div role="tabpanel" aria-label={fill(t('wordOf'), { n: index + 1 })}>
        <WordTicket key={s.word.id} s={s} index={index} lang={data.lang} onPatch={(patch) => onPatch(s.slot, patch)} onReplaced={onReplaced} />
      </div>
      {s.status !== 'new' && (
        <div className="mt-5 flex justify-end">
          {allDone ? (
            <button className="btn-ink" onClick={onNext}>{t('toCreate')}</button>
          ) : nextNew >= 0 ? (
            <button className="btn-ink" onClick={() => setIndex(nextNew)}>{t('nextWord')}</button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function WordTicket({ s, index, lang, onPatch, onReplaced }: { s: Slot; index: number; lang: string; onPatch: (p: Partial<Slot>) => void; onReplaced: () => void }) {
  const { t, err } = useT();
  const { me } = useSession();
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsure, setUnsure] = useState<Word | null>(null);
  const [more, setMore] = useState(false);
  const [judged, setJudged] = useState<{ answer: string; verdict: string; evaluation?: Evaluation } | null>(null);
  const evaluationMessage = useEvaluationMessage();
  const resultRef = useRef<HTMLDivElement>(null);
  const done = s.status !== 'new';
  useEffect(() => {
    if (note) resultRef.current?.focus();
  }, [note]);

  async function call<T>(fn: () => Promise<T>) {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e2) {
      setError((e2 as ApiError).code);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function check(e: FormEvent) {
    e.preventDefault();
    if (!answer.trim()) return;
    const clientKey = `${s.word.id}:${Date.now()}`;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ verdict: Slot['status'] | 'unsure'; method: string; explanation: string | null; answer?: string; word: Word; evaluation?: Evaluation }>(`/today/words/${s.slot}/answer`, { body: { answer, clientKey, lang } });
      if (r.verdict === 'unsure') {
        if (r.answer) setAnswer(r.answer); // the answer locked in before the meaning was shown
        setUnsure(r.word);
        setNote(t('selfCheckWord'));
        return;
      }
      setNote(r.method === 'ai' ? `${t('aiJudged')}${r.explanation ? ': ' + r.explanation : ''}` : evaluationMessage(r.evaluation, answer, r.word) ?? (r.method === 'dictionary_typo' ? t('typoNote') : r.method === 'dictionary' ? t('dictionaryMatch') : null));
      setJudged({ answer, verdict: r.evaluation?.verdict ?? r.verdict, evaluation: r.evaluation });
      onPatch({ status: r.verdict, lastAnswer: answer, word: r.word });
    } catch (e2) {
      const ae = e2 as ApiError;
      if (ae.status === 0) {
        enqueue({ path: `/today/words/${s.slot}/answer`, body: { answer, clientKey, lang } });
        setNote(t('offline'));
      } else setError(ae.code);
    } finally {
      setBusy(false);
    }
  }
  const selfAssess = (correct: boolean) => call(async () => {
    const r = await api<{ verdict: Slot['status']; word: Word }>(`/today/words/${s.slot}/self`, { body: { correct, lang } });
    setUnsure(null);
    setNote(t('selfAssessed'));
    onPatch({ status: r.verdict, lastAnswer: answer, word: r.word });
  });
  const reveal = () => call(async () => {
    const r = await api<{ word: Word }>(`/today/words/${s.slot}/reveal`, { body: { lang } });
    onPatch({ status: 'revealed', word: r.word });
    setNote(null);
  });
  const known = () => call(async () => {
    await api(`/today/words/${s.slot}/known`, { body: { lang } });
    onReplaced();
  });
  const verdictCls = s.status === 'correct' ? 'bg-accent text-accent-ink' : s.status === 'incorrect' ? (judged?.verdict === 'near_miss' ? 'bg-white text-ink' : 'bg-white text-bad') : 'bg-white/15 text-white';
  const tl = me?.translationLang ?? 'en';
  const means = meanings(s.word, tl);

  return (
    <div className="anim-pop">
      <div className={`ticket ${['-rotate-[0.6deg]', 'rotate-[0.5deg]', '-rotate-[0.3deg]'][index % 3]} relative px-6 pb-6 pt-5 sm:px-8`}>
        <div className="flex items-center justify-between text-sm text-white/60">
          <span>{fill(t('wordOf'), { n: index + 1 })}</span>
          {done && <span className={`rounded-full px-3 py-1 text-sm font-bold ${verdictCls}`}>{s.status === 'correct' ? t('correct') : s.status === 'incorrect' ? t(judged?.verdict === 'near_miss' ? 'evNear' : 'incorrect') : t('revealed')}</span>}
        </div>
        <p className={`mt-3 break-words font-extrabold leading-none tracking-tight text-accent ${isCjk(lang) ? 'text-[clamp(3.5rem,14vw,6rem)]' : 'text-[clamp(2.75rem,11vw,5rem)]'}`}>
          <Headword lemma={s.word.lemma} reading={s.word.reading} lang={lang} traditional={s.word.traditional} />
        </p>
        {unsure && !done ? (
          <p className="mt-4 text-white/80">{t('yourAnswer')}: {answer}</p>
        ) : !done ? (
          <form onSubmit={check} className="mt-6">
            <label htmlFor={`a-${s.slot}`} className="mb-2 block text-white/70">{t('yourTranslation')}</label>
            <div className="flex gap-2">
              <input id={`a-${s.slot}`} value={answer} onChange={(e) => setAnswer(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120} enterKeyHint="done"
                className="min-w-0 flex-1 rounded-full bg-white px-5 py-3 text-lg text-ink placeholder:text-ink-soft/50 focus:outline-none focus-visible:ring-4 focus-visible:ring-accent" />
              <button className="btn-accent shrink-0" disabled={busy || !answer.trim()}>{t('check')}</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <button type="button" onClick={reveal} disabled={busy} className="min-h-11 text-white/70 underline-offset-4 hover:text-white hover:underline">{t('showAnswer')}</button>
              <button type="button" onClick={known} disabled={busy} className="min-h-11 text-white/70 underline-offset-4 hover:text-white hover:underline">{t('iKnowThis')}</button>
            </div>
          </form>
        ) : (
          s.lastAnswer && (
            <p className="mt-4 text-white/80">
              {t('yourAnswer')}: <span className={s.status === 'incorrect' ? 'line-through decoration-2' : ''}>{s.lastAnswer}</span>
            </p>
          )
        )}
        {s.replaced && !done && <p className="mt-2 text-xs text-white/50">{t('replacedWord')}</p>}
      </div>
      <div ref={resultRef} tabIndex={-1} aria-live="polite" className="outline-none">
        {note && <p className="mx-4 mt-3 text-sm text-ink-soft">{note}</p>}
        {judged && done && <div className="mx-4 mb-4"><EvaluationExamples ev={judged.evaluation} lang={lang} /></div>}
        {judged && done && s.status === 'incorrect' && (
          <div className="mx-4"><ReportEvaluation vocabId={s.word.id} exercise="daily_meaning" answer={judged.answer} verdict={judged.verdict} /></div>
        )}
        {error && <p role="alert" className="mx-4 mt-3 text-bad">{err(error)}</p>}
        {unsure && !done && (
          <div className="mx-2 -mt-1 space-y-4 rounded-b-[28px] rounded-t-md bg-white px-5 pb-5 pt-6 ring-1 ring-line">
            <WordDetails word={unsure} />
            <div className="flex flex-wrap gap-2">
              <button className="btn-ink" disabled={busy} onClick={() => selfAssess(true)}>{t('iGotIt')}</button>
              <button className="btn-ghost" disabled={busy} onClick={() => selfAssess(false)}>{t('iMissedIt')}</button>
            </div>
          </div>
        )}
        {done && s.word.translations && (
          <div className="mx-2 -mt-1 rounded-b-[28px] rounded-t-md bg-white px-5 pb-4 pt-6 ring-1 ring-line">
            {more ? (
              <><WordDetails word={s.word} /><ReportProblem vocabId={s.word.id} exercise="daily_word" categories={WORD_PROBLEMS} label={t('rpProblem')} /></>
            ) : (
              <>
                <p className="text-sm text-ink-soft">{t('meaning')}</p>
                <p className="text-2xl font-bold leading-tight">{means[0] ?? '—'}</p>
                {means.length > 1 && <p className="mt-1 text-ink-soft">{means.slice(1, 4).join(' · ')}</p>}
              </>
            )}
            <button className="btn-quiet mt-2 -ml-2" aria-expanded={more} onClick={() => setMore(!more)}>{more ? t('lessAboutWord') : t('moreAboutWord')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 2: Create

interface CheckResult {
  word: { found: boolean; matched?: string };
  grammar: { hasIssues: boolean; corrected: string; summary: string; issues: { original: string; suggestion: string; explanation: string }[] } | null;
  grammarStatus: 'ok' | 'unavailable' | 'quota' | 'error' | 'skipped';
}

function SentenceWriter({ data, opponent, onSent }: { data: TodayData; opponent: UserCard | null; onSent: () => void }) {
  const { t, err } = useT();
  const { me } = useSession();
  const [vocabId, setVocabId] = useState(data.words[0]?.word.id ?? '');
  const [text, setText] = useState('');
  const [original, setOriginal] = useState<string | null>(null);
  const [intended, setIntended] = useState('');
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const chosen = data.words.find((w) => w.word.id === vocabId)?.word;
  const tl = me?.translationLang ?? 'en';
  const todayLemmas = useMemo(() => data.words.map((w) => w.word.lemma), [data.words]);
  const targetWords = useMemo(() => data.words.map((w) => ({ lemma: w.word.lemma, traditional: w.word.traditional, reading: w.word.reading })), [data.words]);
  // zh needs confirmed characters, ja kana/kanji; unconverted pinyin/romaji or an open IME composition blocks sending.
  const script = text.trim() ? scriptProblem(data.lang, text) : null;
  const blocked = pending || Boolean(script);

  async function runCheck() {
    setBusy(true);
    setError(null);
    try {
      setCheck(await api<CheckResult>('/sentences/check', { body: { vocabId, text, intendedTranslation: intended, grammar: true, lang: data.lang } }));
    } catch (e) {
      setError((e as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      await api('/sentences', { body: { vocabId, text, originalText: original ?? undefined, intendedTranslation: intended, feedback: check?.grammar ?? null, lang: data.lang } });
      onSent();
    } catch (e2) {
      setError((e2 as ApiError).code);
      setBusy(false);
    }
  }
  const g = check?.grammar;
  return (
    <form onSubmit={send} className="space-y-5">
      <h2 className="sr-only">{t('stageCreate')}</h2>
      <p className="text-ink-soft">{t('createIntro')}</p>
      <fieldset>
        <legend className="label">{t('chooseWord')}</legend>
        <div className="flex flex-wrap gap-2">
          {data.words.map((w) => (
            <label key={w.word.id} className={`min-w-0 cursor-pointer rounded-2xl px-4 py-2 ring-2 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-3 ${vocabId === w.word.id ? 'bg-ink text-accent ring-ink' : 'bg-white ring-line hover:ring-ink'}`}>
              <input type="radio" name="word" value={w.word.id} checked={vocabId === w.word.id} onChange={() => (setVocabId(w.word.id), setCheck(null))} className="sr-only" />
              <span lang={data.lang} className={`text-lg font-extrabold ${isCjk(data.lang) ? 'cjk' : ''}`}>{w.word.lemma}</span>
              <span className="ml-2 text-sm font-medium opacity-75">{meanings(w.word, tl)[0]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <TargetTextInput
        id="sentence" lang={data.lang} label={t('writeSentence')} value={text} placeholder={t('sentencePlaceholder')}
        onChange={(v) => (setText(v), setCheck(null))} onPendingChange={setPending} maxLength={400} required
        tiles={isCjk(data.lang)} boost={todayLemmas} targetWords={isCjk(data.lang) ? targetWords : undefined}
      />
      <div>
        <label className="label" htmlFor="intended">{t('intendedMeaning')}</label>
        <textarea id="intended" className="field min-h-20" value={intended} onChange={(e) => setIntended(e.target.value)} maxLength={600} required aria-describedby="intended-help" />
        <p id="intended-help" className="mt-1 text-sm text-ink-soft">{t('intendedHelp')}</p>
      </div>

      {check && (
        <div aria-live="polite" className="space-y-3">
          <p className={`rounded-2xl p-3 font-semibold ${check.word.found ? 'bg-good/15' : 'bg-bad/10 text-bad'}`}>
            {check.word.found ? `${t('wordFound')}${check.word.matched && check.word.matched !== chosen?.lemma ? ` (${check.word.matched})` : ''}` : t('wordMissing')}
          </p>
          {check.grammarStatus === 'unavailable' && <p className="rounded-2xl bg-paper p-3 text-sm">{t('grammarUnavailable')}</p>}
          {check.grammarStatus === 'quota' && <p className="rounded-2xl bg-paper p-3 text-sm">{t('grammarQuota')}</p>}
          {check.grammarStatus === 'error' && <p className="rounded-2xl bg-paper p-3 text-sm">{t('grammarError')}</p>}
          {g && !g.hasIssues && <p className="rounded-2xl bg-good/15 p-3">{t('noIssues')} <span className="text-sm text-ink-soft">({t('aiJudged')})</span></p>}
          {g && g.hasIssues && (
            <div className="rounded-2xl bg-second/30 p-4">
              <p className="text-sm text-ink-soft">{t('suggestion')} · {t('aiJudged')}</p>
              <p lang={data.lang} className="text-xl font-semibold">{g.corrected}</p>
              {g.summary && <p className="mt-1">{g.summary}</p>}
              <ul className="mt-2 space-y-1 text-sm">
                {g.issues.map((i, k) => <li key={k}><s>{i.original}</s> → <strong>{i.suggestion}</strong>: {i.explanation}</li>)}
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn-ink" onClick={() => (setOriginal(text), setText(g.corrected), setCheck({ ...check, grammar: { ...g, hasIssues: false } }))}>{t('useSuggestion')}</button>
                <button type="button" className="btn-ghost" onClick={() => setCheck({ ...check, grammar: null, grammarStatus: 'skipped' })}>{t('keepMine')}</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* The challenge as the opponent will receive it */}
      <div className="ticket rotate-[0.4deg] px-6 pb-6 pt-5" aria-live="off">
        <div className="flex items-center justify-between gap-2 text-sm text-white/60">
          <span>{t('challengePreview')}</span>
          <span className="flex min-w-0 items-center gap-2">
            {t('previewFor')} {opponent ? <><Avatar avatar={opponent.avatar} color={opponent.avatarColor} size={22} title="" /><span className="truncate font-semibold text-white">{nameOf(opponent)}</span></> : t('previewAnyone')}
          </span>
        </div>
        <p lang={data.lang} className={`mt-3 min-h-[2.5rem] text-2xl font-semibold leading-snug [overflow-wrap:anywhere] ${text ? 'text-accent' : 'text-white/40'} ${isCjk(data.lang) ? 'cjk' : ''}`}>
          {text || t('previewEmpty')}
        </p>
        {chosen && <p className="mt-2 text-sm text-white/60"><Headword lemma={chosen.lemma} reading={chosen.reading} lang={data.lang} /></p>}
      </div>

      {error && <p role="alert" className="text-bad">{err(error)}</p>}
      {(pending || script) && (
        <p role="status" className="text-sm font-semibold text-ink-soft">
          {pending ? t('pendingBlock') : script === 'ja_needs_kana' ? t('needKana') : t('needHanzi')}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-ghost" onClick={runCheck} disabled={busy || blocked || text.trim().length < 2}>{t('checkSentence')}</button>
        <button className="btn-ink" disabled={busy || blocked || text.trim().length < 2 || !intended.trim()}>{t('submitSentence')}</button>
      </div>
    </form>
  );
}

function SentSentence({ s, lang, words, delivery, onNext }: { s: NonNullable<TodayData['sentence']>; lang: string; words: Slot[]; delivery: Delivery; onNext: () => void }) {
  const { t } = useT();
  const w = words.find((x) => x.word.id === s.vocabId)?.word;
  return (
    <div>
      <div className="ticket rotate-[0.4deg] px-6 pb-6 pt-5">
        <span className="rounded-full bg-accent px-3 py-1 text-sm font-bold text-accent-ink">
          {delivery.kind === 'delivered' ? fill(t('sentenceDelivered'), { name: delivery.to.join(', ') }) : t('sentenceSaved')}
        </span>
        <p lang={lang} className={`mt-3 text-2xl font-semibold leading-snug text-accent [overflow-wrap:anywhere] ${isCjk(lang) ? 'cjk' : ''}`}>{s.text}</p>
        <p className="mt-2 text-white/70">{s.intendedTranslation}</p>
        {w && <p className="mt-3 text-sm text-white/60"><Headword lemma={w.lemma} reading={w.reading} lang={lang} /></p>}
      </div>
      {delivery.kind === 'saved' && <p className="mt-4 text-ink-soft">{t('sentenceSavedHelp')}</p>}
      <div className="mt-5 flex justify-end"><button className="btn-ink" onClick={onNext}>{t('stageDuel')}</button></div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 3: Duel

function useCountdown(msLeft: number | undefined) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return msLeft == null ? null : Math.max(0, msLeft - (now - start));
}

function DuelStage({ state, groups, lang, error, onChange }: { state: DuelState; groups: MatchGroup[]; lang: string; error: ApiError | null; onChange: () => void }) {
  const { t } = useT();
  if (state === 'loading') return <Spinner />;
  if (state === 'error') return <div className="space-y-3"><p className="font-bold">{t('loadFailedMatches')}</p><ErrorNote code={error?.code ?? 'server_error'} onRetry={onChange} /></div>;
  if (state === 'none')
    return (
      <EmptyDuel mood="wave" text={t('duelNoGroup')}>
        <Link to="/groups" className="btn-ink">{t('newGroup')}</Link>
        <Link to="/groups" className="btn-ghost">{t('joinGroup')}</Link>
      </EmptyDuel>
    );
  const g = primaryGroup(groups)!;
  const others = groups.filter((x) => x !== g && x.exchanges.length > 0);
  return (
    <section aria-labelledby="s-duel" className="space-y-6">
      <h2 id="s-duel" className="sr-only">{t('stageDuel')}</h2>
      <GroupDuel g={g} state={state} lang={lang} onChange={onChange} />
      {others.map((o) => <GroupDuel key={o.group.id} g={o} state={duelStateOf([o], false)} lang={lang} onChange={onChange} />)}
    </section>
  );
}

function EmptyDuel({ mood, text, children }: { mood: 'wave' | 'waiting' | 'idle'; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-[28px] bg-white/70 p-5 ring-1 ring-line sm:flex-row sm:items-center">
      <Mascot mood={mood} size={64} />
      <p className="min-w-0 flex-1">{text}</p>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

function GroupDuel({ g, state, lang, onChange }: { g: MatchGroup; state: DuelState; lang: string; onChange: () => void }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const left = useCountdown(g.msLeft);
  const mine = g.exchanges.find((e) => e.role === 'translator');
  const theirs = g.exchanges.find((e) => e.role === 'author');
  const opponent = mine?.author ?? theirs?.translator ?? null;
  const groupLink = <Link to={`/groups/${g.group.id}`} className="font-bold underline-offset-4 hover:underline">{g.group.name}</Link>;
  if (state === 'alone')
    return <div className="space-y-2">{groupLink}<EmptyDuel mood="waiting" text={t('duelAlone')}><Link to={`/groups/${g.group.id}`} className="btn-ink">{t('inviteFriend')}</Link></EmptyDuel></div>;
  if (state === 'nomatch' || !opponent)
    return <div className="space-y-2">{groupLink}<EmptyDuel mood="idle" text={g.unmatchedReason === 'no_partner_same_language' ? `${t('noPartner')} ${t('duelNoMatch')}` : t('duelNoMatch')}><Link to="/practice" className="btn-ghost">{t('navPractice')}</Link><Link to="/groups" className="btn-ghost">{t('joinGroup')}</Link></EmptyDuel></div>;

  const h = left == null ? null : Math.floor(left / 3_600_000);
  const m = left == null ? null : Math.floor((left % 3_600_000) / 60_000);
  const statusText = { turn: t('duelYourTurn'), waitingThem: t('duelWaitingThem'), pending: t('duelPending'), disputed: t('duelDisputed'), complete: t('duelComplete') }[state as 'turn'] ?? '';
  return (
    <div className="space-y-4">
      {/* Opponent card */}
      <div className="rounded-[28px] bg-ink p-5 text-white">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-white/60">
          <span>{t('opponentToday')} · {groupLink}</span>
          {h != null && <span>{t('roundEnds')} {h > 0 ? `${h} h ` : ''}{m} min</span>}
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <Player u={me ? { id: me.id, username: me.username, displayName: me.displayName, avatar: me.avatar, avatarColor: me.avatarColor } : null} label={t('you')} score={me ? g.scores[me.id] ?? 0 : 0} />
          <span className="text-2xl font-extrabold text-accent" aria-hidden="true">vs</span>
          <Player u={opponent} score={g.scores[opponent.id] ?? 0} align="right" />
        </div>
        <p className="mt-4 flex items-center gap-2 font-semibold">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${state === 'turn' ? 'bg-accent motion-safe:animate-pulse' : state === 'complete' ? 'bg-good' : 'bg-white/50'}`} aria-hidden="true" />
          {statusText}
        </p>
        <p className="sr-only">{ui === 'sv' ? 'Poäng den här veckan' : 'Points this week'}</p>
      </div>

      {/* Their sentence → my translation (the central action) */}
      {mine && (
        <div>
          <h3 className="mb-2 text-xl font-extrabold">{fill(t('theirSentenceFor'), { name: nameOf(mine.author) })}</h3>
          {!mine.sentenceReady ? (
            <EmptyDuel mood="waiting" text={fill(t('theirSentenceWaiting'), { name: nameOf(mine.author) })} />
          ) : (
            <ExchangeCard ex={mine} lang={lang} groupId={g.group.id} onChange={onChange} />
          )}
        </div>
      )}
      {/* My sentence → their translation */}
      {theirs && (
        <div>
          <h3 className="mb-2 text-xl font-extrabold">{fill(t('yourSentenceTo'), { name: nameOf(theirs.translator) })}</h3>
          <ExchangeCard ex={theirs} lang={lang} groupId={g.group.id} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function Player({ u, label, score, align = 'left' }: { u: UserCard | null; label?: string; score: number; align?: 'left' | 'right' }) {
  const { t, n } = useT();
  if (!u) return <div />;
  return (
    <div className={`flex min-w-0 items-center gap-2 ${align === 'right' ? 'flex-row-reverse text-right' : ''}`}>
      <Avatar avatar={u.avatar} color={u.avatarColor} size={48} title="" className="shrink-0" />
      <div className="min-w-0">
        <p className="truncate font-bold">{label ?? nameOf(u)}</p>
        <p className="text-sm text-white/70"><span className="font-extrabold text-accent">{n(score, 'point')}</span> <span className="hidden sm:inline">{t('thisWeek')}</span></p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 4: Results

function ResultsStage({ data, duel, delivery, onStage }: { data: TodayData; duel: DuelState; delivery: Delivery; onStage: (s: StageKey) => void }) {
  const { t, n } = useT();
  const p = data.progress;
  const learned = data.words.filter((w) => w.status !== 'new').length;
  const duelDone = duel === 'complete';
  // Personal learning (words + own sentence) decides the streak; the duel depends on other players and is optional.
  const duelLabel = { turn: t('duelYourTurn'), waitingThem: t('duelWaitingThem'), pending: t('duelPending'), disputed: t('duelDisputed'), complete: t('duelComplete'), alone: t('duelNoOpponentShort'), nomatch: t('duelNoOpponentShort'), none: t('duelNoGroupShort') }[duel as 'turn'];
  const sentenceDetail = !data.sentence ? t('checkTodo') : delivery.kind === 'delivered' ? fill(t('sentenceDelivered'), { name: delivery.to.join(', ') }) : t('sentenceSaved');
  const items: { label: string; detail: string; done: boolean; optional?: boolean; stage: StageKey }[] = [
    { label: t('checkWords'), detail: `${learned} / 3`, done: learned === 3, stage: 'learn' },
    { label: t('checkChallenge'), detail: sentenceDetail, done: Boolean(data.sentence), stage: 'create' },
  ];
  if (duelLabel) items.push({ label: t('checkDuel'), detail: duelLabel, done: duelDone, optional: true, stage: 'duel' });
  return (
    <section aria-labelledby="s-results" className="space-y-6">
      <h2 id="s-results" className="sr-only">{t('stageResults')}</h2>
      <div className="relative overflow-hidden rounded-[28px] bg-white p-5 ring-2 ring-ink sm:p-6">
        <div className="flex items-center gap-4">
          <Mascot mood={data.completed ? (duelDone ? 'celebrate' : 'happy') : 'thinking'} size={84} />
          <div className="min-w-0">
            <p className="text-2xl font-extrabold leading-tight">{data.streakToday ? t('streakSafe') : t('streakTodo')}</p>
            {duelLabel && <p className="mt-1 text-ink-soft">{t('checkDuel')}: {duelLabel}</p>}
          </div>
        </div>
        <ul className="mt-5 divide-y divide-line">
          {items.map((it) => (
            <li key={it.label}>
              <button className="flex min-h-12 w-full items-center gap-3 py-2 text-left" onClick={() => onStage(it.stage)}>
                <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${it.done ? 'bg-ink text-accent' : 'ring-2 ring-ink/30'}`}>{it.done ? '✓' : ''}</span>
                <span className="min-w-0 flex-1 font-semibold">{it.label}{it.optional && <span className="ml-2 text-sm font-normal text-ink-soft">({t('checkOptional')})</span>}</span>
                <span className="text-sm text-ink-soft">{it.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <dl className="grid grid-cols-3 gap-3">
        <Stat v={`+${p.todayXp}`} l={t('xp')} />
        <Stat v={n(p.streak.current, 'day')} l={t('streak')} />
        <Stat v={`${p.level}`} l={t('level')} />
      </dl>
      <div className="xl:hidden"><LevelCard p={p} /></div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" onClick={() => onStage('learn')}>{t('revisitWords')}</button>
      </div>
      <Solo lang={data.lang} ai={data.ai} />
    </section>
  );
}

function Stat({ v, l }: { v: string; l: string }) {
  return (
    <div className="rounded-2xl bg-white/70 p-3 ring-1 ring-line">
      <dt className="text-sm text-ink-soft">{l}</dt>
      <dd className="text-2xl font-extrabold tabular-nums [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Optional practice (solo)

interface Challenge { id: string; text: string; pinyin?: string; ruby?: [string, string | null][]; done: boolean; answer?: string; verdict?: string; method?: string; feedback?: { explanation?: string; suggested?: string } | null; references?: string[] }

function Solo({ lang, ai }: { lang: string; ai: boolean }) {
  const { t } = useT();
  const { data, reload } = useApi<{ challenges: Challenge[]; empty?: 'none_at_level' | 'all_done' | null }>('/solo', [lang]);
  if (!data || (data.challenges.length === 0 && !data.empty)) return null;
  return (
    <section aria-labelledby="s-solo">
      <h2 id="s-solo" className="text-2xl font-extrabold tracking-tight">{t('optionalPractice')}</h2>
      {data.challenges.length === 0 ? (
        <p className="mt-2 text-ink-soft">{t(data.empty === 'all_done' ? 'soloAllDone' : 'soloNoneAtLevel')}</p>
      ) : (<>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4"><p className="text-ink-soft">{t('soloHelp')}</p><ReadingToggle lang={lang} /></div>
      <ul className="space-y-4">{data.challenges.map((c) => <li key={c.id}><SoloCard c={c} lang={lang} ai={ai} onDone={reload} /></li>)}</ul>
      </>)}
    </section>
  );
}

function SoloCard({ c, lang, ai, onDone }: { c: Challenge; lang: string; ai: boolean; onDone: () => void }) {
  const { t, err } = useT();
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<{ verdict: string; method: string; feedback: Challenge['feedback']; references: string[] } | null>(
    c.done ? { verdict: c.verdict!, method: c.method!, feedback: c.feedback ?? null, references: c.references ?? [] } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api(`/solo/${encodeURIComponent(c.id)}`, { body: { answer, lang } }));
    } catch (e2) {
      setError((e2 as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  async function self(correct: boolean) {
    if (busy || !result) return;
    setBusy(true);
    setError(null);
    try {
      // The server answers with the stored verdict (also when this is a retry), so the card shows what was saved.
      const r = await api<{ verdict: string; method: string }>(`/solo/${encodeURIComponent(c.id)}/self`, { body: { correct } });
      setResult({ ...result, verdict: r.verdict, method: r.method });
      onDone();
    } catch (e2) {
      setError((e2 as ApiError).code);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-[24px] bg-white/80 p-5 ring-1 ring-line">
      <ReadingText text={c.text} lang={lang} pinyin={c.pinyin} ruby={c.ruby} className="text-xl font-semibold" />
      {!result ? (
        <form onSubmit={submit} className="mt-3 flex gap-2">
          <label className="sr-only" htmlFor={`solo-${c.id}`}>{t('yourAnswer')}</label>
          <input id={`solo-${c.id}`} className="field min-w-0 flex-1 py-2 text-base" value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={600} />
          <button className="btn-ink shrink-0" disabled={busy || !answer.trim()}>{t('check')}</button>
        </form>
      ) : (
        <div className="mt-3 space-y-2" aria-live="polite">
          {(c.answer || answer) && <p className="text-ink-soft">{t('yourAnswer')}: {c.answer ?? answer}</p>}
          {result.verdict !== 'pending' && (
            <p className={`font-bold ${result.verdict.endsWith('correct') && !result.verdict.endsWith('incorrect') ? 'text-good' : 'text-bad'}`}>
              {result.verdict.endsWith('incorrect') ? t('incorrect') : t('correct')}
              <span className="ml-2 text-sm font-normal text-ink-soft">{result.method === 'ai' ? t('aiJudged') : result.method === 'exact_match' ? t('dictionaryMatch') : result.verdict.startsWith('self') ? t('selfAssessed') : ''}</span>
            </p>
          )}
          {result.feedback?.explanation && <p>{result.feedback.explanation}</p>}
          <div className="rounded-2xl bg-paper p-3">
            <p className="text-sm text-ink-soft">{t('references')}</p>
            <ul>{result.references.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
          {result.verdict !== 'pending' && <ReportProblem sentenceId={c.id} lang={lang} exercise="solo_sentence" answer={c.answer ?? answer} verdict={result.verdict} label={t('rpProblem')}
            categories={[...(result.verdict.endsWith('incorrect') ? ['answer' as const] : []), 'translation', 'difficulty', 'other']} />}
          {result.verdict === 'pending' && (
            <div>
              {!ai && <p className="text-sm">{t('soloSelfAssess')}</p>}
              <div className="mt-2 flex gap-2">
                <button className="btn-ink" disabled={busy} onClick={() => self(true)}>{t('iGotIt')}</button>
                <button className="btn-ghost" disabled={busy} onClick={() => self(false)}>{t('iMissedIt')}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-bad">{err(error)}</p>}
    </div>
  );
}
