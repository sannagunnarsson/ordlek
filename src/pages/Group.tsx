import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Avatar } from '../components/art';
import { ErrorNote, PageTitle, Shell, Spinner, timeAgo } from '../components/ui';
import { ExchangeCard, REACTIONS, type Exchange } from '../components/play';
import { GroupSettingsForm, valueFromGroup } from '../components/groups/SettingsForm';
import { ReportsList } from '../components/groups/Reports';
import { EmptyState, TabBar, fill, langName, levelText, useGerr } from '../components/groups/shared';

interface Member {
  id: string; username: string; displayName: string; avatar: string; avatarColor: string; role: 'owner' | 'admin' | 'member';
  activeLang: string | null; languages: { lang: string; level: string }[]; activity: 'today' | 'week' | 'inactive' | null;
}
interface GroupData {
  id: string; name: string; description: string; inviteCode: string | null; wordMode: 'shared' | 'individual'; allowMixedLevels: boolean; allowMixedLanguages: boolean;
  lang: string | null; level: string | null; visibility: 'public' | 'private'; joinPolicy: 'open' | 'request'; maxMembers: number; levelMin: string | null; levelMax: string | null;
  pendingRequests: number; unread: number; timezone: string; myRole: 'owner' | 'admin' | 'member'; today: string; week: string; members: Member[];
}
type Tab = 'chat' | 'duel' | 'board' | 'members';

