# Load test (Phase 8)

Measured on 2026-12-20, branch `iteration-6-review`, on an Apple M1 (8 cores, 16 GB) running Node v26. **Local only.** The test never touches production: the server reads no `.env`, and `assertLocalDb` refuses any database URL that is not `file:`.

## How it works

`scripts/perf/load-test.ts` sets up a test run and then simulates learners:

1. **Starts the test server.** It launches `scripts/perf/load-server.ts`, the real API, as a child process. The server uses a new temporary SQLite file and gets a minimal environment.
2. **Simulates the database network.**
   - Every database call waits a simulated round trip (`--rtt`, default 30 ms, roughly Render Frankfurt → Turso Stockholm).
   - Writes are serialized like a single-writer remote database: reads run in parallel, writes queue.
   - An interactive transaction holds the write lock from BEGIN to COMMIT, round trips included, as it would on Turso.
3. **Optional mock AI** (`--ai-latency <ms>`). It returns schema-valid answers after a delay. There is no network call and no cost.
4. **Prepares the learners.** It registers learners across 6 languages and puts them in groups of 6.
5. **Runs the stages.** Each stage runs N concurrent learners for 30 s.
   - Each learner works through a day: me → today → 3 word answers → group matches → 2 solo sentences → stats → practice overview → a 10-card practice session (answer, finish) → groups → word details. It repeats the browsing part afterwards.
   - Each learner pauses 1–3 s between actions (about 0.37 requests/s per learner). Real learners are usually slower, so this is a conservative load.
6. **Measures:**
   - per-request latency and HTTP errors;
   - server CPU (from `ps`) and peak RSS;
   - event-loop delay;
   - time spent waiting for the write lock;
   - mock AI calls.

```bash
node scripts/perf/load-test.ts --levels 5,10,25,50,100,250,500,1000 --duration 30 --out /tmp/load
node scripts/perf/load-test.ts --levels 50,250 --ai-latency 1500     # with the mock AI
```

## Results (AI off, as in production)

| Concurrent learners | Req/s | P50 | P95 | P99 | Error rate | CPU avg / peak (1 core = 100%) | Peak RSS | Event-loop p99 |
|---|---|---|---|---|---|---|---|---|
| 5 | 2.4 | 199 ms | 320 ms | 331 ms | 0% | 5% / 19% | 217 MB | 15 ms |
| 10 | 4.3 | 195 ms | 301 ms | 332 ms | 0% | 6% / 19% | 238 MB | 16 ms |
| 25 | 11.6 | 196 ms | 302 ms | 330 ms | 0% | 11% / 22% | 258 MB | 19 ms |
| 50 | 22.2 | 196 ms | 304 ms | 331 ms | 0% | 19% / 39% | 239 MB | 22 ms |
| 100 | 44.7 | 196 ms | 310 ms | 336 ms | 0% | 28% / 51% | 274 MB | 24 ms |
| 250 | 112.8 | 195 ms | 319 ms | 340 ms | 0% | 41% / 59% | 292 MB | 23 ms |
| 500 | 217.3 | 216 ms | 377 ms | 442 ms | 0% | 68% / 108% | 323 MB | 33 ms |
| 1000 | 336.1 | 548 ms | 2290 ms | 9212 ms | 0.72% | 95% / 118% | 377 MB | 123 ms |

How to read the table:

- **The ~200 ms floor** is the simulated database latency: a typical request makes 5–7 sequential round trips of 30 ms.
- **At 1,000 learners** the single Node process is CPU-bound. The 0.72% errors are connections that failed or timed out, and the load generator itself ran on the same machine.
- **Write-lock wait was 0 ms at every level.**
- **CPU cost per request falls to 2.8–3.7 ms** once the process is busy.

**Memory.** Peak RSS was 533 MB once, at the very start of a run, while the server seeded an empty database. That only happens on a brand-new database. Under load, RSS was 217–377 MB with a 70–120 MB heap.

## Bottleneck found and fixed

The first run showed P95 at 2.3 s with 25 learners and 8.4 s with 100, and write-lock waits up to 9 s.

**Cause.** Two interactive transactions held the write lock for 100–160 ms each, because they waited on 5–6 network round trips between BEGIN and COMMIT:

- recording a word answer;
- creating a group's daily pairings.

Turso has one writer per database, so every other write queued behind them.

**Fix.** Both are now single atomic batches. Commit 4ec66c2 has the details, and `tests/unit/db-efficiency.test.ts` covers correctness under concurrency. Result at 100 learners:

| | Before | After |
|---|---|---|
| P95 | 8.4 s | 0.31 s |
| Write-lock wait | 8.1 s | 0 ms |
| Throughput | 14 req/s | 45 req/s |

**A related local-mode bug.** With several connections to a local SQLite file, overlapping writes failed with `SQLITE_BUSY`. The driver waits synchronously, which blocks the event loop. Local file databases now use one connection. Production (Turso) does not use this code path.

## With the mock AI (1.5 s per call)

| Concurrent learners | P50 | P95 | Errors | AI calls |
|---|---|---|---|---|
| 50 | 194 ms | 1.80 s | 0% | 204 |
| 250 | 176 ms | 1.78 s | 0% | 201 |

- **Slow AI doesn't block the server.** Requests that wait on the AI take as long as the AI does. Everything else stays at the normal latency.
- **The global daily cap stopped AI use.** `AI_DAILY_GLOBAL_LIMIT`, default 400 calls/day, cut AI calls off after about 400 calls across both stages. The app then falls back to dictionary or self-assessment.
- **Call size:** about 1,400 characters per call, roughly 400–500 input tokens.

## Response sizes

API responses are small. At 50 learners over 60 s (about 29 requests each), a learner received 34 KB of JSON. The largest responses:

- `GET /api/lexicon/:id`: about 3.9 KB.
- `GET /api/today`: about 2.0 KB.

The first page load is about 158 KB compressed (JavaScript and CSS) plus fonts. Hashed assets are cached for a year.

## Estimated capacity on Render (not measured)

These figures are extrapolations, not measurements. Assumptions:

- 2.8–3.7 CPU-ms per request on the M1;
- a Render vCPU 1.5–2× slower;
- 0.37 requests/s per active learner.

| Render instance | CPU | Estimated concurrent learners at the measured latency |
|---|---|---|
| Free | 0.1 | about 30–50 (and a ~1 min cold start after 15 min idle) |
| Starter, $7 | 0.5 | about 150–250 |
| Standard, $25 | 1 | about 300–500 (one Node process uses at most one core) |

## What this test does not cover

- **Real Turso behaviour:** network jitter, server-side contention, and limits on concurrent streams.
- **Render's actual CPU speed.**
- **Real AI latency and output size.**
- **Websocket or long-poll traffic:** the app has none.
- **Rarer actions:** writing sentences, translations, appeals and group management are not part of the simulated day.
