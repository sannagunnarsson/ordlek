// Shared helpers for the local performance tools (db-audit.ts, load-test.ts). Local, isolated databases only.
import type { Client, InStatement } from '@libsql/client';

/** Refuses anything but a local file database: these tools must never touch production. */
export function assertLocalDb(url: string) {
  if (!url.startsWith('file:')) throw new Error(`Refusing to run against ${url.split(':')[0]}: performance tools only use a local file database`);
  if (process.env.DATABASE_PROVIDER?.toLowerCase() === 'turso') throw new Error('DATABASE_PROVIDER=turso is set: refusing to run');
}

export interface QueryStat { sql: string; calls: number; rows: number }
export interface Bucket { statements: number; roundTrips: number; rows: number; batches: number; transactions: number; queries: Map<string, QueryStat> }
export const newBucket = (): Bucket => ({ statements: 0, roundTrips: 0, rows: 0, batches: 0, transactions: 0, queries: new Map() });

const norm = (sql: string) => sql.replace(/\s+/g, ' ').replace(/\(\?(, \?)+\)/g, '(?…)').trim();

/**
 * Wraps a libSQL client so every statement is counted into the current bucket: statements, round trips (one per
 * execute or batch; an interactive transaction costs begin + each statement + commit), and rows returned.
 * Rows *returned* is a lower bound for rows *read* (what Turso bills); full scans are found with EXPLAIN QUERY PLAN.
 */
export function instrument(client: Client, rttMs = 0) {
  let bucket = newBucket();
  // Simulated network round trip (a remote database): each execute/batch/BEGIN/COMMIT waits rttMs. Parallel calls
  // overlap, so a request's wall time shows its sequential chain of round trips.
  const wait = () => (rttMs > 0 ? new Promise((r) => setTimeout(r, rttMs)) : Promise.resolve());
  const note = (sql: string, rows: number) => {
    bucket.statements++;
    bucket.rows += rows;
    const k = norm(sql);
    const q = bucket.queries.get(k) ?? { sql: k, calls: 0, rows: 0 };
    q.calls++;
    q.rows += rows;
    bucket.queries.set(k, q);
  };
  const sqlOf = (s: InStatement) => (typeof s === 'string' ? s : s.sql);
  const proxy = new Proxy(client, {
    get(target, prop, recv) {
      if (prop === 'execute') return async (s: InStatement, args?: unknown) => {
        await wait();
        const r = await (target.execute as (a: unknown, b?: unknown) => Promise<{ rows: unknown[] }>)(s, args);
        bucket.roundTrips++;
        note(sqlOf(s), r.rows.length);
        return r;
      };
      if (prop === 'batch') return async (stmts: InStatement[], mode?: unknown) => {
        await wait();
        const rs = await (target.batch as (a: unknown, b?: unknown) => Promise<{ rows: unknown[] }[]>)(stmts, mode);
        bucket.roundTrips++;
        bucket.batches++;
        stmts.forEach((s, i) => note(sqlOf(s), rs[i]?.rows.length ?? 0));
        return rs;
      };
      if (prop === 'transaction') return async (mode?: unknown) => {
        await wait();
        const t = await (target.transaction as unknown as (m?: unknown) => Promise<Record<string, unknown>>)(mode);
        bucket.transactions++;
        bucket.roundTrips++; // BEGIN
        return new Proxy(t, {
          get(tt, p) {
            if (p === 'execute') return async (s: InStatement) => {
              await wait();
              const r = await (tt.execute as (a: unknown) => Promise<{ rows: unknown[] }>)(s);
              bucket.roundTrips++;
              note(sqlOf(s), r.rows.length);
              return r;
            };
            if (p === 'commit' || p === 'rollback') return async () => { await wait(); bucket.roundTrips++; return (tt[p] as () => Promise<void>)(); };
            const v = tt[p as string];
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(tt) : v;
          },
        });
      };
      const v = Reflect.get(target, prop, recv);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return {
    client: proxy as Client,
    /** Starts a new bucket and returns the previous one. */
    take(): Bucket { const b = bucket; bucket = newBucket(); return b; },
    setRtt(ms: number) { rttMs = ms; },
  };
}

/** In-process HTTP client for a Hono app (no network), with a cookie jar. */
export class Agent {
  cookie = '';
  app: { request: (url: string, init: RequestInit) => Response | Promise<Response> };
  ip: string;
  constructor(app: Agent['app'], ip = '198.51.100.7') {
    this.app = app;
    this.ip = ip;
  }
  async req(method: string, path: string, body?: unknown) {
    const res = await this.app.request(`http://localhost${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: this.cookie, origin: 'http://localhost', host: 'localhost', 'x-forwarded-for': this.ip },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: (await res.json().catch(() => null)) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  put = (p: string, b: unknown) => this.req('PUT', p, b);
}

export const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
