import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
import { freshApp, signup, type Agent } from './helpers.ts';
import { all, get, isDestructiveSql, run } from '../../server/db.ts';
import { setProvider } from '../../server/ai/index.ts';
import { generateVapidKeys, setPushSender, type PushOutcome } from '../../server/services/webpush.ts';
import { notify, settleNotifications } from '../../server/services/notifications.ts';
import { readFileSync } from 'node:fs';

let ctx: Awaited<ReturnType<typeof freshApp>>;
let pushed: { endpoint: string; msg: { title: string; body: string; url: string; id?: string; tag: string } }[];
let outcome: (endpoint: string) => PushOutcome | Promise<PushOutcome>;
const saved = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY };
const keys = generateVapidKeys();
const useKeys = (on: boolean) => { process.env.VAPID_PUBLIC_KEY = on ? keys.publicKey : ''; process.env.VAPID_PRIVATE_KEY = on ? keys.privateKey : ''; };

beforeAll(() => setProvider(null));
beforeEach(async () => {
  await settleNotifications();
  ctx = await freshApp();
  useKeys(true);
  pushed = [];
  outcome = () => 'sent';
  setPushSender(async (t, payload) => { pushed.push({ endpoint: t.endpoint, msg: JSON.parse(payload) }); return outcome(t.endpoint); }, []);
});
afterAll(async () => {
  await settleNotifications();
  setPushSender(null);
  process.env.VAPID_PUBLIC_KEY = saved.pub ?? ''; process.env.VAPID_PRIVATE_KEY = saved.priv ?? '';
});

const device = (name: string) => {
  const e = createECDH('prime256v1'); e.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
};
async function write(a: Agent, text = 'Le chat mange.', meaning = 'The cat eats.') {
  const t = (await a.get('/api/today')).data;
  for (const w of t.words) await a.post(`/api/today/words/${w.slot}/answer`, { answer: 'zzz' });
  const r = await a.post('/api/sentences', { vocabId: t.words[0].word.id, text, intendedTranslation: meaning });
  expect(r.status).toBe(200);
}
const list = async (a: Agent) => { await settleNotifications(); return (await a.get('/api/notifications')).data as { unread: number; pending: { matchId: string; url: string; author: string }[]; items: { id: string; kind: string; title: string; body: string; url: string; read: boolean }[] }; };
const kinds = async (a: Agent) => (await list(a)).items.map((i) => i.kind);

/** Two members of one group, matched with each other today; nothing written yet. */
async function pair() {
  const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
  const g = (await a.post('/api/groups', { name: 'Vännerna', wordMode: 'individual', allowMixedLevels: true, allowMixedLanguages: true })).data;
  const code = (await a.get(`/api/groups/${g.id}`)).data.inviteCode;
  await b.post('/api/groups/join', { code });
  await a.get(`/api/groups/${g.id}/day`);
  await settleNotifications();
  pushed = [];
  return { a, b, gid: g.id as string };
}
const matchFor = async (who: Agent, gid: string) => (await who.get(`/api/groups/${gid}/day`)).data.exchanges.find((e: any) => e.role === 'translator').matchId as string;

