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
export function instrument(client: Client, rttMs = 0, opts: { serializeWrites?: boolean } = {}) {
  let bucket = newBucket();
  // serializeWrites models a remote single-writer database (Turso): reads run in parallel, writes wait their turn in
  // an async queue, and an interactive transaction holds the write lock from BEGIN to COMMIT (round trips included).
  // Without it, a local file with several connections fails overlapping writes with SQLITE_BUSY.
  let chain: Promise<void> = Promise.resolve();
  let waiting = 0;
  const lockWaits: number[] = [];
  const holds = new Map<string, { n: number; ms: number; max: number }>();
  const acquire = async (label = ''): Promise<() => void> => {
    if (!opts.serializeWrites) return () => undefined;
    let release!: () => void;
    const prev = chain;
    chain = new Promise<void>((r) => { release = r; });
    const t0 = performance.now();
    waiting++;
    await prev;
    waiting--;
    lockWaits.push(performance.now() - t0);
    const h0 = performance.now();
    return () => {
      const ms = performance.now() - h0;
      const k = label.slice(0, 140);
      const e = holds.get(k) ?? { n: 0, ms: 0, max: 0 };
      e.n++; e.ms += ms; e.max = Math.max(e.max, ms);
      holds.set(k, e);
      release();
    };
  };
  const isWrite = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE)\b)/i.test(sql);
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
        // A single statement holds the lock only while it runs on the server, not during the network round trip.
        await wait();
        const release = isWrite(sqlOf(s)) ? await acquire(norm(sqlOf(s))) : () => undefined;
        let r: { rows: unknown[] };
        try {
          r = await (target.execute as (a: unknown, b?: unknown) => Promise<{ rows: unknown[] }>)(s, args);
        } finally { release(); }
        bucket.roundTrips++;
        note(sqlOf(s), r.rows.length);
        return r;
      };
      if (prop === 'batch') return async (stmts: InStatement[], mode?: unknown) => {
        await wait();
        const release = mode === 'read' ? () => undefined : await acquire(`batch ${norm(sqlOf(stmts[0]))}`);
        let rs: { rows: unknown[] }[];
        try {
          rs = await (target.batch as (a: unknown, b?: unknown) => Promise<{ rows: unknown[] }[]>)(stmts, mode);
        } finally { release(); }
        bucket.roundTrips++;
        bucket.batches++;
        stmts.forEach((s, i) => note(sqlOf(s), rs[i]?.rows.length ?? 0));
        return rs;
      };
      if (prop === 'transaction') return async (mode?: unknown) => {
        // An interactive transaction holds the lock from BEGIN until COMMIT, including every round trip in between.
        await wait();
        const release = mode === 'read' ? () => undefined : await acquire(`tx ${(new Error().stack ?? '').split('\n').filter((l) => l.includes('/server/') && !l.includes('/server/db.ts')).map((l) => l.trim().replace(/\(.*\/server\//, '(')).slice(0, 2).join(' < ')}`);
        let done = false;
        const finish = () => { if (!done) { done = true; release(); } };
        let t: Record<string, unknown>;
        try {
          t = await (target.transaction as unknown as (m?: unknown) => Promise<Record<string, unknown>>)(mode);
        } catch (e) { finish(); throw e; }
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
            if (p === 'commit' || p === 'rollback') return async () => {
              try { await wait(); bucket.roundTrips++; return await (tt[p] as () => Promise<void>)(); } finally { finish(); }
            };
            if (p === 'close') return () => { try { (tt.close as () => void)(); } finally { finish(); } };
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
    /** Write-lock waits (ms) since the last call, and how many writers are queued right now. */
    lockStats() {
      const w = lockWaits.splice(0);
      const top = [...holds].sort((a, b) => b[1].ms - a[1].ms).slice(0, 8).map(([k, v]) => ({ k, n: v.n, totalMs: Math.round(v.ms), maxMs: Math.round(v.max) }));
      holds.clear();
      return { waits: w, queued: waiting, top };
    },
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
