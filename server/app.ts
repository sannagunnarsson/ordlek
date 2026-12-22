import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { HttpError } from './http.ts';
import { account } from './routes/account.ts';
import { play } from './routes/play.ts';
import { social } from './routes/social.ts';
import { practice } from './routes/practice.ts';
import { lexicon } from './routes/lexicon.ts';
import { input } from './routes/input.ts';
import { notifications } from './routes/notifications.ts';
import { reports } from './routes/reports.ts';
import { cron } from './routes/cron.ts';
import { all, db, redactSecrets } from './db.ts';
import { getProvider } from './ai/index.ts';
import { LANGUAGES } from '../shared/languages.ts';
import { observe, routeOf, log } from './observe.ts';

// Word counts and sources change only when reference data is reseeded. Counting reads every vocabulary row (~25,000,
// billed per row on a metered database) and every app start calls /api/meta, so the result is kept for 10 minutes.
const META_TTL_MS = 10 * 60_000;
let metaCache: { at: number; db: unknown; value: Promise<{ counts: { lang: string; n: number }[]; sources: unknown[] }> } | null = null;
function referenceMeta() {
  const q = db();
  if (!metaCache || metaCache.db !== q || Date.now() - metaCache.at > META_TTL_MS) {
    const value = Promise.all([
      all<{ lang: string; n: number }>(q, 'SELECT lang, COUNT(*) AS n FROM vocabulary GROUP BY lang'),
      all(q, 'SELECT id, name, url, license, license_url AS licenseUrl, attribution, used_for AS usedFor FROM vocab_sources'),
    ]).then(([counts, sources]) => ({ counts, sources }));
    metaCache = { at: Date.now(), db: q, value };
    value.catch(() => { metaCache = null; }); // a failed read is retried on the next request
  }
  return metaCache.value;
}

export function buildApp() {
  const app = new Hono();
  app.use('*', observe());
  app.use('*', secureHeaders({
    // Everything is self-hosted (fonts, illustrations, scripts). 'unsafe-inline' styles only for React style attributes.
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'", 'data:'], connectSrc: ["'self'"], manifestSrc: ["'self'"], workerSrc: ["'self'"],
      objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
  }));

  // CSRF guard: state-changing API calls must be same-origin JSON requests.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const ct = c.req.header('content-type') ?? '';
      const origin = c.req.header('origin');
      // Behind a proxy (Vite in dev, a platform edge in prod) the original host arrives as X-Forwarded-Host.
      // A cross-site page can't set that header on a JSON request without a CORS preflight, which we never allow.
      const hosts = [c.req.header('x-forwarded-host'), c.req.header('host')].filter(Boolean).map((h) => h!.split(',')[0].trim());
      if (!ct.includes('application/json')) return c.json({ error: 'json_required' }, 415);
      let originHost: string | null = null;
      try {
        originHost = origin ? new URL(origin).host : null;
      } catch {
        originHost = 'invalid'; // e.g. "null" from sandboxed frames
      }
      if (originHost && hosts.length && !hosts.includes(originHost)) return c.json({ error: 'cross_origin' }, 403);
    }
    await next();
  });

  // Liveness for the platform health check. No database query: the process only listens after the database answered
  // at startup, and a check every few seconds would otherwise count against the database's free quota.
  app.get('/api/health', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ status: 'ok' });
  });

  app.get('/api/meta', async (c) => {
    const p = getProvider();
    const { counts, sources } = await referenceMeta();
    return c.json({
      ai: p ? { provider: p.name, model: p.model } : null,
      languages: Object.values(LANGUAGES).map((l) => ({ ...l, words: Number(counts.find((x) => x.lang === l.code)?.n ?? 0) })),
      sources,
    });
  });

  app.route('/api', cron); // first: it has its own secret, and some of the others require a session for everything below /api
  app.route('/api', account);
  app.route('/api', play);
  app.route('/api', social);
  app.route('/api', practice);
  app.route('/api', lexicon);
  app.route('/api', input);
  app.route('/api', notifications);
  app.route('/api', reports);

  app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'not_found' }, 404) : c.text('Not found', 404)));
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, detail: err.detail ?? null }, err.status as 400);
    // Route pattern, not the real path (no usernames/ids from the URL); the message is redacted. The request id is also
    // returned to the client, so a reported problem can be matched to this line.
    const requestId = (c.get('requestId' as never) as string | undefined) ?? null;
    log('server_error', { requestId, route: routeOf(c), error: err instanceof Error ? err.name : 'Error', message: redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 300) });
    return c.json({ error: 'server_error', requestId }, 500);
  });
  return app;
}
