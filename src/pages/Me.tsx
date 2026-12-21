import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useT } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession, type Me as MeT } from '../lib/session';
import { requestNotificationPermission } from '../lib/reminders';
import { Avatar } from '../components/art';
import { BreakableName, LANG_NAME, LEVELS, PageTitle, Segmented, Shell } from '../components/ui';
import { Placement } from '../components/Placement';
import { NotificationSettings } from '../components/NotificationSettings';
import { disablePush } from '../lib/push';
import { useInstallPrompt } from '../lib/pwa';

const AVATARS = ['sun', 'moon', 'cloud', 'leaf', 'fish', 'bird', 'cat', 'mushroom', 'star', 'snail'];
const COLORS = ['lime', 'lavender', 'sky', 'coral', 'butter', 'mint'];
const TIMEZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC', 'Europe/Stockholm', 'Europe/Paris', 'Asia/Tokyo', 'Asia/Shanghai'];

interface Meta { ai: { provider: string; model: string } | null; sources: { id: string; name: string; url: string; license: string; licenseUrl: string; attribution: string; usedFor: string }[] }

function Section({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 border-t-2 border-ink pt-5">
      <h2 className="mb-4 text-2xl font-extrabold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

export default function Me() {
  const { t, err, lang: ui } = useT();
  const { me, setMe } = useSession();
  const nav = useNavigate();
  const { data: meta } = useApi<Meta>('/meta');
  const [name, setName] = useState(me?.displayName ?? '');
  const [note, setNote] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [adding, setAdding] = useState<string>('');
  const [addLevel, setAddLevel] = useState('');
  const [placingFor, setPlacingFor] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const install = useInstallPrompt();
  const { hash } = useLocation();
  // A link to one section (/me#notifications). The sections above are already laid out, so one scroll is enough.
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView(); }, [hash]);
  if (!me) return null;

  const patch = async (body: Partial<MeT> & Record<string, unknown>) => {
    setFail(null);
    try {
      setMe(await api<MeT>('/me', { method: 'PATCH', body }));
      setNote(t('saved'));
      setTimeout(() => setNote(null), 1500);
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  const setLevel = async (lang: string, level: string, setBy: 'manual' | 'placement' = 'manual') => {
    try {
      setMe(await api<MeT>(`/me/languages/${lang}`, { method: 'PUT', body: { level, setBy } }));
    } catch (e) {
      setFail((e as ApiError).code);
    }
  };
  async function reminders(enabled: boolean, time = me!.notifications.reminderTime) {
    if (enabled) {
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') return setFail(perm === 'unsupported' ? 'offline' : 'notifications_blocked');
    }
    setMe(await api<MeT>('/me/notifications', { method: 'PUT', body: { enabled, reminderTime: time, matchUpdates: me!.notifications.matchUpdates } }));
  }
  async function logout() {
    await disablePush(); // needs the session, so before logging out
    await api('/auth/logout', { body: {} }).catch(() => null);
    clearOfflineData();
    setMe(null);
    nav('/', { replace: true });
  }
  async function del(e: FormEvent) {
    e.preventDefault();
    if (!confirm(t('deleteAccountHelp'))) return;
    try {
      await api('/me', { method: 'DELETE', body: { password: pw } });
      clearOfflineData();
      localStorage.clear();
      setMe(null);
      nav('/', { replace: true });
    } catch (e2) {
      setFail((e2 as ApiError).code);
    }
  }
  const notLearning = Object.keys(LANG_NAME).filter((l) => !me.languages.some((x) => x.lang === l));

  return (
    <Shell>
      <PageTitle art={<Avatar avatar={me.avatar} color={me.avatarColor} size={80} title="" />} sub={<Link className="underline underline-offset-4" to={`/u/${me.username}`}>@<BreakableName name={me.username} /></Link>}>
        <BreakableName name={me.displayName} />
      </PageTitle>
      <div aria-live="polite" className="h-6 text-sm font-semibold">{note}{fail && <span role="alert" className="text-bad">{fail === 'notifications_blocked' ? t('notificationsBlocked') : err(fail)}</span>}</div>

      <div className="space-y-10">
        <Section title={t('languages')}>
          <ul className="space-y-3">
            {me.languages.map((l) => (
              <li key={l.lang} data-lang={l.lang} className="rounded-[24px] bg-paper p-4 ring-2 ring-ink">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex-1 text-xl font-bold">{LANG_NAME[l.lang][ui]}</span>
                  {me.activeLang === l.lang ? <span className="chip bg-accent">{t('activeLanguage')}</span>
                    : <button className="btn-quiet text-sm" onClick={() => patch({ activeLang: l.lang })}>{t('makeActive')}</button>}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor={`lv-${l.lang}`}>{t('level')}</label>
                  <select id={`lv-${l.lang}`} className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={l.level} onChange={(e) => setLevel(l.lang, e.target.value)}>
                    {LEVELS[l.lang].map((x) => <option key={x}>{x}</option>)}
                  </select>
                  <span className="text-sm text-ink-soft">{t(l.setBy === 'placement' ? 'levelSetByPlacement' : 'levelSetByUser')}</span>
                  <button className="btn-quiet text-sm" onClick={() => setPlacingFor(placingFor === l.lang ? null : l.lang)}>{t('takePlacement')}</button>
                  {me.languages.length > 1 && <button className="btn-quiet text-sm text-bad" onClick={async () => confirm(`${t('remove')} ${LANG_NAME[l.lang][ui]}?`) && setMe(await api(`/me/languages/${l.lang}`, { method: 'DELETE' }))}>{t('remove')}</button>}
                </div>
                {placingFor === l.lang && <div className="mt-4"><Placement lang={l.lang} onResult={(lv) => (setLevel(l.lang, lv, 'placement'), setPlacingFor(null))} /></div>}
              </li>
            ))}
          </ul>
          {notLearning.length > 0 && (
            <div className="mt-4 flex flex-wrap items-end gap-2">
              <div>
                <label className="label" htmlFor="addl">{t('addLanguage')}</label>
                <select id="addl" className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={adding} onChange={(e) => (setAdding(e.target.value), setAddLevel(''))}>
                  <option value="">—</option>
                  {notLearning.map((l) => <option key={l} value={l}>{LANG_NAME[l][ui]}</option>)}
                </select>
              </div>
              {adding && (
                <select aria-label={t('level')} className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={addLevel} onChange={(e) => setAddLevel(e.target.value)}>
                  <option value="">{t('level')}</option>
                  {LEVELS[adding].map((x) => <option key={x}>{x}</option>)}
                </select>
              )}
              <button className="btn-ink" disabled={!adding || !addLevel} onClick={async () => (await setLevel(adding, addLevel), setAdding(''))}>{t('addLanguage')}</button>
            </div>
          )}
        </Section>

        <Section title={t('account')}>
          <div className="space-y-5">
            <form onSubmit={(e) => (e.preventDefault(), patch({ displayName: name }))} className="flex items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="dn">{t('displayName')}</label>
                <input id="dn" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
              </div>
              <button className="btn-ink" disabled={!name.trim() || name === me.displayName}>{t('save')}</button>
            </form>
            <fieldset>
              <legend className="label">{t('avatar')}</legend>
              <div className="flex flex-wrap gap-2">
                {AVATARS.map((a) => (
                  <button key={a} aria-pressed={me.avatar === a} aria-label={a} onClick={() => patch({ avatar: a })} className={`rounded-full p-1 ${me.avatar === a ? 'ring-[3px] ring-ink' : 'ring-1 ring-line'}`}>
                    <Avatar avatar={a} color={me.avatarColor} size={44} title="" />
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {COLORS.map((c) => (
                  <button key={c} aria-pressed={me.avatarColor === c} aria-label={c} onClick={() => patch({ avatarColor: c })} className={`rounded-full p-1 ${me.avatarColor === c ? 'ring-[3px] ring-ink' : 'ring-1 ring-line'}`}>
                    <Avatar avatar="" color={c} size={28} title="" />
                  </button>
                ))}
              </div>
            </fieldset>
            <div>
              <p className="label">{t('interfaceLanguage')}</p>
              <Segmented label={t('interfaceLanguage')} value={me.uiLang} onChange={(v) => patch({ uiLang: v })} options={[{ value: 'en', label: 'English' }, { value: 'sv', label: 'Svenska' }]} />
            </div>
            <div>
              <p className="label">{t('translationLanguage')}</p>
              <Segmented label={t('translationLanguage')} value={me.translationLang} onChange={(v) => patch({ translationLang: v })} options={[{ value: 'en', label: 'English' }, { value: 'sv', label: 'Svenska' }]} />
            </div>
            <div>
              <label className="label" htmlFor="tz">{t('timezone')}</label>
              <select id="tz" className="field" value={me.timezone} onChange={(e) => patch({ timezone: e.target.value })}>
                {TIMEZONES.map((z) => <option key={z}>{z}</option>)}
              </select>
            </div>
            <div>
              <p className="label">{t('profileVisibility')}</p>
              <Segmented label={t('profileVisibility')} value={me.profileVisibility as 'public' | 'groups' | 'private'} onChange={(v) => patch({ profileVisibility: v })}
                options={[{ value: 'public', label: t('visPublic') }, { value: 'groups', label: t('visGroups') }, { value: 'private', label: t('visPrivate') }]} />
            </div>
          </div>
        </Section>

        <Section id="notifications" title={t('ntTitle')}>
          <NotificationSettings />
        </Section>

        <Section title={t('reminders')}>
          <p className="mb-3 text-ink-soft">{t('remindersHelp')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="sr-only" htmlFor="rt">{t('reminders')}</label>
            <input id="rt" type="time" className="rounded-full bg-white px-4 py-2 ring-1 ring-line" value={me.notifications.reminderTime} onChange={(e) => reminders(me.notifications.enabled, e.target.value)} />
            <button className={me.notifications.enabled ? 'btn-ghost' : 'btn-ink'} onClick={() => reminders(!me.notifications.enabled)}>
              {me.notifications.enabled ? t('disableReminders') : t('enableReminders')}
            </button>
          </div>
          {install.available && (
            <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[24px] bg-accent/40 p-4">
              <p className="flex-1">{t('installHelp')}</p>
              <button className="btn-ink" onClick={install.prompt}>{t('install')}</button>
            </div>
          )}
        </Section>

        <Section title={t('aiStatus')}>
          <p>{meta?.ai ? `${t('aiOn')} · ${meta.ai.provider} · ${meta.ai.model}` : t('aiOff')}</p>
        </Section>

        <Section title={t('attributions')}>
          <ul className="space-y-2 text-sm">
            {meta?.sources.map((s) => (
              <li key={s.id} className="break-words [overflow-wrap:anywhere]"><a className="font-semibold underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a> — <a className="underline" href={s.licenseUrl} target="_blank" rel="noreferrer">{s.license}</a>. <span className="text-ink-soft">{s.attribution}</span></li>
            ))}
          </ul>
        </Section>

        <Section title={t('logOut')}>
          <button className="btn-ghost" onClick={logout}>{t('logOut')}</button>
        </Section>

        <Section title={t('deleteAccount')}>
          <form onSubmit={del} className="space-y-3">
            <p className="text-ink-soft">{t('deleteAccountHelp')}</p>
            <label className="label" htmlFor="delpw">{t('confirmPassword')}</label>
            <input id="delpw" type="password" autoComplete="current-password" className="field" value={pw} onChange={(e) => setPw(e.target.value)} />
            <button className="btn rounded-full bg-bad px-5 py-3 font-semibold text-white" disabled={pw.length < 8}>{t('deleteAccount')}</button>
          </form>
        </Section>
      </div>
    </Shell>
  );
}

/** Drop cached API data (it includes the email address) even if no service worker controls this page. */
function clearOfflineData() {
  navigator.serviceWorker?.controller?.postMessage({ type: 'logout' });
  if ('caches' in window) caches.keys().then((keys) => keys.filter((k) => k.startsWith('ordlek-data')).forEach((k) => caches.delete(k))).catch(() => null);
}
