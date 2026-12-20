// Ordlek ⇄ Turso migration tool. Reads TURSO_DATABASE_URL / TURSO_AUTH_TOKEN from .env; never prints them.
//
//   npm run db:turso -- check                       read-only: connect, report target state and foreign-key behaviour
//   npm run db:turso -- plan                        dry run: snapshot local DB, rehearse the full copy into a temp
//                                                   local file and verify it; the remote database is only read
//   npm run db:turso -- migrate --execute --confirm=<host>
//                                                   copy schema + data into the EMPTY remote database, then verify
//   npm run db:turso -- verify [--source=<file>]    read-only: compare remote with a local file (default: fresh snapshot)
//   npm run db:turso -- reset --confirm=<host>      drop a failed/partial migration from the remote (refuses if in use)
//   npm run db:turso -- pull --out=<new file>       rollback: copy the remote database into a NEW local SQLite file
//
// The local database is never modified: everything reads from a snapshot taken with VACUUM INTO.
import { createClient, type Client } from '@libsql/client';
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { redactSecrets } from '../db.ts';
import { copyDatabase, planCopy, resetTarget, targetTables, verifyCopy, type Verification } from './turso-lib.ts';

const argv = process.argv.slice(2);
const cmd = argv.find((a) => !a.startsWith('--')) ?? 'plan';
const flag = (k: string) => argv.some((a) => a === `--${k}`);
const opt = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const outDir = join(process.env.ORDLEK_BACKUP_DIR ?? join(homedir(), 'ordlek-backups'), `turso-${stamp}-${cmd}`);
const log = (s = '') => console.log(s);

function remote(): { client: Client; host: string } {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  if (!url || !authToken) throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must both be filled in in .env (values are never printed)');
  if (url.startsWith('file:')) throw new Error('TURSO_DATABASE_URL must be a libsql:// or https:// URL');
  let host: string;
  try { host = new URL(url).host; } catch { throw new Error('TURSO_DATABASE_URL is not a valid URL'); }
  return { client: createClient({ url, authToken, intMode: 'bigint' }), host };
}
const localClient = (file: string) => createClient({ url: `file:${file}`, intMode: 'bigint' });