describe('which events notify whom', () => {
  it('a duel: challenge → answer to review → result, each to the other person only', async () => {
    const { a, b, gid } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    await a.post('/api/push/subscriptions', device('a1'));

    await write(a);
    expect(await kinds(b)).toEqual(['challenge']);
    expect(await kinds(a)).toEqual([]); // nobody is told about their own sentence
    const ch = (await list(b)).items[0];
    expect(ch.url).toMatch(new RegExp(`^/groups/${gid}\\?tab=duel&day=\\d{4}-\\d\\d-\\d\\d$`));
    expect(ch.body).toContain('anna');
    expect(ch.body).toContain('Vännerna');
    expect(JSON.stringify(pushed)).not.toContain('Le chat mange'); // the sentence itself is not in the push
    expect(pushed.map((p) => p.endpoint)).toEqual([device('b1').endpoint]);

    const mid = await matchFor(b, gid);
    expect((await list(b)).pending.map((p) => p.matchId)).toEqual([mid]);
    await b.post(`/api/matches/${mid}/translation`, { text: 'The cat is hungry.' });
    const afterAnswer = await list(b);
    expect(afterAnswer.pending).toEqual([]);
    expect(afterAnswer.unread).toBe(0); // the challenge is dealt with
    expect(await kinds(a)).toEqual(['response']);
    expect((await list(a)).items[0].body).toMatch(/Review/);

    const view = (await a.get(`/api/groups/${gid}/day`)).data.exchanges.find((e: any) => e.role === 'author');
    await a.post(`/api/translations/${view.translation.id}/review`, { verdict: 'incorrect' });
    expect(await kinds(b)).toEqual(expect.arrayContaining(['result', 'challenge']));
    expect(await kinds(a)).toEqual(['response']); // the reviewer knows the verdict
    expect((await list(b)).items.find((i) => i.kind === 'result')!.title).toBe('The duel is decided');
  });

  it('a decided answer is one notification (the result), not two', async () => {
    const { a, b, gid } = await pair();
    await write(a);
    await b.post(`/api/matches/${await matchFor(b, gid)}/translation`, { text: 'the cat eats' });
    expect(await kinds(a)).toEqual(['result']);
  });

  it('a sentence written before the match exists becomes a challenge when the match is made', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    await write(a);
    const g = (await a.post('/api/groups', { name: 'Vännerna', wordMode: 'individual', allowMixedLevels: true, allowMixedLanguages: true })).data;
    await b.post('/api/push/subscriptions', device('b1'));
    await b.post('/api/groups/join', { code: (await a.get(`/api/groups/${g.id}`)).data.inviteCode });
    await a.get(`/api/groups/${g.id}/day`); // anna's visit makes the match
    await Promise.all([a.get(`/api/groups/${g.id}/day`), b.get(`/api/groups/${g.id}/day`), a.get('/api/matches/today')]);
    expect(await kinds(b)).toEqual(['challenge']);
    expect(pushed).toHaveLength(1);
  });

  it('an invitation notifies once while it is open, and is read when answered', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    const g = (await a.post('/api/groups', { name: 'Vännerna', wordMode: 'individual', allowMixedLevels: true, allowMixedLanguages: true })).data;
    await b.post('/api/push/subscriptions', device('b1'));
    await a.post(`/api/groups/${g.id}/invite`, { username: 'bertil' });
    await a.post(`/api/groups/${g.id}/invite`, { username: 'bertil' });
    const l = await list(b);
    expect(l.items.map((i) => [i.kind, i.url])).toEqual([['invite', '/groups']]);
    expect(pushed).toHaveLength(1);
    const inv = (await b.get('/api/groups')).data.invites[0];
    await b.post(`/api/invites/${inv.id}`, { accept: true });
    expect((await list(b)).unread).toBe(0);
  });
});

describe('duplicates and failures', () => {
  it('the same event twice is one row and one push, also in parallel', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    const ids = Object.fromEntries((await all<{ id: string; username: string }>(ctx.client, 'SELECT id, username FROM users')).map((r) => [r.username, r.id]));
    for (let i = 0; i < 5; i++) notify([{ userId: ids.bertil, kinds: ['challenge'], dedupeKey: 'challenge:x', actorId: ids.anna, data: {} }]);
    expect(await kinds(b)).toEqual(['challenge']);
    expect(pushed).toHaveLength(1);
    notify([{ userId: ids.anna, kinds: ['challenge'], dedupeKey: 'own', actorId: ids.anna, data: {} }]);
    expect(await kinds(a)).toEqual([]);
  });

  it('a broken notification system never stops a sentence or an answer from being saved', async () => {
    const { a, b, gid } = await pair();
    await run(ctx.client, 'ALTER TABLE notifications RENAME TO notifications_gone');
    await write(a);
    const r = await b.post(`/api/matches/${await matchFor(b, gid)}/translation`, { text: 'The cat eats.' });
    expect(r.status).toBe(200);
    await settleNotifications();
    expect(await get(ctx.client, 'SELECT COUNT(*) AS n FROM translations')).toMatchObject({ n: 1 });
    await run(ctx.client, 'ALTER TABLE notifications_gone RENAME TO notifications');
  });

  it('a slow or failing push service does not delay the request, and the list still has the row', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    let release!: () => void;
    outcome = async () => { await new Promise<void>((r) => { release = r; }); throw new Error('push service down'); };
    await write(a); // returns although the push hangs
    await expect.poll(() => pushed.length).toBe(1);
    release();
    expect(await kinds(b)).toEqual(['challenge']);
    expect(await get(ctx.client, 'SELECT COUNT(*) AS n FROM push_subscriptions')).toMatchObject({ n: 1 }); // a temporary failure keeps the device
  });
});

