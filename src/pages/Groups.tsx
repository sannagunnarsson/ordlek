import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { Row, Rows } from '../components/kit';
import { ErrorNote, Segmented, Shell, Spinner } from '../components/ui';
import { Discover } from '../components/groups/Discover';
import { GroupSettingsForm, valueFromGroup } from '../components/groups/SettingsForm';
import { ReportsList } from '../components/groups/Reports';
import { ContentReports, Corrections } from '../components/groups/ContentReports';
import { fill, langName, relTime, useGerr } from '../components/groups/shared';

interface GroupRow {
  id: string; name: string; role: string; members: number; maxMembers: number; lang: string | null; word_mode: string; visibility: 'public' | 'private';
  levelMin: string | null; levelMax: string | null; lastActivityAt: string | null; unread: number;
}
interface Invite { id: string; groupName: string; invitedBy: string }
interface Pending { id: string; groupId: string; name: string; lang: string | null }
interface Data { groups: GroupRow[]; invites: Invite[]; requests: Pending[]; siteAdmin: boolean }

export default function Groups() {
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const tab = (['mine', 'discover', 'create', 'reports'] as const).find((x) => x === params.get('tab')) ?? 'mine';
  const { data, error, reload } = useApi<Data>('/groups');
  const title = { mine: t('groups'), discover: t('gvFind'), create: t('gvNew'), reports: t('meReports') }[tab];
  return (
    <Shell title={title} back={tab === 'mine' ? undefined : { to: '/groups', label: t('groups') }} width={tab === 'create' ? 'text' : 'wide'}>
      {error && !data && <ErrorNote code={error.code} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && tab === 'mine' && <Mine data={data} reload={reload} />}
      {data && tab === 'discover' && <Discover onJoined={(id) => nav(`/groups/${id}`)} onCreate={() => nav('/groups?tab=create')} onRequested={reload} />}
      {data && tab === 'create' && <CreateGroup onCreated={(id) => nav(`/groups/${id}?tab=members`, { replace: true })} />}
      {data && tab === 'reports' && data.siteAdmin && <AdminReports />}
    </Shell>
  );
}

function AdminReports() {
  const { t } = useT();
  const [view, setView] = useState<'content' | 'people' | 'corrections'>('content');
  return (
    <div className="space-y-4">
      <Segmented label={t('gTabReports')} value={view} onChange={setView} options={[{ value: 'content', label: t('rpTabContent') }, { value: 'people', label: t('rpTabPeople') }, { value: 'corrections', label: t('rpTabCorrections') }]} />
      {view === 'content' ? <ContentReports /> : view === 'people' ? <ReportsList path="/admin/reports" help={t('grAdminHelp')} /> : <Corrections />}
    </div>
  );
}

