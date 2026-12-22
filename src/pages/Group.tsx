import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Avatar } from '../components/art';
import { DuelRound, Thread } from '../components/duel';
import { Fold, Icon, Rows, Sheet } from '../components/kit';
import { ErrorNote, Shell, Spinner, timeAgo } from '../components/ui';
import { REACTIONS, type Exchange } from '../components/play';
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
type Tab = 'chat' | 'duel' | 'board' | 'members' | 'settings';
const TABS = ['chat', 'duel', 'board', 'members', 'settings'] as const;

export default function GroupPage() {
  const { id = '' } = useParams();
  const { t, n, lang: ui } = useT();
  const [params, setParams] = useSearchParams();
  const { data: g, error, reload, setData } = useApi<GroupData>(`/groups/${id}`, [id]);
  const asked = TABS.find((x) => x === params.get('tab'));
  const tab: Tab = asked ?? (g && g.unread > 0 ? 'chat' : 'duel');
  const setTab = (x: Tab) => setParams({ tab: x }, { replace: true });
  const groups = { to: '/groups', label: t('groups') };
  if (error && !g) return <Shell back={groups}><ErrorNote code={error.code} onRetry={reload} /></Shell>;
  if (!g) return <Shell back={groups}><Spinner /></Shell>;
  const isMod = g.myRole !== 'member';
  const what = `${g.lang ? langName(g.lang, ui) : ui === 'sv' ? 'Blandade språk' : 'Mixed languages'}, ${n(g.members.length, 'member')}`;
  if (tab === 'settings') return (
    <Shell title={<h1 className="h2">{t('gvSettings')}</h1>} back={{ to: `/groups/${g.id}?tab=members`, label: g.name }}>
      <GroupSettings g={g} isMod={isMod} onChange={setData} />
    </Shell>
  );
  return (
    <Shell back={groups} title={<div className="py-1"><h1 className="text-xl font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] lg:text-3xl">{g.name}</h1><p className="meta">{what}</p></div>}
      end={<Link to={`/groups/${g.id}?tab=settings`} className="btn-icon" aria-label={t('gvSettings')}><Icon name="sliders" /></Link>}>
      <div data-lang={g.lang ?? undefined}>
        <TabBar label={g.name} value={tab} onChange={setTab} tabs={[
          { value: 'chat', label: t('gtChat'), badge: tab === 'chat' ? 0 : g.unread, badgeLabel: fill(t('gUnreadLabel'), { n: g.unread }) },
          { value: 'duel', label: t('gvDuel') },
          { value: 'board', label: t('gvRank') },
          { value: 'members', label: t('gtMembers'), badge: isMod ? g.pendingRequests : 0, badgeLabel: t('gmRequests') },
        ]} />
        <div role="tabpanel" aria-label={t(({ chat: 'gtChat', duel: 'gvDuel', board: 'gvRank', members: 'gtMembers' } as const)[tab])}>
          {tab === 'chat' && <Chat g={g} isMod={isMod} />}
          {tab === 'duel' && <Duel g={g} isMod={isMod} onTab={setTab} />}
          {tab === 'board' && <Board gid={g.id} tz={g.timezone} />}
          {tab === 'members' && <Members g={g} isMod={isMod} onChange={setData} reload={reload} />}
        </div>
      </div>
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
  const field = useRef<HTMLInputElement>(null);
  const [openMsg, setOpenMsg] = useState<string | null>(null);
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
    <div className="chat surface flex flex-col overflow-hidden">
      <ol className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5" aria-label={t('gtChat')}>
        {more && <li className="text-center"><button className="btn-quiet text-sm" onClick={earlier}>{t('gMsgEarlier')}</button></li>}
        {msgs && msgs.length === 0 && <li className="px-4 py-10 text-center"><p className="h2">{t('gMsgEmptyTitle')}</p><p className="text-ink-soft">{t('gMsgEmptyBody')}</p></li>}
        {msgs?.map((m, i) => {
          const mine = m.userId === me?.id;
          const showDivider = !dividerShown && dividerAt && !mine && m.at > dividerAt;
          if (showDivider) dividerShown = true;
          // Messages in a row from one person within five minutes read as one: the name and face are shown once.
          const prev = msgs[i - 1];
          const follows = !showDivider && prev && prev.userId === m.userId && Date.parse(m.at) - Date.parse(prev.at) < 300_000;
          const open = openMsg === m.id;
          return (
            <li key={m.id} className={follows ? 'mt-1' : 'mt-4 first:mt-0'}>
              {showDivider && <p className="mb-3 flex w-full items-center gap-3 text-sm font-semibold"><span className="h-px flex-1 bg-ink/25" />{t('gMsgNew')}<span className="h-px flex-1 bg-ink/25" /></p>}
              <div className={`flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                {!mine && (follows || !m.user ? <span className="w-8 shrink-0" /> : <Avatar avatar={m.user.avatar} color={m.user.avatarColor} size={32} title="" className="mt-5 shrink-0" />)}
                <div className={`flex min-w-0 max-w-[82%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  {!follows && <p className="px-1 text-xs text-ink-soft">{!mine && <b className="font-semibold">{m.user?.displayName ?? '—'} </b>}<time dateTime={m.at}>{when(m.at, lang)}</time></p>}
                  {m.replyTo && <p className="mt-1 max-w-full truncate border-l-2 border-ink/40 pl-2 text-sm text-ink-soft"><b>{m.replyTo.name ?? '—'}</b> {m.replyTo.body ?? t('gMsgDeleted')}</p>}
                  <div className={`flex items-center gap-0.5 ${mine ? 'flex-row-reverse' : ''}`}>
                    <p className={`mt-0.5 whitespace-pre-wrap rounded-[1.25rem] px-4 py-2 text-left [overflow-wrap:anywhere] ${m.deleted ? 'italic text-ink-soft' : mine ? 'bg-ink text-white' : 'bg-paper'}`}>{m.deleted ? t('gMsgDeleted') : m.body}</p>
                    {!m.deleted && <button type="button" className="grid size-9 shrink-0 place-items-center rounded-full text-ink-soft hover:bg-paper" aria-expanded={open} aria-label={`${t('gvMsgMore')}: ${m.body?.slice(0, 40) ?? ''}`} onClick={() => setOpenMsg(open ? null : m.id)}><Icon name="dots" size={18} /></button>}
                  </div>
                  {!m.deleted && !open && m.reactions.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.reactions.map((r) => <button key={r.emoji} type="button" aria-pressed={r.mine} onClick={() => act(`/messages/${m.id}/reactions`, { body: { emoji: r.emoji } })} className={`min-h-8 rounded-full px-2.5 text-sm ${r.mine ? 'bg-accent text-accent-ink' : 'bg-paper'}`}>{r.emoji} {r.count}</button>)}
                    </div>
                  )}
                  {open && (
                    <div className={`mt-1 flex flex-wrap items-center ${mine ? 'justify-end' : ''}`}>
                      {REACTIONS.map((e) => <button key={e} type="button" className="grid size-10 place-items-center rounded-full text-lg hover:bg-paper" aria-label={`${t('gMsgReact')} ${e}`} onClick={() => { setOpenMsg(null); void act(`/messages/${m.id}/reactions`, { body: { emoji: e } }); }}>{e}</button>)}
                      <button type="button" className="btn-quiet text-sm" onClick={() => { setReplyTo(m); setOpenMsg(null); field.current?.focus(); }}>{t('gMsgReply')}</button>
                      {(mine || isMod) && <button type="button" className="btn-quiet text-sm" onClick={() => { setOpenMsg(null); void act(`/messages/${m.id}`, { method: 'DELETE' }); }}>{t('delete')}</button>}
                      {!mine && <button type="button" className="btn-quiet text-sm" onClick={() => { setOpenMsg(null); void act(`/messages/${m.id}/report`, { body: {} }, t('gReportSent')); }}>{t('report')}</button>}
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
        <p className="mx-3 flex items-center gap-2 rounded-xl bg-paper pl-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{fill(t('gMsgReplyingTo'), { name: replyTo.user?.displayName ?? '—' })}: {replyTo.body}</span>
          <button type="button" className="btn-icon" aria-label={t('gMsgCancelReply')} onClick={() => setReplyTo(null)}><Icon name="close" size={16} /></button>
        </p>
      )}
      <form onSubmit={send} className="flex gap-2 border-t border-line p-3">
        <label htmlFor="msg" className="sr-only">{t('messagePlaceholder')}</label>
        <input ref={field} id="msg" className="field !py-2 !text-base" placeholder={t('messagePlaceholder')} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} autoComplete="off" enterKeyHint="send" />
        <button className="btn-ink shrink-0" disabled={!body.trim()}>{t('send')}</button>
      </form>
    </div>
  );
}

/** "12:59" today, "21 Dec, 12:59" before that. */
function when(iso: string, lang: 'en' | 'sv') {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? new Intl.DateTimeFormat(lang === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(d) : timeAgo(iso, lang);
}

// ---------------------------------------------------------------------------
// Today's duel

interface DayData { day: string; today: string; viewerFinished: boolean; exchanges: Exchange[]; unmatched: { userId: string; reason: string }[]; msLeft: number; eligiblePlayers: number }

function Duel({ g, isMod, onTab }: { g: GroupData; isMod: boolean; onTab: (t: Tab) => void }) {
  const { t, lang: ui } = useT();
  const { me } = useSession();
  // A notification about an earlier duel links to its day (?day=2026-12-20); without it, today's round is shown.
  const [params] = useSearchParams();
  const asked = /^\d{4}-\d{2}-\d{2}$/.exec(params.get('day') ?? '')?.[0];
  const { data, reload, error } = useApi<DayData>(`/groups/${g.id}/day${asked ? `?day=${asked}` : ''}`);
  if (error && !data) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  const langOf = (uid: string) => g.lang ?? g.members.find((m) => m.id === uid)?.activeLang ?? undefined;
  const mine = data.exchanges.filter((e) => e.role !== 'spectator');
  const others = data.exchanges.filter((e) => e.role === 'spectator');
  const past = data.day !== data.today;
  const unmatched = data.unmatched.find((u) => u.userId === me?.id);
  return (
    <div className="space-y-8">
      {past && (
        <p className="flex flex-wrap items-center justify-between gap-x-3">
          <span className="font-semibold">{fill(t('gdPastDay'), { day: new Intl.DateTimeFormat(ui === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${data.day}T12:00:00Z`)) })}</span>
          <button className="btn-quiet -ml-3 text-sm" onClick={() => onTab('duel')}>{t('gdToToday')}</button>
        </p>
      )}
      {mine.length > 0 ? <DuelRound exchanges={mine} msLeft={past ? undefined : data.msLeft} langOf={langOf} isAdmin={isMod} onChange={reload} /> : !past && (
        <EmptyState title={t('gdNoOppTitle')} actions={g.members.length < 2 || data.eligiblePlayers < 2 ? <button className="btn-ink" onClick={() => onTab('members')}>{t('inviteFriend')}</button> : <Link to="/practice" className="btn-ghost">{t('hbPractise')}</Link>}>
          {data.eligiblePlayers < 2 ? t('gdNeedMore') : unmatched?.reason === 'no_partner_same_language' ? t('noPartner') : unmatched ? t('gdNoMatch') : t('gdLate')}
        </EmptyState>
      )}
      {others.length > 0 && (
        <section aria-labelledby="g-else" className="border-t border-line pt-6">
          <h2 id="g-else" className="h2 mb-4">{t('duElse')}</h2>
          {!data.viewerFinished ? <p className="text-ink-soft">{t('duElseHidden')}</p>
            : <div className="space-y-8">{others.map((ex) => <Thread key={ex.matchId + ex.author.id} ex={ex} lang={langOf(ex.author.id)} isAdmin={isMod} onChange={reload} />)}</div>}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard

interface Standing { userId: string; points: number; rank: number; winner: boolean; matches: number; user: { username: string; displayName: string; avatar: string; avatarColor: string } }
interface Week { week: string; winners: { userId: string; displayName: string; points: number }[]; standings: { userId: string; displayName: string; points: number; rank: number }[] }

function Board({ gid, tz }: { gid: string; tz: string }) {
  const { t, week, n } = useT();
  const { me } = useSession();
  const { data } = useApi<{ week: string; standings: Standing[]; history: Week[] }>(`/groups/${gid}/standings`);
  if (!data) return <Spinner />;
  const top = data.standings[0]?.points ?? 0;
  const tied = data.standings.filter((s) => s.winner).length > 1;
  return (
    <div className="space-y-8">
      <section aria-labelledby="g-week">
        <h2 id="g-week" className="h2">{week(data.week)}</h2>
        <p className="meta mb-3">{top === 0 ? t('noStandings') : tied ? t('gbTied') : t('gvRankHelp')}</p>
        <ol className="surface divide-y divide-line overflow-hidden">
          {data.standings.map((s) => (
            <li key={s.userId} className={`flex min-h-16 items-center gap-3 py-2 pl-3 pr-5 ${s.userId === me?.id ? 'bg-accent/25' : ''}`}>
              <span className={`grid size-9 shrink-0 place-items-center rounded-full text-lg font-extrabold ${s.winner && top > 0 ? 'bg-ink text-accent' : ''}`}>{s.rank}</span>
              <Avatar avatar={s.user.avatar} color={s.user.avatarColor} size={36} title="" />
              <Link to={`/u/${s.user.username}`} className="min-w-0 flex-1 py-2 font-semibold hover:underline"><span className="block truncate">{s.user.displayName}</span><span className="meta block font-normal">{n(s.matches, 'match')}</span></Link>
              <span className="text-2xl font-extrabold tabular-nums">{s.points}</span>
            </li>
          ))}
        </ol>
        <p className="meta mt-3">{fill(t('gbWeekResets'), { tz: tz.replaceAll('_', ' ') })}</p>
      </section>
      {data.history.length > 0 && (
        <section aria-labelledby="g-hist">
          <h2 id="g-hist" className="h2 mb-2">{t('gbPrevWinners')}</h2>
          <div className="surface divide-y divide-line px-4">
            {data.history.map((w) => (
              <Fold key={w.week} title={w.winners.length ? w.winners.map((x) => x.displayName).join(' & ') : '—'} sub={`${week(w.week)}${w.winners[0] ? `, ${n(w.winners[0].points, 'point')}` : ''}`}>
                <ol className="space-y-1">{w.standings.map((s) => <li key={s.userId} className="flex gap-3"><span className="w-6 text-right text-ink-soft">{s.rank}</span><span className="flex-1">{s.displayName}</span><span className="tabular-nums">{s.points}</span></li>)}</ol>
              </Fold>
            ))}
          </div>
        </section>
      )}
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
  const [menu, setMenu] = useState<Member | null>(null);
  const post = (m: Member, action: string) => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action } }));
  const alone = g.members.length === 1;
  const manage = (m: Member) => isMod && m.role !== 'owner' && !(g.myRole === 'admin' && m.role === 'admin');
  const item = (text: string, fn: () => void, bad = false) => <button type="button" className={`flex min-h-12 w-full items-center px-4 text-left font-semibold hover:bg-ink/5 ${bad ? 'text-bad' : ''}`} onClick={() => { setMenu(null); fn(); }}>{text}</button>;
  const invite = <Invite g={g} isMod={isMod} act={act} />;
  return (
    <div className="space-y-6">
      {isMod && <Requests g={g} reload={reload} />}
      {alone && invite}
      {note && <p role="status" className="font-semibold">{note}</p>}
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      <Rows label={t('gtMembers')}>
        {g.members.map((m) => {
          const self = m.id === me?.id;
          const lvl = m.languages.filter((l) => !g.lang || l.lang === g.lang).map((l) => (g.lang ? l.level : `${langName(l.lang, ui)} ${l.level}`)).join(', ');
          return (
            <div key={m.id} className="flex min-h-16 items-center gap-3 py-2 pl-4 pr-2">
              <Avatar avatar={m.avatar} color={m.avatarColor} size={40} title="" />
              <Link to={`/u/${m.username}`} className="min-w-0 flex-1 py-1 hover:underline">
                <span className="block font-semibold [overflow-wrap:anywhere]">{m.displayName}{self ? ` (${t('you')})` : ''}</span>
                <span className="meta block">{[m.role === 'owner' ? t('gRoleOwner') : m.role === 'admin' ? t('gRoleMod') : '', lvl, label(m.activity)].filter(Boolean).join(', ')}</span>
              </Link>
              {!self && <button type="button" className="btn-icon" aria-label={fill(t('gvMember'), { name: m.displayName })} onClick={() => setMenu(m)}><Icon name="dots" /></button>}
            </div>
          );
        })}
      </Rows>
      {!alone && invite}
      <Sheet open={Boolean(menu)} onClose={() => setMenu(null)} title={menu?.displayName}>
        {menu && (
          <div className="surface divide-y divide-line overflow-hidden">
            {isOwner && menu.role !== 'owner' && (menu.role === 'member' ? item(t('gmPromote'), () => void post(menu, 'promote')) : item(t('gmDemote'), () => void post(menu, 'demote')))}
            {isOwner && menu.role !== 'owner' && item(t('gmTransfer'), () => { if (confirm(fill(t('gmTransferConfirm'), { name: menu.displayName }))) void act(() => api(`/groups/${g.id}/transfer`, { body: { userId: menu.id } })); })}
            {manage(menu) && item(t('mute'), () => void post(menu, 'mute'))}
            {manage(menu) && item(t('unmute'), () => void post(menu, 'unmute'))}
            {item(t('gBlockUser'), () => void act(() => api(`/users/${menu.username}/block`, { body: {} }), t('gBlocked')))}
            {item(t('gmReportUser'), () => void act(() => api(`/groups/${g.id}/reports`, { body: { type: 'user', userId: menu.id } }), t('gReportSent')))}
            {manage(menu) && item(t('removeMember'), () => { if (confirm(fill(t('gmRemoveConfirm'), { name: menu.displayName }))) void post(menu, 'remove'); }, true)}
            {isOwner && item(t('gmBan'), () => { if (confirm(fill(t('gmBanConfirm'), { name: menu.displayName }))) void act(() => api(`/groups/${g.id}/bans`, { body: { userId: menu.id } }).then(reload)); }, true)}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function GroupSettings({ g, isMod, onChange }: { g: GroupData; isMod: boolean; onChange: (g: GroupData) => void }) {
  const { t, lang: ui } = useT();
  const gerr = useGerr();
  const nav = useNavigate();
  const isOwner = g.myRole === 'owner';
  const [note, setNote] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setFail(null);
    try { await fn(); if (ok) setNote(ok); } catch (e) { setFail((e as ApiError).code); }
  };
  return (
    <div className="space-y-8">
      {isOwner ? (
        <GroupSettingsForm initial={valueFromGroup(g)} submitLabel={t('gcSave')} minMembers={g.members.length}
          onSubmit={async (body) => { onChange(await api<GroupData>(`/groups/${g.id}`, { method: 'PATCH', body })); setNote(t('saved')); }} />
      ) : (
        <section className="surface p-5">
          <h2 className="h2">{g.name}</h2>
          {g.description && <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{g.description}</p>}
          <p className="meta mt-2">{[g.lang ? `${langName(g.lang, ui)}, ${g.levelMin ? levelText(g.levelMin, g.levelMax, '') : t('gAllLevels').toLowerCase()}` : '', g.visibility === 'public' ? t('gcPublic') : t('gcPrivate'), fill(t('gMembersOf'), { n: g.members.length, max: g.maxMembers }), g.wordMode === 'shared' ? t('wordModeShared') : t('wordModeIndividual')].filter(Boolean).join('. ')}.</p>
          <p className="meta mt-2">{t('gsOwnerOnly')}</p>
        </section>
      )}
      {note && <p role="status" className="font-semibold">{note}</p>}
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      {isMod && (
        <section className="surface divide-y divide-line px-5">
          <Fold title={t('gmReportsTitle')}><ReportsList path={`/groups/${g.id}/reports`} /></Fold>
          <Fold title={t('gmBans')}><Bans g={g} isOwner={isOwner} /></Fold>
        </section>
      )}
      <section>
        <h2 className="h2 mb-2">{t('gsDanger')}</h2>
        {isOwner && g.members.length > 1 ? <p className="mb-3 text-ink-soft">{t('gsOwnerLeaveHint')}</p>
          : <button className="btn-ghost mr-2 text-bad" onClick={() => { if (confirm(`${t('leaveGroup')}?`)) void act(async () => { await api(`/groups/${g.id}/leave`, { body: {} }); nav('/groups'); }); }}>{t('leaveGroup')}</button>}
        {g.visibility === 'public' && <button className="btn-quiet" onClick={() => void act(() => api(`/groups/${g.id}/reports`, { body: { type: 'group' } }), t('gReportSent'))}>{t('gsReportGroup')}</button>}
        {isOwner && <DeleteGroup g={g} onDone={() => nav('/groups')} />}
      </section>
    </div>
  );
}

function DeleteGroup({ g, onDone }: { g: GroupData; onDone: () => void }) {
  const { t } = useT();
  const gerr = useGerr();
  const [name, setName] = useState('');
  const [fail, setFail] = useState<string | null>(null);
  return (
    <details className="surface mt-3 px-5 py-1">
      <summary className="flex min-h-12 items-center font-semibold text-bad">{t('gsDelete')}</summary>
      <p className="mt-2 text-sm text-ink-soft">{t('gsDeleteHelp')}</p>
      <label className="label mt-3" htmlFor="del-name">{t('gcName')}</label>
      <input id="del-name" className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      <button className="btn my-3 bg-bad text-white" disabled={name.trim() !== g.name}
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
  const copy = () => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  const share = () => (typeof navigator.share === 'function' ? navigator.share({ title: g.name, url: link }).catch(() => null) : copy());
  return (
    <section aria-labelledby="g-inv" className="surface p-5">
      <h2 id="g-inv" className="h2">{fill(t('gvInviteTitle'), { group: g.name })}</h2>
      {g.inviteCode ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <button type="button" className="btn-ink" onClick={share}>{copied ? t('copied') : t('gvShare')}</button>
          <button type="button" className="btn-quiet font-mono" onClick={copy} aria-label={`${t('copy')}: ${t('inviteLink')}`}>{g.inviteCode}</button>
          {isMod && <button type="button" className="btn-quiet text-sm" onClick={() => act(() => api(`/groups/${g.id}/regenerate-code`, { body: {} }))}>{t('regenerate')}</button>}
        </div>
      ) : <p className="mt-1 text-ink-soft">{t('gsInviteHidden')}</p>}
      <label htmlFor="usearch" className="label mt-5">{t('gvOrName')}</label>
      <input id="usearch" className="field !py-2.5" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('username')} autoComplete="off" autoCapitalize="none" spellCheck={false} />
      {results.length > 0 && (
        <ul className="well mt-2 overflow-hidden">
          {results.map((u) => (
            <li key={u.username}>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left hover:bg-paper-deep" onClick={() => { setSearch(''); act(() => api(`/groups/${g.id}/invite`, { body: { username: u.username } }), t('invited')); }}>
                <Avatar avatar={u.avatar} color={u.avatarColor} size={28} title="" />
                <span className="min-w-0 flex-1 truncate"><b>{u.displayName}</b> <span className="text-ink-soft">@{u.username}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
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
      <h2 id="g-req" className="h2 mb-2">{t('gmRequests')}</h2>
      {data.requests.length === 0 && <p className="text-ink-soft">{t('gmNoRequests')}</p>}
      <ul className="space-y-2">
        {data.requests.map((r) => (
          <li key={r.id} className="surface flex flex-wrap items-center gap-3 p-4">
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
  if (!data) return null;
  return (
    <div>
      {data.bans.length === 0 && <p className="text-ink-soft">{t('gmNoBans')}</p>}
      <ul className="space-y-2">
        {data.bans.map((b) => (
          <li key={b.userId} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{b.username}</span>
            {isOwner && <button className="btn-quiet" onClick={() => api(`/groups/${g.id}/bans/${b.userId}`, { method: 'DELETE', body: {} }).then(reload)}>{t('gmUnban')}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