describe('devices', () => {
  it('reaches every device and forgets the expired one', async () => {
    const { a, b } = await pair();
    for (const d of ['phone', 'laptop', 'old']) expect((await b.post('/api/push/subscriptions', device(d))).status).toBe(200);
    outcome = (e) => (e.endsWith('/old') ? 'gone' : 'sent');
    await write(a);
    await settleNotifications();
    expect(pushed).toHaveLength(3);
    expect((await all<{ endpoint: string }>(ctx.client, 'SELECT endpoint FROM push_subscriptions')).map((r) => r.endpoint.split('/').at(-1)).sort()).toEqual(['laptop', 'phone']);
  });

  it('is registered once per browser and follows the account signed in on it', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    const d = device('shared');
    await a.post('/api/push/subscriptions', d);
    await a.post('/api/push/subscriptions', d);
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(1);
    await b.post('/api/push/subscriptions', d);
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(0);
    expect((await b.get('/api/notifications/settings')).data.devices).toBe(1);
  });

  it('only its owner can remove it, and at most ten are kept', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    const d = device('a1');
    await a.post('/api/push/subscriptions', d);
    await b.del('/api/push/subscriptions', { endpoint: d.endpoint });
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(1);
    await a.del('/api/push/subscriptions', { endpoint: d.endpoint });
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(0);
    for (let i = 0; i < 12; i++) await a.post('/api/push/subscriptions', device(`n${i}`));
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(10);
  });

  it('refuses other addresses, and refuses to register when push is not configured', async () => {
    const a = await signup(ctx.app, 'anna');
    expect((await a.post('/api/push/subscriptions', { ...device('x'), endpoint: 'https://internal.example/x' })).status).toBe(400);
    useKeys(false);
    expect((await a.post('/api/push/subscriptions', device('x'))).data.error).toBe('push_unavailable');
    expect((await a.get('/api/notifications/settings')).data.publicKey).toBeNull();
  });

  it('a temporary problem is tried again; the device is kept', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    let n = 0;
    setPushSender(async () => (++n < 3 ? 'busy' : 'sent'), [1, 1]);
    await write(a);
    await settleNotifications();
    expect(n).toBe(3);
    expect(await get(ctx.client, 'SELECT COUNT(*) AS n FROM push_subscriptions')).toMatchObject({ n: 1 });
  });

  it('opening the app as someone else takes the device from the account before', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    const d = device('shared');
    await a.post('/api/push/subscriptions', d);
    expect((await a.post('/api/push/status', { endpoint: d.endpoint })).data).toEqual({ registered: true });
    expect((await b.post('/api/push/status', { endpoint: d.endpoint })).data).toEqual({ registered: false });
    expect((await a.get('/api/notifications/settings')).data.devices).toBe(0);
    expect((await b.get('/api/notifications/settings')).data.devices).toBe(0);
  });

  it('a push text names no group and quotes nothing', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    await write(a);
    await settleNotifications();
    expect(pushed[0].msg).toMatchObject({ title: 'anna has challenged you!', body: 'Can you translate today’s sentence?' });
    expect(JSON.stringify(pushed[0].msg)).not.toMatch(/Vännerna|chat mange|cat eats/);
    expect((await list(b)).items[0].body).toContain('Vännerna'); // the app itself says more
  });

  it('the test push goes to the device that asked, and says what the push service answered', async () => {
    const a = await signup(ctx.app, 'anna'), b = await signup(ctx.app, 'bertil');
    for (const n of ['a1', 'a2']) await a.post('/api/push/subscriptions', device(n));
    await b.post('/api/push/subscriptions', device('b1'));
    const test = async (n: string) => (await a.post('/api/push/test', { endpoint: device(n).endpoint }));
    expect((await test('a1')).data).toEqual({ result: 'accepted' });
    expect(pushed.map((p) => p.endpoint)).toEqual([device('a1').endpoint]);
    expect((await test('b1')).data).toEqual({ result: 'not_registered' }); // someone else's
    outcome = () => 'busy';
    expect((await test('a1')).data).toEqual({ result: 'busy' });
    outcome = () => 'failed';
    expect((await test('a1')).data).toEqual({ result: 'rejected' });
    outcome = () => 'gone';
    expect((await test('a1')).data).toEqual({ result: 'expired' });
    expect((await test('a1')).status).toBe(429); // five in ten minutes
  });
});

