import { useEffect, useId, useState } from 'react';
import { useT, type Key } from '../lib/i18n';
import { api, ApiError } from '../lib/api';
import { useApi } from '../lib/session';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';
import { NOTIFICATION_KINDS, type NotificationKind } from '../../shared/notifications';

interface Settings { kinds: Record<NotificationKind, boolean>; devices: number; publicKey: string | null }

function Switch({ on, label, help, onChange }: { on: boolean; label: string; help: string; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={id} className="font-semibold">{label}</p>
        <p id={`${id}h`} className="text-sm text-ink-soft">{help}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}h`} onClick={() => onChange(!on)}
        className={`relative h-8 w-14 shrink-0 rounded-full ring-2 ring-ink transition-colors ${on ? 'bg-ink' : 'bg-white'}`}>
        <span aria-hidden="true" className={`absolute top-1 size-6 rounded-full transition-[left] ${on ? 'left-7 bg-accent' : 'left-1 bg-ink'}`} />
      </button>
    </div>
  );
}

/** Me → Notifications: which kinds, and push on this device. */
export function NotificationSettings() {
  const { t, err } = useT();
  const { data, setData, error } = useApi<Settings>('/notifications/settings');
  const [fail, setFail] = useState<string | null>(null);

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
    <div className="space-y-6">
      <PushPanel publicKey={data.publicKey} />
      <div>
        <h3 className="text-lg font-bold">{t('ntWhat')}</h3>
        <p className="text-sm text-ink-soft">{t('ntWhatHelp')}</p>
        <div className="mt-2 divide-y divide-line">
          {NOTIFICATION_KINDS.map((k) => <Switch key={k} on={data.kinds[k]} label={t(`ntKind_${k}` as Key)} help={t(`ntKindHelp_${k}` as Key)} onChange={(v) => void toggle(k, v)} />)}
        </div>
        {fail && <p role="alert" className="mt-2 text-sm font-semibold text-bad">{err(fail)}</p>}
      </div>
    </div>
  );
}

function PushPanel({ publicKey }: { publicKey: string | null }) {
  const { t } = useT();
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: Key; bad?: boolean } | null>(null);
  useEffect(() => { pushState(publicKey).then(setState, () => setState('unsupported')); }, [publicKey]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try { await fn(); } catch { setNote({ text: 'ntPushFailed', bad: true }); } finally { setBusy(false); }
  };
  const message: Partial<Record<PushState, Key>> = { on: 'ntPushOn', off: 'ntPushHelp', denied: 'ntPushDenied', unsupported: 'ntPushUnsupported', 'server-off': 'ntPushServerOff' };
  if (state === 'loading') return null;
  return (
    <div className="rounded-[24px] bg-paper p-4 ring-2 ring-ink sm:p-5">
      <h3 className="text-lg font-bold">{t('ntPush')}</h3>
      {state === 'ios-install' ? (
        <div className="mt-1">
          <p className="font-semibold">{t('ntIosTitle')}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>{t('ntIos1')} <ShareIcon /></li>
            <li>{t('ntIos2')}</li>
            <li>{t('ntIos3')}</li>
          </ol>
          <p className="mt-2 text-sm text-ink-soft">{t('ntIosNote')}</p>
        </div>
      ) : <p className="mt-1 text-ink-soft">{t(message[state]!)}</p>}
      {(state === 'on' || state === 'off') && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {state === 'off' && <button className="btn-ink" disabled={busy} onClick={() => void act(async () => setState(await enablePush(publicKey!)))}>{t('ntPushTurnOn')}</button>}
          {state === 'on' && (
            <>
              <button className="btn-ghost" disabled={busy} onClick={() => void act(async () => { await disablePush(); setState('off'); })}>{t('ntPushTurnOff')}</button>
              <button className="btn-quiet" disabled={busy} onClick={() => void act(async () => { const r = await api<{ sent: number }>('/push/test', { body: {} }); setNote(r.sent ? { text: 'ntPushTestSent' } : { text: 'ntPushTestNone', bad: true }); })}>{t('ntPushTest')}</button>
            </>
          )}
        </div>
      )}
      <p aria-live="polite" className={`text-sm font-semibold ${note ? 'mt-3' : ''} ${note?.bad ? 'text-bad' : ''}`}>{note && t(note.text)}</p>
    </div>
  );
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" className="inline-block align-text-bottom" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1" /></svg>
);