function sourceFile(): string {
  const explicit = opt('source');
  const env = process.env.DATABASE_URL?.trim();
  const file = resolve(explicit ?? (env?.startsWith('file:') ? env.slice(5) : 'ordlek.db'));
  if (!existsSync(file)) throw new Error(`local database not found: ${file}`);
  return file;
}
/** Consistent copy of the local database (safe while the dev server is running); the original is only read. */
async function snapshot(file: string): Promise<string> {
  mkdirSync(outDir, { recursive: true });
  const snap = join(outDir, 'local-snapshot.db');
  if (/'/.test(snap)) throw new Error('backup path must not contain quotes');
  const c = createClient({ url: `file:${file}` });
  try { await c.execute(`VACUUM INTO '${snap}'`); } finally { c.close(); }
  const s = localClient(snap);
  const ic = String((await s.execute('PRAGMA integrity_check')).rows[0][0]);
  s.close();
  if (ic !== 'ok') throw new Error(`local snapshot failed integrity_check: ${ic}`);
  log(`Local snapshot: ${snap} (integrity ok)`);
  return snap;
}
function report(data: Record<string, unknown>) {
  mkdirSync(outDir, { recursive: true });
  const f = join(outDir, 'report.json');
  writeFileSync(f, JSON.stringify({ command: cmd, at: new Date().toISOString(), ...data }, (_, v) => (typeof v === 'bigint' ? Number(v) : v), 2));
  log(`Report: ${f}`);
}
function printVerification(v: Verification) {
  const bad = v.tables.filter((t) => t.source !== t.target || t.checksumMatch === false);
  log(`Tables checked: ${v.tables.length}, rows: ${v.tables.reduce((a, t) => a + t.source, 0)} source / ${v.tables.reduce((a, t) => a + t.target, 0)} target`);
  for (const t of bad) log(`  MISMATCH ${t.table}: ${t.source} → ${t.target}${t.checksumMatch === false ? ' (content differs)' : ''}`);
  if (v.missingTables.length) log(`  missing tables: ${v.missingTables.join(', ')}`);
  if (v.missingIndexes.length) log(`  missing indexes: ${v.missingIndexes.join(', ')}`);
  if (v.schemaDiffs.length) log(`  schema differs: ${v.schemaDiffs.join(', ')}`);
  log(`  foreign key violations: ${v.foreignKeyViolations < 0 ? 'could not be checked' : v.foreignKeyViolations}`);
  log(v.ok ? 'VERIFIED: schema, row counts and content match.' : 'NOT VERIFIED: see above.');
}
function requireConfirm(host: string) {
  if (opt('confirm') !== host) throw new Error(`this changes the remote database. Re-run with --confirm=${host} to confirm the target`);
}

async function check() {
  const { client, host } = remote();
  const t0 = Date.now();
  const v = (await client.execute('SELECT sqlite_version() AS v')).rows[0].v;
  log(`Connected to ${host} in ${Date.now() - t0} ms (SQLite ${v}).`);
  const fkPlain = Number((await client.execute('PRAGMA foreign_keys')).rows[0]?.[0] ?? 0);
  const tx = await client.transaction('read');
  const fkTx = Number((await tx.execute('PRAGMA foreign_keys')).rows[0]?.[0] ?? 0);
  tx.close();
  log(`Foreign keys enforced by default: ${fkPlain ? 'yes' : 'no'} (in a transaction: ${fkTx ? 'yes' : 'no'}). The app applies ON DELETE rules itself when they are off.`);
  const tables = await targetTables(client);
  log(tables.length ? `Remote has ${tables.length} application tables (${tables.reduce((a, t) => a + t.rows, 0)} rows).` : 'Remote database is empty: ready for migration.');
  client.close();
}

async function plan() {
  const src = sourceFile();
  const snap = await snapshot(src);
  const s = localClient(snap);
  const p = await planCopy(s);
  log(`Source: ${src}`);
  log(`Would create ${p.tables.length} tables and ${p.indexes.length} indexes, and copy ${p.totalRows} rows:`);
  log(p.tables.filter((t) => t.rows).map((t) => `  ${t.name}: ${t.rows}`).join('\n'));
  // Rehearsal: the exact same copy into a temporary local file, then full verification. Proves the copy without touching the remote.
  const rehearsalFile = join(outDir, 'rehearsal.db');
  const r = localClient(rehearsalFile);
  await copyDatabase(s, r);
  const v = await verifyCopy(s, r);
  log('Rehearsal (local temporary copy):');
  printVerification(v);
  r.close();
  rmSync(rehearsalFile, { force: true });
  let target: { host: string; empty: boolean; tables: number } | null = null;
  if (process.env.TURSO_DATABASE_URL?.trim()) {
    const { client, host } = remote();
    const tt = await targetTables(client);
    target = { host, empty: tt.length === 0, tables: tt.length };
    log(`Remote ${host}: ${tt.length ? `NOT empty (${tt.length} tables): migrate would refuse` : 'empty: migrate can run'}.`);
    client.close();
  } else log('Remote: TURSO_* not filled in yet (only the local rehearsal ran).');
  s.close();
  report({ dryRun: true, source: src, snapshot: snap, tables: p.tables.map((t) => ({ name: t.name, rows: t.rows })), indexes: p.indexes.length, totalRows: p.totalRows, rehearsal: v, target });
  log('Dry run only: nothing was written to the remote database.');
  if (!v.ok) process.exitCode = 1;
}

async function migrate() {
  if (!flag('execute')) {
    log('migrate without --execute is a dry run.');
    return plan();
  }
  const { client: dst, host } = remote();
  requireConfirm(host);
  const src = sourceFile();
  const snap = await snapshot(src);
  const s = localClient(snap);
  const started = Date.now();
  let lastTable = '';
  try {
    const p = await copyDatabase(s, dst, {
      onProgress: (t, n, total) => { if (t !== lastTable || n === total) { lastTable = t; if (n === total) log(`  ${t}: ${n}/${total}`); } },
    });
    log(`Copied ${p.totalRows} rows in ${p.tables.length} tables (${Math.round((Date.now() - started) / 1000)} s). Verifying…`);
    const v = await verifyCopy(s, dst, { checksums: !flag('no-checksums') });
    printVerification(v);
    report({ executed: true, target: host, source: src, snapshot: snap, totalRows: p.totalRows, verification: v });
    if (!v.ok) { process.exitCode = 1; log(`Fix the cause, then: npm run db:turso -- reset --confirm=${host} and run migrate again.`); }
    else log('Done. The app still uses the local database until you set DATABASE_PROVIDER=turso.');
  } catch (e) {
    report({ executed: true, failed: true, target: host, snapshot: snap, error: redactSecrets(e instanceof Error ? e.message : String(e)) });
    throw new Error(`${e instanceof Error ? e.message : e}. The local database is unchanged. If the remote now holds a partial copy: npm run db:turso -- reset --confirm=${host}`);
  } finally { s.close(); dst.close(); }
}

async function verify() {
  const { client: dst, host } = remote();
  const src = opt('source') ? sourceFile() : await snapshot(sourceFile());
  const s = localClient(src);
  log(`Comparing ${host} with ${src}`);
  const v = await verifyCopy(s, dst, { checksums: !flag('no-checksums') });
  printVerification(v);
  report({ target: host, source: src, verification: v });
  if (!v.ok) process.exitCode = 1;
  s.close(); dst.close();
}

async function reset() {
  const { client: dst, host } = remote();
  requireConfirm(host);
  const s = localClient(await snapshot(sourceFile()));
  const dropped = await resetTarget(s, dst);
  log(dropped.length ? `Dropped ${dropped.length} tables from ${host}.` : 'Nothing to drop.');
  report({ target: host, dropped });
  s.close(); dst.close();
}

async function pull() {
  const out = opt('out');
  if (!out) throw new Error('give a new file: --out=ordlek-from-turso.db');
  const file = resolve(out);
  if (existsSync(file)) throw new Error(`${file} already exists: choose a new file name (existing files are never overwritten)`);
  const { client: srcRemote, host } = remote();
  const dst = localClient(file);
  log(`Copying ${host} → ${file}`);
  const p = await copyDatabase(srcRemote, dst);
  const v = await verifyCopy(srcRemote, dst, { checksums: !flag('no-checksums') });
  printVerification(v);
  report({ pulledFrom: host, file, totalRows: p.totalRows, verification: v });
  log(`To use it locally: stop the server, set DATABASE_PROVIDER=local and DATABASE_URL=file:${file}`);
  if (!v.ok) process.exitCode = 1;
  srcRemote.close(); dst.close();
}

const commands: Record<string, () => Promise<void>> = { check, plan, migrate, verify, reset, pull };
try {
  if (!commands[cmd]) throw new Error(`unknown command "${cmd}" (check, plan, migrate, verify, reset, pull)`);
  await commands[cmd]();
} catch (e) {
  console.error(`Error: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
  process.exitCode = 1;
}
