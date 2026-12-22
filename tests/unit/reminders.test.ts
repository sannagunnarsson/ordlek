// The daily reminder: when it is due (time zones, daylight saving), who gets it, that it is sent once whatever happens,
// and that only the scheduler with the secret can start a run.
import { createECDH, randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { freshApp, signup, type Agent } from './helpers.ts';
import { all, get, run } from '../../server/db.ts';
import { generateVapidKeys, setPushSender, type PushOutcome } from '../../server/services/webpush.ts';
import { reminderDue, sendDueReminders } from '../../server/services/reminders.ts';

let ctx: Awaited<ReturnType<typeof freshApp>>;
let pushed: { endpoint: string; msg: { title: string; body: string; url: string; tag: string } }[];
let outcome: () => PushOutcome | Promise<PushOutcome>;
const keys = generateVapidKeys();
const saved = { ...process.env };
beforeEach(async () => {
  ctx = await freshApp();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey; process.env.CRON_SECRET = 'a-long-enough-test-secret';
  pushed = [];
  outcome = () => 'sent';
  setPushSender(async (t, p) => { pushed.push({ endpoint: t.endpoint, msg: JSON.parse(p) }); return outcome(); }, []);
});
afterAll(() => { setPushSender(null); for (const k of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'CRON_SECRET']) process.env[k] = saved[k] ?? ''; });

const device = (name: string) => { const e = createECDH('prime256v1'); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } }; };
async function learner(name: string, time = '19:00', tz = 'Europe/Stockholm', push = true) {
  const a = await signup(ctx.app, name);
  await run(ctx.client, 'UPDATE users SET timezone = ? WHERE username = ?', [tz, name]);
  await a.put('/api/me/notifications', { enabled: true, reminderTime: time, matchUpdates: true });
  if (push) await a.post('/api/push/subscriptions', device(name));
  return a;
}
const uid = async (name: string) => (await get<{ id: string }>(ctx.client, 'SELECT id FROM users WHERE username = ?', [name]))!.id;
const at = (iso: string) => new Date(iso);
const EVENING = at('2026-12-21T18:05:00Z'); // 19:05 in Stockholm

describe('when a reminder is due', () => {
  it('follows the wall clock of the learner’s time zone', () => {
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-12-21T17:59:00Z'))).toBe(false);
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-12-21T18:00:00Z'))).toBe(true);
    expect(reminderDue('19:00', 'America/New_York', at('2026-12-21T18:00:00Z'))).toBe(false);
    expect(reminderDue('19:00', 'America/New_York', at('2026-12-22T00:00:00Z'))).toBe(true);
    expect(reminderDue('07:30', 'Asia/Kolkata', at('2026-12-21T02:00:00Z'))).toBe(true);
  });
  it('19:00 stays 19:00 when the clocks change', () => {
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-03-28T18:00:00Z'))).toBe(true); // winter time, UTC+1
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-03-29T17:00:00Z'))).toBe(true); // summer time, UTC+2
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-03-29T16:59:00Z'))).toBe(false);
    // 02:30 does not exist on the night the clocks go forward: sent at the next moment that does
    expect(reminderDue('02:30', 'Europe/Stockholm', at('2026-03-29T00:59:00Z'))).toBe(false);
    expect(reminderDue('02:30', 'Europe/Stockholm', at('2026-03-29T01:00:00Z'))).toBe(true);
  });
  it('may be some hours late, but never comes at night or the day after', () => {
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-12-21T20:59:00Z'))).toBe(true);
    expect(reminderDue('19:00', 'Europe/Stockholm', at('2026-12-21T21:00:00Z'))).toBe(false);
    expect(reminderDue('23:30', 'Europe/Stockholm', at('2026-12-21T23:10:00Z'))).toBe(false);
  });
});

