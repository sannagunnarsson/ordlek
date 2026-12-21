import { Hono } from 'hono';
import { batch, db, id, now, run } from '../db.ts';
import { requireAuth, rateLimit, type AppEnv } from '../auth.ts';
import { bad, conflict, readJson, str } from '../http.ts';
import { isNotificationKind } from '../../shared/notifications.ts';
import { MAX_DEVICES, listNotifications, markRead, pushTo, settingsFor, unreadCount } from '../services/notifications.ts';
import { validTarget, vapid } from '../services/webpush.ts';

// Every query is keyed on the signed-in user's id: a notification or device of someone else cannot be read or changed.
export const notifications = new Hono<AppEnv>();
notifications.use('/notifications', requireAuth);
notifications.use('/notifications/*', requireAuth);
notifications.use('/push/*', requireAuth);

notifications.get('/notifications', async (c) => c.json(await listNotifications(c.get('user'))));
notifications.get('/notifications/unread', async (c) => c.json({ unread: await unreadCount(db(), c.get('user').id) }));

notifications.post('/notifications/read', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  if (b.all === true) await markRead(user.id, 'all');
  else {
    if (!Array.isArray(b.ids) || b.ids.length > 50 || b.ids.some((x) => typeof x !== 'string' || x.length > 64)) throw bad('invalid_field', { field: 'ids' });
    await markRead(user.id, b.ids as string[]);
  }
  return c.json({ unread: await unreadCount(db(), user.id) });
});

notifications.get('/notifications/settings', async (c) => c.json(await settingsFor(c.get('user').id)));

notifications.patch('/notifications/settings', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const changes = Object.entries(b);
  if (!changes.length || changes.some(([k, v]) => !isNotificationKind(k) || typeof v !== 'boolean')) throw bad('invalid_field');
  await batch(db(), changes.map(([k, v]) => ({
    sql: 'INSERT INTO notification_settings (user_id, kind, enabled) VALUES (?, ?, ?) ON CONFLICT(user_id, kind) DO UPDATE SET enabled = excluded.enabled',
    args: [user.id, k, v ? 1 : 0],
  })));
  return c.json(await settingsFor(user.id));
});

/** Registers this browser. Repeating it is harmless: the endpoint is unique. */
notifications.post('/push/subscriptions', async (c) => {
  const user = c.get('user');
  if (!vapid()) throw conflict('push_unavailable');
  await rateLimit(`push:${user.id}`, 30, 3600);
  const b = await readJson(c.req.raw);
  const keys = (b.keys && typeof b.keys === 'object' ? b.keys : {}) as Record<string, unknown>;
  const target = { endpoint: str(b, 'endpoint', { max: 1000 }), p256dh: str(keys, 'p256dh', { max: 120 }), auth: str(keys, 'auth', { max: 60 }) };
  if (!validTarget(target)) throw bad('invalid_subscription');
  await batch(db(), [
    // The same browser signed in to another account: the device follows the account that is signed in now.
    { sql: `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
      args: [id(), user.id, target.endpoint, target.p256dh, target.auth, now()] },
    { sql: `DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT ${MAX_DEVICES})`, args: [user.id, user.id] },
  ]);
  return c.json({ ok: true });
});

notifications.delete('/push/subscriptions', async (c) => {
  const b = await readJson(c.req.raw);
  await run(db(), 'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [c.get('user').id, str(b, 'endpoint', { max: 1000 })]);
  return c.json({ ok: true });
});

/** "Send a test": to the user's own devices only. */
notifications.post('/push/test', async (c) => {
  const user = c.get('user');
  if (!vapid()) throw conflict('push_unavailable');
  await rateLimit(`pushtest:${user.id}`, 5, 600);
  const sv = user.ui_lang === 'sv';
  const sent = await pushTo(db(), user.id, { title: 'Ordlek', body: sv ? 'Notiser fungerar på den här enheten.' : 'Notifications work on this device.', url: '/notifications', tag: 'test' });
  return c.json({ sent });
});
