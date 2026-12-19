import { Hono } from 'hono';
import { requireAuth, rateLimit, type AppEnv } from '../auth.ts';
import { bad, forbidden, readJson, str, oneOf } from '../http.ts';
import { all, db, get, id, now, run } from '../db.ts';
import { isSiteAdmin } from '../services/groups.ts';
import { MODES, SOURCES, type Mode, type Source } from '../../shared/practice.ts';
import { DIRECTIONS, type Direction, type Grade } from '../../shared/srs.ts';
import { addCards, cardsForWord, isDirection, reviewDirect } from '../services/srs.ts';
import {
  addToCollection, answerItem, collectionWords, createCollection, createSession, deleteCollection, finishSession, getGoal, listCollections, openToday,
  overview, removeFromCollection, renameCollection, revealItem, setGoal, stats,
} from '../services/practice.ts';

// Iteration 3 — practice centre. Mounted under /api, so every path starts with /practice.
export const practice = new Hono<AppEnv>();
practice.use('*', requireAuth);

const idList = (b: Record<string, unknown>, key: string, max = 100): string[] => {
  const v = b[key];
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || x.length > 120)) throw bad('invalid_field', { field: key });
  return v as string[];
};

practice.get('/practice/overview', async (c) => c.json(await overview(c.get('user'), c.req.query('lang'))));

practice.post('/practice/sessions', async (c) => {
  const user = c.get('user');
  await rateLimit(`practice:${user.id}`, 120, 3600);
  const b = await readJson(c.req.raw);
  const mode = oneOf(b, 'mode', MODES)! as Mode;
  const source = (oneOf(b, 'source', SOURCES, mode === 'review') ?? 'due') as Source;
  const size = Number(b.size ?? 10);
  if (!Number.isFinite(size) || size < 1 || size > 50) throw bad('invalid_field', { field: 'size' });
  const f = (b.filters && typeof b.filters === 'object' ? b.filters : {}) as Record<string, unknown>;
  const direction = typeof b.direction === 'string' ? b.direction : undefined;
  if (direction && direction !== 'mixed' && !isDirection(direction)) throw bad('invalid_field', { field: 'direction' });
  return c.json(await createSession(user, {
    lang: b.lang ?? user.active_lang, mode, source, size, direction, replay: b.replay === true,
    filters: {
      level: typeof f.level === 'string' ? f.level.slice(0, 8) : undefined, pos: typeof f.pos === 'string' ? f.pos.slice(0, 20) : undefined,
      collectionId: typeof f.collectionId === 'string' ? f.collectionId.slice(0, 80) : undefined, vocabIds: idList(f, 'vocabIds'),
    },
  }));
});

practice.post('/practice/sessions/:id/answer', async (c) => {
  const b = await readJson(c.req.raw);
  const item = Number(b.item);
  if (!Number.isInteger(item) || item < 0) throw bad('invalid_field', { field: 'item' });
  const pairs = Array.isArray(b.pairs) ? (b.pairs as unknown[]).filter((p): p is [string, string] => Array.isArray(p) && p.length === 2).slice(0, 12) : undefined;
  return c.json(await answerItem(c.get('user'), c.req.param('id'), {
    item, answer: typeof b.answer === 'string' ? b.answer : undefined, grade: b.grade === undefined ? undefined : Number(b.grade), pairs,
    order: Array.isArray(b.order) ? (b.order as unknown[]).slice(0, 40).map(String) : undefined,
    tones: Array.isArray(b.tones) ? (b.tones as unknown[]).slice(0, 8).map(Number) : undefined,
    durationMs: Number.isFinite(Number(b.durationMs)) ? Math.max(0, Math.min(600_000, Number(b.durationMs))) : undefined,
  }));
});

practice.post('/practice/sessions/:id/reveal', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json(await revealItem(c.get('user'), c.req.param('id'), Number(b.item)));
});

practice.post('/practice/sessions/:id/finish', async (c) => c.json(await finishSession(c.get('user'), c.req.param('id'))));

// Cards ---------------------------------------------------------------------------------------------------------------
practice.post('/practice/cards', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const ids = idList(b, 'vocabIds', 100);
  if (!ids.length) throw bad('invalid_field', { field: 'vocabIds' });
  const dirs = Array.isArray(b.directions) ? (b.directions as unknown[]).filter(isDirection) as Direction[] : undefined;
  // today's unanswered words can't be turned into cards yet (the card's back would show the meaning in a review)
  const open = await openToday(user);
  const allowed = ids.filter((x) => !open.has(x));
  if (!allowed.length) throw bad('word_pending_today');
  return c.json(await addCards(db(), user.id, allowed, dirs));
});
practice.get('/practice/cards/:vocabId', async (c) => c.json({ cards: await cardsForWord(db(), c.get('user').id, c.req.param('vocabId')) }));

