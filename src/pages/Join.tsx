import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession } from '../lib/session';
import { Mascot } from '../components/art';
import { ErrorNote, LANG_NAME, Spinner } from '../components/ui';

export default function Join() {
  const { code = '' } = useParams();
  const { t, err, n, lang: ui } = useT();
  const { me } = useSession();
  const nav = useNavigate();
  const { data, error } = useApi<{ name: string; members: number; lang: string | null }>(`/invite/${encodeURIComponent(code)}`);
  const [fail, setFail] = useState<string | null>(null);
  async function join() {
    try {
      const r = await api<{ id: string }>('/groups/join', { body: { code } });
      nav(me?.onboarded ? `/groups/${r.id}` : '/welcome');
    } catch (e) {
      setFail((e as ApiError).code);
    }
  }
  return (
    <div className="mx-auto grid min-h-dvh max-w-[460px] content-center px-5 py-10 text-center">
      <Mascot mood="wave" size={110} className="mx-auto" />
      {error && <div className="mt-6"><ErrorNote code={error.status === 404 ? 'invalid_invite' : error.code} /></div>}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <p className="mt-6 text-ink-soft">{t('inviteFrom')}</p>
          <h1 className="text-5xl font-extrabold tracking-tight">{data.name}</h1>
          <p className="mt-2 text-ink-soft">{n(data.members, 'member')}{data.lang ? ` · ${LANG_NAME[data.lang][ui]}` : ''}</p>
          {me ? (
            <button className="btn-ink mx-auto mt-8 px-8 py-4 text-lg" onClick={join}>{t('joinThisGroup')}</button>
          ) : (
            <div className="mt-8 flex justify-center gap-3">
              <Link className="btn-ink" to={`/signup?next=/join/${code}`}>{t('getStarted')}</Link>
              <Link className="btn-ghost" to={`/login?next=/join/${code}`}>{t('logIn')}</Link>
            </div>
          )}
          {fail && <p role="alert" className="mt-4 text-bad">{err(fail)}</p>}
        </>
      )}
    </div>
  );
}
