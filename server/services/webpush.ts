// Web Push without a dependency: VAPID (RFC 8292), message encryption (RFC 8291, aes128gcm) and delivery, on node:crypto
// and fetch. The browser makers' push services are free; no third-party notification service is involved.
//
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   base64url key pair (npm run push:keys). Without both, push is off and the
//                                         in-app notification centre still works.
//   VAPID_SUBJECT                         contact for push services: an https: or mailto: URL (default: the site's URL)
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign, type KeyObject } from 'node:crypto';

const b64 = (b: Buffer) => b.toString('base64url');
const raw = (s: string) => Buffer.from(s, 'base64url');

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface VapidKeys { publicKey: string; privateKey: string }
interface Vapid { publicKey: string; key: KeyObject; subject: string }

export function generateVapidKeys(): VapidKeys {
  const e = createECDH('prime256v1');
  e.generateKeys();
  // a private scalar with leading zero bytes comes back shorter than 32 bytes
  const d = e.getPrivateKey();
  return { publicKey: b64(e.getPublicKey()), privateKey: b64(Buffer.concat([Buffer.alloc(32 - d.length), d])) };
}

let cached: { from: string; vapid: Vapid | null } | null = null;
/** The configured key pair, or null when push is off. A half or mismatched pair is reported once and counts as off. */
export function vapid(env: NodeJS.ProcessEnv = process.env): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '', privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() || env.RENDER_EXTERNAL_URL?.trim() || 'https://ordlek.onrender.com';
  const from = [publicKey, privateKey, subject].join('|');
  if (cached?.from === from) return cached.vapid;
  let v: Vapid | null = null;
  if (publicKey || privateKey) {
    try {
      const pub = raw(publicKey), d = raw(privateKey);
      if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) throw new Error('wrong key length');
      const e = createECDH('prime256v1');
      e.setPrivateKey(d);
      if (!e.getPublicKey().equals(pub)) throw new Error('the two keys do not belong together');
      if (!/^(https:\/\/|mailto:)\S+$/.test(subject)) throw new Error('VAPID_SUBJECT must be an https: or mailto: URL');
      const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: b64(d) } });
      v = { publicKey, key, subject };
    } catch (err) {
      // Never the key itself: only what is wrong with it.
      console.error(`[push] off, invalid VAPID settings: ${err instanceof Error && /key|VAPID/.test(err.message) ? err.message : 'cannot read the keys'}`);
    }
  }
  cached = { from, vapid: v };
  return v;
}

export function vapidHeader(endpoint: string, v: Vapid, nowMs = Date.now()): string {
  const part = (o: unknown) => b64(Buffer.from(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: v.subject })}`;
  const sig = sign('sha256', Buffer.from(unsigned), { key: v.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64(sig)}, k=${v.publicKey}`;
}

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

/** Encrypts a payload for one subscription. `fixed` (salt and sender key) is only for the RFC 8291 test vector. */
export function encryptPayload(target: PushTarget, payload: string | Buffer, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const receiver = raw(target.p256dh), secret = raw(target.auth);
  const e = createECDH('prime256v1');
  if (fixed) e.setPrivateKey(fixed.privateKey); else e.generateKeys();
  const sender = e.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const ikm = hmac(hmac(secret, e.computeSecret(receiver)), Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = sender.length;
  return Buffer.concat([head, sender, body]);
}

// The server sends a request to an address the browser supplied, so only the browsers' own push services are allowed;
// anything else could be used to make the server call internal or unrelated addresses.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/];
export function validTarget(t: PushTarget): boolean {
  try {
    const u = new URL(t.endpoint);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || t.endpoint.length > 1000 || !PUSH_HOSTS.some((h) => h.test(u.hostname))) return false;
    const pub = raw(t.p256dh);
    if (pub.length !== 65 || pub[0] !== 4 || raw(t.auth).length !== 16) return false;
    return true;
  } catch { return false; }
}

/** busy: a temporary problem (the push service is overloaded, or did not answer), worth another try. failed: it said no. */
export type PushOutcome = 'sent' | 'gone' | 'busy' | 'failed';
export type PushSender = (target: PushTarget, payload: string) => Promise<PushOutcome>;

async function httpSend(target: PushTarget, payload: string): Promise<PushOutcome> {
  const v = vapid();
  if (!v || !validTarget(target)) return 'failed';
  const res = await fetch(target.endpoint, {
    method: 'POST',
    headers: { Authorization: vapidHeader(target.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(24 * 3600), Urgency: 'normal' },
    body: new Uint8Array(encryptPayload(target, payload)),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  await res.body?.cancel().catch(() => {});
  // 404/410: the browser dropped the subscription (uninstalled, permission withdrawn, expired).
  return res.ok ? 'sent' : res.status === 404 || res.status === 410 ? 'gone' : res.status === 429 || res.status >= 500 ? 'busy' : 'failed';
}

let sender: PushSender = httpSend;
let retries = [1000, 4000];
/** For tests: replace the network call. `null` restores it. */
export const setPushSender = (s: PushSender | null, retryMs: number[] = [1000, 4000]) => { sender = s ?? httpSend; retries = retryMs; };
/** Sends one message and tries again after a temporary problem. Never throws. */
export const sendPush: PushSender = async (t, p) => {
  const attempt = () => sender(t, p).catch((): PushOutcome => 'busy'); // no connection, or no answer in time
  let r = await attempt();
  for (const wait of retries) {
    if (r !== 'busy') break;
    await new Promise((ok) => setTimeout(ok, wait));
    r = await attempt();
  }
  return r;
};
