import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { ErrorNote, PageTitle, Segmented, Shell, Spinner } from '../components/ui';
import { Discover } from '../components/groups/Discover';
import { GroupSettingsForm, valueFromGroup } from '../components/groups/SettingsForm';
import { ReportsList } from '../components/groups/Reports';
import { ContentReports, Corrections } from '../components/groups/ContentReports';
import { EmptyState, TabBar, fill, langName, levelText, relTime, useGerr } from '../components/groups/shared';

interface GroupRow {
  id: string; name: string; role: string; members: number; maxMembers: number; lang: string | null; word_mode: string; visibility: 'public' | 'private';
  levelMin: string | null; levelMax: string | null; lastActivityAt: string | null; unread: number;
}
interface Invite { id: string; groupName: string; invitedBy: string }
interface Pending { id: string; groupId: string; name: string; lang: string | null }
type Tab = 'mine' | 'discover' | 'create' | 'reports';

export default function Groups() {
  const { t } = useT();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (['mine', 'discover', 'create', 'reports'] as const).find((x) => x === params.get('tab')) ?? 'mine';
  const setTab = (x: Tab) => setParams(x === 'mine' ? {} : { tab: x }, { replace: true });
  const { data, error, reload } = useApi<{ groups: GroupRow[]; invites: Invite[]; requests: Pending[]; siteAdmin: boolean }>('/groups');
  const unread = data?.groups.reduce((n, g) => n + g.unread, 0) ?? 0;
  return (
    <Shell>
      <PageTitle art={<Mascot mood="wave" size={72} />}>{t('groups')}</PageTitle>
      {error && <ErrorNote code={error.code} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <TabBar label={t('groups')} value={tab} onChange={setTab} tabs={[
            { value: 'mine', label: t('gTabMine'), badge: unread, badgeLabel: fill(t('gUnreadLabel'), { n: unread }) },
            { value: 'discover', label: t('gTabDiscover') },
            { value: 'create', label: t('gTabCreate') },
            ...(data.siteAdmin ? [{ value: 'reports' as const, label: t('gTabReports') }] : []),
          ]} />
          {tab === 'mine' && <Mine data={data} reload={reload} onDiscover={() => setTab('discover')} onCreate={() => setTab('create')} />}
          {tab === 'discover' && <Discover onJoined={(id) => nav(`/groups/${id}`)} onCreate={() => setTab('create')} onRequested={reload} />}
          {tab === 'create' && <CreateGroup onCreated={(id) => nav(`/groups/${id}`)} />}
          {tab === 'reports' && data.siteAdmin && <AdminReports />}
        </>
      )}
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

function Mine({ data, reload, onDiscover, onCreate }: { data: { groups: GroupRow[]; invites: Invite[]; requests: Pending[] }; reload: () => void; onDiscover: () => void; onCreate: () => void }) {
  const { t, err, n, lang: ui } = useT();
  const gerr = useGerr();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [fail, setFail] = useState<string | null>(null);
  async function join(e: FormEvent) {
    e.preventDefault();
    setFail(null);
    try {
      const r = await api<{ id: string }>('/groups/join', { body: { code } });
      nav(`/groups/${r.id}`);
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  async function answerInvite(id: string, accept: boolean) {
    try {
      const r = await api<{ groupId: string }>(`/invites/${id}`, { body: { accept } });
      if (accept) nav(`/groups/${r.groupId}`);
      else reload();
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  return (
    <div className="space-y-8">
      {data.invites.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t('pendingInvites')}</h2>
          <ul className="space-y-2">
            {data.invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 rounded-[24px] bg-accent/50 p-4 ring-2 ring-ink">
                <p className="min-w-0 flex-1 [overflow-wrap:anywhere]"><strong>{i.groupName}</strong> <span className="text-ink-soft">· {i.invitedBy}</span></p>
                <button className="btn-ink" onClick={() => answerInvite(i.id, true)}>{t('accept')}</button>
                <button className="btn-quiet" onClick={() => answerInvite(i.id, false)}>{t('decline')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.requests.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">{t('gWaitingApproval')}</h2>
          <ul className="space-y-2">
            {data.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-[22px] bg-white/70 p-4 ring-1 ring-line">
                <p className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{r.name}</p>
                <button className="btn-quiet" onClick={() => api(`/groups/${r.groupId}/request`, { method: 'DELETE', body: {} }).then(reload)}>{t('gWithdraw')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.groups.length === 0 ? (
        <EmptyState title={t('gMineEmptyTitle')} actions={<><button className="btn-ink" onClick={onDiscover}>{t('gTabDiscover')}</button><button className="btn-ghost" onClick={onCreate}>{t('gTabCreate')}</button></>}>
          {t('gMineEmptyBody')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {data.groups.map((g) => (
            <li key={g.id}>
              <Link to={`/groups/${g.id}`} data-lang={g.lang ?? undefined} className="flex items-center gap-4 rounded-[28px] bg-paper p-4 ring-2 ring-ink transition hover:-translate-y-0.5 sm:p-5">
                <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-2xl font-extrabold text-accent-ink">{[...g.name][0]?.toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xl font-bold [overflow-wrap:anywhere]">{g.name}</span>
                  <span className="block text-sm text-ink-soft">
                    {g.lang ? `${langName(g.lang, ui)} · ${levelText(g.levelMin, g.levelMax, t('gAllLevels'))}` : ui === 'sv' ? 'Blandade språk' : 'Mixed languages'} · {n(g.members, 'member')}
                  </span>
                  <span className="block text-xs text-ink-soft">
                    {g.role === 'owner' ? t('gRoleOwner') : g.role === 'admin' ? t('gRoleMod') : ''}{g.role !== 'member' ? ' · ' : ''}{g.visibility === 'public' ? t('gcPublic') : t('gcPrivate')}
                    {g.lastActivityAt ? ` · ${relTime(g.lastActivityAt, ui, t('gJustNow'))}` : ''}
                  </span>
                </span>
                {g.unread > 0 && <span aria-label={fill(t('gUnreadLabel'), { n: g.unread })} className="grid min-w-7 shrink-0 place-items-center rounded-full bg-ink px-2 py-1 text-sm font-extrabold text-accent">{g.unread > 99 ? '99+' : g.unread}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={join} className="flex max-w-md gap-2">
        <label htmlFor="code" className="sr-only">{t('inviteCode')}</label>
        <input id="code" className="field min-w-0 py-3 text-base uppercase tracking-widest placeholder:normal-case placeholder:tracking-normal" placeholder={t('inviteCode')} value={code} onChange={(e) => setCode(e.target.value)} maxLength={16} autoComplete="off" />
        <button className="btn-ghost shrink-0" disabled={code.trim().length < 4}>{t('join')}</button>
      </form>
      {fail && <p role="alert" className="text-bad">{gerr(fail) || err(fail)}</p>}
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
