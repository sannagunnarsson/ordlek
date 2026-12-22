// Getting Ordlek onto the Home Screen: a suggestion on Today, the guide under Me, and the optional notification step
// after installing. Nothing here opens a browser question without a button press.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useT, type Key } from '../lib/i18n';
import { isInstalled, platform, type Platform } from '../lib/platform';
import { dismissInstall, dismissPushInvite, pushInviteDismissed, shouldOfferInstall, useInstallPrompt } from '../lib/pwa';
import { canAskForPush, enablePush, testPush } from '../lib/push';
import { Segmented } from './ui';

const Svg = ({ d, children }: { d?: string; children?: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d && <path d={d} />}{children}</svg>
);
const ICON = {
  safari: <Svg d="M15.5 8.5l-2 5-5 2 2-5z"><circle cx="12" cy="12" r="9" /></Svg>,
  share: <Svg d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2" />,
  more: <Svg><circle cx="5" cy="12" r="1.5" fill="currentColor" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><circle cx="19" cy="12" r="1.5" fill="currentColor" /></Svg>,
  menu: <Svg><circle cx="12" cy="5" r="1.5" fill="currentColor" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><circle cx="12" cy="19" r="1.5" fill="currentColor" /></Svg>,
  add: <Svg d="M12 8v8M8 12h8"><rect x="3" y="3" width="18" height="18" rx="4" /></Svg>,
  toggle: <Svg><rect x="2" y="7" width="20" height="10" rx="5" /><circle cx="17" cy="12" r="2.5" fill="currentColor" /></Svg>,
  check: <Svg d="M5 13l4 4L19 7" />,
  phone: <Svg d="M11 18h2"><rect x="6" y="2" width="12" height="20" rx="3" /></Svg>,
  bell: <Svg d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />,
  open: <Svg d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5" />,
};
type Step = { icon: keyof typeof ICON; text: Key; help?: Key };

/** The steps for one device. Exported for the tests. */
export function installSteps(p: Pick<Platform, 'os' | 'tablet' | 'browser' | 'inApp' | 'safari'>): Step[] {
  if (p.os === 'android') return [
    ...(p.inApp ? [{ icon: 'open', text: 'inAndroidOpen' } as Step] : []),
    { icon: 'menu', text: p.browser === 'samsung' ? 'inSamsungMenu' : 'inAndroidMenu' },
    { icon: 'add', text: p.browser === 'samsung' ? 'inSamsungAdd' : 'inAndroidAdd', help: p.browser === 'samsung' ? undefined : 'inAndroidAddHelp' },
    { icon: 'check', text: 'inAndroidConfirm' },
    { icon: 'phone', text: 'inOpenApp' },
    { icon: 'bell', text: 'inPushStep' },
  ];
  // Safari 26 on iPhone keeps Share behind the ••• button unless another toolbar layout is chosen.
  const share: Key = p.tablet ? 'inShareIpad' : p.browser !== 'safari' && !p.inApp ? 'inShareOther' : (p.safari ?? 0) >= 26 ? 'inShareNew' : 'inShareIphone';
  return [
    { icon: 'safari', text: p.inApp ? 'inSafariFromApp' : 'inSafari' },
    { icon: 'share', text: share, help: p.tablet || (p.safari ?? 0) >= 26 || (p.browser !== 'safari' && !p.inApp) ? undefined : 'inShareHelp' },
    { icon: 'add', text: 'inAddToHome', help: 'inAddToHomeHelp' },
    { icon: 'toggle', text: 'inWebApp', help: 'inWebAppHelp' },
    { icon: 'check', text: 'inAdd' },
    { icon: 'phone', text: 'inOpenApp' },
    { icon: 'bell', text: 'inPushStep' },
  ];
}

/** Me → Ordlek on your phone. Always available, for either kind of phone. */
export function InstallGuide() {
  const { t } = useT();
  const here = platform();
  const install = useInstallPrompt();
  const [os, setOs] = useState<'ios' | 'android'>(here.os === 'android' ? 'android' : 'ios');
  const installed = isInstalled();
  const p: Platform = here.os === os ? here : { os, tablet: false, browser: os === 'ios' ? 'safari' : 'chrome', inApp: false, safari: null };
  return (
    <div className="space-y-4">
      {installed ? <p className="font-semibold">{t('inInstalled')}</p> : <p className="text-ink-soft">{t(here.os === 'desktop' ? 'inIntroDesktop' : 'inIntro')}</p>}
      {!installed && here.os !== 'desktop' && here.inApp && <p role="note" className="rounded-2xl bg-accent/40 p-3 font-semibold">{t(here.os === 'ios' ? 'inAppIos' : 'inAppAndroid')}</p>}
      {!installed && install.available && here.os !== 'ios' && <button type="button" className="btn-ink" onClick={() => void install.prompt()}>{t('inButton')}</button>}
      <Segmented label={t('inTitle')} value={os} onChange={setOs} options={[{ value: 'ios', label: 'iPhone / iPad' }, { value: 'android', label: 'Android' }]} />
      <ol className="space-y-3">
        {installSteps(p).map((s, i) => (
          <li key={s.text} className="flex items-start gap-3">
            <span className="relative grid size-12 shrink-0 place-items-center rounded-2xl bg-ink text-accent">
              {ICON[s.icon]}
              <span className="absolute -left-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-accent text-sm font-bold text-accent-ink ring-2 ring-ink">{i + 1}</span>
            </span>
            <span className="min-w-0 flex-1 pt-1">
              <span className="block font-semibold">{t(s.text)}</span>
              {s.help && <span className="block text-sm text-ink-soft">{t(s.help)}</span>}
            </span>
          </li>
        ))}
      </ol>
      {os === 'ios' && <p className="text-sm text-ink-soft">{t('inIosNote')}</p>}
    </div>
  );
}

