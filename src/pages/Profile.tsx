import { useParams } from 'react-router';
import { useT } from '../lib/i18n';
import { useApi, useSession } from '../lib/session';
import { Avatar, Mascot } from '../components/art';
import { BreakableName, ErrorNote, LANG_NAME, Shell, Spinner } from '../components/ui';
import { DuelStats, Overview, type Stats } from '../components/StatsBlock';

interface ProfileData { username: string; displayName: string; avatar: string; avatarColor: string; self: boolean; visible: boolean; memberSince?: string; languages?: { lang: string; level: string; setBy: string }[]; stats?: Stats }

export default function Profile() {
  const { username = '' } = useParams();
  const { t, lang: ui } = useT();
  const { me } = useSession();
  const { data, error } = useApi<ProfileData>(`/users/${encodeURIComponent(username)}`, [username]);
  const since = data?.memberSince && new Intl.DateTimeFormat(ui === 'sv' ? 'sv-SE' : 'en-GB', { month: 'long', year: 'numeric' }).format(new Date(data.memberSince));
  return (
    <Shell width="wide" back={me?.username === username ? { to: '/me', label: t('navProfile') } : { to: '/groups', label: t('groups') }}>
      {error && <ErrorNote code={error.status === 404 ? 'user_not_found' : error.code} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <header className="mb-6 flex items-center gap-4">
            <Avatar avatar={data.avatar} color={data.avatarColor} size={80} title="" className="shrink-0" />
            <div className="min-w-0 flex-1">
              <h1 className="h1"><BreakableName name={data.displayName} /></h1>
              <p className="text-ink-soft [overflow-wrap:anywhere]">@<BreakableName name={data.username} /></p>
              {data.languages && <p>{data.languages.map((l) => `${LANG_NAME[l.lang]?.[ui]} ${l.level}`).join(', ')}</p>}
              {since && <p className="meta">{t('memberSince')} {since}</p>}
            </div>
          </header>
          {!data.visible ? <div className="surface flex items-center gap-4 p-6"><Mascot mood="waiting" size={56} /><p>{t('profilePrivate')}</p></div>
            : data.stats && <div className="space-y-4"><Overview s={data.stats} />{data.stats.matchesPlayed > 0 && <DuelStats s={data.stats} />}</div>}
        </>
      )}
    </Shell>
  );
}
