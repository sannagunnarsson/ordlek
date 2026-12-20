// Copy an Ordlek database between two libSQL clients (local SQLite file → Turso, or back), schema and data unchanged.
// Used by server/scripts/turso.ts. Pure functions over clients so tests can run them on two local files.
import { createHash } from 'node:crypto';
import type { Client, InStatement, InValue } from '@libsql/client';

export interface SchemaObject { type: 'table' | 'index'; name: string; table: string; sql: string }
export interface TableInfo { name: string; columns: string[]; rows: number }
export interface Plan { tables: TableInfo[]; indexes: string[]; totalRows: number }
export interface TableCheck { table: string; source: number; target: number; checksumMatch: boolean | null }
export interface Verification { ok: boolean; tables: TableCheck[]; missingTables: string[]; missingIndexes: string[]; schemaDiffs: string[]; foreignKeyViolations: number }

/** Internal tables of SQLite, libSQL and Turso: never copied, never counted as application data. */
const INTERNAL = /^(sqlite_|libsql_|_litestream)/;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

export async function readSchema(c: Client): Promise<SchemaObject[]> {
  const rs = await c.execute("SELECT type, name, tbl_name AS tbl, sql FROM sqlite_master WHERE type IN ('table', 'index', 'trigger', 'view') AND sql IS NOT NULL ORDER BY rowid");
  const out: SchemaObject[] = [];
  for (const r of rs.rows) {
    const name = String(r.name);
    if (INTERNAL.test(name)) continue;
    if (r.type !== 'table' && r.type !== 'index') throw new Error(`unsupported schema object ${r.type} ${name}: extend the migration before using it`);
    if (/CREATE\s+VIRTUAL\s+TABLE/i.test(String(r.sql))) throw new Error(`virtual table ${name} is not supported by this migration`);
    out.push({ type: r.type as 'table' | 'index', name, table: String(r.tbl), sql: String(r.sql) });
  }
  return out;
}

/** Tables a child references come first, so inserts also succeed on a connection that enforces foreign keys. */
export async function tableOrder(c: Client, tables: string[]): Promise<string[]> {
  const deps = new Map<string, Set<string>>();
  for (const t of tables) {
    const fks = await c.execute({ sql: 'SELECT "table" AS parent FROM pragma_foreign_key_list(?)', args: [t] });
    deps.set(t, new Set(fks.rows.map((r) => String(r.parent)).filter((p) => p !== t && tables.includes(p))));
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string, stack: Set<string>) => {
    if (seen.has(t) || stack.has(t)) return; // a cycle keeps the original order for the rest of it
    stack.add(t);
    for (const p of [...(deps.get(t) ?? [])].sort()) visit(p, stack);
    stack.delete(t);
    seen.add(t);
    out.push(t);
  };
  for (const t of [...tables].sort()) visit(t, new Set());
  return out;
}

async function columnsOf(c: Client, table: string): Promise<string[]> {
  const rs = await c.execute({ sql: 'SELECT name FROM pragma_table_info(?) ORDER BY cid', args: [table] });
  return rs.rows.map((r) => String(r.name));
}
async function countRows(c: Client, table: string): Promise<number> {
  return Number((await c.execute(`SELECT COUNT(*) AS n FROM ${q(table)}`)).rows[0].n);
}

export async function planCopy(src: Client): Promise<Plan> {
  const schema = await readSchema(src);
  const names = await tableOrder(src, schema.filter((o) => o.type === 'table').map((o) => o.name));
  const tables: TableInfo[] = [];
  for (const name of names) tables.push({ name, columns: await columnsOf(src, name), rows: await countRows(src, name) });
  return { tables, indexes: schema.filter((o) => o.type === 'index').map((o) => o.name), totalRows: tables.reduce((a, t) => a + t.rows, 0) };
}

/** Application tables already in the target (internal ones excluded). A migration only runs into an empty target. */
export async function targetTables(c: Client): Promise<{ name: string; rows: number }[]> {
  const rs = await c.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  const out: { name: string; rows: number }[] = [];
  for (const r of rs.rows) {
    const name = String(r.name);
    if (INTERNAL.test(name)) continue;
    out.push({ name, rows: await countRows(c, name) });
  }
  return out;
}

export interface CopyOptions { batchRows?: number; onProgress?: (table: string, copied: number, total: number) => void }

/**
 * Recreate the source schema in an empty target and copy every row, keeping ids, timestamps and relationships
 * (values are copied as-is; integers stay exact because both clients should use intMode 'bigint').
 * Tables first (dependency order), then data, then indexes. Each batch is atomic; the whole copy is not, so a failed
 * copy leaves a partial target that resetTarget() removes before a retry.
 */
