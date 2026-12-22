import { Hono } from 'hono';
import { all, get, run, id, now, db, tx, deleteRows } from '../db.ts';
import { hashPassword, verifyPassword, verifyAgainstDummy, clientIp, createSession, destroySession, requireAuth, rateLimit, type AppEnv } from '../auth.ts';
import { bad, conflict, readJson, str, oneOf, bool, HttpError } from '../http.ts';
import { isValidTimeZone, dayInTz } from '../../shared/dates.ts';
import { LANG_CODES, LANGUAGES, isLang, isLevel, type LangCode } from '../../shared/languages.ts';
import { seededRng, shuffle } from '../../shared/rng.ts';
import { evaluateAnswer } from '../services/accept.ts';
import { json } from '../db.ts';
import { awardXp } from '../services/progress.ts';

export const AVATARS = ['sun', 'moon', 'cloud', 'leaf', 'fish', 'bird', 'cat', 'mushroom', 'star', 'snail'] as const;
export const AVATAR_COLORS = ['lime', 'lavender', 'sky', 'coral', 'butter', 'mint'] as const;

const USERNAME = /^[a-zA-Z0-9_]{3,24}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export const account = new Hono<AppEnv>();

account.post('/auth/register', async (c) => {
  await rateLimit(`register:${clientIp(c)}`, 10, 3600);
  const b = await readJson(c.req.raw);
  const username = str(b, 'username', { min: 3, max: 24 });
  if (!USERNAME.test(username)) throw bad('invalid_username');
  const email = str(b, 'email', { max: 254 }).toLowerCase();
  if (!EMAIL.test(email)) throw bad('invalid_email');
  const password = str(b, 'password', { min: 8, max: 200, trim: false });
  const timezone = str(b, 'timezone', { max: 64, optional: true }) || 'UTC';
  const uiLang = oneOf(b, 'uiLang', ['en', 'sv'] as const, true) ?? 'en';
  const q = db();
  const taken = await get<{ username: string }>(q, 'SELECT username FROM users WHERE username = ? OR email = ?', [username, email]);
  // Don't reveal whether an email exists; usernames are public anyway.
  if (taken) throw conflict(taken.username.toLowerCase() === username.toLowerCase() ? 'username_taken' : 'registration_failed');
  const uid = id();
  await run(q, `INSERT INTO users (id, username, email, password_hash, display_name, ui_lang, translation_lang, timezone, avatar, avatar_color, created_at, last_active_day)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [uid, username, email, await hashPassword(password), username, uiLang, uiLang, isValidTimeZone(timezone) ? timezone : 'UTC',
      AVATARS[Math.floor(Math.random() * AVATARS.length)], AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)], now(), dayInTz(timezone)]);
  await run(q, 'INSERT INTO notification_prefs (user_id) VALUES (?)', [uid]);
  await createSession(c, uid);
  return c.json({ ok: true });
});

account.post('/auth/login', async (c) => {
  const b = await readJson(c.req.raw);
  const login = str(b, 'login', { max: 254 });
  const password = str(b, 'password', { max: 200, trim: false });
  // Per address+account (tight) and per account (loose): a stranger can't lock someone out with a few tries,
  // and distributed guessing against one account is still capped.
  await rateLimit(`login:${clientIp(c)}:${login.toLowerCase()}`, 8, 900);
  await rateLimit(`login-acct:${login.toLowerCase()}`, 40, 3600);
  const u = await get<{ id: string; password_hash: string }>(db(), 'SELECT id, password_hash FROM users WHERE username = ? OR email = ?', [login, login.toLowerCase()]);
  const ok = u ? await verifyPassword(password, u.password_hash) : await verifyAgainstDummy(password);
  if (!u || !ok) throw new HttpError(401, 'invalid_credentials');
  await createSession(c, u.id);
  return c.json({ ok: true });
});

account.post('/auth/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

account.use('/me', requireAuth);
account.use('/me/*', requireAuth);
account.use('/placement/*', requireAuth);

export async function meOut(userId: string) {
  const q = db();
  // Independent reads in parallel: one round trip on a remote database instead of three.
  const [u, languages, prefs] = await Promise.all([
    get<Record<string, unknown>>(q, `SELECT id, username, email, display_name, avatar, avatar_color, ui_lang, translation_lang, timezone, active_lang,
                                       profile_visibility, onboarded, primary_group_id FROM users WHERE id = ?`, [userId]),
    all<{ lang: string; level: string; level_set_by: string }>(q, 'SELECT lang, level, level_set_by FROM user_languages WHERE user_id = ? ORDER BY started_at', [userId]),
    get<{ enabled: number; reminder_time: string; match_updates: number }>(q, 'SELECT enabled, reminder_time, match_updates FROM notification_prefs WHERE user_id = ?', [userId]),
  ]);
  return {
    id: u!.id, username: u!.username, email: u!.email, displayName: u!.display_name, avatar: u!.avatar, avatarColor: u!.avatar_color,
    uiLang: u!.ui_lang, translationLang: u!.translation_lang, timezone: u!.timezone, activeLang: u!.active_lang ?? languages[0]?.lang ?? null,
    profileVisibility: u!.profile_visibility, onboarded: Boolean(u!.onboarded), primaryGroupId: u!.primary_group_id,
    languages: languages.map((l) => ({ lang: l.lang, level: l.level, setBy: l.level_set_by })),
    notifications: { enabled: Boolean(prefs?.enabled), reminderTime: prefs?.reminder_time ?? '19:00', matchUpdates: Boolean(prefs?.match_updates ?? 1) },
  };
}

account.get('/me', async (c) => {
  const user = c.get('user');
  // Only write when the day changed: an unchanged UPDATE still counts as a row write on Turso.
  const today = dayInTz(user.timezone);
  // The activity mark does not change what /me returns, so it runs alongside the reads.
  const [, me] = await Promise.all([
    run(db(), 'UPDATE users SET last_active_day = ? WHERE id = ? AND last_active_day IS NOT ?', [today, user.id, today]),
    meOut(user.id),
  ]);
  return c.json(me);
});

account.patch('/me', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  const set = (col: string, v: string | number | null) => (sets.push(`${col} = ?`), args.push(v));
  if (b.displayName !== undefined) set('display_name', str(b, 'displayName', { max: 40 }));
  if (b.avatar !== undefined) set('avatar', oneOf(b, 'avatar', AVATARS)!);
  if (b.avatarColor !== undefined) set('avatar_color', oneOf(b, 'avatarColor', AVATAR_COLORS)!);
  if (b.uiLang !== undefined) set('ui_lang', oneOf(b, 'uiLang', ['en', 'sv'] as const)!);
  if (b.translationLang !== undefined) set('translation_lang', oneOf(b, 'translationLang', ['en', 'sv'] as const)!);
  if (b.profileVisibility !== undefined) set('profile_visibility', oneOf(b, 'profileVisibility', ['public', 'groups', 'private'] as const)!);
  if (b.timezone !== undefined) {
    const tz = str(b, 'timezone', { max: 64 });
    if (!isValidTimeZone(tz)) throw bad('invalid_timezone');
    set('timezone', tz);
  }
  if (b.activeLang !== undefined) {
    const l = oneOf(b, 'activeLang', LANG_CODES)!;
    if (!(await get(db(), 'SELECT 1 FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, l]))) throw bad('language_not_set');
    set('active_lang', l);
  }
  if (b.primaryGroupId !== undefined) {
    const gid = b.primaryGroupId === null ? null : str(b, 'primaryGroupId', { max: 64 });
    if (gid && !(await get(db(), 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', [gid, user.id]))) throw bad('not_a_member');
    set('primary_group_id', gid);
  }
  if (bool(b, 'onboarded') !== undefined) set('onboarded', b.onboarded ? 1 : 0);
  if (sets.length) await run(db(), `UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...args, user.id]);
  return c.json(await meOut(user.id));
});

