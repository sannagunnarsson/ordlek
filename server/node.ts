// Node entry: serves the API and (in production) the built frontend from dist/.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { buildApp } from './app.ts';
import { db, get, migrate, resolveDbConfig, describeDb, redactSecrets } from './db.ts';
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
if (process.env.NODE_ENV === 'production') {
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', serveStatic({ path: './dist/index.html' }));
}
const port = Number(process.env.PORT ?? 8790);
serve({ fetch: app.fetch, port });
console.log(`Ordlek API on http://localhost:${port}`);