/** Grade a single card outside a session (e.g. from a word page). */
practice.post('/practice/review', async (c) => {
  const user = c.get('user');
  const b = await readJson(c.req.raw);
  const vocabId = str(b, 'vocabId', { max: 120 });
  const direction = oneOf(b, 'direction', DIRECTIONS)!;
  const grade = Number(b.grade);
  if (![1, 2, 3, 4].includes(grade)) throw bad('invalid_field', { field: 'grade' });
  if ((await openToday(user)).has(vocabId)) throw bad('word_pending_today');
  const r = await reviewDirect(db(), user.id, vocabId, direction, grade as Grade, { create: true });
  return c.json({ card: r?.card ?? null });
});

// Collections ------------------------------------------------------------------------------------------------------------
practice.get('/practice/collections', async (c) => c.json({ collections: await listCollections(c.get('user')) }));
practice.post('/practice/collections', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json(await createCollection(c.get('user'), str(b, 'name', { max: 40 }), b.lang, idList(b, 'vocabIds', 200)));
});
practice.get('/practice/collections/:id', async (c) => c.json({ words: await collectionWords(c.get('user'), c.req.param('id')) }));
practice.patch('/practice/collections/:id', async (c) => {
  const b = await readJson(c.req.raw);
  await renameCollection(c.get('user'), c.req.param('id'), str(b, 'name', { max: 40 }));
  return c.json({ ok: true });
});
practice.delete('/practice/collections/:id', async (c) => {
  await deleteCollection(c.get('user'), c.req.param('id'));
  return c.json({ ok: true });
});
practice.post('/practice/collections/:id/items', async (c) => {
  const b = await readJson(c.req.raw);
  return c.json(await addToCollection(c.get('user'), c.req.param('id'), idList(b, 'vocabIds', 200)));
});
practice.delete('/practice/collections/:id/items/:vocabId', async (c) => {
  await removeFromCollection(c.get('user'), c.req.param('id'), c.req.param('vocabId'));
  return c.json({ ok: true });
});

// Goal + stats --------------------------------------------------------------------------------------------------------------
practice.get('/practice/goal', async (c) => c.json({ dailyCards: await getGoal(c.get('user')) }));
practice.put('/practice/goal', async (c) => {
  const b = await readJson(c.req.raw);
  await setGoal(c.get('user'), Number(b.dailyCards));
  return c.json({ dailyCards: await getGoal(c.get('user')) });
});
practice.get('/practice/stats', async (c) => c.json(await stats(c.get('user'))));


// Iteration 5 — "Report this evaluation": stored for content review only; never changes statistics by itself.
practice.post('/evaluation-reports', async (c) => {
  const user = c.get('user');
  await rateLimit(`evalreport:${user.id}`, 60, 3600);
  const b = await readJson(c.req.raw);
  const vocabId = str(b, 'vocabId', { max: 120 });
  const source = oneOf(b, 'source', ['daily', 'practice'] as const)!;
  const exercise = str(b, 'exercise', { max: 40 });
  const answer = str(b, 'answer', { max: 300 });
  const expected = str(b, 'expected', { max: 300, optional: true }) ?? '';
  const verdict = str(b, 'verdict', { max: 40 });
  const comment = str(b, 'comment', { max: 500, optional: true }) || null;
  if (!(await get(db(), 'SELECT 1 AS x FROM vocabulary WHERE id = ?', [vocabId]))) throw bad('invalid_field', { field: 'vocabId' });
  await run(db(), `INSERT INTO evaluation_reports (id, user_id, vocab_id, source, exercise, answer, expected, verdict, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, vocab_id, exercise, answer) DO UPDATE SET comment = COALESCE(excluded.comment, evaluation_reports.comment)`,
    [id(), user.id, vocabId, source, exercise, answer, expected, verdict, comment, now()]);
  return c.json({ ok: true });
});
practice.get('/admin/evaluation-reports', async (c) => {
  if (!isSiteAdmin(c.get('user').username)) throw forbidden('not_site_admin');
  const rows = await all(db(), `SELECT r.id, r.vocab_id AS vocabId, v.lemma, r.source, r.exercise, r.answer, r.expected, r.verdict, r.comment, r.status, r.created_at AS createdAt
                                  FROM evaluation_reports r LEFT JOIN vocabulary v ON v.id = r.vocab_id WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 200`);
  return c.json({ reports: rows });
});
