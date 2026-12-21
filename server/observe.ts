// Privacy-conscious request monitoring, written to stdout as one JSON object per line (Render keeps the logs; no paid
// service). What is logged: method, the matched ROUTE PATTERN (/api/lexicon/:id, never the real path, so usernames and
// ids in URLs stay out), status, duration and a random request id. Never: user ids, usernames, emails, IP addresses,
// cookies, query strings or request/response bodies. Error messages pass through redactSecrets().
//
//   LOG_SLOW_MS          a request slower than this is logged on its own line (default 1500; 0 = off)
//   LOG_SUMMARY_MINUTES  every N minutes: request counts, p50/p95 per route, 5xx count, memory, event-loop delay
//                        (default 15; 0 = off). Nothing is logged for a quiet interval.
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { monitorEventLoopDelay } from 'node:perf_hooks';

export const log = (event: string, fields: Record<string, unknown>) => {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));
};

const MAX_SAMPLES = 2000; // per route per interval: bounded memory whatever the traffic
interface RouteStats { n: number; errors: number; ms: number[] }
const stats = new Map<string, RouteStats>();
let loop: ReturnType<typeof monitorEventLoopDelay> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

/** The matched route pattern, e.g. "GET /api/lexicon/:id". Unmatched paths are grouped so they cannot leak input. */
export function routeOf(c: Context): string {
  // The last matched route that is a handler (middleware is registered for ALL methods on wildcard paths).
  let p = '';
  try { p = matchedRoutes(c).filter((r) => r.method !== 'ALL' && !r.path.endsWith('*')).at(-1)?.path ?? ''; } catch { /* none */ }
  if (!p) p = c.req.path.startsWith('/api/') ? '/api/(unmatched)' : '(static)';
  return `${c.req.method} ${p}`;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]);
};

export function summarize(reset = true) {
  const routes = [...stats].map(([route, s]) => ({ route, n: s.n, errors: s.errors, p50: pct(s.ms, 50), p95: pct(s.ms, 95) }))
    .sort((a, b) => b.n - a.n);
  const mem = process.memoryUsage();
  const out = {
    requests: routes.reduce((a, r) => a + r.n, 0),
    errors5xx: routes.reduce((a, r) => a + r.errors, 0),
    routes: routes.slice(0, 25),
    rssMb: Math.round(mem.rss / 2 ** 20),
    heapMb: Math.round(mem.heapUsed / 2 ** 20),
    eventLoopP99Ms: loop ? Math.round(loop.percentile(99) / 1e6) : null,
  };
  if (reset) { stats.clear(); loop?.reset(); }
  return out;
}

/** Hono middleware: times every request and records it under its route pattern. */
export function observe(): MiddlewareHandler {
  const slowMs = Number(process.env.LOG_SLOW_MS ?? 1500);
  const minutes = Number(process.env.LOG_SUMMARY_MINUTES ?? 15);
  if (minutes > 0 && !timer) {
    loop = monitorEventLoopDelay({ resolution: 20 });
    loop.enable();
    timer = setInterval(() => {
      const s = summarize();
      if (s.requests) log('summary', { minutes, ...s });
    }, minutes * 60_000);
    timer.unref();
  }
  return async (c, next) => {
    const t0 = performance.now();
    const requestId = crypto.randomUUID().slice(0, 8);
    c.set('requestId' as never, requestId as never);
    c.header('X-Request-Id', requestId);
    try {
      await next();
    } finally {
      const ms = performance.now() - t0;
      const route = routeOf(c);
      const status = c.res.status;
      const s = stats.get(route) ?? { n: 0, errors: 0, ms: [] };
      s.n++;
      if (status >= 500) s.errors++;
      if (s.ms.length < MAX_SAMPLES) s.ms.push(ms);
      stats.set(route, s);
      if (slowMs > 0 && ms >= slowMs) log('slow_request', { requestId, route, status, ms: Math.round(ms) });
    }
  };
}
