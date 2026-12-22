// Today answers one question: what do I do now? Before and during the day's lesson that is the lesson; afterwards it is a
// duel that needs the player, or nothing at all. The lesson itself opens over the whole screen (?step=learn, ?step=write).
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { InstallBanner, PushInvite } from '../components/Install';
import { Avatar, Mascot, type Mood } from '../components/art';
import { useRoundText, useTimeLeft } from '../components/duel';
import { Icon, Row, Rows } from '../components/kit';
import { LangScene } from '../components/scenes';
import type { Stats } from '../components/StatsBlock';
import { Lesson } from '../components/today/Lesson';
import { duelUrl, sentenceDraftKey, type MatchGroup, type TodayData } from '../components/today/types';
import { ErrorNote, Headword, Shell, Spinner } from '../components/ui';
import { readDraft } from '../lib/draft';
import { fill } from '../lib/fill';
import { useT } from '../lib/i18n';
import { isInstalled } from '../lib/platform';
import { hasLearned } from '../lib/pwa';
import { nameOf, roundOf, type Round } from '../lib/round';
import { useApi, useSession } from '../lib/session';

interface Duel { g: MatchGroup; r: Round | null }
const langOf = (d: Duel) => d.g.exchanges[0]?.lang;

export function Today() {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const nav = useNavigate();
  const { state } = useLocation() as { state: { just?: boolean } | null };
  const [params] = useSearchParams();
  const today = useApi<TodayData>('/today', [me?.activeLang]);
  const matches = useApi<{ groups: MatchGroup[] }>('/matches/today', [me?.activeLang]);
  const stats = useApi<Stats>('/stats');
  const step = params.get('step');
  // After a language change the old day stays in memory until the new one has arrived.
  const data = today.data && (!me?.activeLang || today.data.lang === me.activeLang) ? today.data : null;
  const duels: Duel[] | null = useMemo(() => matches.data?.groups.map((g) => ({ g, r: roundOf(g.exchanges, me?.id ?? '') })) ?? null, [matches.data, me?.id]);
  useEffect(() => { if (step) window.scrollTo(0, 0); }, [step]);

  if (data && (step === 'learn' || step === 'write')) {
    return (
      <Lesson data={data} step={step} duels={duels} onData={today.setData} reload={today.reload}
        onSent={() => { void today.reload(); void matches.reload(); void stats.reload(); nav('/today', { replace: true, state: { just: true } }); window.scrollTo(0, 0); }} />
    );
  }

  const date = new Intl.DateTimeFormat(ui === 'sv' ? 'sv-SE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const frame = (children: ReactNode) => (
    <Shell lang width="wide" title={<p className="text-xl font-extrabold tracking-tight"><span className="lg:hidden">{t('appName')}</span><span className="hidden font-semibold text-ink-soft first-letter:uppercase lg:block">{date}</span></p>}>{children}</Shell>
  );
  if (!data) return frame(today.error && !today.loading ? <div className="space-y-3"><p className="font-bold">{t('loadFailedToday')}</p><ErrorNote code={today.error.code} onRetry={today.reload} /></div> : <Spinner />);

  const p = data.progress;
  const finished = data.completed;
  // The duel that Today itself shows once the lesson is done: one that needs the player, else the first with a round.
  // A sentence someone waits for in another language is another lesson, so it stays in the list below.
  const mineNow = (d: Duel) => d.r && (d.r.kind !== 'write' || langOf(d) === data.lang);
  const lead = finished && duels ? duels.find((d) => d.r?.act && mineNow(d)) ?? duels.find((d) => d.r && langOf(d) === data.lang) ?? null : null;
  const rest = duels?.filter((d) => d !== lead) ?? null;
  const idle = finished || data.words.every((w) => w.status === 'new');
  const waiting = lead?.r && !lead.r.act && lead.r.kind !== 'done';
  return frame(
    <div className="gap-8 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
      <div className="space-y-4">
        {finished ? <Finished data={data} lead={lead} just={Boolean(state?.just)} loading={!duels && !matches.error} /> : <Start data={data} />}
        {finished && (
          <Rows>
            <Row icon="book" title={t('hbReview')} to="/today?step=learn" />
            <Row icon="cards" title={t('hbPractise')} to="/practice" />
          </Rows>
        )}
      </div>
      <div className="mt-4 space-y-4 xl:mt-0">
        <Duels duels={rest} lead={Boolean(lead)} finished={finished} error={matches.error?.code} retry={matches.reload} />
        <Week stats={stats.data} streak={finished ? null : p.streak.current} />
        {/* Suggestions wait until something has been finished and nothing is in progress. */}
        {idle && <InstallBanner ready={hasLearned() || p.streak.longest > 0} />}
        {waiting ? <PushInvite reason="waiting" /> : idle && isInstalled() && <PushInvite reason="installed" />}
      </div>
    </div>,
  );
}