/** The groups first, with anything that waits; ways into a new one after them, or in their place when there are none. */
function Mine({ data, reload }: { data: Data; reload: () => void }) {
  const { t, err, n, lang: ui } = useT();
  const gerr = useGerr();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [fail, setFail] = useState<string | null>(null);
  async function join(e: FormEvent) {
    e.preventDefault();
    setFail(null);
    try {
      // A pasted link works as well as the code in it.
      const r = await api<{ id: string }>('/groups/join', { body: { code: code.trim().split('/').pop() } });
      nav(`/groups/${r.id}`);
    } catch (e2) { setFail((e2 as ApiError).code); }
  }
  async function answerInvite(id: string, accept: boolean) {
    try {
      const r = await api<{ groupId: string }>(`/invites/${id}`, { body: { accept } });
      if (accept) nav(`/groups/${r.groupId}`);
      else reload();
    } catch (e2) { setFail((e2 as ApiError).code); }
  }
  // Sentences that wait for this player, by group (the same list the notification centre shows).
  const waiting = useApi<{ pending: { author: string; url: string }[] }>(data.groups.length ? '/notifications' : null).data?.pending ?? [];
  const empty = data.groups.length === 0;
  const ways = (
    <Rows>
      <Row icon="search" title={t('gvFind')} sub={t('gvFindD')} to="/groups?tab=discover" />
      <Row icon="plus" title={t('gvNew')} sub={t('gvNewD')} to="/groups?tab=create" />
      {data.siteAdmin && <Row icon="flag" title={t('meReports')} to="/groups?tab=reports" />}
    </Rows>
  );
  const byCode = (
    <form onSubmit={join} className="surface p-5">
      <label htmlFor="code" className="label">{t('gvCode')}</label>
      <div className="flex gap-2">
        <input id="code" className="field min-w-0 !py-2.5" value={code} onChange={(e) => setCode(e.target.value)} maxLength={200} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        <button className="btn-ghost shrink-0" disabled={code.trim().length < 4}>{t('join')}</button>
      </div>
      {fail && <p role="alert" className="mt-2 text-bad">{gerr(fail) || err(fail)}</p>}
    </form>
  );
  return (
    <div className="gap-8 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <div className="space-y-6">
        {data.invites.map((i) => (
          <section key={i.id} aria-label={t('pendingInvites')} className="surface flex flex-wrap items-center gap-3 p-5">
            <p className="min-w-[min(12rem,100%)] flex-1 text-lg [overflow-wrap:anywhere]">{fill(t('gvInvited'), { name: i.invitedBy, group: i.groupName })}</p>
            <div className="flex gap-2"><button className="btn-ink" onClick={() => answerInvite(i.id, true)}>{t('accept')}</button><button className="btn-ghost" onClick={() => answerInvite(i.id, false)}>{t('decline')}</button></div>
          </section>
        ))}
        {empty ? (
          <div className="flex items-center gap-4">
            <Mascot mood="wave" size={84} />
            <div><h2 className="h2">{t('gvStart')}</h2><p className="text-ink-soft">{t('gvStartBody')}</p></div>
          </div>
        ) : (
          <Rows label={t('gTabMine')}>
            {data.groups.map((g) => { const w = waiting.find((p) => p.url.includes(`/groups/${g.id}?`)); return (
              <Row key={g.id} to={w ? w.url : `/groups/${g.id}`} className={`!py-4 ${w ? 'bg-accent/35 hover:!bg-accent/50' : ''}`} title={<span className="text-lg">{g.name}</span>}
                lead={<span aria-hidden="true" data-lang={g.lang ?? undefined} className="grid size-12 shrink-0 place-items-center rounded-full bg-accent text-xl font-extrabold text-accent-ink">{[...g.name][0]?.toUpperCase()}</span>}
                sub={<>{g.lang ? langName(g.lang, ui) : ui === 'sv' ? 'Blandade språk' : 'Mixed languages'}, {n(g.members, 'member')}{w ? <span className="block font-semibold text-ink">{fill(t('du_translate'), { name: w.author })}</span> : g.lastActivityAt ? <span className="block">{fill(t('gActiveAgo'), { when: relTime(g.lastActivityAt, ui, t('gJustNow')) ?? '' })}</span> : ''}</>}
                end={g.unread > 0 ? <span aria-label={fill(t('gUnreadLabel'), { n: g.unread })} className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-ink px-1.5 text-sm font-bold text-white">{g.unread > 99 ? '99+' : g.unread}</span> : undefined} />
            ); })}
          </Rows>
        )}
        {data.requests.length > 0 && (
          <section>
            <h2 className="mb-2 font-semibold">{t('gWaitingApproval')}</h2>
            <Rows>{data.requests.map((r) => <Row key={r.id} title={r.name} end={<button className="btn-quiet text-sm" onClick={() => api(`/groups/${r.groupId}/request`, { method: 'DELETE', body: {} }).then(reload)}>{t('gWithdraw')}</button>} />)}</Rows>
          </section>
        )}
        {empty && ways}
      </div>
      <div className="mt-6 space-y-4 xl:mt-0">
        {!empty && ways}
        {byCode}
      </div>
    </div>
  );
}

function CreateGroup({ onCreated }: { onCreated: (id: string) => void }) {
  const { t } = useT();
  const { me } = useSession();
  const myLang = me?.activeLang ?? null;
  return (
    <GroupSettingsForm
      initial={{ ...valueFromGroup({ name: '', visibility: 'private', lang: myLang, level: null, wordMode: 'individual', allowMixedLanguages: false, allowMixedLevels: true }), maxMembers: 10 }}
      submitLabel={t('gcCreate')}
      onSubmit={async (body) => {
        const g = await api<{ id: string }>('/groups', { body: { ...body, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
        onCreated(g.id);
      }}
    />
  );
}