describe('preferences', () => {
  it('a kind that is off creates neither a row nor a push; pending challenges are still listed', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    expect((await b.patch('/api/notifications/settings', { challenge: false })).data.kinds).toEqual({ challenge: false, response: true, result: true, invite: true });
    await write(a);
    const l = await list(b);
    expect(l.items).toEqual([]);
    expect(l.pending).toHaveLength(1);
    expect(pushed).toEqual([]);
  });

  it('with results off, a decided answer still arrives as an answer', async () => {
    const { a, b, gid } = await pair();
    await a.patch('/api/notifications/settings', { result: false });
    await write(a);
    await b.post(`/api/matches/${await matchFor(b, gid)}/translation`, { text: 'the cat eats' });
    expect(await kinds(a)).toEqual(['response']);
  });

  it('the notification centre works without push', async () => {
    const { a, b } = await pair();
    useKeys(false);
    await write(a);
    expect(await kinds(b)).toEqual(['challenge']);
    expect(pushed).toEqual([]);
  });

  it('rejects unknown kinds, including the planned reminders', async () => {
    const a = await signup(ctx.app, 'anna');
    expect((await a.patch('/api/notifications/settings', { streak_reminder: true })).status).toBe(400);
    expect((await a.patch('/api/notifications/settings', { challenge: 'yes' })).status).toBe(400);
  });
});

describe('ownership and reading', () => {
  it('a user can neither see nor mark someone else’s notifications', async () => {
    const { a, b } = await pair();
    await write(a);
    const mine = (await list(b)).items[0];
    expect((await a.post('/api/notifications/read', { ids: [mine.id] })).status).toBe(200);
    await a.post('/api/notifications/read', { all: true });
    expect((await list(b)).unread).toBe(1);
    expect(JSON.stringify(await list(a))).not.toContain(mine.id);
    expect((await b.post('/api/notifications/read', { ids: [mine.id] })).data.unread).toBe(0);
  });

  it('marks all as read, and needs a signed-in user', async () => {
    const { a, b, gid } = await pair();
    await write(a);
    await a.post(`/api/groups/${gid}/invite`, { username: 'bertil' }); // already a member: no notification
    expect((await list(b)).unread).toBe(1);
    expect((await b.post('/api/notifications/read', { all: true })).data.unread).toBe(0);
    for (const p of ['/api/notifications', '/api/notifications/unread', '/api/notifications/settings'])
      expect((await ctx.app.request(`http://localhost${p}`)).status).toBe(401);
  });

  it('deleting an account removes its notifications, devices and settings', async () => {
    const { a, b } = await pair();
    await b.post('/api/push/subscriptions', device('b1'));
    await b.patch('/api/notifications/settings', { invite: false });
    await write(a);
    await settleNotifications();
    expect((await b.del('/api/me', { password: 'correct horse battery' })).status).toBe(200);
    for (const t of ['notifications', 'push_subscriptions', 'notification_settings'])
      expect(await get(ctx.client, `SELECT COUNT(*) AS n FROM ${t}`)).toMatchObject({ n: 0 });
  });
});

it('the migration only adds: no drop, delete or change of existing tables', () => {
  const sql = readFileSync('server/migrations/010_notifications.sql', 'utf8').replace(/--[^\n]*/g, '');
  expect(isDestructiveSql(sql)).toBe(false);
  for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) expect(s).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS/);
});

it('the unread counter and the list use their indexes', async () => {
  const plan = async (sql: string) => (await all<{ detail: string }>(ctx.client, `EXPLAIN QUERY PLAN ${sql}`, ['u'])).map((r) => r.detail).join(' ');
  expect(await plan('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL')).toMatch(/INDEX notifications_unread/);
  expect(await plan('SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 50')).toMatch(/INDEX notifications_recent/);
});
