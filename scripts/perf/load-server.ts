// Load-test server: the real API on a NEW local SQLite file, never a remote database. Started by load-test.ts.
//
// Environment (set by load-test.ts; nothing is read from .env):
//   DATABASE_URL        file:… only (assertLocalDb refuses anything else)
//   PORT                port to listen on
//   PERF_RTT_MS         simulated database round trip per statement/batch/transaction step (default 0)
//   MOCK_AI_LATENCY_MS  if set, a MOCK AI provider answers after this many ms (no network call, no cost). Unset = AI off.
//   PERF_STATS_FILE     on SIGUSR2 the server writes event-loop delay, memory, DB and mock-AI counters here, then resets them
import { serve } from '@hono/node-server';
import { writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { assertLocalDb, instrument } from './lib.ts';

const url = process.env.DATABASE_URL ?? '';
assertLocalDb(url);
for (const k of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'DATABASE_AUTH_TOKEN']) delete process.env[k];
process.env.DATABASE_PROVIDER = 'local';
process.env.AI_PROVIDER = 'none'; // the real providers stay off; only the mock below can be installed

const root = new URL('../../', import.meta.url).pathname;
const { makeClient, migrate, setDb } = await import(`${root}server/db.ts`);
const { seedIfEmpty } = await import(`${root}server/scripts/seed-lib.ts`);
const { buildApp } = await import(`${root}server/app.ts`);
const { setProvider } = await import(`${root}server/ai/index.ts`);

const { createClient } = await import('@libsql/client');
const { pct } = await import('./lib.ts');
// Set up the schema and reference data with the app's own client, then serve through a pooled client whose writes are
// serialized like a remote single-writer database (see instrument: serializeWrites) and delayed by PERF_RTT_MS.
const setup = makeClient(url);
await migrate(setup);
await seedIfEmpty(setup);
setup.close();
const raw = createClient({ url, concurrency: 32 });
await raw.execute('PRAGMA journal_mode = WAL');
const ins = instrument(raw, Number(process.env.PERF_RTT_MS ?? 0), { serializeWrites: true });
setDb(ins.client);

// --- mock AI: same interface as the real providers, answers with schema-valid JSON after a fixed delay ----------------
const ai = { calls: 0, inChars: 0, outChars: 0 };
const aiLatency = process.env.MOCK_AI_LATENCY_MS;
if (aiLatency !== undefined && aiLatency !== '') {
  const ms = Number(aiLatency);
  setProvider({
    name: 'mock',
    model: 'mock',
    async json(task: { system: string; input: unknown; schema: { required?: string[] }; maxTokens: number }) {
      await new Promise((r) => setTimeout(r, ms));
      const req = task.schema.required ?? [];
      const out = req.includes('confidence')
        ? { verdict: 'correct', explanation: 'Mock grade.', suggested: 'Mock suggestion.', mistakes: [], confidence: 0.9 }
        : req.includes('hasIssues')
          ? { hasIssues: false, corrected: String((task.input as { sentence?: string })?.sentence ?? ''), issues: [], summary: 'Mock.' }
          : { verdict: 'correct', explanation: 'Mock.' };
      ai.calls++;
      ai.inChars += task.system.length + JSON.stringify(task.input).length + JSON.stringify(task.schema).length;
      ai.outChars += JSON.stringify(out).length;
      return out;
    },
  });
} else {
  setProvider(null);
}

const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
process.on('SIGUSR2', () => {
  const b = ins.take();
  const m = process.memoryUsage();
  writeFileSync(process.env.PERF_STATS_FILE ?? '/dev/null', JSON.stringify({
    eventLoopP99Ms: loop.percentile(99) / 1e6,
    eventLoopMaxMs: loop.max / 1e6,
    rssMb: m.rss / 2 ** 20,
    heapUsedMb: m.heapUsed / 2 ** 20,
    db: { statements: b.statements, roundTrips: b.roundTrips, rows: b.rows, transactions: b.transactions, batches: b.batches },
    writeLock: (() => { const l = ins.lockStats(); return { top: l.top, writes: l.waits.length, waitP50Ms: pct(l.waits, 50), waitP95Ms: pct(l.waits, 95), waitMaxMs: l.waits.length ? Math.max(...l.waits) : 0 }; })(),
    ai: { ...ai },
  }));
  loop.reset();
  ai.calls = 0; ai.inChars = 0; ai.outChars = 0;
});

const port = Number(process.env.PORT ?? 0);
serve({ fetch: buildApp().fetch, port, hostname: '127.0.0.1' }, (info) => console.log(`LISTENING ${info.port}`));
process.once('SIGTERM', () => process.exit(0));