// ---------------------------------------------------------------------------
// The day's ticket: a picture of where the language lives, and below the perforation what to do

function Ticket({ lang, mood, tone, children }: { lang: string; mood: Mood; tone: 'ink' | 'accent'; children: ReactNode }) {
  return (
    <div className={`ticket [--notch-y:7rem] sm:[--notch-y:11rem] xl:[--notch-y:13rem] [@media(max-height:620px)]:[--notch-y:5rem] ${tone === 'ink' ? 'on-ink' : '!bg-accent !text-accent-ink'}`}>
      <div className="relative">
        <LangScene lang={lang} className="h-[var(--notch-y)]" />
        <Mascot mood={mood} size={84} className="absolute bottom-1 right-6 sm:right-10 sm:size-28" />
      </div>
      <div className={`border-t-2 border-dashed px-5 pb-5 pt-5 sm:px-8 sm:pb-8 sm:pt-7 ${tone === 'ink' ? 'border-white/30' : 'border-ink/35'}`}>{children}</div>
    </div>
  );
}

function Start({ data }: { data: TodayData }) {
  const { t, n } = useT();
  const { me } = useSession();
  const left = data.words.filter((w) => w.status === 'new').length;
  const untouched = left === data.words.length;
  const back = untouched && data.progress.streak.current === 0 && data.progress.streak.longest > 0;
  const draft = left === 0 && Boolean(readDraft<{ text?: string }>(sentenceDraftKey(me?.id, data))?.text);
  const [title, sub] = left === 0 ? [t('hbWrite'), t(draft ? 'hbWriteDraft' : 'hbWriteSub')] : untouched ? [t(back ? 'hbBack' : 'hbNew'), t(back ? 'hbBackSub' : 'hbNewSub')] : [fill(t('hbLeft'), { n: n(left, 'word') }), t('hbLeftSub')];
  return (
    <Ticket lang={data.lang} mood={left === 0 ? 'thinking' : 'wave'} tone="ink">
      <h1 className="h1">{title}</h1>
      <p className="mt-1.5 text-white/75">{sub}</p>
      <ul aria-label={t('hbWords')} className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-2">
        {data.words.map((w) => (
          <li key={w.slot} className="flex items-center gap-1.5">
            <Headword lemma={w.word.lemma} reading={w.word.reading} lang={data.lang} className={`text-[1.7rem] font-extrabold leading-tight tracking-tight sm:text-4xl ${w.status === 'new' || left === 0 ? 'text-accent' : 'text-white/55'}`} />
            {w.status !== 'new' && left > 0 && <><Icon name="check" size={18} className="text-accent" weight={3} /><span className="sr-only">{t('lsnState_done')}</span></>}
          </li>
        ))}
      </ul>
      {data.source === 'group' && data.groupName && <p className="mt-2 text-sm text-white/65">{fill(t('grpSharedWordsFrom'), { name: data.groupName })}</p>}
      <Link to={`/today?step=${left === 0 ? 'write' : 'learn'}`} state={{ hub: true }} className="btn-accent mt-6 min-h-14 w-full text-lg sm:w-auto sm:px-10">
        {t(left === 0 ? 'hbWriteCta' : untouched ? 'hbStart' : 'hbContinue')}
      </Link>
    </Ticket>
  );
}

