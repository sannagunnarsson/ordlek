// Web Push on this device. Permission is only ever requested from enablePush(), which runs on a button press.
import { api } from './api';

export type PushState = 'loading' | 'on' | 'off' | 'denied' | 'unsupported' | 'ios-install' | 'server-off';

const isIos = () => !/Android/.test(navigator.userAgent) && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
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

export async function pushState(publicKey: string | null): Promise<PushState> {
  // On iOS only an app on the Home Screen can use push; in Safari itself PushManager does not exist.
  if (isIos() && !isInstalled()) return 'ios-install';
  if (!supported()) return 'unsupported';
  if (!publicKey) return 'server-off';
  if (Notification.permission === 'denied') return 'denied';
  if (!(await navigator.serviceWorker.getRegistration())) return 'unsupported';
  const sub = await current();
  return sub && Notification.permission === 'granted' && sameKey(sub.options.applicationServerKey, bytes(publicKey)) ? 'on' : 'off';
}

const save = (sub: PushSubscription) => { const j = sub.toJSON(); return api('/push/subscriptions', { body: { endpoint: j.endpoint, keys: j.keys } }); };

/** Call from a click. Asks for permission (the browser shows its own question), subscribes and registers the device. */
export async function enablePush(publicKey: string): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'denied' : 'off';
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
