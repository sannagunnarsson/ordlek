// A duel shown as what it is: a short conversation. One player writes, the other answers, the writer says what they meant,
// and the result follows. The same parts are used for the player's own round and for the others' finished ones.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useT, type Key } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useDraft } from '../lib/draft';
import { fill } from '../lib/fill';
import { useSession, useSwitchLanguage } from '../lib/session';
import { nameOf, roundOf, type Round } from '../lib/round';
import { Avatar } from './art';
import { Icon } from './kit';
import { REACTIONS, type Exchange, type UserCard } from './play';
import { Headword, LANG_NAME, isCjk } from './ui';

/** What to say about a round, and what its button says. */
export function useRoundText() {
  const { t } = useT();
  const bit = (x?: boolean) => (x ? '1' : '0');
  return {
    status: (r: Round) => fill(t((r.kind === 'done' && r.iGotIt !== undefined && r.theyGotIt !== undefined ? `duDone_${bit(r.iGotIt)}${bit(r.theyGotIt)}` : `du_${r.kind}`) as Key), { name: nameOf(r.who) }),
    cta: (r: Round) => fill(t((r.act ? `duCta_${r.kind}` : r.kind === 'done' ? 'duCta_done' : 'duCta_see') as Key), { name: nameOf(r.who) }),
  };
}

/** "11 h 36 min", counting down while the page is open. */
export function useTimeLeft(msLeft: number | undefined) {
  const { t } = useT();
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (msLeft == null) return null;
  const left = Math.max(0, msLeft - (now - start));
  const h = Math.floor(left / 3_600_000), m = Math.floor((left % 3_600_000) / 60_000);
  return h > 0 ? fill(t('duHm'), { h, m }) : fill(t('duM'), { m });
}

