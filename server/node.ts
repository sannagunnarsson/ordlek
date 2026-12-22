// Node entry: serves the API and (in production) the built frontend from dist/, on one port.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from 'hono';
import { buildApp } from './app.ts';
import { db, get, migrate, resolveDbConfig, describeDb, redactSecrets } from './db.ts';
import { settleNotifications } from './services/notifications.ts';
import { startReminderCheck } from './services/reminders.ts';
import { seedIfEmpty } from './scripts/seed-lib.ts';

// The database must work before the server accepts requests. No fallback: a misconfigured or unreachable database
// stops the process with a message that never contains credentials.
const fail = (what: string, e: unknown) => {
  console.error(`[db] ${what}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
  process.exit(1);
};
let config: ReturnType<typeof resolveDbConfig>;
try { config = resolveDbConfig(); } catch (e) { fail('configuration error', e); throw e; }
console.log(`Database: ${describeDb(config)}`);
try {
  // A remote database without the schema is a new, empty one. Starting on it would seed fresh vocabulary and make it
  // look like a working, empty app while the real data is still in the local file: migrate the data first
  // (npm run db:turso), or set ORDLEK_INIT_EMPTY_DB=1 to deliberately start a brand-new database.
  if (config.provider !== 'local' && process.env.ORDLEK_INIT_EMPTY_DB !== '1'
    && !(await get(db(), "SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = '_migrations'"))) {
    throw new Error('the remote database is empty. Run the data migration first (npm run db:turso -- --execute), or set ORDLEK_INIT_EMPTY_DB=1 to start a new, empty database');
  }
  await migrate(db());
  await seedIfEmpty(db());
} catch (e) {
  fail('startup failed', e);
}
const app = buildApp();
const prod = process.env.NODE_ENV === 'production';
if (prod) {
  // One service: the API and the built frontend from the same origin (no CORS, same cookies). Build with npm run build:web.
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (!existsSync(join(dist, 'index.html'))) {
    console.error('[web] dist/index.html is missing: run npm run build:web before npm start');
    process.exit(1);
  }
  const root = relative(process.cwd(), dist) || '.';
  // Vite's hashed files never change: cache them for a year. Everything else is revalidated so a deploy shows up at once.
  const cacheFor = (path: string) => (path.includes('/assets/') ? 'public, max-age=31536000, immutable'
    : /\.(html|js|webmanifest)$/.test(path) ? 'no-cache' : 'public, max-age=86400');
  // path is the file actually sent, which may be the .br/.gz copy: judge it by the original name.
  const onFound = (path: string, c: Context) => { c.header('Cache-Control', cacheFor(path.replace(/\.(br|gz|zst)$/, ''))); };
  app.use('/*', serveStatic({ root, precompressed: true, onFound }));
  // SPA routing: page paths (no file extension) get index.html so a refresh on /groups/123 works. API paths and missing
  // files keep their 404, so a stale script reference never receives HTML.
  app.get('*', async (c, next) => {
    if (c.req.path.startsWith('/api/') || /\.[a-z0-9]+$/i.test(c.req.path)) return next();
    return serveStatic({ root, path: 'index.html', precompressed: true, onFound })(c, next);
  });
}
const port = Number(process.env.PORT ?? 8790);
// Production binds all interfaces (Render routes to 0.0.0.0:$PORT); development keeps Node's default.
const hostname = process.env.HOST ?? (prod ? '0.0.0.0' : undefined);
const server = serve({ fetch: app.fetch, port, hostname });
console.log(`Ordlek ${prod ? 'production' : 'development'} server listening on ${hostname ?? 'localhost'}:${port}`);

startReminderCheck();

// Render sends SIGTERM before a restart, deploy or spin-down: stop accepting requests and let open ones finish.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    console.log(`[server] ${sig}: shutting down`);
    // Notifications on their way out are finished too; the timer below caps the wait.
    server.close(() => void settleNotifications().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
