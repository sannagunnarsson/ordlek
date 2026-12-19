import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Avatar, Mascot } from '../components/art';
import { ErrorNote, LANG_NAME, PageTitle, Segmented, Shell, Spinner, timeAgo } from '../components/ui';
import { ExchangeCard, REACTIONS, type Exchange } from '../components/play';
import { GroupSettingsForm } from './Groups';

interface Member { id: string; username: string; displayName: string; avatar: string; avatarColor: string; role: string; activeLang: string | null; languages: { lang: string; level: string }[] }
interface GroupData {
  id: string; name: string; inviteCode: string; wordMode: 'shared' | 'individual'; allowMixedLevels: boolean; allowMixedLanguages: boolean;
  lang: string | null; level: string | null; myRole: 'owner' | 'admin' | 'member'; today: string; week: string; members: Member[];
}
type Tab = 'round' | 'chat' | 'standings' | 'members';

export default function GroupPage() {
  const { id = '' } = useParams();
  const { t, n, lang: ui } = useT();
  const { data: g, error, reload, setData } = useApi<GroupData>(`/groups/${id}`, [id]);
  const [tab, setTab] = useState<Tab>('round');
  if (error) return <Shell><ErrorNote code={error.code} onRetry={reload} /></Shell>;
  if (!g) return <Shell><Spinner /></Shell>;
  const isAdmin = g.myRole !== 'member';
  return (
    <Shell>
      <div data-lang={g.lang ?? undefined}>
        <PageTitle sub={<>{n(g.members.length, 'member')} · {g.lang ? LANG_NAME[g.lang][ui] : ui === 'sv' ? 'blandade språk' : 'mixed languages'}{g.level ? ` · ${g.level}` : ''}</>}>
          {g.name}
        </PageTitle>
        <div className="mb-6 overflow-x-auto">
          <Segmented label={g.name} value={tab} onChange={setTab}
            options={[{ value: 'round', label: t('todaysRound') }, { value: 'chat', label: t('chat') }, { value: 'standings', label: t('standings') }, { value: 'members', label: t('members') }]} />
        </div>
        {tab === 'round' && <GroupHome g={g} isAdmin={isAdmin} onTab={setTab} />}
        {tab === 'chat' && <Chat g={g} isAdmin={isAdmin} />}
        {tab === 'standings' && <Standings gid={g.id} />}
        {tab === 'members' && <Members g={g} isAdmin={isAdmin} onChange={setData} />}
      </div>
    </Shell>
  );
}

