import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { useT, type Key } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi, useSession, type Me } from '../lib/session';
import { disablePush, enablePush, pushState, testPush, type PushState } from '../lib/push';
import { isInstalled, platform } from '../lib/platform';
import { Icon, Switch } from './kit';
import { NOTIFICATION_KINDS, type NotificationKind } from '../../shared/notifications';

interface Settings { kinds: Record<NotificationKind, boolean>; devices: number; publicKey: string | null }

/** Me → Notifications: push on this device, the daily reminder, and which events to be told about. */
export function NotificationSettings() {
  const { t, err } = useT();
  const { data, setData, error } = useApi<Settings>('/notifications/settings');
  const [fail, setFail] = useState<string | null>(null);
  const [push, setPush] = useState<PushState>('loading');
  const publicKey = data?.publicKey;
  useEffect(() => { if (publicKey !== undefined) pushState(publicKey).then(setPush, () => setPush('unavailable')); }, [publicKey]);

  async function toggle(kind: NotificationKind, on: boolean) {
    if (!data) return;
    setFail(null);
    setData({ ...data, kinds: { ...data.kinds, [kind]: on } });
    try { await api('/notifications/settings', { method: 'PATCH', body: { [kind]: on } }); }
    catch (e) { setData((d) => d && { ...d, kinds: { ...d.kinds, [kind]: !on } }); setFail((e as ApiError).code); }
  }

  if (error) return <p role="alert" className="text-bad">{err(error.code)}</p>;
  if (!data) return <p className="text-ink-soft">{t('loading')}</p>;
  return (
    <div className="space-y-4">
      <PushPanel publicKey={data.publicKey} state={push} setState={setPush} />
      <div className="surface px-5 py-2"><DailyReminder publicKey={data.publicKey} state={push} setState={setPush} /></div>
      <div className="surface p-5">
        <h3 className="font-semibold">{t('ntWhat')}</h3>
        <p className="meta">{t('ntWhatHelp')}</p>
        <div className="mt-1 divide-y divide-line">
          {NOTIFICATION_KINDS.map((k) => <Switch key={k} on={data.kinds[k]} label={t(`ntKind_${k}` as Key)} help={t(`ntKindHelp_${k}` as Key)} onChange={(v) => void toggle(k, v)} />)}
        </div>
        {fail && <p role="alert" className="mt-2 text-sm font-semibold text-bad">{err(fail)}</p>}
      </div>
    </div>
  );
}

const STATUS: Record<Exclude<PushState, 'loading'>, { label: Key; text: Key; good?: boolean }> = {
  on: { label: 'ntSt_on', text: 'ntPushOn', good: true }, off: { label: 'ntSt_off', text: 'ntPushOff' }, ask: { label: 'ntSt_ask', text: 'ntPushHelp' }, denied: { label: 'ntSt_denied', text: 'ntPushDenied' },
  'ios-install': { label: 'ntSt_install', text: 'ntIosInstall' }, unsupported: { label: 'ntSt_unsupported', text: 'ntPushUnsupported' }, 'server-off': { label: 'ntSt_unavailable', text: 'ntPushServerOff' }, unavailable: { label: 'ntSt_unavailable', text: 'ntPushUnavailable' },
};

function PushPanel({ publicKey, state, setState }: { publicKey: string | null; state: PushState; setState: (s: PushState) => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: Key; bad?: boolean } | null>(null);
  if (state === 'loading') return null;

  const act = async (fn: () => Promise<void>, failed: Key = 'ntPushFailed') => {
    setBusy(true);
    setNote(null);
    try { await fn(); } catch (e) { setNote({ text: e instanceof ApiError && e.code === 'rate_limited' ? 'ntTestLimit' : failed, bad: true }); } finally { setBusy(false); }
  };
  const test = () => act(async () => {
    const r = await testPush();
    setNote({ text: `ntTest_${r}` as Key, bad: r !== 'accepted' });
    if (r === 'expired' || r === 'not_registered') setState('off');
  }, 'ntTestFailed');
  const st = STATUS[state];
  const p = platform();
  const recover: Key = p.os === 'ios' ? 'ntFixIos' : p.os === 'android' ? (isInstalled() ? 'ntFixAndroidApp' : 'ntFixAndroid') : 'ntFixDesktop';
  return (
    <div className="surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('ntPush')}</h3>
        <span className="flex items-center gap-1.5 text-sm font-semibold">{st.good && <Icon name="check" size={16} weight={3} />}{t(st.label)}</span>
      </div>
      <p className="mt-1 text-ink-soft">{t(st.text)}</p>
      {state === 'denied' && <p className="mt-2">{t(recover)}</p>}
      {state === 'ios-install' && <Link className="btn-ghost mt-3" to="/me/install">{t('ntShowGuide')}</Link>}
      {(state === 'on' || state === 'off' || state === 'ask') && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {state !== 'on' && <button className="btn-ink" disabled={busy} onClick={() => void act(async () => setState(await enablePush(publicKey!)))}>{t('ntPushTurnOn')}</button>}
          {state === 'on' && (
            <>
              <button className="btn-ghost" disabled={busy} onClick={() => void test()}>{t('ntPushTest')}</button>
              <button className="btn-quiet" disabled={busy} onClick={() => void act(async () => { await disablePush(); setState('off'); })}>{t('ntPushTurnOff')}</button>
            </>
          )}
        </div>
      )}
      <p aria-live="polite" className={`text-sm font-semibold ${note ? 'mt-3' : ''} ${note?.bad ? 'text-bad' : ''}`}>{note && t(note.text)}</p>
    </div>
  );
}

/** On or off, and when. The time follows the time zone in the profile, also when daylight saving starts or ends. */
function DailyReminder({ publicKey, state, setState }: { publicKey: string | null; state: PushState; setState: (s: PushState) => void }) {
  const { t, err } = useT();
  const { me, setMe } = useSession();
  const [fail, setFail] = useState<string | null>(null);
  const id = useId();
  if (!me) return null;
  const { enabled, reminderTime, matchUpdates } = me.notifications;
  const save = async (next: { enabled?: boolean; reminderTime?: string }) => {
    setFail(null);
    try { setMe(await api<Me>('/me/notifications', { method: 'PUT', body: { enabled, reminderTime, matchUpdates, ...next } })); } catch (e) { setFail((e as ApiError).code); }
  };
  const toggle = async (on: boolean) => {
    // The reminder arrives as a push, so turning it on also turns push on here, if the browser can.
    if (on && publicKey && (state === 'ask' || state === 'off')) await enablePush(publicKey).then(setState, () => null);
    await save({ enabled: on });
  };
  return (
    <div>
      <Switch on={enabled} label={t('reminders')} help={t('ntReminderHelp')} onChange={(v) => void toggle(v)} />
      {enabled && (
        <div className="pb-3">
          <label className="label" htmlFor={id}>{t('ntReminderTime')}</label>
          <div className="flex flex-wrap items-center gap-3">
            <input id={id} type="time" className="field !w-auto !py-2" value={reminderTime} onChange={(e) => { if (e.target.value) void save({ reminderTime: e.target.value }); }} />
            <span className="text-sm text-ink-soft">{t('ntReminderZone').replace('{zone}', me.timezone.replaceAll('_', ' '))}</span>
          </div>
          {state !== 'on' && state !== 'loading' && <p className="mt-2 text-sm font-semibold">{t('ntReminderNeedsPush')}</p>}
        </div>
      )}
      {fail && <p role="alert" className="text-sm font-semibold text-bad">{err(fail)}</p>}
    </div>
  );
}
