// Profile: who you are, how it is going, and one line per setting that says what it is set to now. Each setting has its own
// page (/me/languages, /me/notifications, …). On wide screens the list stays beside the page.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useT, type Key } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { clearDrafts } from '../lib/draft';
import { fill } from '../lib/fill';
import { isInstalled } from '../lib/platform';
import { disablePush } from '../lib/push';
import { useApi, useSession, useSwitchLanguage, type Me as MeT } from '../lib/session';
import { Avatar } from '../components/art';
import { InstallGuide } from '../components/Install';
import { Fold, Icon, Row, Rows, type IconName } from '../components/kit';
import { NotificationSettings } from '../components/NotificationSettings';
import { Placement } from '../components/Placement';
import type { Stats } from '../components/StatsBlock';
import { BreakableName, LANG_NAME, LEVELS, Segmented, Shell } from '../components/ui';

const AVATARS = ['sun', 'moon', 'cloud', 'leaf', 'fish', 'bird', 'cat', 'mushroom', 'star', 'snail'];
const COLORS = ['lime', 'lavender', 'sky', 'coral', 'butter', 'mint'];
const TIMEZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC', 'Europe/Stockholm', 'Europe/Paris', 'Asia/Tokyo', 'Asia/Shanghai'];
const SECTIONS = ['profile', 'languages', 'notifications', 'preferences', 'privacy', 'install', 'about', 'account'] as const;
type Section = (typeof SECTIONS)[number];
const TITLE: Record<Section, Key> = { profile: 'meEdit', languages: 'meLang', notifications: 'meNotif', preferences: 'mePref', privacy: 'mePrivacy', install: 'meInstall', about: 'meAbout', account: 'meAccount' };

type Patch = (body: Partial<MeT> & Record<string, unknown>) => Promise<void>;

export default function Me() {
  const { t, err } = useT();
  const { me, setMe } = useSession();
  const { section } = useParams();
  const { hash } = useLocation();
  const [note, setNote] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  useEffect(() => { setNote(null); setFail(null); window.scrollTo(0, 0); }, [section]);
  if (!me) return null;
  // Links from before iteration 7, also in notifications already delivered: /me#notifications, /me#install.
  const old = SECTIONS.find((s) => `#${s}` === hash);
  if (!section && old) return <Navigate to={`/me/${old}`} replace />;
  const now = SECTIONS.find((s) => s === section);
  if (section && !now) return <Navigate to="/me" replace />;

  const patch: Patch = async (body) => {
    setFail(null);
    try {
      setMe(await api<MeT>('/me', { method: 'PATCH', body }));
      setNote(t('saved'));
      setTimeout(() => setNote(null), 2000);
    } catch (e) { setFail((e as ApiError).code); }
  };
  const page: Record<Section, ReactNode> = {
    profile: <EditProfile me={me} patch={patch} />, languages: <Languages me={me} onFail={setFail} />, notifications: <NotificationSettings />,
    preferences: <Preferences me={me} patch={patch} />, privacy: <Privacy me={me} patch={patch} />, install: <div className="surface p-5"><InstallGuide /></div>, about: <About />, account: <Account onFail={setFail} />,
  };
  const status = <div aria-live="polite" className="min-h-6 text-sm font-semibold">{note}{fail && <span role="alert" className="text-bad">{err(fail)}</span>}</div>;
  return (
    <Shell width="wide" title={now ? <h1 className="h1"><span className="lg:hidden">{t(TITLE[now])}</span><span className="max-lg:hidden">{t('navProfile')}</span></h1> : t('navProfile')}
      back={now ? { to: '/me', label: t('navProfile') } : undefined}>
      <div className="lg:grid lg:grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)] lg:items-start lg:gap-10">
        <div className={now ? 'max-lg:hidden' : ''}><Hub me={me} now={now} /></div>
        <section aria-labelledby="me-section" className={`max-w-2xl ${now ? '' : 'max-lg:hidden'}`}>
          <h2 id="me-section" className="h2 mb-3 max-lg:sr-only">{t(TITLE[now ?? 'languages'])}</h2>
          {page[now ?? 'languages']}
          {status}
        </section>
      </div>
    </Shell>
  );
}

