import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router';
import { useT } from '../lib/i18n';
import { api } from '../lib/api';
import { useApi } from '../lib/session';
import { useUnread } from '../lib/notifications';
import { Mascot } from '../components/art';
import { ErrorNote, PageTitle, Shell, Spinner } from '../components/ui';
import { EmptyState, fill, relTime } from '../components/groups/shared';
import type { NotificationKind } from '../../shared/notifications';

interface Item { id: string; kind: NotificationKind; title: string; body: string; url: string; at: string; read: boolean }
interface Data { unread: number; pending: { matchId: string; author: string; group: string; url: string }[]; items: Item[] }

const ICON: Record<NotificationKind, string> = {
  challenge: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  response: 'M4 5h16v11H9l-5 4zM8 10h8',
  result: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4c0 3 1.500 5 4 5M16 6h4c0 3-1.500 5-4 5M12 13v4M8 20h8M10 17h4',
  invite: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3 3-5 6-5s6 2 6 5M18 8v6M15 11h6',
};

export default function Notifications() {
  const { t, lang: ui } = useT();
  const nav = useNavigate();
  const { setUnread, tick } = useUnread();
  const { data, error, reload, setData } = useApi<Data>('/notifications', [tick, ui]);
  useEffect(() => { if (data) setUnread(data.unread); }, [data, setUnread]);

  async function read(ids: string[] | 'all') {
    setData((d) => d && { ...d, items: d.items.map((i) => (ids === 'all' || ids.includes(i.id) ? { ...i, read: true } : i)), unread: ids === 'all' ? 0 : Math.max(0, d.unread - ids.length) });
    try { setUnread((await api<{ unread: number }>('/notifications/read', { body: ids === 'all' ? { all: true } : { ids } })).unread); } catch { void reload(); }
  }

  return (
    <Shell>
      <PageTitle art={<Mascot mood="wave" size={72} />}>{t('ntTitle')}</PageTitle>
      {error && <ErrorNote code={error.code} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <div className="space-y-8">
          {data.pending.length > 0 && (
            <section aria-labelledby="nt-pending">
              <h2 id="nt-pending" className="mb-3 text-xl font-bold">{t('ntPending')}</h2>
              <ul className="space-y-3">
                {data.pending.map((p) => (
                  <li key={p.matchId + p.author}>
                    <Link to={p.url} className="flex items-center gap-4 rounded-[24px] bg-ink p-4 text-white">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"><Icon kind="challenge" /></span>
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="block text-lg font-bold leading-snug">{fill(t('ntPendingLine'), { name: p.author })}</span>
                        <span className="block text-sm text-white/75">{p.group}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="nt-recent">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 id="nt-recent" className="text-xl font-bold">{t('ntRecent')}</h2>
              {data.items.some((i) => !i.read) && <button className="btn-quiet text-sm" onClick={() => void read('all')}>{t('ntMarkAll')}</button>}
            </div>
            {data.items.length === 0 ? <EmptyState title={t('ntEmptyTitle')}>{t('ntEmptyBody')}</EmptyState> : (
              <ul className="divide-y divide-line">
                {data.items.map((i) => (
                  <li key={i.id} className="flex items-start gap-1 py-1">
                    <button className="flex min-w-0 flex-1 items-start gap-3 rounded-2xl p-2 text-left hover:bg-paper-deep" onClick={() => { if (!i.read) void read([i.id]); nav(i.url); }}>
                      <span className={`mt-0.5 grid size-10 shrink-0 place-items-center rounded-full ${i.read ? 'ring-1 ring-ink/25' : 'bg-accent text-accent-ink ring-2 ring-ink'}`}><Icon kind={i.kind} /></span>
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className={`block leading-snug ${i.read ? 'font-medium' : 'font-bold'}`}>{i.title}{!i.read && <span className="sr-only"> ({t('ntNew')})</span>}</span>
                        <span className="block text-sm text-ink-soft">{i.body}</span>
                        <span className="block text-xs text-ink-soft">{relTime(i.at, ui, ui === 'sv' ? 'nyss' : 'just now')}</span>
                      </span>
                    </button>
                    {!i.read && (
                      <button aria-label={`${t('ntMarkOne')}: ${i.title}`} title={t('ntMarkOne')} className="mt-1 grid size-11 shrink-0 place-items-center rounded-full hover:bg-paper-deep" onClick={() => void read([i.id])}>
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p><Link className="font-semibold underline underline-offset-4" to="/me#notifications">{t('ntSettingsLink')}</Link></p>
        </div>
      )}
    </Shell>
  );
}

const Icon = ({ kind }: { kind: NotificationKind }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[kind]} /></svg>
);
