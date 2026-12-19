import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { api, ApiError } from '../../lib/api';
import { useApi } from '../../lib/session';
import { ErrorNote, Spinner, timeAgo } from '../ui';
import { fill, useGerr } from './shared';

export interface ReportRow { id: string; groupId: string; groupName: string; type: 'message' | 'user' | 'group'; reason: string | null; at: string; reporter: string; target: string | null; messageBody: string | null; messageId: string | null }

/** Minimal review list. `path` is /admin/reports (site administrators) or /groups/:id/reports (owner and moderators). */
export function ReportsList({ path, help }: { path: string; help?: string }) {
  const { t, lang } = useT();
  const gerr = useGerr();
  const { data, error, reload } = useApi<{ reports: ReportRow[] }>(path);
  const [fail, setFail] = useState<string | null>(null);
  if (error) return <ErrorNote code={error.code} onRetry={reload} />;
  if (!data) return <Spinner />;
  const act = async (r: ReportRow, status: 'resolved' | 'dismissed', deleteMessage = false) => {
    try {
      await api(`${path}/${r.id}`, { body: { status, deleteMessage } });
      reload();
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  return (
    <div className="space-y-3">
      {help && <p className="text-sm text-ink-soft">{help}</p>}
      {fail && <p role="alert" className="text-bad">{gerr(fail)}</p>}
      {data.reports.length === 0 && <p className="text-ink-soft">{path.includes('admin') ? t('grNone') : t('gmNoReports')}</p>}
      <ul className="space-y-2">
        {data.reports.map((r) => (
          <li key={r.id} className="rounded-[22px] bg-white p-4 ring-1 ring-line">
            <p className="text-sm text-ink-soft">
              <span className="chip mr-2">{t(`grType_${r.type}` as 'grType_user')}</span>{r.groupName} · <time dateTime={r.at}>{timeAgo(r.at, lang)}</time> · {fill(t('grBy'), { name: r.reporter })}
            </p>
            {r.target && <p className="mt-1 font-semibold">@{r.target}</p>}
            {r.messageBody && <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-4 border-line pl-3">{r.messageBody}</blockquote>}
            {r.reason && <p className="mt-1 text-ink-soft [overflow-wrap:anywhere]">{r.reason}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn-ink" onClick={() => act(r, 'resolved')}>{t('grResolve')}</button>
              {r.messageId && r.messageBody && <button className="btn-ghost" onClick={() => act(r, 'resolved', true)}>{t('grDeleteMsg')}</button>}
              <button className="btn-quiet" onClick={() => act(r, 'dismissed')}>{t('grDismiss')}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
