# Database audit (Phase 6)

Measured on 2026-12-20 on branch `iteration-6-review`, comparing it with `main` (c4ee8b0).
This audit only ever ran against throwaway local SQLite files.

## Method

`scripts/perf/db-audit.ts`:

- Creates a fresh local database in a temp folder. `scripts/perf/lib.ts` → `assertLocalDb` refuses anything that is not a `file:` URL, and refuses `DATABASE_PROVIDER=turso`.
- Builds a population: 120 users across 6 languages, groups of 6, and 3 past days of activity.
- Walks one user through a 19-step journey and wraps the libSQL client in a counting proxy.

**Simulated network delay.** The proxy adds a delay to every `execute`, `batch`, `BEGIN` and `COMMIT`: 30 ms, roughly Render Frankfurt → Turso eu-north-1. "Time at 30 ms RTT" therefore reflects how many round trips a request makes. It is not a prediction of production latency.

**Rows returned** counts the rows sent back to the app. It is a lower bound on the rows SQLite reads, which is what Turso bills. Full-table scans are found by running `EXPLAIN QUERY PLAN` on every distinct statement.

Run it yourself:

```bash
node scripts/perf/db-audit.ts --users 120 --rtt 30 --out /tmp/audit
```

## Before / after (120 users, 30 ms simulated RTT)

| Step | main: time | main: round trips | branch: time | branch: round trips | Notes |
|---|---|---|---|---|---|
| GET /api/me | 975 ms | 6 | 717 ms* | 5 | session looked up once per request |
| GET /api/meta | 67 ms | 2 | 35 ms | 2 | counts/sources cached 10 min |
| GET /api/today | 598 ms | 23 | 243 ms | 14 | assignment creation is one batch; reads in parallel |
| GET /api/solo | 174 ms | — | 101 ms | 5 | 611 → 11 rows (sentences come from the shipped catalog) |
| POST solo answer | 270 ms | — | 202 ms | 8 | 613 → 13 rows |
| POST solo self | 137 ms | — | 68 ms | 2 | one atomic batch |
| GET /api/practice/overview | 317 ms | — | 254 ms | 19 | hardest-words query no longer scans `vocabulary` |
| POST practice/sessions | 338 ms | — | 269 ms | 8 | |
| POST practice answer | 532 ms | 16 | 300 ms | 10 | SRS update + review in one batch; parallel reads |
| POST practice finish | 363 ms | — | 300 ms | 9 | |
| GET /api/practice/stats | 393 ms | — | 301 ms | 9 | |
| GET /api/groups | 165 ms | — | 132 ms | 4 | |
| GET /api/groups/:id | 228 ms | — | 199 ms | 6 | |
| GET /api/lexicon/:id | 373 ms | 20 | 208 ms | 17 | parallel reads |
| GET /api/matches/today | ~467 ms | 18 | 469 ms | 18 | unchanged (see below) |
| POST today word answer | 297 ms | 9 | 297 ms | 9 | unchanged (see below) |
| **Whole journey** | **5965 ms** | **198** | **4369 ms** | **167** | |

A dash means the per-step round-trip count was not kept for that baseline step; its time was.

**Journey totals:**

- Statements: 190 → 177.
- Rows returned: 8211 → 6994.
- Full-table scans: 9 → 3.

\* **`/api/me` timing is a measurement quirk.** On the branch it runs 5 primary-key/indexed statements that return 4 rows in total. The same request takes 1–5 ms in a separate check against a 120-user database, and 76 ms in the audit with 10 users. The extra time appears only on the first measured request after building the population, even with a warm-up request and forced garbage collection beforehand. It is attributed to the harness (JIT/GC after heavy setup), not to the query.

## Changes

| Change | File | Effect |
|---|---|---|
| `requireAuth` reuses the user already resolved for the request | `server/auth.ts` | up to 4 → 1 session lookup per request |
| 6 additive indexes (`CREATE INDEX IF NOT EXISTS`) | `server/migrations/009_query_indexes.sql` | removes 5 scans: matches by day, translations by translator/sentence, weekly results by user, SRS reviews by session, invites by invited user |
| Hardest-words list starts from the user's lapses/wrong answers and joins `vocabulary` afterwards | `server/services/practice.ts` | no longer scans the whole vocabulary table (thousands of rows per call) |
| `/api/meta` counts and sources cached for 10 min per process | `server/app.ts` | 2 queries per page load → 2 per 10 min |
| Daily assignment created in one atomic `batch` | `server/services/words.ts` | one round trip instead of several per slot; no half-created assignment on failure |
| SRS card update + review log in one `batch` instead of an interactive transaction | `server/services/srs.ts` | 4 round trips → 1 |
| Independent reads run in parallel (`Promise.all`) | `routes/account.ts`, `services/lexicon.ts`, `services/practice.ts`, `services/words.ts` | fewer sequential round trips |
| Practice sentences served from shipped JSON (Phase 5) | `server/services/sentence-catalog.ts` | solo reads 611 → 11 rows |

The migration only adds indexes. It changes no data and can be applied to Turso at any time; it runs on the next deploy through the normal migration runner.

Rollback: revert the commit. Leftover indexes are harmless, and `DROP INDEX` can remove them if wanted.

## Remaining scans (acceptable)

- `SCAN vocab_sources`: a 14-row table, now read once per 10 minutes.
- Two `SCAN (subquery)` plans in the practice hardest-words queries. These scan the already-filtered per-user result set, not a table.

## Large reads (cached in memory per process)

These run once per process (or once per user per day), not per request:

- the lexicon pool (3000 rows),
- grammar rows (2689 rows),
- level candidates (500 rows).

Each restart of the free Render instance re-reads them once.

## Follow-up from the load test

The load test (`docs/perf/LOAD_TEST.md`) showed that interactive transactions held Turso's single write lock across several round trips. Two of them are now single atomic batches:

- **Word answer and reveal:** previously 9 round trips inside a transaction.
- **Creating a group's daily pairings:** previously part of `GET /api/matches/today`.

## Not optimized (documented)

- **The rest of `GET /api/matches/today`:** about 16 sequential reads for exchanges and points. All are indexed and return few rows.
- **Practice overview (19 statements):** every statement is indexed and returns few rows. Merging them would make the stats code harder to follow.
- **Remaining interactive transactions:** writing a sentence, translations/evaluations, and group management. These are rarer actions; none showed up in the load test.

## Tests

`tests/unit/db-efficiency.test.ts` checks:

- one session lookup per request on five endpoints;
- index use (`EXPLAIN QUERY PLAN`) for the formerly scanning queries;
- the rewritten hardest-words query returns the same result and does not scan `vocabulary`.
