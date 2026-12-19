import { useParams } from 'react-router';
import { useT } from '../lib/i18n';
import { useApi } from '../lib/session';
import { Avatar, Mascot } from '../components/art';
import { BreakableName, ErrorNote, LANG_NAME, Shell, Spinner } from '../components/ui';
import { StatsBlock, type Stats } from '../components/StatsBlock';

interface ProfileData { username: string; displayName: string; avatar: string; avatarColor: string; self: boolean; visible: boolean; memberSince?: string; languages?: { lang: string; level: string; setBy: string }[]; stats?: Stats }

export default function Profile() {
  const { username = '' } = useParams();
  const { t, lang: ui } = useT();
  const { data, error } = useApi<ProfileData>(`/users/${encodeURIComponent(username)}`, [username]);
  return (
    <Shell>
      {error && <ErrorNote code={error.status === 404 ? 'user_not_found' : error.code} />}
      {!data && !error && <Spinner />}
      {data && (
        <>
          <header className="mb-8 flex items-center gap-4 sm:gap-5">
            <Avatar avatar={data.avatar} color={data.avatarColor} size={96} title="" className="h-16 w-16 shrink-0 sm:h-24 sm:w-24" />
            <div className="min-w-0 flex-1">
              <h1 className="text-[clamp(1.875rem,8vw,2.25rem)] font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere]"><BreakableName name={data.displayName} /></h1>
              <p className="text-ink-soft [overflow-wrap:anywhere]">@<BreakableName name={data.username} />{data.memberSince ? ` · ${t('memberSince')} ${data.memberSince.slice(0, 10)}` : ''}</p>
              {data.languages && (
                <p className="mt-2 flex flex-wrap gap-2">
                  {data.languages.map((l) => <span key={l.lang} data-lang={l.lang} className="chip bg-accent">{LANG_NAME[l.lang]?.[ui]} {l.setBy === 'placement' ? '≈' : ''}{l.level}</span>)}
                </p>
              )}
            </div>
          </header>
          {!data.visible ? (
            <div className="flex items-center gap-4 rounded-[28px] bg-white/60 p-6 ring-1 ring-line"><Mascot mood="sad" size={56} /><p>{t('profilePrivate')}</p></div>
          ) : data.stats && <StatsBlock s={data.stats} />}
        </>
      )}
    </Shell>
  );
}
