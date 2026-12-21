// Database audit: statements, round trips and rows per request for a typical learner's day, plus EXPLAIN QUERY PLAN
// for every distinct statement. Runs the app in-process against a NEW local SQLite file (never a remote database).
//
//   node scripts/perf/db-audit.ts [--root <checkout>] [--db <file>] [--users 300] [--out docs/perf/db-audit.json] [--keep]
//
// --root lets the same audit run against another checkout (e.g. a worktree of an older commit) for before/after.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Agent, assertLocalDb, instrument, type Bucket } from './lib.ts';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const root = resolve(arg('root', join(import.meta.dirname, '..', '..')));
const dbFile = resolve(arg('db', join(tmpdir(), `ordlek-audit-${process.pid}.db`)));
const USERS = Number(arg('users', '300'));
const RTT = Number(arg('rtt', '30')); // simulated database round trip for the measured journey, ms
const out = arg('out', '');
const url = `file:${dbFile}`;
assertLocalDb(url);
for (const k of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'DATABASE_AUTH_TOKEN']) delete process.env[k];
process.env.DATABASE_PROVIDER = 'local';
process.env.DATABASE_URL = url;
process.env.AI_PROVIDER = 'none';
process.env.TRUST_PROXY = '1';
if (existsSync(dbFile)) rmSync(dbFile);

const { makeClient, migrate, setDb, all } = await import(`${root}/server/db.ts`);
const { seed } = await import(`${root}/server/scripts/seed-lib.ts`);
const { buildApp } = await import(`${root}/server/app.ts`);
const { setProvider } = await import(`${root}/server/ai/index.ts`);
setProvider(null);
const raw = makeClient(url);
await migrate(raw);
console.error('seeding reference data…');
await seed(raw);
const ins = instrument(raw);
setDb(ins.client);
const app = buildApp();

// --- background population: USERS learners with a few days of history ------------------------------------------------
console.error(`creating ${USERS} learners with history…`);
const LANGS: [string, string][] = [['fr', 'A1'], ['zh', 'HSK1'], ['ja', 'N5'], ['sv', 'A1'], ['es', 'A1'], ['it', 'A1']];
async function learner(name: string, i: number) {
  const a = new Agent(app, `198.51.100.${(i % 250) + 1}`);
  const r = await a.post('/api/auth/register', { username: name, email: `${name}@example.test`, password: 'correct horse battery staple', timezone: 'Europe/Stockholm' });
  if (r.status !== 200) throw new Error(`register ${name}: ${JSON.stringify(r.data)}`);
  const [lang, level] = LANGS[i % LANGS.length];
  await a.put(`/api/me/languages/${lang}`, { level });
  return { a, lang };
}
async function aDay(a: Agent, lang: string) {
  await a.get(`/api/today?lang=${lang}`);
  for (const slot of [0, 1, 2]) {
    const r = await a.post(`/api/today/words/${slot}/answer`, { answer: 'guess', lang });
    if (r.data?.method === 'needs_self') await a.post(`/api/today/words/${slot}/self`, { correct: slot !== 1, lang });
  }
  const solo = (await a.get(`/api/solo?lang=${lang}`)).data;
  for (const c of (solo?.challenges ?? []).filter((x: { done: boolean }) => !x.done).slice(0, 2)) {
    await a.post(`/api/solo/${encodeURIComponent(c.id)}`, { answer: 'some answer', lang });
    await a.post(`/api/solo/${encodeURIComponent(c.id)}/self`, { correct: true });
  }
  const s = (await a.post('/api/practice/sessions', { lang, mode: 'flashcards', source: 'level', size: 5 })).data;
  if (s?.items) {
    for (let i = 0; i < s.items.length; i++) await a.post(`/api/practice/sessions/${s.id}/answer`, { item: i, grade: 3 });
    await a.post(`/api/practice/sessions/${s.id}/finish`, {});
  }
}
const pop: { a: Agent; lang: string }[] = [];
for (let i = 0; i < USERS; i++) pop.push(await learner(`pop_${i}`, i));
// past days: shift each finished day back so the next call starts a new day
for (let d = 3; d >= 1; d--) {
  for (const p of pop) await aDay(p.a, p.lang);
  const shift = (t: string, col: string) => raw.execute(`UPDATE ${t} SET ${col} = date(${col}, '-${d} day') WHERE ${col} >= date('now', '-1 day')`);
  await shift('daily_assignments', 'day');
  await shift('solo_attempts', 'day');
  await shift('xp_events', 'day');
  await shift('practice_sessions', 'day');
}
// groups of 6
for (let g = 0; g + 6 <= pop.length; g += 6) {
  const grp = (await pop[g].a.post('/api/groups', { name: `Grupp ${g}` })).data;
  for (let k = 1; k < 6; k++) await pop[g + k].a.post('/api/groups/join', { code: grp.inviteCode });
}
const counts = await all(raw, `SELECT (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM xp_events) xp, (SELECT COUNT(*) FROM daily_words) daily_words,
  (SELECT COUNT(*) FROM solo_attempts) solo, (SELECT COUNT(*) FROM practice_answers) practice_answers, (SELECT COUNT(*) FROM srs_cards) srs,
  (SELECT COUNT(*) FROM vocabulary) vocab, (SELECT COUNT(*) FROM sentence_bank) bank`).catch(() => [{}]);
