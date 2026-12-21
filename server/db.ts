// Thin data-access layer over libSQL (local SQLite file in dev, Turso in production).
import { createClient, type Client, type InArgs, type InStatement, type Transaction } from '@libsql/client';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Row = Record<string, unknown>;
export type Q = Client | Transaction;

// --- configuration -------------------------------------------------------------------------------------------------
// DATABASE_PROVIDER selects the database explicitly:
//   local (default in development) -> DATABASE_URL, a file: URL (default file:ordlek.db)
//   turso                          -> TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (server-side only, never VITE_-prefixed)
// Filling in the TURSO_* values alone does not switch the app: the provider must be set to turso, so a running dev
// server can never start writing to the remote database by itself. In production a database must be configured
// explicitly; there is no silent fallback to a local file, and a failing Turso connection stops the server.
export type DbProvider = 'local' | 'turso' | 'url';
export interface DbConfig { provider: DbProvider; url: string; authToken?: string }
export class DbConfigError extends Error {}

const val = (env: NodeJS.ProcessEnv, k: string) => { const v = env[k]?.trim(); return v ? v : undefined; };
const localHost = (url: string) => /^(https?|libsql|wss?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);

export function resolveDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const c = resolveDbConfigInner(env);
  // Render (RENDER=true) wipes the filesystem on every deploy, restart and spin-down: a file database there would lose
  // all data without an error. Production on Render must use the remote database.
  if (env.RENDER === 'true' && c.url.startsWith('file:')) {
    throw new DbConfigError("This host's filesystem is temporary: set DATABASE_PROVIDER=turso with TURSO_DATABASE_URL and TURSO_AUTH_TOKEN");
  }
  return c;
}

function resolveDbConfigInner(env: NodeJS.ProcessEnv): DbConfig {
  const provider = val(env, 'DATABASE_PROVIDER')?.toLowerCase();
  const prod = env.NODE_ENV === 'production';
  if (provider === 'turso') {
    const url = val(env, 'TURSO_DATABASE_URL');
    const authToken = val(env, 'TURSO_AUTH_TOKEN');
    if (!url) throw new DbConfigError('DATABASE_PROVIDER=turso but TURSO_DATABASE_URL is empty');
    if (url.startsWith('file:')) throw new DbConfigError('TURSO_DATABASE_URL must be a libsql:// or https:// URL, not a local file');
    if (!authToken && !localHost(url)) throw new DbConfigError('DATABASE_PROVIDER=turso but TURSO_AUTH_TOKEN is empty');
    return { provider: 'turso', url, authToken };
  }
  if (provider && provider !== 'local') throw new DbConfigError(`Unknown DATABASE_PROVIDER "${provider}" (use local or turso)`);
  const url = val(env, 'DATABASE_URL');
  if (provider === 'local') {
    const u = url ?? 'file:ordlek.db';
    if (!u.startsWith('file:')) throw new DbConfigError('DATABASE_PROVIDER=local needs a file: DATABASE_URL; use DATABASE_PROVIDER=turso for a remote database');
    return { provider: 'local', url: u };
  }
  // No provider: an explicit DATABASE_URL keeps working as before (also libsql:// with DATABASE_AUTH_TOKEN).
  if (url) return { provider: url.startsWith('file:') ? 'local' : 'url', url, authToken: val(env, 'DATABASE_AUTH_TOKEN') };
  if (prod) throw new DbConfigError('No database configured for production: set DATABASE_PROVIDER=turso (with TURSO_DATABASE_URL and TURSO_AUTH_TOKEN) or DATABASE_PROVIDER=local');
  return { provider: 'local', url: 'file:ordlek.db' };
}

/** Where the database is, without credentials: safe to log. */
export function describeDb(c: DbConfig): string {
  if (c.url.startsWith('file:')) return `${c.provider} (${c.url})`;
  try { return `${c.provider} (${new URL(c.url).host})`; } catch { return c.provider; }
}

