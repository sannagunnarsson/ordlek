// Production deployment guards: no file database on an ephemeral host, no destructive migration on an existing
// database without an opt-in, client addresses behind a proxy, and the health endpoint. All local.
import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { all, makeClient, migrate, resolveDbConfig, isDestructiveSql, DbConfigError } from '../../server/db.ts';
import { clientIp } from '../../server/auth.ts';
import { freshApp } from './helpers.ts';

const TOKEN = 'eyJhbGciOiJFZERTQSJ9.fake-test-token-value.sig';
const tmpDb = () => makeClient(`file:${join(mkdtempSync(join(tmpdir(), 'ordlek-prod-')), 'x.db')}`);

describe('database on an ephemeral host', () => {
  it('refuses any file database on Render and accepts Turso', () => {
    expect(() => resolveDbConfig({ RENDER: 'true', NODE_ENV: 'production', DATABASE_PROVIDER: 'local' })).toThrow(DbConfigError);
    expect(() => resolveDbConfig({ RENDER: 'true', DATABASE_URL: 'file:/tmp/x.db' })).toThrow(/temporary/);
    expect(() => resolveDbConfig({ RENDER: 'true' })).toThrow(DbConfigError); // the development default is a file too
    expect(resolveDbConfig({ RENDER: 'true', NODE_ENV: 'production', DATABASE_PROVIDER: 'turso', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: TOKEN }))
      .toMatchObject({ provider: 'turso' });
  });
});

describe('destructive migrations', () => {
  const saved = process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION;
  afterEach(() => {
    if (saved === undefined) delete process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION;
    else process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION = saved;
  });

  it('recognises statements that drop or delete data, ignoring comments', () => {
    expect(isDestructiveSql('DROP TABLE users;')).toBe(true);
    expect(isDestructiveSql('ALTER TABLE users DROP COLUMN email;')).toBe(true);
    expect(isDestructiveSql('delete from sessions where 1')).toBe(true);
    expect(isDestructiveSql('CREATE TABLE x (a TEXT); CREATE INDEX x_a ON x(a);')).toBe(false);
    expect(isDestructiveSql('-- DROP TABLE users\nCREATE TABLE y (a TEXT);')).toBe(false);
    expect(isDestructiveSql('/* DELETE FROM users */ ALTER TABLE y ADD COLUMN b TEXT;')).toBe(false);
  });

  it('a new database runs its whole history; an existing one stops before a destructive step until allowed', async () => {
    const fresh = tmpDb();
    await migrate(fresh);
    expect((await all(fresh, 'SELECT name FROM _migrations')).length).toBeGreaterThan(2);

    // an existing database at 001: the next pending migration (002) rebuilds a table
    const old = tmpDb();
    await old.executeMultiple(readFileSync(new URL('../../server/migrations/001_init.sql', import.meta.url), 'utf8'));
    await old.execute('CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    await old.execute("INSERT INTO _migrations VALUES ('001_init.sql', 'x')");
    delete process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION;
    await expect(migrate(old)).rejects.toThrow(/refusing destructive migration 002_/);
    expect((await all(old, 'SELECT name FROM _migrations')).length).toBe(1); // nothing ran

    process.env.ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION = '1';
    await migrate(old);
    expect((await all(old, 'SELECT name FROM _migrations')).length).toBeGreaterThan(2);
  });
});

describe('client address behind a proxy', () => {
  const keys = ['TRUST_PROXY', 'CLIENT_IP_HEADER'] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  afterEach(() => keys.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))));
  const ctx = (h: Record<string, string>) => ({ req: { header: (n: string) => h[n.toLowerCase()] }, env: { incoming: { socket: { remoteAddress: '10.0.0.9' } } } });

  it('ignores forwarding headers unless the proxy is trusted', () => {
    delete process.env.TRUST_PROXY;
    process.env.CLIENT_IP_HEADER = 'cf-connecting-ip';
    expect(clientIp(ctx({ 'x-forwarded-for': '1.1.1.1', 'cf-connecting-ip': '2.2.2.2' }))).toBe('10.0.0.9');
  });

  it('prefers the configured edge header, then the right-most forwarded address', () => {
    process.env.TRUST_PROXY = '1';
    process.env.CLIENT_IP_HEADER = 'cf-connecting-ip';
    expect(clientIp(ctx({ 'x-forwarded-for': '6.6.6.6, 3.3.3.3', 'cf-connecting-ip': '2.2.2.2' }))).toBe('2.2.2.2');
    expect(clientIp(ctx({ 'x-forwarded-for': '6.6.6.6, 3.3.3.3' }))).toBe('3.3.3.3');
    delete process.env.CLIENT_IP_HEADER;
    expect(clientIp(ctx({ 'x-forwarded-for': '6.6.6.6, 3.3.3.3', 'cf-connecting-ip': '2.2.2.2' }))).toBe('3.3.3.3');
  });
});

describe('health endpoint', () => {
  it('answers without a session, uncached', async () => {
    const { app } = await freshApp();
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
