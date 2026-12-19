// Node entry: serves the API and (in production) the built frontend from dist/.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { buildApp } from './app.ts';
import { db, migrate } from './db.ts';
import { seedIfEmpty } from './scripts/seed-lib.ts';

await migrate(db());
await seedIfEmpty(db());
const app = buildApp();
if (process.env.NODE_ENV === 'production') {
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', serveStatic({ path: './dist/index.html' }));
}
const port = Number(process.env.PORT ?? 8790);
serve({ fetch: app.fetch, port });
console.log(`Ordlek API on http://localhost:${port}`);
