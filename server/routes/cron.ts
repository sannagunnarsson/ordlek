// Entry point for an outside scheduler. It holds one shared secret (CRON_SECRET) and gets nothing back but counts.
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { rateLimit, type AppEnv } from '../auth.ts';
import { HttpError } from '../http.ts';
import { sendDueReminders } from '../services/reminders.ts';

export const cron = new Hono<AppEnv>();
const digest = (s: string) => createHash('sha256').update(s).digest();

cron.post('/cron/reminders', async (c) => {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  // Without a proper secret the address does not exist.
  if (secret.length < 16) throw new HttpError(404, 'not_found');
  const given = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
  if (!timingSafeEqual(digest(given), digest(secret))) throw new HttpError(401, 'unauthorized');
  await rateLimit('cron:reminders', 30, 3600);
  return c.json(await sendDueReminders());
});