const Card = ({ title, body, labelId, children }: { title: string; body: string; labelId: string; children: ReactNode }) => (
  <section aria-labelledby={labelId} className="mb-5 rounded-[24px] bg-white p-4 ring-2 ring-ink sm:p-5">
    <h2 id={labelId} className="text-lg font-bold leading-snug">{title}</h2>
    <p className="mt-1 text-ink-soft">{body}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
  </section>
);

/** Today, on a phone, after the first finished session. `ready` is decided by the page: nothing is in progress. */
export function InstallBanner({ ready }: { ready: boolean }) {
  const { t } = useT();
  const nav = useNavigate();
  const install = useInstallPrompt();
  const [gone, setGone] = useState(false);
  if (!ready || gone || !shouldOfferInstall()) return null;
  // The browser's own question where there is one, otherwise the guide.
  const add = async () => { if (!install.available) nav('/me#install'); else if (!(await install.prompt())) { dismissInstall(); setGone(true); } };
  return (
    <Card labelId="install-banner" title={t('inBannerTitle')} body={t('inBannerBody')}>
      <button type="button" className="btn-ink" onClick={() => void add()}>{t('inButton')}</button>
      <button type="button" className="btn-quiet min-h-11" onClick={() => { dismissInstall(); setGone(true); }}>{t('inLater')}</button>
    </Card>
  );
}

/**
 * Offers push where it is useful: the first time the installed app is opened, and while waiting for an opponent. Shown
 * only when the browser has never been asked, and never again after "Maybe later"; the settings stay under Me.
 */
export function PushInvite({ reason }: { reason: 'installed' | 'waiting' }) {
  const { t } = useT();
  const [key, setKey] = useState<string | null>(null);
  const [state, setState] = useState<'ask' | 'busy' | 'on' | 'no' | 'failed'>('ask');
  const [gone, setGone] = useState(pushInviteDismissed);
  const [test, setTest] = useState<'busy' | 'ok' | 'bad' | null>(null);
  const wanted = useRef(!gone && canAskForPush()).current;
  useEffect(() => { if (wanted) api<{ publicKey: string | null }>('/notifications/settings').then((s) => setKey(s.publicKey), () => null); }, [wanted]);
  if (!wanted || gone || !key) return null;
  const turnOn = async () => {
    setState('busy');
    try { setState((await enablePush(key)) === 'on' ? 'on' : 'no'); } catch { setState('failed'); }
  };
  const later = () => { dismissPushInvite(); setGone(true); };
  if (state === 'on') return (
    <Card labelId="push-invite" title={t('ntPushOn')} body={t(test === 'ok' ? 'ntTest_accepted' : test === 'bad' ? 'ntTestFailed' : 'inPushDone')}>
      <button type="button" className="btn-ghost" disabled={test === 'busy'} onClick={() => { setTest('busy'); testPush().then((r) => setTest(r === 'accepted' ? 'ok' : 'bad'), () => setTest('bad')); }}>{t('ntPushTest')}</button>
      <Link className="btn-quiet min-h-11" to="/me#notifications">{t('ntSettingsLink')}</Link>
    </Card>
  );
  return (
    <Card labelId="push-invite" title={t(reason === 'installed' ? 'inPushTitle' : 'inPushWaitTitle')} body={t(state === 'no' ? 'inPushNo' : state === 'failed' ? 'ntPushFailed' : 'inPushBody')}>
      {state !== 'no' && <button type="button" className="btn-ink" disabled={state === 'busy'} onClick={() => void turnOn()}>{t('ntPushTurnOn')}</button>}
      <button type="button" className="btn-quiet min-h-11" onClick={later}>{t(state === 'no' ? 'inClose' : 'inLater')}</button>
    </Card>
  );
}
