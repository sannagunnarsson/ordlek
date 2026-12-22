// Web Push on this device. Permission is only ever requested from enablePush(), which runs on a button press.
import { api } from './api';
import { isInstalled, platform } from './platform';

/**
 * on           enabled here                       denied       blocked in the browser or the phone's settings
 * off          allowed, but turned off here       ios-install  iPhone/iPad: only works from the Home Screen
 * ask          the browser has not been asked     unsupported  this browser has no Web Push
 * server-off   the server has no push keys        unavailable  supported, but no service worker is running here
 */
export type PushState = 'loading' | 'on' | 'off' | 'ask' | 'denied' | 'unsupported' | 'ios-install' | 'server-off' | 'unavailable';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const bytes = (b64url: string) => {
  const s = atob(b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '='));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const sameKey = (a: ArrayBuffer | null | undefined, key: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === key.length && x.every((v, i) => v === key[i]);
};
const current = async () => (supported() ? (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null : null);

/** Does the server know this device under the account that is signed in? Unknown (offline) counts as yes. */
async function registered(sub: PushSubscription): Promise<boolean> {
  try { return (await api<{ registered: boolean }>('/push/status', { body: { endpoint: sub.endpoint } })).registered; } catch { return true; }
}

export async function pushState(publicKey: string | null): Promise<PushState> {
  // On iOS only an app on the Home Screen can use push; in the browser itself PushManager does not exist.
  if (platform().os === 'ios' && !isInstalled()) return 'ios-install';
  if (!supported()) return 'unsupported';
  if (!publicKey) return 'server-off';
  if (Notification.permission === 'denied') return 'denied';
  if (!(await navigator.serviceWorker.getRegistration())) return 'unavailable';
  if (Notification.permission === 'default') return 'ask';
  const sub = await current();
  return sub && sameKey(sub.options.applicationServerKey, bytes(publicKey)) && (await registered(sub)) ? 'on' : 'off';
}

/** Could this device be asked right now? Local and free, so it can decide whether to show an invitation at all. */
export const canAskForPush = () => supported() && Notification.permission === 'default' && !(platform().os === 'ios' && !isInstalled());

/** When the app opens: a device another account left behind is taken off that account (the server does that). */
export async function checkDevice(): Promise<void> {
  const sub = await current().catch(() => null);
  if (sub) await registered(sub);
}

const save = (sub: PushSubscription) => { const j = sub.toJSON(); return api('/push/subscriptions', { body: { endpoint: j.endpoint, keys: j.keys } }); };

/** Call from a click. Asks for permission (the browser shows its own question), subscribes and registers the device. */
export async function enablePush(publicKey: string): Promise<PushState> {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') return answer === 'denied' ? 'denied' : 'ask';
  const reg = await navigator.serviceWorker.ready;
  const key = bytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try { await save(sub); } catch (e) { await sub.unsubscribe().catch(() => false); throw e; }
  return 'on';
}

/** Turns push off on this device only. Also called at log out, so the next person here gets none of this account's. */
export async function disablePush(): Promise<void> {
  const sub = await current().catch(() => null);
  if (!sub) return;
  await api('/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => null);
  await sub.unsubscribe().catch(() => false);
}

export type TestResult = 'accepted' | 'expired' | 'busy' | 'rejected' | 'not_registered';
/** A real push from the server to this device. The result is the push service's answer, not proof that it was shown. */
export async function testPush(): Promise<TestResult> {
  const sub = await current();
  if (!sub) return 'not_registered';
  return (await api<{ result: TestResult }>('/push/test', { body: { endpoint: sub.endpoint } })).result;
}
