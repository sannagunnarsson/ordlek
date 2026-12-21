import { describe, expect, it } from 'vitest';
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';
import { encryptPayload, generateVapidKeys, validTarget, vapid, vapidHeader } from '../../server/services/webpush.ts';

const raw = (s: string) => Buffer.from(s, 'base64url');

describe('Web Push', () => {
  it('encrypts exactly like the example in RFC 8291 (section 5)', () => {
    const body = encryptPayload(
      { endpoint: 'https://push.example.net/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      'When I grow up, I want to be a watermelon',
      { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    expect(body.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('a browser can decrypt it with its own keys (accents and emoji included)', () => {
    const e = createECDH('prime256v1'); e.generateKeys();
    const auth = randomBytes(16);
    const text = JSON.stringify({ title: 'Ny utmaning', body: 'Åsa → 你好 🎉' });
    const m = encryptPayload({ endpoint: 'https://fcm.googleapis.com/x', p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') }, text);
    const salt = m.subarray(0, 16), sender = m.subarray(21, 21 + m[20]), data = m.subarray(21 + m[20]);
    const h = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();
    const ikm = h(h(auth, e.computeSecret(sender)), Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), sender, Buffer.from([1])]));
    const prk = h(salt, ikm);
    const d = createDecipheriv('aes-128-gcm', h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
    d.setAuthTag(data.subarray(-16));
    const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
    expect(plain.at(-1)).toBe(2);
    expect(plain.subarray(0, -1).toString()).toBe(text);
  });

  it('signs a VAPID token the push service can verify', () => {
    const k = generateVapidKeys();
    const v = vapid({ VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey, VAPID_SUBJECT: 'https://example.test' })!;
    const header = vapidHeader('https://web.push.apple.com/abc', v);
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    const [head, claims, sig] = token.split('.');
    const c = JSON.parse(raw(claims).toString());
    expect(c.aud).toBe('https://web.push.apple.com');
    expect(c.sub).toBe('https://example.test');
    expect(c.exp - Date.now() / 1000).toBeLessThan(24 * 3600);
    const pub = raw(key);
    const pk = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: pk, dsaEncoding: 'ieee-p1363' }, raw(sig))).toBe(true);
    expect(header).not.toContain(k.privateKey);
  });

  it('push is off without keys, and with keys that do not belong together', () => {
    const a = generateVapidKeys(), b = generateVapidKeys();
    expect(vapid({})).toBeNull();
    expect(vapid({ VAPID_PUBLIC_KEY: a.publicKey })).toBeNull();
    expect(vapid({ VAPID_PUBLIC_KEY: a.publicKey, VAPID_PRIVATE_KEY: b.privateKey })).toBeNull();
  });

  it('only accepts the browsers’ own push services', () => {
    const e = createECDH('prime256v1'); e.generateKeys();
    const t = (endpoint: string) => validTarget({ endpoint, p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') });
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://db5p.notify.windows.com/w/?token=x']) expect(t(ok), ok).toBe(true);
    for (const no of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com.test/', 'https://xpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x', 'nonsense']) expect(t(no), no).toBe(false);
    expect(validTarget({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'short', auth: 'x' })).toBe(false);
  });
});