function Finished({ data, lead, just, loading }: { data: TodayData; lead: Duel | null; just: boolean; loading: boolean }) {
  const { t, n } = useT();
  const text = useRoundText();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (just) head.current?.focus({ preventScroll: true }); }, [just]); // says it to a screen reader
  const r = lead?.r;
  const to = r?.theirs?.sentence ? nameOf(r.theirs.translator) : null;
  const p = data.progress;
  const line = (icon: 'check' | 'clock' | 'chat', children: ReactNode, strong = false) => (
    <li className="flex items-start gap-3"><Icon name={icon} size={20} className="mt-0.5" weight={icon === 'check' ? 3 : 2} /><span className={`min-w-0 [overflow-wrap:anywhere] ${strong ? 'font-bold' : ''}`}>{children}</span></li>
  );
  return (
    <div className={just ? 'anim-pop' : ''}>
      <Ticket lang={data.lang} mood={just || r?.kind === 'done' ? 'celebrate' : 'happy'} tone="accent">
        <h1 className="h1" ref={head} tabIndex={-1}>{t('hbDone')}</h1>
        <p className="mt-1.5 font-semibold">{fill(t('hbXp'), { n: p.todayXp })}{p.streak.current > 0 && <> <span aria-hidden="true">·</span> {fill(t('hbStreak'), { k: p.streak.current, n: n(p.streak.current, 'day') })}</>}</p>
        <ul className="mt-5 space-y-2">
          {line('check', t('hbLearned'))}
          {line('check', to ? fill(t('hbSentTo'), { name: to }) : <>{t('hbSaved')}{!r && !loading && <span className="block text-sm">{t('hbSavedWhy')}</span>}</>)}
          {r && line(r.kind === 'done' ? 'check' : r.act ? 'chat' : 'clock', text.status(r), r.act)}
        </ul>
        {lead && r && <Link to={duelUrl(lead.g)} className={`${r.act ? 'btn-ink min-h-14 text-lg' : 'btn-ghost !bg-white/60'} mt-6 w-full sm:w-auto sm:px-10`}>{text.cta(r)}</Link>}
      </Ticket>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Duels: one line per group, only what is true now

function Duels({ duels, lead, finished, error, retry }: { duels: Duel[] | null; lead: boolean; finished: boolean; error?: string; retry: () => void }) {
  const { t } = useT();
  if (error && !duels) return <div className="space-y-2"><p className="font-bold">{t('loadFailedMatches')}</p><ErrorNote code={error} onRetry={retry} /></div>;
  if (!duels) return <div className="surface flex min-h-[4.75rem] items-center px-4 text-ink-soft" role="status">{t('hbLoadDuel')}</div>;
  if (duels.length === 0) return lead ? null : <Rows label={t('hbDuels')}><Row icon="people" title={t('hbNoGroup')} sub={t('hbNoGroupBody')} to="/groups" /></Rows>;
  // What needs the player first; groups without a round last. More than three: the rest live under Groups.
  const rank = (d: Duel) => (d.r?.act ? 0 : d.r ? 1 : 2);
  const list = [...duels].sort((a, b) => rank(a) - rank(b));
  return (
    <section aria-label={t('hbDuels')}>
      <Rows>
        {[...list.slice(0, 3).map((d) => <DuelRow key={d.g.group.id} d={d} finished={finished} />), list.length > 3 && <Row key="all" title={t('hbAllGroups')} to="/groups" />]}
      </Rows>
    </section>
  );
}

function DuelRow({ d: { g, r }, finished }: { d: Duel; finished: boolean }) {
  const { t } = useT();
  const { me } = useSession();
  const text = useRoundText();
  const left = useTimeLeft(g.msLeft);
  if (!r) {
    const alone = g.group.members <= 1;
    return alone
      ? <Row icon="people" title={fill(t('hbAlone'), { group: g.group.name })} sub={t('hbAloneBody')} to={`/groups/${g.group.id}?tab=members`} />
      : <Row icon="people" title={t('hbNoMatch')} sub={<>{g.group.name}. {g.unmatchedReason === 'no_partner_same_language' ? t('noPartner') : t('hbNoMatchBody')}</>} to={duelUrl(g)} />;
  }
  const who = nameOf(r.who);
  const act = r.act && r.kind !== 'write';
  // Their waiting for my sentence is not news before the lesson is done: the lesson ends with it.
  const title = r.kind === 'write' && !finished && (r.theirs?.lang ?? me?.activeLang) === me?.activeLang ? fill(t('duGets'), { name: who }) : text.status(r);
  const mine = g.scores[me?.id ?? ''] ?? 0, theirs = g.scores[r.who.id] ?? 0;
  const sub = [g.group.name, act && left ? fill(t('duEnds'), { t: left }) : mine || theirs ? fill(t('duScore'), { a: mine, b: theirs, name: who }) : ''].filter(Boolean).join(' · ');
  return <Row to={duelUrl(g)} title={title} sub={sub} className={act ? 'bg-accent/35 hover:!bg-accent/50' : ''} lead={<Avatar avatar={r.who.avatar} color={r.who.avatarColor} size={40} title="" />} />;
}

// ---------------------------------------------------------------------------
// The week, from stored days. The streak is said here only while the ticket does not already say it.

function Week({ stats, streak }: { stats: Stats | null; streak: number | null }) {
  const { t, n, lang: ui } = useT();
  const locale = ui === 'sv' ? 'sv-SE' : 'en-GB';
  const days = useMemo(() => {
    if (!stats) return [];
    const base = new Date(`${stats.today}T00:00:00Z`);
    const dow = (base.getUTCDay() + 6) % 7; // Monday = 0
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(base.getTime() + (i - dow) * 86_400_000);
      const iso = dt.toISOString().slice(0, 10);
      return { iso, narrow: dt.toLocaleDateString(locale, { weekday: 'narrow', timeZone: 'UTC' }), long: dt.toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' }), done: stats.calendar.completed.includes(iso), isToday: iso === stats.today, future: iso > stats.today };
    });
  }, [stats, locale]);
  return (
    <Link to="/progress" className="surface block px-4 pb-4 pt-3 hover:bg-white/80">
      <span className="flex items-center justify-between gap-2">
        <span className="font-semibold">{streak ? fill(t('hbStreak'), { k: streak, n: n(streak, 'day') }) : t('hbWeek')}</span>
        <span className="meta inline-flex items-center gap-1">{t('hbSeeProgress')}<Icon name="next" size={16} /></span>
      </span>
      <ol className="mt-3 flex min-h-14 justify-between" aria-label={t('hbWeek')}>
        {days.map((d) => (
          <li key={d.iso} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            <span className={`text-xs ${d.isToday ? 'font-bold' : 'text-ink-soft'}`} aria-hidden="true">{d.narrow}</span>
            <span className={`grid aspect-square w-[min(2rem,80%)] place-items-center rounded-full ${d.done ? 'bg-accent text-accent-ink' : d.isToday ? 'ring-2 ring-inset ring-ink' : 'bg-paper'}`}>
              {d.done && <Icon name="check" size={16} weight={3} />}
              {!d.future && <span className="sr-only">{d.long}: {d.done ? t('dayDone') : d.isToday ? t('dayToday') : t('dayMissed')}</span>}
            </span>
          </li>
        ))}
      </ol>
      {streak === 0 && <span className="meta mt-2 block">{t('hbStreakStart')}</span>}
    </Link>
  );
}
