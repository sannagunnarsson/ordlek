// Thin data-access layer over libSQL (local SQLite file in dev, Turso in production).
import { createClient, type Client, type InArgs, type InStatement, type Transaction } from '@libsql/client';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Row = Record<string, unknown>;
export type Q = Client | Transaction;

export function makeClient(url = process.env.DATABASE_URL ?? 'file:ordlek.db', authToken = process.env.DATABASE_AUTH_TOKEN): Client {
  return createClient({ url, authToken });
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

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function migrate(c: Client = db()) {
  await c.execute('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((await all<{ name: string }>(c, 'SELECT name FROM _migrations')).map((r) => r.name));
  // ORDLEK_MIGRATIONS_DRAFT=1 also applies *.sql.draft (development only; recorded under the final .sql name).
  const drafts = process.env.ORDLEK_MIGRATIONS_DRAFT === '1';
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') || (drafts && f.endsWith('.sql.draft'))).sort();
  for (const f of files) {
    const name = f.replace(/\.draft$/, '');
    if (done.has(name)) continue;
    await c.executeMultiple(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    await c.execute({ sql: 'INSERT INTO _migrations VALUES (?, ?)', args: [name, now()] });
  }
  await c.execute('PRAGMA foreign_keys = ON');
}
