import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { db, get, run, now } from './db.ts';
import { HttpError } from './http.ts';

const COOKIE = 'ordlek_session';
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, , saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = await scryptAsync(password, Buffer.from(saltB64, 'base64'));
  const expected = Buffer.from(keyB64, 'base64');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createSession(c: Context, userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await run(db(), 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', [sha256(token), userId, expires.toISOString(), now()]);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires,
  });
}

export async function destroySession(c: Context) {
  const token = getCookie(c, COOKIE);
  if (token) await run(db(), 'DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  deleteCookie(c, COOKIE, { path: '/' });
}

export interface AuthUser {
  id: string;
  username: string;
  display_name: string;
  timezone: string;
  translation_lang: 'en' | 'sv';
  ui_lang: 'en' | 'sv';
  active_lang: string | null;
  primary_group_id: string | null;
}

export type AppEnv = { Variables: { user: AuthUser } };

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  // Several routers mounted on /api each register this middleware, and a router's use('*') applies to every /api
  // request; the session is looked up once per request, not once per router (that was up to 4 round trips).
  if (c.get('user')) return next();
  const token = getCookie(c, COOKIE);
  if (!token) throw new HttpError(401, 'not_authenticated');
  const user = await get<AuthUser>(
    db(),
    `SELECT u.id, u.username, u.display_name, u.timezone, u.translation_lang, u.ui_lang, u.active_lang, u.primary_group_id
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    [sha256(token), now()],
  );
  if (!user) {
    deleteCookie(c, COOKIE, { path: '/' });
    throw new HttpError(401, 'not_authenticated');
  }
  c.set('user', user);
  await next();
};

/** Fixed-window rate limit stored in the DB (works across serverless instances). */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = nowSec - (nowSec % windowSec);
  // One round trip (upsert + RETURNING) instead of write-then-read: halves remote requests on Turso.
  const row = await get<{ count: number }>(
    db(),
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
                                    window_start = excluded.window_start
     RETURNING count`,
    [key, windowStart],
  );
  if ((row?.count ?? 0) > limit) throw new HttpError(429, 'rate_limited');
  void pruneExpired(nowSec);
}

let lastPrune = 0;
/** Drop rate-limit windows older than two days and expired sessions, at most once an hour, piggybacking on traffic
 * (no timer, so an idle server can still spin down). Failures are ignored: this is housekeeping only. */
async function pruneExpired(nowSec: number) {
  if (nowSec - lastPrune < 3600) return;
  lastPrune = nowSec;
  try {
    await run(db(), 'DELETE FROM rate_limits WHERE window_start < ?', [nowSec - 2 * 86_400]);
    await run(db(), 'DELETE FROM sessions WHERE expires_at < ?', [now()]);
  } catch { /* next hour */ }
}

/**
 * Client address for rate limiting. X-Forwarded-For is client-controlled, so it is only used when TRUST_PROXY=1
 * (app behind a reverse proxy that appends the real address); then the right-most entry is the proxy's view.
 */
export function clientIp(c: { req: { header(name: string): string | undefined }; env: unknown }): string {
  if (process.env.TRUST_PROXY === '1') {
    // A platform edge that overwrites a dedicated header (CLIENT_IP_HEADER, e.g. cf-connecting-ip) is the most reliable
    // source: clients cannot pre-fill it the way they can pre-fill X-Forwarded-For.
    const name = process.env.CLIENT_IP_HEADER?.trim();
    const direct = name ? c.req.header(name)?.split(',')[0].trim() : undefined;
    if (direct) return direct;
    const parts = (c.req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}

let dummyHash: Promise<string> | undefined;
/** Burn the same scrypt time for unknown users so response timing doesn't reveal which usernames exist. */
export async function verifyAgainstDummy(password: string) {
  dummyHash ??= hashPassword('ordlek-dummy-password');
  await verifyPassword(password, await dummyHash);
  return false;
}
