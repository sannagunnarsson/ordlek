// Turso preparation: provider configuration, secret redaction, foreign-key cascades without enforcement (Turso's default),
// the copy/verify/reset migration tool, and startup lexicon skipping. All local: no credentials or network needed.
import { describe, expect, it, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@libsql/client';
import { freshApp, signup } from './helpers.ts';
import { all, get, run, makeClient, migrate, resolveDbConfig, describeDb, redactSecrets, DbConfigError, deleteRows, resetFkCache } from '../../server/db.ts';
import { copyDatabase, verifyCopy, resetTarget, planCopy, readSchema } from '../../server/scripts/turso-lib.ts';
import { seedIfEmpty, lexiconHash } from '../../server/scripts/seed-lib.ts';

const tmpDb = () => makeClient(`file:${join(mkdtempSync(join(tmpdir(), 'ordlek-turso-')), 'x.db')}`);
const TOKEN = 'eyJhbGciOiJFZERTQSJ9.fake-test-token-value.sig';

describe('database provider configuration', () => {
  it('defaults to the local file outside production and ignores empty Turso placeholders', () => {
    expect(resolveDbConfig({})).toEqual({ provider: 'local', url: 'file:ordlek.db' });
    expect(resolveDbConfig({ TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: ' ' })).toMatchObject({ provider: 'local' });
    // filled-in credentials alone never switch the provider: DATABASE_PROVIDER=turso is an explicit opt-in
    expect(resolveDbConfig({ TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: TOKEN, DATABASE_PROVIDER: 'local' })).toMatchObject({ provider: 'local' });
    expect(resolveDbConfig({ TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: TOKEN })).toMatchObject({ provider: 'local' });
  });

  it('never falls back silently in production', () => {
    expect(() => resolveDbConfig({ NODE_ENV: 'production' })).toThrow(DbConfigError);
    expect(() => resolveDbConfig({ NODE_ENV: 'production', DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'libsql://x.turso.io' })).toThrow(/TURSO_AUTH_TOKEN/);
    expect(() => resolveDbConfig({ NODE_ENV: 'production', DATABASE_PROVIDER: 'turso', TURSO_AUTH_TOKEN: TOKEN })).toThrow(/TURSO_DATABASE_URL/);
    expect(resolveDbConfig({ NODE_ENV: 'production', DATABASE_PROVIDER: 'local' })).toMatchObject({ provider: 'local' });
  });

  it('validates the turso and local settings', () => {
    expect(resolveDbConfig({ DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: TOKEN })).toEqual({ provider: 'turso', url: 'libsql://x.turso.io', authToken: TOKEN });
    expect(() => resolveDbConfig({ DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'file:ordlek.db', TURSO_AUTH_TOKEN: TOKEN })).toThrow(/not a local file/);
    expect(resolveDbConfig({ DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'http://127.0.0.1:8080' })).toMatchObject({ provider: 'turso' });
    expect(() => resolveDbConfig({ DATABASE_PROVIDER: 'local', DATABASE_URL: 'libsql://x.turso.io' })).toThrow(DbConfigError);
    expect(() => resolveDbConfig({ DATABASE_PROVIDER: 'postgres' })).toThrow(/Unknown/);
    expect(resolveDbConfig({ DATABASE_URL: 'libsql://legacy.turso.io', DATABASE_AUTH_TOKEN: TOKEN })).toMatchObject({ provider: 'url', authToken: TOKEN });
  });

  it('describes and logs the database without credentials', () => {
    const c = resolveDbConfig({ DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'libsql://ordlek-me.turso.io', TURSO_AUTH_TOKEN: TOKEN });
    expect(describeDb(c)).toBe('turso (ordlek-me.turso.io)');
    expect(describeDb(c)).not.toContain(TOKEN);
    const env = { TURSO_AUTH_TOKEN: TOKEN };
    const leaked = `fetch failed: https://x.turso.io/v2?authToken=${TOKEN} Authorization: Bearer ${TOKEN} raw ${TOKEN}`;
    const out = redactSecrets(leaked, env);
    expect(out).not.toContain(TOKEN);
    expect(out).toContain('[redacted]');
  });
});

describe('deletes apply ON DELETE rules when foreign keys are not enforced (Turso default)', () => {
  let ctx: Awaited<ReturnType<typeof freshApp>>;
  beforeEach(async () => { ctx = await freshApp(); resetFkCache(); });

  async function populate() {
    const owner = await signup(ctx.app, 'fk_owner');
    const friend = await signup(ctx.app, 'fk_friend');
    await owner.get('/api/today');
    await friend.get('/api/today');
    const g = (await owner.post('/api/groups', { name: 'Kaskad' })).data;
    expect(g.id).toBeTruthy();
    expect((await friend.post('/api/groups/join', { code: g.inviteCode })).status).toBe(200);
    const s = await owner.post('/api/practice/sessions', { mode: 'flashcards', source: 'level', size: 3 });
    expect(s.status).toBe(200);
    return { owner, friend, g };
  }
  const violations = async (c: Client) => (await c.execute('PRAGMA foreign_key_check')).rows.length;

  it('account deletion leaves no orphans with enforcement off', async () => {
    const { owner } = await populate();
    await ctx.client.execute('PRAGMA foreign_keys = OFF');
    expect(Number((await get<{ foreign_keys: number }>(ctx.client, 'PRAGMA foreign_keys'))!.foreign_keys)).toBe(0);
    const before = await all<{ id: string }>(ctx.client, "SELECT id FROM users WHERE username = 'fk_owner'");
    expect((await owner.del('/api/me', { password: 'correct horse battery' })).status).toBe(200);
    expect(await violations(ctx.client)).toBe(0);
    for (const t of ['sessions', 'user_vocab', 'daily_assignments', 'practice_sessions', 'group_members']) {
      const cols = (await all<{ name: string }>(ctx.client, `SELECT name FROM pragma_table_info('${t}')`)).map((r) => r.name);
      if (cols.includes('user_id')) expect((await get<{ n: number }>(ctx.client, `SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, [before[0].id]))!.n).toBe(0);
    }
  });

  it('group deletion by its owner leaves no orphans with enforcement off', async () => {
    const { owner, friend, g } = await populate();
    expect((await friend.get('/api/groups')).data.groups?.some?.((x: any) => x.id === g.id) ?? true).toBe(true);
    await owner.post(`/api/groups/${g.id}/messages`, { text: 'Hej allihop' });
    const members = async () => Number((await get<{ n: number }>(ctx.client, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [g.id]))!.n);
    expect(await members()).toBe(2);
    await ctx.client.execute('PRAGMA foreign_keys = OFF');
    expect((await owner.del(`/api/groups/${g.id}`, { confirmName: 'Kaskad' })).status).toBe(200);
    expect(await get(ctx.client, 'SELECT 1 AS x FROM groups WHERE id = ?', [g.id])).toBeUndefined();
    expect(await members()).toBe(0);
    expect(await violations(ctx.client)).toBe(0);
  });

  it('deleteRows matches enforced behaviour on a small schema, including SET NULL', async () => {
    const c = tmpDb();
    await c.batch([
      'CREATE TABLE p (id TEXT PRIMARY KEY)',
      'CREATE TABLE child (id TEXT PRIMARY KEY, p_id TEXT REFERENCES p(id) ON DELETE CASCADE)',
      'CREATE TABLE grandchild (id TEXT PRIMARY KEY, c_id TEXT REFERENCES child(id) ON DELETE CASCADE)',
      'CREATE TABLE soft (id TEXT PRIMARY KEY, p_id TEXT REFERENCES p(id) ON DELETE SET NULL)',
      "INSERT INTO p VALUES ('a'), ('b')",
      "INSERT INTO child VALUES ('c1','a'), ('c2','b')",
      "INSERT INTO grandchild VALUES ('g1','c1'), ('g2','c2')",
      "INSERT INTO soft VALUES ('s1','a'), ('s2','b')",
    ], 'write');
    await c.execute('PRAGMA foreign_keys = OFF');
    resetFkCache();
    expect(await deleteRows(c, 'p', 'id = ?', ['a'])).toBe(1);
    resetFkCache();
    expect((await c.execute('SELECT id FROM child')).rows.map((r) => r.id)).toEqual(['c2']);
    expect((await c.execute('SELECT id FROM grandchild')).rows.map((r) => r.id)).toEqual(['g2']);
    expect((await c.execute('SELECT id, p_id FROM soft ORDER BY id')).rows.map((r) => [r.id, r.p_id])).toEqual([['s1', null], ['s2', 'b']]);
    expect((await c.execute('PRAGMA foreign_key_check')).rows.length).toBe(0);
  });
});

describe('migration tool (local to local rehearsal)', () => {
  async function source() {
    const ctx = await freshApp();
    const a = await signup(ctx.app, 'mig_user');
    await a.get('/api/today');
    await a.post('/api/groups', { name: 'Flytt' });
    return ctx.client;
  }

  it('copies schema, rows, ids and indexes, and verifies counts, checksums and foreign keys', async () => {
    const src = await source();
    const dst = tmpDb();
    const plan = await copyDatabase(src, dst, { batchRows: 3 });
    expect(plan.totalRows).toBeGreaterThan(20);
    const v = await verifyCopy(src, dst);
    expect(v.missingTables).toEqual([]);
    expect(v.missingIndexes).toEqual([]);
    expect(v.schemaDiffs).toEqual([]);
    expect(v.foreignKeyViolations).toBe(0);
    expect(v.tables.every((t) => t.source === t.target && t.checksumMatch !== false)).toBe(true);
    expect(v.ok).toBe(true);
    const ids = async (c: Client) => (await c.execute('SELECT id, created_at FROM users ORDER BY id')).rows.map((r) => `${r.id}|${r.created_at}`);
    expect(await ids(dst)).toEqual(await ids(src));
    // the copied database runs the app's migrations as a no-op
    await migrate(dst);
    expect((await verifyCopy(src, dst)).ok).toBe(true);
  });

  it('refuses a non-empty target and changes nothing', async () => {
    const src = await source();
    const dst = tmpDb();
    await dst.execute('CREATE TABLE keep (x INTEGER)');
    await dst.execute('INSERT INTO keep VALUES (1)');
    await expect(copyDatabase(src, dst)).rejects.toThrow(/not empty/);
    expect((await dst.execute('SELECT COUNT(*) AS n FROM keep')).rows[0].n).toBe(1);
    expect((await readSchema(dst)).map((o) => o.name)).toEqual(['keep']);
  });

  it('detects a mismatch after copy', async () => {
    const src = await source();
    const dst = tmpDb();
    await copyDatabase(src, dst);
    await dst.execute("UPDATE users SET display_name = 'changed'");
    const v = await verifyCopy(src, dst);
    expect(v.ok).toBe(false);
    expect(v.tables.find((t) => t.table === 'users')!.checksumMatch).toBe(false);
  });

  it('reset drops a partial copy but refuses a target that has its own users', async () => {
    const src = await source();
    const dst = tmpDb();
    await copyDatabase(src, dst);
    const dropped = await resetTarget(src, dst);
    expect(dropped.length).toBe((await planCopy(src)).tables.length);
    expect((await readSchema(dst)).length).toBe(0);

    await copyDatabase(src, dst);
    const cols = (await dst.execute("SELECT name FROM pragma_table_info('users')")).rows.map((r) => String(r.name));
    const row = (await dst.execute('SELECT * FROM users LIMIT 1')).rows[0];
    const vals = cols.map((c2) => (c2 === 'id' ? 'someone-new' : c2 === 'username' ? 'newcomer' : c2 === 'email' ? 'new@example.test' : row[c2]));
    await dst.execute({ sql: `INSERT INTO users (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, args: vals as never });
    await expect(resetTarget(src, dst)).rejects.toThrow(/refusing/);
    expect((await dst.execute('SELECT COUNT(*) AS n FROM users')).rows[0].n).toBe(2);
  });
});

describe('startup seeding on a metered database', () => {
  it('skips the lexicon pass when nothing changed', async () => {
    const ctx = await freshApp();
    const c = ctx.client;
    const hash = lexiconHash();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    await run(c, "INSERT INTO app_meta (key, value, updated_at) VALUES ('lexicon_hash', ?, ?)", [hash, new Date().toISOString()]);
    const marker = "UPDATE vocabulary SET translations = '{\"en\":[\"marker\"]}' WHERE id = 'fr:eau:noun'";
    await run(c, marker);
    await seedIfEmpty(c);
    // untouched: the lexicon pass (which rewrites overrides) did not run
    expect((await get<{ t: string }>(c, "SELECT translations AS t FROM vocabulary WHERE id = 'fr:eau:noun'"))!.t).toContain('marker');
    expect((await get<{ v: string }>(c, "SELECT value AS v FROM app_meta WHERE key = 'lexicon_hash'"))!.v).toBe(hash);
  });
});

// Optional: only runs when the user has filled in TURSO_* and explicitly asks for it (ORDLEK_TEST_TURSO=1). Read-only.
const remote = process.env.ORDLEK_TEST_TURSO === '1' && process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN;
describe.skipIf(!remote)('Turso connectivity (read-only, opt-in)', () => {
  it('connects and answers a trivial query', async () => {
    const c = makeClient(process.env.TURSO_DATABASE_URL!, process.env.TURSO_AUTH_TOKEN!);
    const r = await c.execute('SELECT 1 AS one');
    expect(Number(r.rows[0].one)).toBe(1);
    c.close();
  });
});