console.error('population', counts[0]);

// --- the audited journey: one learner (in a group, with history) through a normal day ---------------------------------
const me = pop[0];
// Flush the write-ahead log the population left behind, so the first measured write does not pay for a large local
// checkpoint (a local-disk artifact a remote database does not have).
await raw.execute('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => undefined);
// One unmeasured request first: after building the population in-process, the first request can include a long
// garbage-collection pause (seen as ~650 ms on GET /api/me), which says nothing about the database.
await me.a.get('/api/me');
(globalThis as { gc?: () => void }).gc?.();
ins.take();
ins.setRtt(RTT);
const rows: { step: string; status: number; b: Bucket; ms: number }[] = [];
async function step(name: string, f: () => Promise<{ status: number; data?: any }>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  ins.take();
  const t0 = performance.now();
  const r = await f();
  const ms = performance.now() - t0;
  rows.push({ step: name, status: r.status, b: ins.take(), ms });
  return r.data;
}
const L = me.lang;
await step('GET /api/me', () => me.a.get('/api/me'));
await step('GET /api/meta', () => me.a.get('/api/meta'));
const today = await step('GET /api/today', () => me.a.get(`/api/today?lang=${L}`));
await step('POST today/words/0/answer', () => me.a.post('/api/today/words/0/answer', { answer: 'guess', lang: L }));
await step('POST today/words/0/self', () => me.a.post('/api/today/words/0/self', { correct: true, lang: L }));
await step('GET /api/matches/today', () => me.a.get('/api/matches/today'));
const solo = await step('GET /api/solo', () => me.a.get(`/api/solo?lang=${L}`));
const ch = solo?.challenges?.find((c: { done: boolean }) => !c.done);
if (ch) {
  await step('POST solo/:id (answer)', () => me.a.post(`/api/solo/${encodeURIComponent(ch.id)}`, { answer: 'an answer', lang: L }));
  await step('POST solo/:id/self', () => me.a.post(`/api/solo/${encodeURIComponent(ch.id)}/self`, { correct: true }));
}
await step('GET /api/stats', () => me.a.get('/api/stats'));
await step('GET /api/practice/overview', () => me.a.get(`/api/practice/overview?lang=${L}`));
const s = await step('POST practice/sessions', () => me.a.post('/api/practice/sessions', { lang: L, mode: 'flashcards', source: 'level', size: 10 }));
if (s?.items) {
  await step('POST practice answer', () => me.a.post(`/api/practice/sessions/${s.id}/answer`, { item: 0, grade: 3 }));
  await step('POST practice finish', () => me.a.post(`/api/practice/sessions/${s.id}/finish`, {}));
}
await step('GET /api/practice/stats', () => me.a.get('/api/practice/stats'));
const groups = await step('GET /api/groups', () => me.a.get('/api/groups'));
const gid = groups?.groups?.[0]?.id ?? groups?.[0]?.id;
if (gid) await step('GET /api/groups/:id', () => me.a.get(`/api/groups/${gid}`));
const wid = today?.words?.[0]?.word?.id;
if (wid) await step('GET /api/lexicon/:id', () => me.a.get(`/api/lexicon/${encodeURIComponent(wid)}`));
await step('GET /api/dictionary', () => me.a.get(`/api/dictionary?lang=${L}`));

// --- query plans ------------------------------------------------------------------------------------------------------
const distinct = new Map<string, { sql: string; calls: number; rows: number }>();
for (const r of rows) for (const q of r.b.queries.values()) {
  const d = distinct.get(q.sql) ?? { sql: q.sql, calls: 0, rows: 0 };
  d.calls += q.calls;
  d.rows += q.rows;
  distinct.set(q.sql, d);
}
const plans: { sql: string; calls: number; rows: number; plan: string[]; scans: string[] }[] = [];
for (const d of distinct.values()) {
  if (!/^\s*(SELECT|WITH|UPDATE|DELETE|INSERT)/i.test(d.sql)) continue;
  const nargs = (d.sql.match(/\?/g) ?? []).length + (d.sql.match(/\(\?…\)/g) ?? []).length;
  const sql = d.sql.replace(/\(\?…\)/g, '(?, ?)');
  const n = (sql.match(/\?/g) ?? []).length;
  void nargs;
  try {
    const p = await raw.execute({ sql: `EXPLAIN QUERY PLAN ${sql}`, args: Array(n).fill(null) });
    const plan = p.rows.map((r) => String((r as unknown as { detail: string }).detail));
    // SCAN of a real table without an index = every row read (and billed on Turso). Small/constant scans are noted too.
    const scans = plan.filter((x) => /^SCAN /.test(x) && !/USING (COVERING )?INDEX|CONSTANT ROW|json_each|SUBQUERY|CO-ROUTINE/.test(x));
    plans.push({ sql: d.sql, calls: d.calls, rows: d.rows, plan, scans });
  } catch (e) {
    plans.push({ sql: d.sql, calls: d.calls, rows: d.rows, plan: [`(no plan: ${(e as Error).message.split('\n')[0]})`], scans: [] });
  }
}

const table = rows.map((r) => ({ step: r.step, status: r.status, ms: Math.round(r.ms), statements: r.b.statements, roundTrips: r.b.roundTrips, rowsReturned: r.b.rows, batches: r.b.batches, transactions: r.b.transactions,
  queries: [...r.b.queries.values()].map((q) => ({ calls: q.calls, rows: q.rows, sql: q.sql.slice(0, 200) })) }));
const total = table.reduce((t, r) => ({ ms: t.ms + r.ms, statements: t.statements + r.statements, roundTrips: t.roundTrips + r.roundTrips, rowsReturned: t.rowsReturned + r.rowsReturned }), { ms: 0, statements: 0, roundTrips: 0, rowsReturned: 0 });
console.log(`| Step | Status | Time at ${RTT} ms RTT | Statements | Round trips | Rows returned |`);
console.log('|---|---|---|---|---|---|');
for (const r of table) console.log(`| ${r.step} | ${r.status} | ${r.ms} ms | ${r.statements} | ${r.roundTrips} | ${r.rowsReturned} |`);
console.log(`| **Total** | | ${total.ms} ms | ${total.statements} | ${total.roundTrips} | ${total.rowsReturned} |`);
const flagged = plans.filter((p) => p.scans.length);
console.log(`\nFull-table scans (${flagged.length} statements):`);
for (const p of flagged) console.log(`- ${p.scans.join('; ')} :: ${p.sql.slice(0, 160)}`);
const heavy = [...plans].sort((a, b) => b.rows - a.rows).slice(0, 10);
console.log('\nMost rows returned:');
for (const p of heavy) console.log(`- ${p.rows} rows / ${p.calls} calls :: ${p.sql.slice(0, 160)}`);
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), JSON.stringify({ root, population: counts[0], steps: table, total, plans }, null, 1));
  console.error(`wrote ${out}`);
}
raw.close();
if (!process.argv.includes('--keep')) rmSync(dbFile, { force: true }); // --keep leaves the database for inspection