account.put('/me/languages/:lang', async (c) => {
  const user = c.get('user');
  const lang = c.req.param('lang');
  if (!isLang(lang)) throw bad('invalid_language');
  const b = await readJson(c.req.raw);
  const level = str(b, 'level', { max: 8 });
  if (!isLevel(lang, level)) throw bad('invalid_level');
  const setBy = oneOf(b, 'setBy', ['manual', 'placement'] as const, true) ?? 'manual';
  await run(db(), `INSERT INTO user_languages (user_id, lang, level, level_set_by, started_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, lang) DO UPDATE SET level = excluded.level, level_set_by = excluded.level_set_by`, [user.id, lang, level, setBy, now()]);
  await run(db(), 'UPDATE users SET active_lang = COALESCE(active_lang, ?) WHERE id = ?', [lang, user.id]);
  return c.json(await meOut(user.id));
});

account.delete('/me/languages/:lang', async (c) => {
  const user = c.get('user');
  const lang = c.req.param('lang');
  const q = db();
  await run(q, 'DELETE FROM user_languages WHERE user_id = ? AND lang = ?', [user.id, lang]);
  const next = await get<{ lang: string }>(q, 'SELECT lang FROM user_languages WHERE user_id = ? LIMIT 1', [user.id]);
  await run(q, 'UPDATE users SET active_lang = ? WHERE id = ? AND (active_lang = ? OR active_lang IS NULL)', [next?.lang ?? null, user.id, lang]);
  return c.json(await meOut(user.id));
});