export default function GroupPage() {
  const { id = '' } = useParams();
  const { t, n, lang: ui } = useT();
  const [params, setParams] = useSearchParams();
  const { data: g, error, reload, setData } = useApi<GroupData>(`/groups/${id}`, [id]);
  const asked = (['chat', 'duel', 'board', 'members'] as const).find((x) => x === params.get('tab'));
  const tab: Tab = asked ?? (g && g.unread > 0 ? 'chat' : 'duel');
  const setTab = (x: Tab) => setParams({ tab: x }, { replace: true });
  if (error) return <Shell><ErrorNote code={error.code} onRetry={reload} /></Shell>;
  if (!g) return <Shell><Spinner /></Shell>;
  const isMod = g.myRole !== 'member';
  return (
    <Shell>
      <div data-lang={g.lang ?? undefined}>
        <PageTitle sub={<>
          {g.lang ? `${langName(g.lang, ui)} · ${levelText(g.levelMin, g.levelMax, t('gAllLevels'))}` : ui === 'sv' ? 'Blandade språk' : 'Mixed languages'} · {fill(t('gMembersOf'), { n: g.members.length, max: g.maxMembers })} · {g.visibility === 'public' ? t('gcPublic') : t('gcPrivate')}
          {g.description && <span className="mt-1 block max-w-[60ch] whitespace-pre-wrap">{g.description}</span>}
        </>}>{g.name}</PageTitle>
        <TabBar label={g.name} value={tab} onChange={setTab} tabs={[
          { value: 'chat', label: t('gtChat'), badge: tab === 'chat' ? 0 : g.unread, badgeLabel: fill(t('gUnreadLabel'), { n: g.unread }) },
          { value: 'duel', label: t('gtDuel') },
          { value: 'board', label: t('gtBoard') },
          { value: 'members', label: t('gtMembers'), badge: isMod ? g.pendingRequests : 0, badgeLabel: t('gmRequests') },
        ]} />
        {tab === 'chat' && <Chat g={g} isMod={isMod} />}
        {tab === 'duel' && <Duel g={g} isMod={isMod} onTab={setTab} />}
        {tab === 'board' && <Board gid={g.id} tz={g.timezone} />}
        {tab === 'members' && <Members g={g} isMod={isMod} onChange={setData} reload={reload} />}
      </div>
      <span className="sr-only">{n(g.members.length, 'member')}</span>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Chat

interface Msg {
  id: string; userId: string | null; body: string | null; deleted: boolean; at: string;
  user: { username: string; displayName: string; avatar: string; avatarColor: string } | null;
  replyTo: { id: string; body: string | null; name: string | null } | null; reactions: { emoji: string; count: number; mine: boolean }[];
}

function Chat({ g, isMod }: { g: GroupData; isMod: boolean }) {
  const { t, lang } = useT();
  const gerr = useGerr();
  const { me } = useSession();
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [more, setMore] = useState(false);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [dividerAt, setDividerAt] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const firstLoad = useRef(true);
  const markRead = useRef('');
  const quiet = useRef(0); // polls in a row that brought nothing new
  const lastSeen = useRef('');

  const load = useCallback(async () => {
    try {
      const r = await api<{ messages: Msg[]; hasMore: boolean; lastReadAt: string | null }>(`/groups/${g.id}/messages`);
      if (firstLoad.current) {
        firstLoad.current = false;
        setDividerAt(g.unread > 0 ? r.lastReadAt : null);
        setMore(r.hasMore);
      }
      setMsgs((prev) => {
        // keep earlier pages the user already loaded
        const keep = prev && r.messages.length ? prev.filter((m) => m.at < r.messages[0].at) : [];
        const out = [...keep, ...r.messages];
        if (!prev || out.length !== prev.length) setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 0);
        return out;
      });
      const newest = r.messages.at(-1)?.id ?? '';
      quiet.current = newest !== lastSeen.current ? 0 : quiet.current + 1;
      lastSeen.current = newest;
      const last = r.messages.at(-1)?.at ?? '';
      if (last && last !== markRead.current && document.visibilityState === 'visible') {
        markRead.current = last;
        void api(`/groups/${g.id}/read`, { body: {} }).catch(() => {});
      }
    } catch {
      /* offline: keep what we have */
    }
  }, [g.id, g.unread]);
  useEffect(() => {
    // Polls only while this tab is visible: every 5 s while the chat is active, every 15 s after a quiet minute
    // (saves server wake time and database reads). Coming back to the tab checks at once.
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      busy = true;
      if (document.visibilityState === 'visible') await load();
      busy = false;
      if (!stopped) timer = setTimeout(tick, quiet.current >= 12 ? 15_000 : 5_000);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || busy) return;
      quiet.current = 0;
      clearTimeout(timer);
      void tick();
    };
    void tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  async function earlier() {
    if (!msgs?.length) return;
    const r = await api<{ messages: Msg[]; hasMore: boolean }>(`/groups/${g.id}/messages?before=${encodeURIComponent(msgs[0].at)}`);
    setMsgs([...r.messages, ...msgs]);
    setMore(r.hasMore);
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setFail(null);
    try {
      await api(`/groups/${g.id}/messages`, { body: { body, replyTo: replyTo?.id } });
      setBody('');
      setReplyTo(null);
      setDividerAt(null);
      quiet.current = 0;
      void load();
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  const act = async (path: string, opts: { method?: string; body?: unknown }, ok?: string) => {
    setNote(null);
    try {
      await api(path, opts);
      if (ok) setNote(ok);
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
    void load();
  };
  let dividerShown = false;
  return (
    <div className="flex h-[clamp(22rem,calc(100dvh-24rem),43rem)] flex-col rounded-[28px] bg-white ring-2 ring-ink">
      <ol className="flex-1 space-y-4 overflow-y-auto p-4" aria-label={t('gtChat')}>
        {more && <li className="text-center"><button className="btn-quiet text-sm" onClick={earlier}>{t('gMsgEarlier')}</button></li>}
        {msgs && msgs.length === 0 && (
          <li className="py-10 text-center"><p className="font-bold">{t('gMsgEmptyTitle')}</p><p className="text-ink-soft">{t('gMsgEmptyBody')}</p></li>
        )}
        {msgs?.map((m) => {
          const mine = m.userId === me?.id;
          const showDivider = !dividerShown && dividerAt && !mine && m.at > dividerAt;
          if (showDivider) dividerShown = true;
          return (
            <li key={m.id} className={mine ? 'flex flex-col items-end' : ''}>
              {showDivider && <p className="mb-3 flex w-full items-center gap-3 text-xs font-bold text-ink-soft"><span className="h-px flex-1 bg-ink/30" />{t('gMsgNew')}<span className="h-px flex-1 bg-ink/30" /></p>}
              <div className={`flex w-full gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                {m.user && <Avatar avatar={m.user.avatar} color={m.user.avatarColor} size={32} title="" className="shrink-0" />}
                <div className={`flex min-w-0 max-w-[80%] flex-col ${mine ? 'items-end' : ''}`}>
                  <p className="text-xs text-ink-soft">{m.user?.displayName ?? '—'} · <time dateTime={m.at}>{timeAgo(m.at, lang)}</time></p>
                  {m.replyTo && (
                    <p className="mt-0.5 max-w-full truncate rounded-xl border-l-4 border-ink/40 bg-paper px-3 py-1 text-xs text-ink-soft">
                      <strong>{m.replyTo.name ?? '—'}</strong> {m.replyTo.body ?? t('gMsgDeleted')}
                    </p>
                  )}
                  <p className={`mt-0.5 whitespace-pre-wrap rounded-[20px] px-4 py-2 text-left [overflow-wrap:anywhere] ${m.deleted ? 'italic text-ink-soft' : mine ? 'bg-ink text-white' : 'bg-paper'}`}>
                    {m.deleted ? t('gMsgDeleted') : m.body}
                  </p>
                  {!m.deleted && (
                    <div className={`mt-1 flex flex-wrap items-center gap-1 ${mine ? 'justify-end' : ''}`}>
                      {m.reactions.map((r) => (
                        <button key={r.emoji} aria-pressed={r.mine} onClick={() => act(`/messages/${m.id}/reactions`, { body: { emoji: r.emoji } })}
                          className={`rounded-full px-2 py-0.5 text-sm ring-1 ${r.mine ? 'bg-accent ring-ink' : 'bg-white ring-line'}`}>{r.emoji} {r.count}</button>
                      ))}
                      <details className="relative">
                        <summary className="min-h-7 cursor-pointer list-none rounded-full px-2.5 py-0.5 text-sm text-ink-soft ring-1 ring-line hover:text-ink focus-visible:text-ink" aria-label={t('gMsgReact')}>+</summary>
                        <div className={`absolute z-10 mt-1 flex gap-1 rounded-full bg-white p-1 shadow-lg ring-1 ring-line ${mine ? 'right-0' : ''}`}>
                          {REACTIONS.map((e) => <button key={e} className="rounded-full px-1.5 py-1 hover:bg-paper" onClick={(ev) => { (ev.currentTarget.closest('details') as HTMLDetailsElement).open = false; void act(`/messages/${m.id}/reactions`, { body: { emoji: e } }); }}>{e}</button>)}
                        </div>
                      </details>
                      <button className="px-1 py-1 text-xs text-ink-soft underline-offset-2 hover:underline" onClick={() => setReplyTo(m)}>{t('gMsgReply')}</button>
                      {(mine || isMod) && <button className="px-1 py-1 text-xs text-ink-soft underline-offset-2 hover:underline" onClick={() => act(`/messages/${m.id}`, { method: 'DELETE' })}>{t('delete')}</button>}
                      {!mine && <button className="px-1 py-1 text-xs text-ink-soft underline-offset-2 hover:underline" onClick={() => act(`/messages/${m.id}/report`, { body: {} }, t('gReportSent'))}>{t('report')}</button>}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
        <div ref={endRef} />
      </ol>
      {note && <p role="status" className="px-4 pb-1 text-sm font-semibold">{note}</p>}
      {fail && <p role="alert" className="px-4 pb-1 text-bad">{gerr(fail)}</p>}
      {replyTo && (
        <p className="mx-3 flex items-center gap-2 rounded-xl bg-paper px-3 py-1 text-sm">
          <span className="min-w-0 flex-1 truncate">{fill(t('gMsgReplyingTo'), { name: replyTo.user?.displayName ?? '—' })}: {replyTo.body}</span>
          <button type="button" className="shrink-0 font-bold" aria-label={t('gMsgCancelReply')} onClick={() => setReplyTo(null)}>×</button>
        </p>
      )}
      <form onSubmit={send} className="flex gap-2 border-t border-line p-3">
        <label htmlFor="msg" className="sr-only">{t('messagePlaceholder')}</label>
        <input id="msg" className="field py-2 text-base" placeholder={t('messagePlaceholder')} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} autoComplete="off" />
        <button className="btn-ink shrink-0" disabled={!body.trim()}>{t('send')}</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Today's duel

interface DayData { day: string; today: string; viewerFinished: boolean; exchanges: Exchange[]; unmatched: { userId: string; reason: string }[]; msLeft: number; eligiblePlayers: number }

function Duel({ g, isMod, onTab }: { g: GroupData; isMod: boolean; onTab: (t: Tab) => void }) {
  const { t, n, lang: ui } = useT();
  const { me } = useSession();
  // A notification about an earlier duel links to its day (?day=2026-12-20); without it, today's round is shown.
  const [params] = useSearchParams();
  const asked = /^\d{4}-\d{2}-\d{2}$/.exec(params.get('day') ?? '')?.[0];
  const { data, reload, error } = useApi<DayData>(`/groups/${g.id}/day${asked ? `?day=${asked}` : ''}`);
  if (error) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  const langOf = (uid: string) => g.lang ?? g.members.find((m) => m.id === uid)?.activeLang ?? undefined;
  const mine = data.exchanges.filter((e) => e.role !== 'spectator');
  const others = data.exchanges.filter((e) => e.role === 'spectator');
  const toTranslate = mine.find((e) => e.role === 'translator');
  const myOwn = mine.find((e) => e.role === 'author');
  const h = Math.floor(data.msLeft / 3_600_000);
  const m = Math.floor((data.msLeft % 3_600_000) / 60_000);
  const past = data.day !== data.today;
  const myUnmatched = data.unmatched.find((u) => u.userId === me?.id);
  return (
    <div className="space-y-6">
      {past && (
        <p className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-white/60 p-4 ring-1 ring-line">
          <span className="font-semibold">{fill(t('gdPastDay'), { day: new Intl.DateTimeFormat(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${data.day}T12:00:00Z`)) })}</span>
          <button className="btn-quiet text-sm" onClick={() => onTab('duel')}>{t('gdToToday')}</button>
        </p>
      )}
      {mine.length === 0 ? (!past && (
        <EmptyState title={t('gdNoOppTitle')} actions={g.members.length < g.maxMembers || isMod ? <button className="btn-ink" onClick={() => onTab('members')}>{t('invite')}</button> : undefined}>
          {data.eligiblePlayers < 2 ? t('gdNeedMore') : myUnmatched?.reason === 'no_partner_same_language' ? `${t('noPartner')}` : myUnmatched ? t('gdNoMatch') : t('reasonLate')}
        </EmptyState>
      )) : (
        <section className="rounded-[28px] bg-ink p-5 text-white" aria-labelledby="g-opp">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-white/65">
            <h2 id="g-opp" className="font-semibold">{t('gdOpponent')}</h2>
            {!past && <span>{fill(t('gdTimeLeft'), { h, m })}</span>}
          </div>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {toTranslate && <Opponent ex={toTranslate} role={t('gdRoleWrites')} who={toTranslate.author} sentence={toTranslate.sentenceReady} translation={Boolean(toTranslate.translation)} />}
            {myOwn && <Opponent ex={myOwn} role={t('gdRoleTranslates')} who={myOwn.translator} sentence={myOwn.sentenceReady} translation={Boolean(myOwn.translation)} />}
          </ul>
          <p className="mt-3 text-sm text-white/65">{fill(t('gdActivePlayers'), { n: data.eligiblePlayers })}</p>
        </section>
      )}
      {!data.viewerFinished && others.length > 0 && <p className="rounded-[20px] bg-white/60 p-4 text-ink-soft ring-1 ring-line">{t('spoilerHidden')}</p>}
      {mine.map((ex) => <ExchangeCard key={ex.matchId + ex.author.id} ex={ex} lang={langOf(ex.author.id)} groupId={g.id} isAdmin={isMod} onChange={reload} />)}
      <section aria-labelledby="g-res">
        <h2 id="g-res" className="mb-3 text-xl font-bold">{t('gdResults')}</h2>
        {others.length === 0 && <p className="text-ink-soft"><strong className="block text-ink">{t('gdNoResults')}</strong>{t('gdNoResultsBody')}</p>}
        <div className="space-y-4">
          {others.map((ex) => <ExchangeCard key={ex.matchId + ex.author.id} ex={ex} lang={langOf(ex.author.id)} groupId={g.id} isAdmin={isMod} onChange={reload} />)}
        </div>
      </section>
      <p className="text-sm text-ink-soft">{n(g.members.length, 'member')}</p>
    </div>
  );
}

function Opponent({ who, role, sentence, translation }: { ex: Exchange; who: Exchange['author']; role: string; sentence: boolean; translation: boolean }) {
  const { t } = useT();
  return (
    <li className="flex items-center gap-3">
      <Avatar avatar={who.avatar} color={who.avatarColor} size={48} title="" className="shrink-0" />
      <div className="min-w-0">
        <p className="text-xs font-semibold text-white/60">{role}</p>
        <Link to={`/u/${who.username}`} className="block truncate text-lg font-bold hover:underline">{who.displayName || who.username}</Link>
        <p className="text-sm text-white/75">{t('gdSentence')}: {sentence ? t('gdWritten') : t('gdNotWritten')} · {t('gdTranslation')}: {translation ? t('gdTranslated') : t('gdWaiting')}</p>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard

interface Standing { userId: string; points: number; rank: number; winner: boolean; matches: number; user: { username: string; displayName: string; avatar: string; avatarColor: string } }
interface Week { week: string; winners: { userId: string; displayName: string; points: number }[]; standings: { userId: string; displayName: string; points: number; rank: number }[] }

function Board({ gid, tz }: { gid: string; tz: string }) {
  const { t, week, n } = useT();
  const { data } = useApi<{ week: string; standings: Standing[]; history: Week[] }>(`/groups/${gid}/standings`);
  if (!data) return <Spinner />;
  const top = data.standings[0]?.points ?? 0;
  const tied = data.standings.filter((s) => s.winner).length > 1;
  return (
    <div className="space-y-8">
      <section>
        <p className="mb-1 font-semibold">{week(data.week)}</p>
        <p className="mb-3 text-sm text-ink-soft">{fill(t('gbWeekResets'), { tz })}</p>
        {top === 0 ? <EmptyState title={t('noStandings')}>{t('gbTop')}</EmptyState> : tied && <p className="mb-3 font-semibold">{t('gbTied')}</p>}
        <ol className="space-y-2">
          {data.standings.map((s) => (
            <li key={s.userId} className={`flex items-center gap-3 rounded-[22px] p-3 pr-5 ${s.winner ? 'bg-ink text-white' : 'bg-white ring-1 ring-line'}`}>
              <span className={`w-8 text-center text-2xl font-extrabold ${s.winner ? 'text-accent' : ''}`}>{s.rank}</span>
              <Avatar avatar={s.user.avatar} color={s.user.avatarColor} size={36} title="" />
              <Link to={`/u/${s.user.username}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">{s.user.displayName}</Link>
              <span className="text-sm opacity-70">{n(s.matches, 'match')}</span>
              <span className="text-2xl font-extrabold tabular-nums">{s.points}</span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h2 className="mb-3 text-xl font-bold">{t('gbPrevWinners')}</h2>
        {data.history.length === 0 && <p className="text-ink-soft">{t('gbNoHistory')}</p>}
        <ul className="space-y-2">
          {data.history.map((w) => (
            <li key={w.week} className="rounded-[20px] bg-white/60 p-3 ring-1 ring-line">
              <details>
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3">
                  <span className="w-28 text-sm text-ink-soft">{week(w.week)}</span>
                  <span className="min-w-0 flex-1 font-semibold">{w.winners.length ? w.winners.map((x) => x.displayName).join(' & ') : '—'}</span>
                  {w.winners[0] && <span className="text-sm">{n(w.winners[0].points, 'point')}</span>}
                </summary>
                <ol className="mt-2 space-y-1 text-sm">
                  {w.standings.map((s) => <li key={s.userId} className="flex gap-3"><span className="w-6 text-right text-ink-soft">{s.rank}</span><span className="flex-1">{s.displayName}</span><span className="tabular-nums">{s.points}</span></li>)}
                </ol>
              </details>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Members, administration

interface Req { id: string; note: string; at: string; username: string; displayName: string; avatar: string; avatarColor: string; level: string | null }
interface Ban { userId: string; reason: string; username: string; displayName: string }

function Members({ g, isMod, onChange, reload }: { g: GroupData; isMod: boolean; onChange: (g: GroupData) => void; reload: () => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const { me } = useSession();
  const nav = useNavigate();
  const isOwner = g.myRole === 'owner';
  const [note, setNote] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setFail(null);
    setNote(null);
    try {
      const r = await fn();
      if (r && typeof r === 'object' && 'members' in r) onChange(r as GroupData);
      if (ok) setNote(ok);
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  const label = (a: Member['activity']) => (a === 'today' ? t('gmActiveToday') : a === 'week' ? t('gmActiveWeek') : a === 'inactive' ? t('gmAway') : '');
  const post = (m: Member, action: string) => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action } }));
  return (
    <div className="space-y-8">
      {isMod && <Requests g={g} reload={reload} />}
      <Invite g={g} isMod={isMod} act={act} />
      {note && <p role="status" className="font-semibold">{note}</p>}
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}

      <section>
        <h2 className="mb-3 text-xl font-bold">{t('gtMembers')} <span className="text-base font-normal text-ink-soft">{g.members.length}/{g.maxMembers}</span></h2>
        <ul className="space-y-2">
          {g.members.map((m) => {
            const self = m.id === me?.id;
            const canManage = isMod && !self && m.role !== 'owner' && !(g.myRole === 'admin' && m.role === 'admin');
            const lvl = m.languages.filter((l) => !g.lang || l.lang === g.lang).map((l) => `${langName(l.lang, ui)} ${l.level}`).join(' · ');
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-[22px] bg-white p-3 ring-1 ring-line">
                <Avatar avatar={m.avatar} color={m.avatarColor} size={40} title="" />
                <div className="min-w-0 flex-1">
                  <Link to={`/u/${m.username}`} className="font-semibold hover:underline [overflow-wrap:anywhere]">{m.displayName}</Link>
                  {self && <span className="ml-1 text-sm text-ink-soft">({t('you')})</span>}
                  {m.role !== 'member' && <span className="chip ml-2 text-xs">{m.role === 'owner' ? t('gRoleOwner') : t('gRoleMod')}</span>}
                  <p className="text-sm text-ink-soft">{[lvl, label(m.activity)].filter(Boolean).join(' · ')}</p>
                </div>
                {!self && (
                  <details className="relative">
                    <summary className="btn-quiet cursor-pointer list-none text-sm">{t('settings')}</summary>
                    <div className="absolute right-0 z-10 mt-1 flex w-56 flex-col rounded-2xl bg-white p-1 shadow-lg ring-1 ring-line">
                      {isOwner && m.role !== 'owner' && (
                        <>
                          {m.role === 'member' ? <MenuBtn onClick={() => post(m, 'promote')}>{t('gmPromote')}</MenuBtn> : <MenuBtn onClick={() => post(m, 'demote')}>{t('gmDemote')}</MenuBtn>}
                          <MenuBtn onClick={() => confirm(fill(t('gmTransferConfirm'), { name: m.displayName })) && act(() => api(`/groups/${g.id}/transfer`, { body: { userId: m.id } }))}>{t('gmTransfer')}</MenuBtn>
                        </>
                      )}
                      {canManage && <>
                        <MenuBtn onClick={() => post(m, 'mute')}>{t('mute')}</MenuBtn>
                        <MenuBtn onClick={() => post(m, 'unmute')}>{t('unmute')}</MenuBtn>
                        <MenuBtn bad onClick={() => confirm(fill(t('gmRemoveConfirm'), { name: m.displayName })) && post(m, 'remove')}>{t('removeMember')}</MenuBtn>
                      </>}
                      {isOwner && <MenuBtn bad onClick={() => confirm(fill(t('gmBanConfirm'), { name: m.displayName })) && act(() => api(`/groups/${g.id}/bans`, { body: { userId: m.id } }).then(reload))}>{t('gmBan')}</MenuBtn>}
                      <MenuBtn onClick={() => act(() => api(`/users/${m.username}/block`, { body: {} }), t('gBlocked'))}>{t('gBlockUser')}</MenuBtn>
                      <MenuBtn onClick={() => act(() => api(`/groups/${g.id}/reports`, { body: { type: 'user', userId: m.id } }), t('gReportSent'))}>{t('gmReportUser')}</MenuBtn>
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {isMod && <Bans g={g} isOwner={isOwner} />}
      {isMod && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t('gmReportsTitle')}</h2>
          <ReportsList path={`/groups/${g.id}/reports`} />
        </section>
      )}

      <section>
        <h2 className="mb-3 text-xl font-bold">{t('settings')}</h2>
        {isOwner ? (
          <GroupSettingsForm
            initial={valueFromGroup(g)} submitLabel={t('gcSave')} minMembers={g.members.length}
            onSubmit={async (body) => {
              onChange(await api<GroupData>(`/groups/${g.id}`, { method: 'PATCH', body }));
              setNote(t('saved'));
            }}
          />
        ) : <p className="text-ink-soft">{t('gsOwnerOnly')}</p>}
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">{t('gsDanger')}</h2>
        <div className="flex flex-wrap gap-2">
          {isOwner && g.members.length > 1
            ? <p className="text-ink-soft">{t('gsOwnerLeaveHint')}</p>
            : <button className="btn-quiet text-bad" onClick={() => confirm(`${t('leaveGroup')}?`) && act(async () => (await api(`/groups/${g.id}/leave`, { body: {} }), nav('/groups')))}>{t('leaveGroup')}</button>}
          {g.visibility === 'public' && <button className="btn-quiet" onClick={() => act(() => api(`/groups/${g.id}/reports`, { body: { type: 'group' } }), t('gReportSent'))}>{t('gsReportGroup')}</button>}
        </div>
        {isOwner && <DeleteGroup g={g} onDone={() => nav('/groups')} />}
      </section>
    </div>
  );
}

function MenuBtn({ children, onClick, bad }: { children: React.ReactNode; onClick: () => void; bad?: boolean }) {
  return <button className={`rounded-xl px-3 py-2 text-left hover:bg-paper ${bad ? 'text-bad' : ''}`} onClick={onClick}>{children}</button>;
}

function DeleteGroup({ g, onDone }: { g: GroupData; onDone: () => void }) {
  const { t } = useT();
  const gerr = useGerr();
  const [name, setName] = useState('');
  const [fail, setFail] = useState<string | null>(null);
  return (
    <details className="rounded-[22px] bg-white/60 p-4 ring-1 ring-line">
      <summary className="cursor-pointer font-semibold text-bad">{t('gsDelete')}</summary>
      <p className="mt-2 text-sm text-ink-soft">{t('gsDeleteHelp')}</p>
      <label className="label mt-3" htmlFor="del-name">{t('gcName')}</label>
      <input id="del-name" className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      <button className="btn-ink mt-3 bg-bad" disabled={name.trim() !== g.name}
        onClick={() => api(`/groups/${g.id}`, { method: 'DELETE', body: { confirmName: name } }).then(onDone).catch((e: ApiError) => setFail(e.code))}>{t('gsDeleteConfirm')}</button>
      {fail && <p role="alert" className="mt-2 text-bad">{gerr(fail)}</p>}
    </details>
  );
}

function Invite({ g, isMod, act }: { g: GroupData; isMod: boolean; act: (fn: () => Promise<unknown>, ok?: string) => void }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<{ username: string; displayName: string; avatar: string; avatarColor: string }[]>([]);
  const link = g.inviteCode ? `${location.origin}/join/${g.inviteCode}` : '';
  useEffect(() => {
    if (search.trim().length < 2) return setResults([]);
    const ctl = new AbortController();
    const tmr = setTimeout(() => api<{ users: typeof results }>(`/users/search?q=${encodeURIComponent(search.trim())}`, { signal: ctl.signal }).then((r) => setResults(r.users)).catch(() => {}), 250);
    return () => (clearTimeout(tmr), ctl.abort());
  }, [search]);
  return (
    <section className="rounded-[28px] bg-ink p-5 text-white">
      <h2 className="mb-2 font-bold">{t('invite')}</h2>
      {g.inviteCode ? (
        <>
          <p className="text-sm text-white/70">{t('inviteCode')}</p>
          <p className="font-mono text-3xl font-bold tracking-[0.2em] text-accent [overflow-wrap:anywhere]">{g.inviteCode}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-accent" onClick={() => navigator.clipboard?.writeText(link).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? t('copied') : `${t('copy')} ${t('inviteLink').toLowerCase()}`}
            </button>
            {isMod && <button className="rounded-full px-4 py-2 text-white/80 ring-1 ring-white/30 hover:text-white" onClick={() => act(() => api(`/groups/${g.id}/regenerate-code`, { body: {} }))}>{t('regenerate')}</button>}
          </div>
        </>
      ) : <p className="text-white/75">{t('gsInviteHidden')}</p>}
      <div className="relative mt-5">
        <label htmlFor="usearch" className="text-sm text-white/70">{t('inviteByUsername')}</label>
        <input id="usearch" className="mt-1 w-full rounded-full bg-white px-4 py-2 text-ink" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="@" autoComplete="off" />
        {results.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-2xl bg-white text-ink shadow-lg">
            {results.map((u) => (
              <li key={u.username}>
                <button className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-paper" onClick={() => (setSearch(''), act(() => api(`/groups/${g.id}/invite`, { body: { username: u.username } }), t('invited')))}>
                  <Avatar avatar={u.avatar} color={u.avatarColor} size={28} title="" />
                  <span className="font-semibold">{u.displayName}</span><span className="text-ink-soft">@{u.username}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Requests({ g, reload }: { g: GroupData; reload: () => void }) {
  const { t, lang } = useT();
  const gerr = useGerr();
  const { data, reload: again } = useApi<{ requests: Req[] }>(`/groups/${g.id}/requests`);
  const [fail, setFail] = useState<string | null>(null);
  if (!data || (data.requests.length === 0 && g.visibility === 'private')) return null;
  const decide = async (r: Req, approve: boolean) => {
    setFail(null);
    try {
      await api(`/groups/${g.id}/requests/${r.id}`, { body: { approve } });
      again();
      reload();
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  return (
    <section aria-labelledby="g-req">
      <h2 id="g-req" className="mb-3 text-xl font-bold">{t('gmRequests')}</h2>
      {data.requests.length === 0 && <p className="text-ink-soft">{t('gmNoRequests')}</p>}
      <ul className="space-y-2">
        {data.requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-[22px] bg-accent/40 p-3 ring-2 ring-ink">
            <Avatar avatar={r.avatar} color={r.avatarColor} size={40} title="" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold [overflow-wrap:anywhere]">{r.displayName} <span className="font-normal text-ink-soft">@{r.username}</span></p>
              <p className="text-sm text-ink-soft"><time dateTime={r.at}>{timeAgo(r.at, lang)}</time>{r.level ? ` · ${r.level.replace(':', ' ')}` : ''}</p>
              {r.note && <p className="mt-1 [overflow-wrap:anywhere]">{r.note}</p>}
            </div>
            <button className="btn-ink" onClick={() => decide(r, true)}>{t('gmApprove')}</button>
            <button className="btn-quiet" onClick={() => decide(r, false)}>{t('gmReject')}</button>
          </li>
        ))}
      </ul>
      {fail && <p role="alert" className="mt-2 text-bad">{gerr(fail)}</p>}
    </section>
  );
}

function Bans({ g, isOwner }: { g: GroupData; isOwner: boolean }) {
  const { t } = useT();
  const { data, reload } = useApi<{ bans: Ban[] }>(`/groups/${g.id}/bans`);
  if (!data || (data.bans.length === 0 && !isOwner)) return null;
  return (
    <section>
      <h2 className="mb-3 text-xl font-bold">{t('gmBans')}</h2>
      {data.bans.length === 0 && <p className="text-ink-soft">{t('gmNoBans')}</p>}
      <ul className="space-y-2">
        {data.bans.map((b) => (
          <li key={b.userId} className="flex items-center gap-3 rounded-[22px] bg-white p-3 ring-1 ring-line">
            <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{b.username}</span>
            {isOwner && <button className="btn-quiet" onClick={() => api(`/groups/${g.id}/bans/${b.userId}`, { method: 'DELETE', body: {} }).then(reload)}>{t('gmUnban')}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