function Hub({ me, now }: { me: MeT; now?: Section }) {
  const { t, lang: ui } = useT();
  const stats = useApi<Stats>('/stats').data;
  const nav = useNavigate();
  const { setMe } = useSession();
  const langs = [...me.languages].sort((a, b) => Number(b.lang === me.activeLang) - Number(a.lang === me.activeLang)).map((l) => LANG_NAME[l.lang]?.[ui] ?? l.lang).join(', ');
  const uiName = (l: string, inLang: 'en' | 'sv') => (l === 'sv' ? (inLang === 'sv' ? 'svenska' : 'Swedish') : inLang === 'sv' ? 'engelska' : 'English');
  const logout = async () => {
    await disablePush(); // needs the session, so before logging out
    await api('/auth/logout', { body: {} }).catch(() => null);
    clearOfflineData();
    setMe(null);
    nav('/', { replace: true });
  };
  const row = (s: Section, icon: IconName, sub?: string) => <Row to={`/me/${s}`} icon={icon} title={t(TITLE[s])} sub={sub} className={now === s ? 'lg:bg-accent/30' : ''} />;
  const num = (v: number, l: string) => <span className="min-w-0 flex-1"><b className="block text-2xl font-extrabold tabular-nums">{v}</b><span className="meta block">{l}</span></span>;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Avatar avatar={me.avatar} color={me.avatarColor} size={72} title="" className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xl font-extrabold leading-tight [overflow-wrap:anywhere]"><BreakableName name={me.displayName} /></p>
          <Link className="inline-flex min-h-8 items-center text-ink-soft underline decoration-ink/30 underline-offset-4 [overflow-wrap:anywhere]" to={`/u/${me.username}`} title={t('mePublic')}>@<BreakableName name={me.username} /></Link>
        </div>
        <Link to="/me/profile" className="btn-ghost btn-icon !bg-white" aria-label={t('meEdit')}><Icon name="pen" size={20} /></Link>
      </div>
      <Link to="/progress" aria-label={t('hbSeeProgress')} className="surface flex min-h-20 items-center gap-2 px-5 py-3 hover:bg-white/80">
        {num(stats?.streak.current ?? 0, t('meDayStreak'))}{num(stats?.wordsStudied ?? 0, t('meWords'))}{num(stats?.level ?? 1, t('meLevel'))}<Icon name="next" size={18} className="text-ink-soft" />
      </Link>
      <Rows>
        {row('languages', 'globe', langs)}
        {row('notifications', 'bell', me.notifications.enabled ? fill(t('meReminderAt'), { t: me.notifications.reminderTime }) : t('meReminderOff'))}
        {row('preferences', 'sliders', fill(t('mePrefSub'), { ui: uiName(me.uiLang, ui), tl: uiName(me.translationLang, ui) }))}
        {row('privacy', 'eye', t(({ public: 'visPublic', groups: 'visGroups', private: 'visPrivate' } as const)[me.profileVisibility as 'groups']))}
        {row('install', 'phone', isInstalled() ? t('meInstalled') : undefined)}
      </Rows>
      <Rows>
        {row('about', 'info', t('meAboutSub'))}
        {row('account', 'key')}
        <Row icon="out" title={t('logOut')} onClick={() => void logout()} />
      </Rows>
    </div>
  );
}