account.put('/me/notifications', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const enabled = bool(b, 'enabled') ?? false;
  const time = str(b, 'reminderTime', { max: 5 });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('invalid_time');
  const matchUpdates = bool(b, 'matchUpdates') ?? true;
  await run(db(), `INSERT INTO notification_prefs (user_id, enabled, reminder_time, match_updates) VALUES (?, ?, ?, ?)
                   ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, reminder_time = excluded.reminder_time, match_updates = excluded.match_updates`,
    [user.id, enabled ? 1 : 0, time, matchUpdates ? 1 : 0]);
  return c.json(await meOut(user.id));
});

/** Permanent account deletion (requires password). Group content authored by the user is removed via cascades. */
account.delete('/me', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const password = str(b, 'password', { max: 200, trim: false });
  const q = db();
  const u = await get<{ password_hash: string }>(q, 'SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new HttpError(401, 'invalid_credentials');
  await tx(q, async (t) => {
    // hand over ownership of groups that would otherwise be orphaned
    for (const g of await all<{ group_id: string }>(t, "SELECT group_id FROM group_members WHERE user_id = ? AND role = 'owner'", [user.id])) {
      const heir = await get<{ user_id: string }>(t, 'SELECT user_id FROM group_members WHERE group_id = ? AND user_id <> ? ORDER BY role = \'admin\' DESC, joined_at LIMIT 1', [g.group_id, user.id]);
      if (heir) await run(t, "UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?", [g.group_id, heir.user_id]);
      else await deleteRows(t, 'groups', 'id = ?', [g.group_id]);
    }
    await run(t, 'DELETE FROM ai_usage WHERE user_id = ?', [user.id]);
    await deleteRows(t, 'users', 'id = ?', [user.id]);
  });
  await destroySession(c);
  return c.json({ ok: true });
});

// --- Placement test: deterministic, dictionary-graded, no AI ------------------
const PER_LEVEL = 4;

account.get('/placement/:lang', async (c) => {
  const lang = c.req.param('lang');
  if (!isLang(lang)) throw bad('invalid_language');
  const user = c.get('user');
  const items = [];
  for (const level of LANGUAGES[lang].levels) {
    const rows = await all<{ id: string; lemma: string; reading: string | null; pos: string }>(
      db(), 'SELECT id, lemma, reading, pos FROM vocabulary WHERE lang = ? AND level = ? ORDER BY freq_rank IS NULL, freq_rank LIMIT 60', [lang, level]);
    for (const r of shuffle(rows, seededRng(`placement:${user.id}:${lang}:${level}`)).slice(0, PER_LEVEL)) items.push({ ...r, level });
  }
  return c.json({ lang, items });
});

account.post('/placement/:lang', async (c) => {
  const lang = c.req.param('lang') as LangCode;
  if (!isLang(lang)) throw bad('invalid_language');
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const answers = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;
  const ids = Object.keys(answers).slice(0, 60);
  if (!ids.length) throw bad('no_answers');
  const rows = await all<{ id: string; lemma: string; reading: string | null; level: string; translations: string; pos: string; senses: string | null }>(db(), `SELECT id, lemma, reading, level, translations, pos, senses FROM vocabulary WHERE lang = ? AND id IN (${ids.map(() => '?').join(',')})`, [lang, ...ids]);
  const perLevel = new Map<string, { right: number; total: number }>();
  for (const r of rows) {
    const t = json<Record<string, string[]>>(r.translations, {});
    const ans = typeof answers[r.id] === 'string' ? (answers[r.id] as string).slice(0, 100) : '';
    const ok = (await evaluateAnswer(ans, r.id, { lang, lemma: r.lemma, reading: r.reading, pos: r.pos, glosses: t, senses: json(r.senses, null) }, user.translation_lang)).correct;
    const s = perLevel.get(r.level) ?? { right: 0, total: 0 };
    perLevel.set(r.level, { right: s.right + (ok ? 1 : 0), total: s.total + 1 });
  }
  // Recommend the first level where the learner knows less than 60% (they still have most of it to learn).
  const levels = LANGUAGES[lang].levels;
  let recommended = levels[levels.length - 1];
  for (const l of levels) {
    const s = perLevel.get(l);
    if (!s || s.right / s.total < 0.6) {
      recommended = l;
      break;
    }
  }
  await awardXp(db(), user.id, 'placement_test', lang, dayInTz(user.timezone));
  return c.json({ recommended, perLevel: Object.fromEntries(perLevel) });
});