describe('sending', () => {
  it('sends a neutral text, once a day, also when runs overlap or are repeated', async () => {
    await learner('anna');
    const runs = await Promise.all([sendDueReminders(EVENING), sendDueReminders(EVENING), sendDueReminders(EVENING)]);
    expect(runs.reduce((n, r) => n + r.sent, 0)).toBe(1);
    await sendDueReminders(at('2026-12-21T18:35:00Z'));
    expect(pushed.map((p) => p.msg)).toEqual([{ title: 'Your daily words are waiting!', body: 'Take a moment to practise today.', url: '/today', tag: 'daily:2026-12-21' }]);
    await sendDueReminders(at('2026-12-22T18:05:00Z'));
    expect(pushed).toHaveLength(2);
  });
  it('once also in the hour that happens twice in autumn', async () => {
    await learner('anna', '02:30');
    await sendDueReminders(at('2026-10-25T00:35:00Z')); // 02:35 summer time
    await sendDueReminders(at('2026-10-25T01:35:00Z')); // 02:35 winter time
    expect(pushed).toHaveLength(1);
  });
  it('in Swedish for someone who uses the app in Swedish', async () => {
    const a = await learner('anna');
    await a.patch('/api/me', { uiLang: 'sv' });
    await sendDueReminders(EVENING);
    expect(pushed[0].msg.title).toBe('Dagens ord väntar på dig!');
  });
  it('not when today’s words are done, the reminder is off, or there is no device', async () => {
    await learner('done');
    await run(ctx.client, "INSERT INTO day_completions (user_id, day, lang, completed_at) VALUES (?, '2026-12-21', 'fr', '2026-12-21T10:00:00Z')", [await uid('done')]);
    const off = await learner('off');
    await off.put('/api/me/notifications', { enabled: false, reminderTime: '19:00', matchUpdates: true });
    await learner('nodevice', '19:00', 'Europe/Stockholm', false);
    expect(await sendDueReminders(EVENING)).toMatchObject({ sent: 0 });
    expect(pushed).toEqual([]);
  });
  it('tries again at the next run after a temporary failure, and not after a refusal', async () => {
    await learner('anna');
    outcome = () => 'busy';
    expect(await sendDueReminders(EVENING)).toMatchObject({ sent: 0, failed: 1 });
    outcome = () => { throw new Error('no network'); };
    expect(await sendDueReminders(EVENING)).toMatchObject({ sent: 0, failed: 1 });
    outcome = () => 'sent';
    expect(await sendDueReminders(EVENING)).toMatchObject({ sent: 1 });
    outcome = () => 'failed';
    await sendDueReminders(at('2026-12-22T18:05:00Z'));
    const n = pushed.length;
    await sendDueReminders(at('2026-12-22T18:20:00Z'));
    expect(pushed).toHaveLength(n);
  });
  it('one person’s failure does not stop the others, and an ended device is forgotten', async () => {
    for (const n of ['anna', 'bertil', 'cilla']) await learner(n);
    let i = 0;
    outcome = () => (i++ === 0 ? 'gone' : 'sent');
    expect(await sendDueReminders(EVENING)).toMatchObject({ due: 3, sent: 2, failed: 1 });
    expect(await all(ctx.client, 'SELECT id FROM push_subscriptions')).toHaveLength(2);
  });
  it('does nothing without push keys', async () => {
    await learner('anna');
    process.env.VAPID_PUBLIC_KEY = '';
    expect(await sendDueReminders(EVENING)).toEqual({ due: 0, sent: 0, done: 0, failed: 0 });
  });
});

describe('who can start a run', () => {
  const call = (auth?: string) => ctx.app.request('http://localhost/api/cron/reminders', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: '{}' });
  it('only the holder of the secret; the answer holds counts and nothing else', async () => {
    await learner('anna');
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong-secret-of-some-length')).status).toBe(401);
    const ok = await call('Bearer a-long-enough-test-secret');
    expect(ok.status).toBe(200);
    expect(Object.keys(await ok.json() as object).sort()).toEqual(['done', 'due', 'failed', 'sent']);
  });
  it('does not exist without a proper secret', async () => {
    for (const s of ['', 'short']) { process.env.CRON_SECRET = s; expect((await call(`Bearer ${s}`)).status).toBe(404); }
  });
  it('the open app can ask for its own reminder only', async () => {
    const a = await learner('anna', '00:00', 'UTC'), b: Agent = await learner('bertil', '00:00', 'UTC');
    const minutes = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    for (const x of [a, b]) await x.put('/api/me/notifications', { enabled: true, reminderTime: time, matchUpdates: true });
    expect((await a.post('/api/push/reminder')).data).toEqual({ sent: true });
    expect((await a.post('/api/push/reminder')).data).toEqual({ sent: false });
    expect(pushed.map((p) => p.endpoint)).toEqual([device('anna').endpoint]);
    expect((await ctx.app.request('http://localhost/api/push/reminder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
  });
});