/** Remove credentials from any text that might be logged (error messages from the driver, URLs with tokens). */
export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  for (const k of ['TURSO_AUTH_TOKEN', 'DATABASE_AUTH_TOKEN', 'VAPID_PRIVATE_KEY']) { const v = val(env, k); if (v && v.length >= 8) out = out.split(v).join('[redacted]'); }
  return out.replace(/(authToken|auth_token|token)=[^&\s"']+/gi, '$1=[redacted]').replace(/(Bearer\s+)[A-Za-z0-9._-]+/g, '$1[redacted]');
}

export function makeClient(url?: string, authToken?: string): Client {
  if (url === undefined) ({ url, authToken } = resolveDbConfig());
  // Local files: one connection. The driver is synchronous, so a second pooled connection waiting for the write lock
  // blocks the event loop and the transaction holding the lock can never finish: overlapping writes (a transaction and
  // a batch from two requests) failed with SQLITE_BUSY. With one connection, requests queue for it asynchronously.
  // timeout only matters if another process (a script) holds the lock. Remote (Turso) clients are unchanged.
  return createClient({ url, authToken, ...(url.startsWith('file:') ? { concurrency: 1, timeout: 5000 } : {}) });
}

let shared: Client | null = null;
export function db(): Client {
  if (!shared) shared = makeClient();
  return shared;
}
export function setDb(c: Client) {
  shared = c;
}

export async function all<T = Row>(q: Q, sql: string, args: InArgs = []): Promise<T[]> {
  const r = await q.execute({ sql, args });
  return r.rows as unknown as T[];
}
export async function get<T = Row>(q: Q, sql: string, args: InArgs = []): Promise<T | undefined> {
  return (await all<T>(q, sql, args))[0];
}
export async function run(q: Q, sql: string, args: InArgs = []): Promise<number> {
  const r = await q.execute({ sql, args });
  return r.rowsAffected;
}
export async function batch(c: Client, stmts: InStatement[]) {
  return c.batch(stmts, 'write');
}

/** Run fn in a write transaction; commits on success, rolls back on error. */
export async function tx<T>(c: Client, fn: (t: Transaction) => Promise<T>): Promise<T> {
  const t = await c.transaction('write');
  try {
    const out = await fn(t);
    await t.commit();
    return out;
  } catch (e) {
    await t.rollback();
    throw e;
  } finally {
    t.close();
  }
}

export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const json = <T>(v: unknown, fallback: T): T => {
  if (typeof v !== 'string') return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

// --- foreign keys -----------------------------------------------------------------------------------------------
// SQLite only enforces foreign keys (and ON DELETE CASCADE / SET NULL) on connections that turned them on. A local
// file connection does (migrate() sets it); remote libSQL connections may not (Turso: off by default, per connection,
// and each request can be a new stream). deleteRows() gives the same result either way: when the connection does not
// enforce foreign keys it applies the schema's ON DELETE rules itself, children first, in the same transaction.
type FkEdge = { table: string; from: string; to: string; onDelete: string };
let fkGraph: Map<string, FkEdge[]> | null = null;
async function childrenOf(q: Q, table: string): Promise<FkEdge[]> {
  if (!fkGraph) {
    const g = new Map<string, FkEdge[]>();
    const tables = await all<{ name: string }>(q, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_litestream%'");
    for (const { name } of tables) {
      for (const fk of await all<{ table: string; from: string; to: string | null; on_delete: string }>(q, 'SELECT "table", "from", "to", on_delete FROM pragma_foreign_key_list(?)', [name])) {
        const list = g.get(fk.table) ?? [];
        list.push({ table: name, from: fk.from, to: fk.to ?? 'rowid', onDelete: String(fk.on_delete).toUpperCase() });
        g.set(fk.table, list);
      }
    }
    fkGraph = g;
  }
  return fkGraph.get(table) ?? [];
}
export const resetFkCache = () => { fkGraph = null; };
const ident = (s: string) => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`); return `"${s}"`; };

export async function foreignKeysOn(q: Q): Promise<boolean> {
  return Number((await get<{ foreign_keys: number }>(q, 'PRAGMA foreign_keys'))?.foreign_keys ?? 0) === 1;
}

/** DELETE FROM table WHERE where, with the schema's ON DELETE rules applied even if the connection does not enforce them. */
export async function deleteRows(q: Q, table: string, where: string, args: InArgs = []): Promise<number> {
  if (!(await foreignKeysOn(q))) await cascade(q, table, where, args, 0);
  return run(q, `DELETE FROM ${ident(table)} WHERE ${where}`, args);
}
async function cascade(q: Q, table: string, where: string, args: InArgs, depth: number) {
  if (depth > 8) throw new Error(`foreign key cascade too deep at ${table}`);
  for (const e of await childrenOf(q, table)) {
    const match = `${ident(e.from)} IN (SELECT ${ident(e.to)} FROM ${ident(table)} WHERE ${where})`;
    if (e.onDelete === 'CASCADE') {
      if (e.table === table) continue; // self-reference: rows are removed by the parent statement itself
      await cascade(q, e.table, match, args, depth + 1);
      await run(q, `DELETE FROM ${ident(e.table)} WHERE ${match}`, args);
    } else if (e.onDelete === 'SET NULL') {
      await run(q, `UPDATE ${ident(e.table)} SET ${ident(e.from)} = NULL WHERE ${match}`, args);
    }
  }
}

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
const DESTRUCTIVE = /\b(DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE)\b|\bALTER\s+TABLE\s+\S+\s+DROP\b/i;
const stripSqlComments = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
/** Pending migration files that would drop or delete data (exported for tests). */
export const isDestructiveSql = (sql: string) => DESTRUCTIVE.test(stripSqlComments(sql));

export async function migrate(c: Client = db()) {
  await c.execute('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((await all<{ name: string }>(c, 'SELECT name FROM _migrations')).map((r) => r.name));
  // ORDLEK_MIGRATIONS_DRAFT=1 also applies *.sql.draft (development only; recorded under the final .sql name).
  const drafts = process.env.ORDLEK_MIGRATIONS_DRAFT === '1';
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') || (drafts && f.endsWith('.sql.draft'))).sort();
  const pending = files.filter((f) => !done.has(f.replace(/\.draft$/, '')));
  // An existing database never gets a migration that drops or deletes data without an explicit, one-off opt-in.
  // (A brand-new database has nothing to lose, so its full history runs as written.)
  if (done.size && process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION !== '1') {
    const risky = pending.filter((f) => isDestructiveSql(readFileSync(join(MIGRATIONS_DIR, f), 'utf8')));
    if (risky.length) throw new Error(`refusing destructive migration ${risky.join(', ')}: back up the database, then run it once with ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION=1`);
  }
  for (const f of pending) {
    const name = f.replace(/\.draft$/, '');
    await c.executeMultiple(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    await c.execute({ sql: 'INSERT INTO _migrations VALUES (?, ?)', args: [name, now()] });
  }
  await c.execute('PRAGMA foreign_keys = ON');
}