export async function copyDatabase(src: Client, dst: Client, opts: CopyOptions = {}): Promise<Plan> {
  const existing = await targetTables(dst);
  if (existing.length) throw new Error(`target is not empty (${existing.length} tables, e.g. ${existing.slice(0, 3).map((t) => t.name).join(', ')}); nothing was changed`);
  const schema = await readSchema(src);
  const plan = await planCopy(src);
  const tableSql = new Map(schema.filter((o) => o.type === 'table').map((o) => [o.name, o.sql]));
  await dst.batch(plan.tables.map((t) => tableSql.get(t.name)!), 'write');

  for (const t of plan.tables) {
    const per = Math.max(1, Math.min(opts.batchRows ?? 100, Math.floor(30000 / Math.max(1, t.columns.length))));
    const cols = t.columns.map(q).join(', ');
    let last: InValue = -9223372036854775808n;
    let copied = 0;
    for (;;) {
      const rs = await src.execute({ sql: `SELECT rowid AS __rowid__, ${cols} FROM ${q(t.name)} WHERE rowid > ? ORDER BY rowid LIMIT ?`, args: [last, per * 10] });
      if (!rs.rows.length) break;
      const stmts: InStatement[] = [];
      for (let i = 0; i < rs.rows.length; i += per) {
        const chunk = rs.rows.slice(i, i + per);
        const one = `(${t.columns.map(() => '?').join(', ')})`;
        stmts.push({ sql: `INSERT INTO ${q(t.name)} (${cols}) VALUES ${chunk.map(() => one).join(', ')}`, args: chunk.flatMap((r) => t.columns.map((col) => r[col] as InValue)) });
      }
      await dst.batch(stmts, 'write');
      copied += rs.rows.length;
      last = rs.rows[rs.rows.length - 1].__rowid__ as InValue;
      opts.onProgress?.(t.name, copied, t.rows);
    }
  }
  const indexes = schema.filter((o) => o.type === 'index');
  for (let i = 0; i < indexes.length; i += 25) await dst.batch(indexes.slice(i, i + 25).map((o) => o.sql), 'write');
  return plan;
}

function digestValue(h: ReturnType<typeof createHash>, v: unknown) {
  if (v === null || v === undefined) h.update('\u0000N');
  else if (v instanceof ArrayBuffer) h.update('\u0000B').update(Buffer.from(v));
  else if (ArrayBuffer.isView(v)) h.update('\u0000B').update(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
  else h.update(`\u0000${typeof v === 'bigint' ? 'i' : typeof v === 'number' ? (Number.isInteger(v) ? 'i' : 'f') : 's'}${String(v)}`);
}
/** sha256 over every value of every row, in primary-key (rowid) order. */
export async function tableChecksum(c: Client, table: string, columns: string[]): Promise<string> {
  const h = createHash('sha256');
  const cols = columns.map(q).join(', ');
  let last: InValue = -9223372036854775808n;
  for (;;) {
    const rs = await c.execute({ sql: `SELECT rowid AS __rowid__, ${cols} FROM ${q(table)} WHERE rowid > ? ORDER BY rowid LIMIT 2000`, args: [last] });
    if (!rs.rows.length) break;
    for (const r of rs.rows) for (const col of columns) digestValue(h, r[col]);
    last = rs.rows[rs.rows.length - 1].__rowid__ as InValue;
  }
  return h.digest('hex');
}

const normSql = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Read-only comparison of target against source: tables, schema text, indexes, row counts, checksums, foreign keys. */
export async function verifyCopy(src: Client, dst: Client, { checksums = true } = {}): Promise<Verification> {
  const [s, d] = [await readSchema(src), await readSchema(dst)];
  const dMap = new Map(d.map((o) => [`${o.type}:${o.name}`, o.sql]));
  const missingTables = s.filter((o) => o.type === 'table' && !dMap.has(`table:${o.name}`)).map((o) => o.name);
  const missingIndexes = s.filter((o) => o.type === 'index' && !dMap.has(`index:${o.name}`)).map((o) => o.name);
  const schemaDiffs = s.filter((o) => dMap.has(`${o.type}:${o.name}`) && normSql(dMap.get(`${o.type}:${o.name}`)!) !== normSql(o.sql)).map((o) => o.name);
  const tables: TableCheck[] = [];
  for (const o of s.filter((x) => x.type === 'table' && !missingTables.includes(x.name))) {
    const cols = await columnsOf(src, o.name);
    const [a, b] = [await countRows(src, o.name), await countRows(dst, o.name)];
    tables.push({ table: o.name, source: a, target: b, checksumMatch: checksums && a === b ? (await tableChecksum(src, o.name, cols)) === (await tableChecksum(dst, o.name, cols)) : null });
  }
  // -1: the target could not run the check (reported, not counted as a pass)
  let fkViolations = -1;
  try { fkViolations = (await dst.execute('PRAGMA foreign_key_check')).rows.length; } catch { /* unsupported */ }
  const ok = !missingTables.length && !missingIndexes.length && !schemaDiffs.length && fkViolations === 0
    && tables.every((t) => t.source === t.target && t.checksumMatch !== false);
  return { ok, tables, missingTables, missingIndexes, schemaDiffs, foreignKeyViolations: fkViolations };
}

/**
 * Remove a partial or failed migration from the target so it can be retried: drops only tables (and their indexes)
 * that exist in the source schema. Refuses when the target holds users the source does not have, which means the app
 * has already been running on the target and dropping it would lose real data.
 */
export async function resetTarget(src: Client, dst: Client): Promise<string[]> {
  const present = new Set((await targetTables(dst)).map((t) => t.name));
  if (present.has('users') && (await readSchema(src)).some((o) => o.name === 'users')) {
    const srcIds = new Set((await src.execute('SELECT id FROM users')).rows.map((r) => String(r.id)));
    const extra = (await dst.execute('SELECT id FROM users')).rows.filter((r) => !srcIds.has(String(r.id))).length;
    if (extra) throw new Error(`target has ${extra} user account(s) that are not in the local database: it is in use, refusing to drop it`);
  }
  const order = await tableOrder(src, (await readSchema(src)).filter((o) => o.type === 'table').map((o) => o.name));
  const drop = order.reverse().filter((t) => present.has(t));
  if (drop.length) await dst.batch(drop.map((t) => `DROP TABLE IF EXISTS ${q(t)}`), 'write');
  return drop;
}