function InviteCard({ g }: { g: GroupData }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/join/${g.inviteCode}`;
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: g.name, url: link });
      else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    } catch {
      /* share sheet dismissed */
    }
  }
  return (
    <section className="flex flex-col gap-4 rounded-[28px] bg-ink p-5 text-white sm:flex-row sm:items-center">
      <Mascot mood="waiting" size={72} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <h2 className="text-2xl font-extrabold">{t('groupAloneTitle')}</h2>
        <p className="mt-1 text-white/75">{t('groupAloneBody')}</p>
        <p className="mt-3 text-sm text-white/60">{t('inviteCode')}: <span className="font-mono text-lg font-bold tracking-[0.2em] text-accent">{g.inviteCode}</span></p>
      </div>
      <button className="btn-accent shrink-0" onClick={share} aria-live="polite">{copied ? t('copied') : t('shareInvite')}</button>
    </section>
  );
}

function GroupHome({ g, isAdmin, onTab }: { g: GroupData; isAdmin: boolean; onTab: (t: Tab) => void }) {
  const { t, n } = useT();
  const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
  const { data: st } = useApi<{ week: string; standings: Standing[]; history: Week[] }>(`/groups/${g.id}/standings`);
  const last = st?.history[0];
  const top = st?.standings.slice(0, 3) ?? [];
  return (
    <div className="space-y-8">
      {g.members.length <= 1 && <InviteCard g={g} />}
      {g.members.length > 1 && top.length > 0 && (
        <section aria-labelledby="g-top">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 id="g-top" className="text-xl font-bold">{t('topThisWeek')}</h2>
            <button className="btn-quiet text-sm" onClick={() => onTab('standings')}>{t('seeAll')}</button>
          </div>
          <ol className="grid grid-cols-3 gap-2">
            {top.map((s) => (
              <li key={s.userId} className={`min-w-0 rounded-[22px] p-3 text-center ${s.rank === 1 && s.points > 0 ? 'bg-ink text-white' : 'bg-white ring-1 ring-line'}`}>
                <span className={`block text-sm font-bold ${s.rank === 1 && s.points > 0 ? 'text-accent' : 'text-ink-soft'}`}>#{s.rank}</span>
                <Avatar avatar={s.user.avatar} color={s.user.avatarColor} size={44} title="" className="mx-auto my-1" />
                <Link to={`/u/${s.user.username}`} className="block truncate font-semibold hover:underline">{s.user.displayName}</Link>
                <span className="text-sm opacity-75">{n(s.points, 'point')}</span>
              </li>
            ))}
          </ol>
          {last && last.winners.length > 0 && (
            <p className="mt-3 text-sm text-ink-soft">{fill(t('lastWeekWinner'), { name: last.winners.map((w) => w.displayName).join(' & '), points: n(last.winners[0].points, 'point') })}</p>
          )}
        </section>
      )}
      <section aria-labelledby="g-today">
        <h2 id="g-today" className="mb-3 text-xl font-bold">{t('todaysDuels')}</h2>
        <Round g={g} isAdmin={isAdmin} />
      </section>
    </div>
  );
}

function Round({ g, isAdmin }: { g: GroupData; isAdmin: boolean }) {
  const { t } = useT();
  const { data, reload, error } = useApi<{ day: string; viewerFinished: boolean; exchanges: Exchange[]; unmatched: { userId: string; reason: string }[] }>(`/groups/${g.id}/day`);
  if (error) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  const name = (uid: string) => g.members.find((m) => m.id === uid)?.displayName ?? '—';
  const langOf = (uid: string) => g.lang ?? g.members.find((m) => m.id === uid)?.activeLang ?? undefined;
  return (
    <div className="space-y-4">
      {!data.viewerFinished && <p className="rounded-[20px] bg-white/60 p-4 text-ink-soft ring-1 ring-line">{t('spoilerHidden')}</p>}
      {data.exchanges.length === 0 && data.unmatched.length === 0 && <p className="text-ink-soft">{t('notMatched')}</p>}
      {data.exchanges.map((ex) => <ExchangeCard key={ex.matchId + ex.author.id} ex={ex} lang={langOf(ex.author.id)} groupId={g.id} isAdmin={isAdmin} onChange={reload} />)}
      {data.unmatched.length > 0 && (
        <div className="rounded-[20px] bg-white/60 p-4 ring-1 ring-line">
          <p className="mb-1 font-semibold">{t('unmatched')}</p>
          <ul className="text-ink-soft">
            {data.unmatched.map((u) => <li key={u.userId}>{name(u.userId)} — {u.reason === 'no_partner_same_language' ? t('reasonNoPartner') : t('reasonLate')}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

interface Msg { id: string; userId: string | null; body: string | null; deleted: boolean; at: string; user: { username: string; displayName: string; avatar: string; avatarColor: string } | null; reactions: { emoji: string; count: number; mine: boolean }[] }

function Chat({ g, isAdmin }: { g: GroupData; isAdmin: boolean }) {
  const { t, err, lang } = useT();
  const { me } = useSession();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [body, setBody] = useState('');
  const [fail, setFail] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    // Reload the full recent window so reactions and deletions stay current (cheap: max 100 rows).
    try {
      const r = await api<{ messages: Msg[] }>(`/groups/${g.id}/messages`);
      setMsgs((prev) => {
        if (r.messages.length !== prev.length) setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 0);
        return r.messages;
      });
    } catch {
      /* offline: keep what we have */
    }
  }, [g.id]);
  useEffect(() => {
    void load();
    const iv = setInterval(() => document.visibilityState === 'visible' && load(), 5000);
    return () => clearInterval(iv);
  }, [load]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setFail(null);
    try {
      await api(`/groups/${g.id}/messages`, { body: { body } });
      setBody('');
      void load();
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  const act = async (path: string, opts: { method?: string; body?: unknown }) => {
    await api(path, opts).catch((e2: ApiError) => setFail(e2.code));
    void load();
  };
  return (
    <div className="flex h-[min(70dvh,680px)] flex-col rounded-[28px] bg-white ring-2 ring-ink">
      <ol className="flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite" aria-label={t('chat')}>
        {msgs.length === 0 && <li className="py-10 text-center text-ink-soft">{t('noMessages')}</li>}
        {msgs.map((m) => {
          const mine = m.userId === me?.id;
          return (
            <li key={m.id} className={`group flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
              {m.user && <Avatar avatar={m.user.avatar} color={m.user.avatarColor} size={32} title={m.user.displayName} />}
              <div className={`max-w-[78%] ${mine ? 'items-end text-right' : ''} flex flex-col`}>
                <p className="text-xs text-ink-soft">{m.user?.displayName ?? '—'} · <time dateTime={m.at}>{timeAgo(m.at, lang)}</time></p>
                <p className={`mt-0.5 whitespace-pre-wrap break-words rounded-[20px] px-4 py-2 text-left ${m.deleted ? 'italic text-ink-soft' : mine ? 'bg-ink text-white' : 'bg-paper'}`}>
                  {m.deleted ? (lang === 'sv' ? 'Raderat' : 'Deleted') : m.body}
                </p>
                {!m.deleted && (
                  <div className={`mt-1 flex flex-wrap gap-1 ${mine ? 'justify-end' : ''}`}>
                    {m.reactions.map((r) => (
                      <button key={r.emoji} aria-pressed={r.mine} onClick={() => act(`/messages/${m.id}/reactions`, { body: { emoji: r.emoji } })}
                        className={`rounded-full px-2 text-sm ring-1 ${r.mine ? 'bg-accent ring-ink' : 'bg-white ring-line'}`}>{r.emoji} {r.count}</button>
                    ))}
                    <details className="relative">
                      <summary className="cursor-pointer list-none rounded-full px-2 text-sm text-ink-soft ring-1 ring-line opacity-70 hover:opacity-100 focus-visible:opacity-100" aria-label={lang === 'sv' ? 'Reagera' : 'React'}>+</summary>
                      <div className={`absolute z-10 mt-1 flex gap-1 rounded-full bg-white p-1 shadow-lg ring-1 ring-line ${mine ? 'right-0' : ''}`}>
                        {REACTIONS.map((e) => <button key={e} className="rounded-full px-1.5 hover:bg-paper" onClick={() => act(`/messages/${m.id}/reactions`, { body: { emoji: e } })}>{e}</button>)}
                      </div>
                    </details>
                    {(mine || isAdmin) && <button className="px-1 text-xs text-ink-soft underline-offset-2 hover:underline" onClick={() => act(`/messages/${m.id}`, { method: 'DELETE' })}>{t('delete')}</button>}
                    {!mine && <button className="px-1 text-xs text-ink-soft underline-offset-2 hover:underline" onClick={() => act(`/messages/${m.id}/report`, { body: {} })}>{t('report')}</button>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
        <div ref={endRef} />
      </ol>
      <form onSubmit={send} className="flex gap-2 border-t border-line p-3">
        <label htmlFor="msg" className="sr-only">{t('messagePlaceholder')}</label>
        <input id="msg" className="field py-2 text-base" placeholder={t('messagePlaceholder')} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} autoComplete="off" />
        <button className="btn-ink shrink-0" disabled={!body.trim()}>{t('send')}</button>
      </form>
      {fail && <p role="alert" className="px-4 pb-3 text-bad">{err(fail)}</p>}
    </div>
  );
}

interface Standing { userId: string; points: number; rank: number; winner: boolean; matches: number; user: { username: string; displayName: string; avatar: string; avatarColor: string } }
interface Week { week: string; winners: { userId: string; displayName: string; points: number }[]; standings: { userId: string; displayName: string; points: number; rank: number }[] }

function Standings({ gid }: { gid: string }) {
  const { t, week, n } = useT();
  const { data } = useApi<{ week: string; standings: Standing[]; history: Week[] }>(`/groups/${gid}/standings`);
  if (!data) return <Spinner />;
  const top = data.standings[0]?.points ?? 0;
  return (
    <div className="space-y-8">
      <section>
        <p className="mb-3 text-sm text-ink-soft">{week(data.week)}</p>
        {top === 0 && <p className="mb-3 text-ink-soft">{t('noStandings')}</p>}
        <ol className="space-y-2">
          {data.standings.map((s) => (
            <li key={s.userId} className={`flex items-center gap-3 rounded-[22px] p-3 pr-5 ${s.winner ? 'bg-ink text-white' : 'bg-white ring-1 ring-line'}`}>
              <span className={`w-8 text-center text-2xl font-extrabold ${s.winner ? 'text-accent' : ''}`}>{s.rank}</span>
              <Avatar avatar={s.user.avatar} color={s.user.avatarColor} size={36} title="" />
              <Link to={`/u/${s.user.username}`} className="flex-1 font-semibold hover:underline">{s.user.displayName}</Link>
              <span className="text-sm opacity-70" title={t('matchesPlayed')}>{s.matches} <span className="sr-only">{t('matchesPlayed')}</span>×</span>
              <span className="text-2xl font-extrabold tabular-nums">{s.points}</span>
            </li>
          ))}
        </ol>
      </section>
      {data.history.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t('history')}</h2>
          <ul className="space-y-2">
            {data.history.map((w) => (
              <li key={w.week} className="flex flex-wrap items-baseline gap-x-3 rounded-[20px] bg-white/60 p-3 ring-1 ring-line">
                <span className="w-24 text-sm text-ink-soft">{week(w.week)}</span>
                <span className="flex-1 font-semibold">{w.winners.length ? w.winners.map((x) => x.displayName).join(' & ') : '—'}</span>
                {w.winners[0] && <span className="text-sm">{n(w.winners[0].points, 'point')}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Members({ g, isAdmin, onChange }: { g: GroupData; isAdmin: boolean; onChange: (g: GroupData) => void }) {
  const { t, err, lang: ui } = useT();
  const { me } = useSession();
  const nav = useNavigate();
  const [copied, setCopied] = useState(false);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<{ username: string; displayName: string; avatar: string; avatarColor: string }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const link = `${location.origin}/join/${g.inviteCode}`;
  useEffect(() => {
    if (search.trim().length < 2) return setResults([]);
    const ctl = new AbortController();
    const tmr = setTimeout(() => api<{ users: typeof results }>(`/users/search?q=${encodeURIComponent(search.trim())}`, { signal: ctl.signal }).then((r) => setResults(r.users)).catch(() => {}), 250);
    return () => (clearTimeout(tmr), ctl.abort());
  }, [search]);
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
  return (
    <div className="space-y-8">
      <section className="rounded-[28px] bg-ink p-5 text-white">
        <h2 className="mb-2 font-bold">{t('invite')}</h2>
        <p className="text-sm text-white/70">{t('inviteCode')}</p>
        <p className="font-mono text-3xl font-bold tracking-[0.2em] text-accent">{g.inviteCode}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-accent" onClick={() => navigator.clipboard?.writeText(link).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
            {copied ? t('copied') : `${t('copy')} ${t('inviteLink').toLowerCase()}`}
          </button>
          {isAdmin && <button className="rounded-full px-4 py-2 text-white/80 ring-1 ring-white/30 hover:text-white" onClick={() => act(() => api(`/groups/${g.id}/regenerate-code`, { body: {} }))}>{t('regenerate')}</button>}
        </div>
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
      {note && <p role="status" className="font-semibold">{note}</p>}
      {fail && <p role="alert" className="text-bad">{err(fail)}</p>}

      <section>
        <h2 className="mb-3 text-xl font-bold">{t('members')}</h2>
        <ul className="space-y-2">
          {g.members.map((m) => {
            const canManage = isAdmin && m.id !== me?.id && m.role !== 'owner' && !(g.myRole === 'admin' && m.role === 'admin');
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-[22px] bg-white p-3 ring-1 ring-line">
                <Avatar avatar={m.avatar} color={m.avatarColor} size={40} title="" />
                <div className="min-w-0 flex-1">
                  <Link to={`/u/${m.username}`} className="font-semibold hover:underline">{m.displayName}</Link>
                  {m.id === me?.id && <span className="ml-1 text-sm text-ink-soft">({t('you')})</span>}
                  {m.role !== 'member' && <span className="chip ml-2 text-xs">{m.role === 'owner' ? (ui === 'sv' ? 'ägare' : 'owner') : t('admin')}</span>}
                  <p className="text-sm text-ink-soft">{m.languages.map((l) => `${LANG_NAME[l.lang]?.[ui] ?? l.lang} ${l.level}`).join(' · ')}</p>
                </div>
                {canManage && (
                  <details className="relative">
                    <summary className="btn-quiet cursor-pointer list-none text-sm">{t('settings')}</summary>
                    <div className="absolute right-0 z-10 mt-1 flex w-48 flex-col rounded-2xl bg-white p-1 shadow-lg ring-1 ring-line">
                      {g.myRole === 'owner' && (m.role === 'member'
                        ? <button className="rounded-xl px-3 py-2 text-left hover:bg-paper" onClick={() => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action: 'promote' } }))}>{t('promote')}</button>
                        : <button className="rounded-xl px-3 py-2 text-left hover:bg-paper" onClick={() => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action: 'demote' } }))}>{t('demote')}</button>)}
                      <button className="rounded-xl px-3 py-2 text-left hover:bg-paper" onClick={() => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action: 'mute' } }))}>{t('mute')}</button>
                      <button className="rounded-xl px-3 py-2 text-left hover:bg-paper" onClick={() => act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action: 'unmute' } }))}>{t('unmute')}</button>
                      <button className="rounded-xl px-3 py-2 text-left text-bad hover:bg-paper" onClick={() => confirm(`${t('removeMember')}: ${m.displayName}?`) && act(() => api(`/groups/${g.id}/members/${m.id}`, { body: { action: 'remove' } }))}>{t('removeMember')}</button>
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">{t('settings')}</h2>
        {isAdmin ? (
          <GroupSettingsForm
            initial={{ name: g.name, wordMode: g.wordMode, allowMixedLanguages: g.allowMixedLanguages, allowMixedLevels: g.allowMixedLevels, lang: g.lang, level: g.level }}
            submitLabel={t('save')}
            onSubmit={async (v) => {
              onChange(await api<GroupData>(`/groups/${g.id}`, { method: 'PATCH', body: v }));
              setNote(t('saved'));
            }}
          />
        ) : (
          <p className="text-ink-soft">{t('adminOnly')}</p>
        )}
      </section>

      <button className="btn-quiet text-bad" onClick={() => confirm(`${t('leaveGroup')}?`) && act(async () => (await api(`/groups/${g.id}/leave`, { body: {} }), nav('/groups')))}>{t('leaveGroup')}</button>
    </div>
  );
}