/** The player's own round: who, where it stands, then the sentences, the one that needs an answer first. */
export function DuelRound({ exchanges, msLeft, langOf, isAdmin = false, onChange }: { exchanges: Exchange[]; msLeft?: number; langOf: (authorId: string) => string | undefined; isAdmin?: boolean; onChange: () => void }) {
  const { t } = useT();
  const { me } = useSession();
  const text = useRoundText();
  const left = useTimeLeft(msLeft);
  const r = roundOf(exchanges, me?.id ?? '');
  if (!r || !me) return null;
  const { mine, theirs } = r;
  const a = mine?.author ?? theirs!.translator;
  const b = theirs?.translator;
  const two = b && b.id !== a.id;
  const order = [mine, theirs].filter((x): x is Exchange => Boolean(x));
  if (r.kind === 'review' || (r.kind === 'appeal' && r.who.id === b?.id)) order.reverse();
  return (
    <section aria-labelledby="duel-with" className="space-y-7">
      <div className="flex items-center gap-3">
        <span className="flex shrink-0 -space-x-3">
          <Avatar avatar={me.avatar} color={me.avatarColor} size={44} title="" />
          <Avatar avatar={a.avatar} color={a.avatarColor} size={44} title="" />
          {two && <Avatar avatar={b.avatar} color={b.avatarColor} size={44} title="" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="duel-with" className="h2 [overflow-wrap:anywhere]">{two ? fill(t('duWithTwo'), { a: nameOf(a), b: nameOf(b) }) : fill(t('duWith'), { name: nameOf(a) })}</h2>
          <p className={r.act ? 'font-semibold' : 'text-ink-soft'}>{text.status(r)}</p>
          {two && <p className="meta">{fill(t('duWrites'), { name: nameOf(a) })}. {fill(t('duReads'), { name: nameOf(b) })}.</p>}
          {left && r.kind !== 'done' && <p className="meta">{fill(t('duEnds'), { t: left })}</p>}
        </div>
      </div>
      {order.map((ex) => <Thread key={ex.matchId + ex.author.id} ex={ex} lang={langOf(ex.author.id)} isAdmin={isAdmin} onChange={onChange} />)}
    </section>
  );
}

/** One line in the conversation: mine to the right on ink, theirs to the left on white. */
function Bubble({ who, mine, label, children, lead = true }: { who: UserCard; mine: boolean; label?: ReactNode; children: ReactNode; /** show the avatar */ lead?: boolean }) {
  return (
    <div className={`flex items-end gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
      {lead ? <Avatar avatar={who.avatar} color={who.avatarColor} size={32} title="" className="shrink-0" /> : <span className="w-8 shrink-0" />}
      <div className={`max-w-[min(34rem,84%)] rounded-[1.375rem] px-4 py-3 [overflow-wrap:anywhere] ${mine ? 'rounded-br-md bg-ink text-white' : 'rounded-bl-md bg-white'}`}>
        {label && <p className={`text-sm ${mine ? 'text-white/70' : 'text-ink-soft'}`}>{label}</p>}
        {children}
      </div>
    </div>
  );
}

const METHOD: Record<string, { en: string; sv: string }> = {
  ai: { en: 'Judged by AI', sv: 'Bedömt av AI' },
  exact_match: { en: 'Same words as the author’s', sv: 'Samma ord som författarens' },
  admin: { en: 'Decided by a moderator', sv: 'Avgjort av en moderator' },
  concession: { en: 'Changed after an appeal', sv: 'Ändrat efter en överklagan' },
};

export function Thread({ ex, lang: fallback, isAdmin = false, onChange }: { ex: Exchange; lang?: string; isAdmin?: boolean; onChange: () => void }) {
  const { t, err, lang: ui } = useT();
  const { me } = useSession();
  const nav = useNavigate();
  const switchLang = useSwitchLanguage();
  const [draft, setDraft, clearDraft] = useDraft(`${me?.id}:duel:${ex.matchId}:${ex.author.id}`, { answer: '', reason: '' });
  const [appealing, setAppealing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      clearDraft();
      onChange();
    } catch (e) {
      setError((e as ApiError).code);
    } finally {
      setBusy(false);
    }
  };
  const lang = ex.lang ?? fallback;
  const author = nameOf(ex.author), translator = nameOf(ex.translator);
  const iWrote = ex.role === 'author', iAnswer = ex.role === 'translator';
  const ev = ex.evaluation;
  const myAppeal = ex.appeals.find((a) => a.by === me?.id);
  const open = ex.appeals.find((a) => a.status !== 'resolved');
  const loser = ev?.verdict === 'correct' ? ex.author.id : ev?.verdict === 'incorrect' ? ex.translator.id : null;
  const canAppeal = Boolean(ev && ev.verdict !== 'pending' && loser === me?.id && !myAppeal);
  const canResolve = open && open.status === 'needs_manual' && open.by !== me?.id && (isAdmin || ex.role !== 'spectator');
  const review = (verdict: 'correct' | 'incorrect') => run(() => api(`/translations/${ex.translation!.id}/review`, { body: { verdict } }));
  const resolve = (verdict: 'correct' | 'incorrect') => run(() => api(`/appeals/${open!.id}/resolve`, { body: { verdict } }));
  const title = iWrote ? t('duYours') : iAnswer ? fill(t('duTheirs'), { name: author }) : fill(t('duOthers'), { a: author, b: translator });
  const cjk = isCjk(lang) ? 'cjk' : '';

  return (
    <article aria-label={title} className="space-y-2">
      <h3 className="mb-3 font-semibold text-ink-soft">{title}</h3>

      {!ex.sentence ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-ink-soft">{ex.sentenceReady ? t('duHidden') : iWrote ? t('duYouNoSentence') : fill(t('duNoSentence'), { name: author })}</p>
          {iWrote && (lang && lang !== me?.activeLang
            ? <button type="button" className="btn-ink" onClick={() => void switchLang(lang).then(() => nav('/today'))}>{fill(t('duWriteIn'), { lang: ui === 'sv' ? LANG_NAME[lang]?.sv.toLowerCase() ?? lang : LANG_NAME[lang]?.en ?? lang })}</button>
            : <Link to="/today" className="btn-ink">{t('duCta_write')}</Link>)}
        </div>
      ) : (
        <Bubble who={ex.author} mine={iWrote}>
          <p lang={lang} className={`text-xl font-semibold leading-snug ${iWrote ? 'text-accent' : ''} ${cjk}`}>{ex.sentence.text}</p>
          <p className={`mt-1 text-sm ${iWrote ? 'text-white/70' : 'text-ink-soft'}`}><Headword lemma={ex.sentence.word.lemma} reading={ex.sentence.word.reading} lang={lang ?? ''} /></p>
        </Bubble>
      )}

      {iAnswer && ex.sentence && !ex.translation && (
        <form className="space-y-3 pt-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void run(() => api(`/matches/${ex.matchId}/translation`, { body: { text: draft.answer } })); }}>
          <label className="label" htmlFor={`tr-${ex.matchId}`}>{fill(t('duTranslate'), { name: author })}</label>
          <textarea id={`tr-${ex.matchId}`} className="field min-h-20" rows={2} value={draft.answer} onChange={(e) => setDraft({ answer: e.target.value })} maxLength={600} required />
          <button className="btn-ink w-full sm:w-auto" disabled={busy || !draft.answer.trim()}>{t('duSend')}</button>
        </form>
      )}
      {iWrote && ex.sentence && !ex.translation && <p className="pt-1 text-right text-sm text-ink-soft">{fill(t('duNoAnswer'), { name: translator })}</p>}

      {ex.translation?.text && <Bubble who={ex.translator} mine={iAnswer}><p className="text-lg">{ex.translation.text}</p></Bubble>}
      {ex.translation && ex.sentence?.intendedTranslation && (
        <Bubble who={ex.author} mine={iWrote} label={iWrote ? t('duYouMeant') : fill(t('duMeant'), { name: author })}><p className="text-lg">{ex.sentence.intendedTranslation}</p></Bubble>
      )}

      {ev?.verdict === 'pending' && iWrote && (
        <div className="space-y-3 pt-3">
          <p className="font-semibold">{fill(t('duJudge'), { name: translator })}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ink flex-1 sm:flex-none" disabled={busy} onClick={() => review('correct')}>{t('duJudgeYes')}</button>
            <button className="btn-ghost flex-1 sm:flex-none" disabled={busy} onClick={() => review('incorrect')}>{t('duJudgeNo')}</button>
          </div>
        </div>
      )}
      {ev?.verdict === 'pending' && !iWrote && <p className="flex items-center gap-2 pt-2 text-sm text-ink-soft"><Icon name="clock" size={18} />{fill(t('du_wait_review'), { name: author })}</p>}

      {ev && ev.verdict !== 'pending' && (
        <div className="pt-3">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span aria-hidden="true" className={`grid size-7 place-items-center rounded-full text-white ${ev.verdict === 'correct' ? 'bg-good' : 'bg-bad'}`}><Icon name={ev.verdict === 'correct' ? 'check' : 'close'} size={16} weight={3} /></span>
            <span className="text-lg font-bold">{fill(t(ev.verdict === 'correct' ? (iAnswer ? 'duRightYou' : 'duRight') : iAnswer ? 'duWrongYou' : 'duWrong'), { name: translator })}</span>
            <span className="text-ink-soft">{loser === me?.id || ex.role === 'spectator' ? fill(t('duPoint'), { name: ev.verdict === 'correct' ? translator : author }) : t('duPointYou')}</span>
          </p>
          {METHOD[ev.method] && <p className="meta mt-1">{METHOD[ev.method][ui]}</p>}
          {ev.explanation && <p className="mt-2">{ev.explanation}</p>}
          {ev.suggested && <p className="meta mt-1">{t('suggestion')}: {ev.suggested}</p>}
          {ev.mistakes.length > 0 && <ul className="mt-1 list-disc pl-5 text-sm">{ev.mistakes.map((m, i) => <li key={i}>{m.detail}</li>)}</ul>}
        </div>
      )}

      {ex.appeals.map((a) => (
        <div key={a.id} className="border-l-2 border-ink/40 pl-3">
          <p className="meta">{t(a.status === 'resolved' ? 'duAppealDone' : 'duAppealSent')}</p>
          <p>“{a.reason}”</p>
        </div>
      ))}
      {canResolve && (
        <div className="flex flex-wrap gap-2 pt-1">
          {isAdmin || ex.role === 'spectator' ? (
            <>
              <button className="btn-ink" disabled={busy} onClick={() => resolve('correct')}>{t('resolveCorrect')}</button>
              <button className="btn-ghost" disabled={busy} onClick={() => resolve('incorrect')}>{t('resolveIncorrect')}</button>
            </>
          ) : <button className="btn-ink" disabled={busy} onClick={() => resolve(ev?.verdict === 'correct' ? 'incorrect' : 'correct')}>{t('concede')}</button>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        {ex.sentence && ex.translation && !(iWrote && ev?.verdict === 'pending') && <Reactions reactions={ex.reactions} onToggle={(emoji) => void api(`/sentences/${ex.sentence!.id}/reactions`, { body: { emoji } }).then(onChange, () => null)} />}
        {canAppeal && !appealing && <button className="btn-quiet text-sm" onClick={() => setAppealing(true)}>{t('duAppeal')}</button>}
      </div>
      {canAppeal && appealing && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/translations/${ex.translation!.id}/appeal`, { body: { reason: draft.reason } })); }}>
          <label className="label" htmlFor={`ap-${ex.matchId}`}>{t('duAppealTitle')}</label>
          <textarea id={`ap-${ex.matchId}`} className="field" rows={2} value={draft.reason} onChange={(e) => setDraft({ reason: e.target.value })} minLength={5} maxLength={600} required aria-describedby={`aph-${ex.matchId}`} />
          <p id={`aph-${ex.matchId}`} className="meta">{t('duAppealHelp')}</p>
          <div className="flex gap-2">
            <button className="btn-ink" disabled={busy || draft.reason.trim().length < 5}>{t('sendAppeal')}</button>
            <button type="button" className="btn-quiet" onClick={() => setAppealing(false)}>{t('wdStop')}</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-bad">{err(error)}</p>}
    </article>
  );
}

/** The reactions that exist, and one button that offers the rest. */
export function Reactions({ reactions, onToggle }: { reactions: Exchange['reactions']; onToggle: (emoji: string) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const shown = open ? REACTIONS : REACTIONS.filter((e) => reactions.some((r) => r.emoji === e && r.count > 0));
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('reactions')}>
      {shown.map((e) => {
        const r = reactions.find((x) => x.emoji === e);
        return (
          <button key={e} type="button" onClick={() => { onToggle(e); setOpen(false); }} aria-pressed={!!r?.mine}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2.5 ${r?.mine ? 'bg-accent text-accent-ink' : 'bg-white hover:bg-paper-deep'}`}>
            {e}{r ? <span className="text-sm font-semibold">{r.count}</span> : null}
          </button>
        );
      })}
      {open ? <button type="button" className="btn-icon text-ink-soft" aria-label={t('close')} onClick={() => setOpen(false)}><Icon name="close" /></button>
        : <button type="button" className="btn -ml-1 px-3 text-sm text-ink-soft hover:bg-ink/5" onClick={() => setOpen(true)}><Icon name="smile" size={20} />{t('duReact')}</button>}
    </div>
  );
}