function EditProfile({ me, patch }: { me: MeT; patch: Patch }) {
  const { t } = useT();
  const [name, setName] = useState(me.displayName);
  return (
    <div className="surface space-y-6 p-5">
      <form onSubmit={(e) => { e.preventDefault(); void patch({ displayName: name }); }}>
        <label className="label" htmlFor="dn">{t('displayName')}</label>
        <div className="flex gap-2">
          <input id="dn" className="field min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="nickname" />
          <button className="btn-ink" disabled={!name.trim() || name === me.displayName}>{t('save')}</button>
        </div>
      </form>
      <fieldset>
        <legend className="label">{t('avatar')}</legend>
        <div className="grid grid-cols-5 gap-2 sm:max-w-sm">
          {AVATARS.map((a) => (
            <button key={a} type="button" aria-pressed={me.avatar === a} aria-label={a} onClick={() => void patch({ avatar: a })} className={`grid aspect-square place-items-center rounded-full ${me.avatar === a ? 'ring-[3px] ring-ink' : 'hover:bg-paper'}`}>
              <Avatar avatar={a} color={me.avatarColor} size={48} title="" />
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">{t('meColour')}</legend>
        <div className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <button key={c} type="button" aria-pressed={me.avatarColor === c} aria-label={c} onClick={() => void patch({ avatarColor: c })} className={`grid size-11 place-items-center rounded-full ${me.avatarColor === c ? 'ring-[3px] ring-ink' : 'hover:bg-paper'}`}>
              <Avatar avatar={me.avatar} color={c} size={34} title="" />
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/** One fold per language: switching and the level in front, testing the level inside, leaving the language last and named in full. */
function Languages({ me, onFail }: { me: MeT; onFail: (code: string) => void }) {
  const { t, lang: ui } = useT();
  const { setMe } = useSession();
  const change = useSwitchLanguage();
  const [adding, setAdding] = useState('');
  const [addLevel, setAddLevel] = useState('');
  const [placing, setPlacing] = useState<string | null>(null);
  const setLevel = async (lang: string, level: string, setBy: 'manual' | 'placement' = 'manual') => {
    try { setMe(await api<MeT>(`/me/languages/${lang}`, { method: 'PUT', body: { level, setBy } })); } catch (e) { onFail((e as ApiError).code); }
  };
  const inText = (l: string) => (ui === 'sv' ? LANG_NAME[l].sv.toLowerCase() : LANG_NAME[l].en);
  const rest = Object.keys(LANG_NAME).filter((l) => !me.languages.some((x) => x.lang === l));
  return (
    <div className="space-y-5">
      <p className="text-ink-soft">{t('meLangHelp')}</p>
      <ul className="space-y-3">
        {me.languages.map((l) => (
          <li key={l.lang} className="surface px-5 pt-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h3 className="h2 min-w-0 flex-1">{LANG_NAME[l.lang][ui]}</h3>
              {me.activeLang === l.lang ? <span className="inline-flex min-h-11 items-center gap-1.5 font-semibold"><Icon name="check" size={18} weight={3} />{t('meActiveNow')}</span> : <button className="btn-ghost" onClick={() => void change(l.lang)}>{t('meSwitchTo')}</button>}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <label htmlFor={`lv-${l.lang}`} className="font-semibold">{t('level')}</label>
              <select id={`lv-${l.lang}`} className="field !w-auto !py-2" value={l.level} onChange={(e) => void setLevel(l.lang, e.target.value)}>{LEVELS[l.lang].map((x) => <option key={x}>{x}</option>)}</select>
              <span className="meta">{t(l.setBy === 'placement' ? 'levelSetByPlacement' : 'levelSetByUser')}</span>
            </div>
            <Fold title={t('meLangMore')} className="mt-1">
              {placing === l.lang ? <Placement lang={l.lang} onResult={(lv) => { void setLevel(l.lang, lv, 'placement'); setPlacing(null); }} /> : (
                <div className="flex flex-col items-start gap-3">
                  <button className="btn-ghost" onClick={() => setPlacing(l.lang)}>{t('meTest')}</button>
                  {me.languages.length > 1 && (
                    <div className="border-t border-line pt-2">
                      <button className="btn-quiet -ml-3 text-bad" onClick={async () => { if (confirm(`${fill(t('meRemoveLang'), { lang: inText(l.lang) })}?\n${t('meRemoveLangHelp')}`)) setMe(await api(`/me/languages/${l.lang}`, { method: 'DELETE' })); }}>{fill(t('meRemoveLang'), { lang: inText(l.lang) })}</button>
                      <p className="meta">{t('meRemoveLangHelp')}</p>
                    </div>
                  )}
                </div>
              )}
            </Fold>
          </li>
        ))}
      </ul>
      {rest.length > 0 && (
        <form className="surface p-5" onSubmit={async (e) => { e.preventDefault(); await setLevel(adding, addLevel); setAdding(''); setAddLevel(''); }}>
          <h3 className="h2">{t('meAddLang')}</h3>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <select aria-label={t('meAddLang')} className="field !w-auto min-w-0 flex-1 !py-2.5" value={adding} onChange={(e) => { setAdding(e.target.value); setAddLevel(LEVELS[e.target.value]?.[0] ?? ''); }}>
              <option value="">{t('gLangLabel')}</option>
              {rest.map((l) => <option key={l} value={l}>{LANG_NAME[l][ui]}</option>)}
            </select>
            {adding && <select aria-label={t('level')} className="field !w-auto !py-2.5" value={addLevel} onChange={(e) => setAddLevel(e.target.value)}>{LEVELS[adding].map((x) => <option key={x}>{x}</option>)}</select>}
            <button className="btn-ink min-h-12" disabled={!adding || !addLevel}>{t('addLanguage')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function Preferences({ me, patch }: { me: MeT; patch: Patch }) {
  const { t } = useT();
  const both = [{ value: 'en' as const, label: 'English' }, { value: 'sv' as const, label: 'Svenska' }];
  return (
    <div className="surface space-y-6 p-5">
      <div><p className="label">{t('interfaceLanguage')}</p><Segmented label={t('interfaceLanguage')} value={me.uiLang} onChange={(v) => void patch({ uiLang: v })} options={both} /></div>
      <div><p className="label">{t('translationLanguage')}</p><Segmented label={t('translationLanguage')} value={me.translationLang} onChange={(v) => void patch({ translationLang: v })} options={both} /><p className="meta mt-1">{t('meTlHelp')}</p></div>
      <div>
        <label className="label" htmlFor="tz">{t('timezone')}</label>
        <select id="tz" className="field" value={me.timezone} onChange={(e) => void patch({ timezone: e.target.value })} aria-describedby="tz-h">{TIMEZONES.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</select>
        <p id="tz-h" className="meta mt-1">{t('meTzHelp')}</p>
      </div>
    </div>
  );
}

function Privacy({ me, patch }: { me: MeT; patch: Patch }) {
  const { t } = useT();
  return (
    <fieldset className="surface p-5">
      <legend className="sr-only">{t('profileVisibility')}</legend>
      <p className="font-semibold" aria-hidden="true">{t('profileVisibility')}</p>
      <div className="mt-2">
        {([['public', 'visPublic'], ['groups', 'visGroups'], ['private', 'visPrivate']] as const).map(([v, k]) => (
          <label key={v} className="flex min-h-12 cursor-pointer items-center gap-3"><input type="radio" name="vis" className="size-5 accent-ink" checked={me.profileVisibility === v} onChange={() => void patch({ profileVisibility: v })} />{t(k)}</label>
        ))}
      </div>
      <p className="meta mt-2">{t('meVisHelp')}</p>
    </fieldset>
  );
}

interface Meta { ai: { provider: string; model: string } | null; sources: { id: string; name: string; url: string; license: string; licenseUrl: string; attribution: string; usedFor: string }[] }
function About() {
  const { t } = useT();
  const { data: meta } = useApi<Meta>('/meta');
  return (
    <div className="space-y-4">
      <div className="surface p-5">
        <p className="h2">Ordlek</p>
        <p>{t('meAboutBody')}</p>
        <h3 className="mt-5 font-semibold">{t('meChecks')}</h3>
        <p className="text-ink-soft">{meta?.ai ? `${t('aiOn')}, ${meta.ai.provider} ${meta.ai.model}` : t('aiOff')}</p>
      </div>
      <div className="surface p-5">
        <h3 className="font-semibold">{t('meSources')}</h3>
        <ul className="mt-2 divide-y divide-line">
          {meta?.sources.map((s) => (
            <li key={s.id} className="py-3 text-sm [overflow-wrap:anywhere]">
              <a className="font-semibold underline underline-offset-2" href={s.url} target="_blank" rel="noreferrer">{s.name}</a>, <a className="underline underline-offset-2" href={s.licenseUrl} target="_blank" rel="noreferrer">{s.license}</a>
              <span className="block text-ink-soft">{s.attribution}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Account({ onFail }: { onFail: (code: string) => void }) {
  const { t } = useT();
  const { me, setMe } = useSession();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  async function del(e: FormEvent) {
    e.preventDefault();
    if (!confirm(t('deleteAccountHelp'))) return;
    try {
      await api('/me', { method: 'DELETE', body: { password: pw } });
      clearOfflineData();
      localStorage.clear();
      setMe(null);
      nav('/', { replace: true });
    } catch (e2) { onFail((e2 as ApiError).code); }
  }
  return (
    <div className="space-y-4">
      <dl className="surface grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 p-5">
        <dt className="text-ink-soft">{t('username')}</dt><dd className="[overflow-wrap:anywhere]">{me?.username}</dd>
        <dt className="text-ink-soft">{t('email')}</dt><dd className="[overflow-wrap:anywhere]">{me?.email}</dd>
      </dl>
      <div className="surface px-5">
        <Fold title={<span className="text-bad">{t('deleteAccount')}</span>}>
          <form onSubmit={del} className="space-y-3">
            <p>{t('deleteAccountHelp')}</p>
            <div><label className="label" htmlFor="delpw">{t('confirmPassword')}</label><input id="delpw" type="password" autoComplete="current-password" className="field" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
            <button className="btn bg-bad text-white" disabled={pw.length < 8}>{t('deleteAccount')}</button>
          </form>
        </Fold>
      </div>
    </div>
  );
}

/** Drop cached API data (it includes the email address) and unsent texts, even if no service worker controls this page. */
function clearOfflineData() {
  clearDrafts();
  navigator.serviceWorker?.controller?.postMessage({ type: 'logout' });
  if ('caches' in window) caches.keys().then((keys) => keys.filter((k) => k.startsWith('ordlek-data')).forEach((k) => caches.delete(k))).catch(() => null);
}
