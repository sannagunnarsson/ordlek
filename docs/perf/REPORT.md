# Ordlek reliability, pedagogy and performance review: final report

**Date and scope.** Date: 2026-12-20. Branch: `iteration-6-review`, 7 commits on top of `main` (c4ee8b0).

**Nothing was pushed, deployed or migrated.** The production database (Turso) was not touched: every measurement used throwaway local SQLite files, and no load was sent to the live application.

Detailed documents:
- `docs/perf/DB_AUDIT.md`
- `docs/perf/LOAD_TEST.md`
- `docs/SENTENCE_AUDIT.md`
- `docs/DATASETS.md`

## 1. Summary

- **Fixed the Optional Practice error.** Pressing "I got it" or "I missed it" twice gave "Something went wrong". The answer is now retry-safe and written atomically.
- **Level-aware practice sentences in all 6 languages.**
  - Each sentence is graded per language: vocabulary level, unknown words, length and clauses.
  - Learners only get sentences that fit their level, with no silent fallback to harder ones.
  - When nothing fits, the learner sees an explicit empty state.
  - Harder dictionary examples are labelled "above your level".
- **Database work.** Fewer round trips and 6 new indexes (9 full-table scans down to 3). Static vocabulary reads are cached.
- **The load test found and fixed a real scaling bottleneck.** Two interactive transactions held Turso's single write lock across several network round trips. At 100 concurrent learners, P95 latency went from **8.4 s to 0.31 s**. There were **no errors up to 500 concurrent learners** in the local test.
- **Privacy-conscious structured logging,** with no paid service.
- **Running costs stay low:** **$0–7/month up to ~500 daily active users**, about **$50/month at 5,000** and about **$310/month at 50,000**. Storage growth, not traffic, drives the cost at scale.
- **AI stays off (`AI_PROVIDER=none`).** If it is turned on later, the existing daily cap bounds the cost.

## 2. Architecture (Phase 1)

- **One Node process (Hono)** serves the API and the built React PWA from a single Render web service.
- **Data lives in libSQL:**
  - Turso in production;
  - a local SQLite file in development and tests.
- **Reference data is shipped with the code and seeded into the database:** vocabulary, forms and the lexicon. Practice sentences are now served from shipped JSON (section 6).
- **Sessions and rate limits are stored in the database.** The app process is stateless apart from in-memory caches of static data, so it can be scaled horizontally later without changes.
- **AI goes through a provider-independent layer.** The provider is currently `none`, with per-user and global daily caps.

No new services or dependencies were added, and the technology stack is unchanged.

## 3. Optional Practice error (Phase 2), commit 2793420

**Root cause.** The self-assessment was saved, but the card kept its buttons. A second click returned `400 nothing_to_assess`, which had no translated message, so the learner saw "Something went wrong".

**Fix:**
- **Retry-safe endpoints.** `/solo/:id/self` now returns the stored verdict if called again. `/solo/:id` returns the stored attempt on a retry.
- **Atomic writes.** The verdict and its XP are written in one atomic batch.
- **Card behaviour.** The card disables its buttons while saving and updates from the server's response.
- **Clear error messages** for offline, server_error, not_found and nothing_to_assess.

Tests: `tests/unit/solo-reliability.test.ts`. The fix was verified in the browser earlier in the session.

## 4. Level-aware sentence selection (Phase 3), commit affcbd4

**Grading.** `shared/difficulty.ts` grades each sentence per language on four things:
- the highest vocabulary level it uses;
- unknown words;
- length (characters for zh and ja, words for the others);
- clauses.

Chinese and Japanese text is split into words with a dictionary-based search that prefers the fewest, longest known words. So compounds such as 对手 count at their real level instead of as easy single characters.

**Solo sentences.** Learners are only offered sentences that `fitsLevel` accepts. The order is: sentences with today's words, then near-level sentences, then easier ones. When nothing fits, the API says why (`none_at_level` or `all_done`), and the app shows an explicit empty state.

**Word cards.** Examples that fit come first. Harder ones are labelled "Harder example, above your level" and excluded from practice exercises.

**Multiplayer.** Sentences learners write themselves are not restricted, as the brief required.

Tests: `tests/unit/sentence-levels.test.ts` (27 tests, all 6 languages). Verified in the browser for a Chinese HSK1 learner.

## 5. Sentence bank audit and curated beginner sentences (Phase 4), commit b10b0d8

**What was built:**
- **Tatoeba stays the main source.** Every bank sentence is graded at build time (`npm run sentences:grade`), and `npm run sentences:check` validates the result.
- **Curated beginner drafts** were added for the languages with the fewest easy sentences: zh 42, ja 35, sv 22. They are licensed CC0 and labelled in the app as Ordlek drafts.

**Sentences suitable for the lowest level:**

| Language | Sentences |
|---|---|
| fr | 420 |
| sv | 1,182 |
| zh | 327 |
| ja | 471 |
| es | 536 |
| it | 555 |

All curated drafts pass the grader.

**The curated drafts are AI-assisted and have not been reviewed by native speakers.** This is stated in `docs/SENTENCE_AUDIT.md` and in the app's credits.

**Known limitations:**
- tense and mood are not graded;
- multi-word expressions are recognised only when they are listed;
- Chinese and Japanese word splitting leans towards grading a sentence harder than it is.

## 6. Static content storage (Phase 5)

**What changed.** Practice sentences are now served from the shipped JSON (`data/sentences/<lang>.json`) through an in-memory catalog. A sentence's database row is created only when someone first answers it, in the same atomic write.

**Safety properties:**
- **No migration.** Existing rows and progress are untouched.
- **Stable ids** (`tatoeba:<n>` and `ordlek:<lang>:<n>`), so existing answers keep pointing at the right sentence.
- **Rollback** is reverting the commit.

**Effect.** Solo reads dropped from 611 to 11 rows per request. No production content was deleted.

## 7. Database performance (Phase 6), commit 8432a43

Measured over one learner's 19-request day, with 120 background users and a simulated 30 ms round trip:

| | main | branch |
|---|---|---|
| Wall time (simulated) | 5,965 ms | 4,369 ms |
| Round trips | 198 | 167 |
| Statements | 190 | 177 |
| Rows returned | 8,211 | 6,994 |
| Full-table scans | 9 | 3 (all harmless) |

**Main changes:**
- the session is looked up once per request instead of up to 4 times;
- migration 009 adds 6 indexes (additive only);
- the "hardest words" query no longer scans the whole vocabulary;
- `/api/meta` is cached;
- daily-word assignment and the spaced-repetition review are each written in one batch;
- independent reads run in parallel.

After the load test, two more interactive transactions became batches, and reference vocabulary reads are cached (commit 4ec66c2).

All the per-request numbers are in `DB_AUDIT.md`.

## 8. Load testing method (Phase 8)

`scripts/perf/load-test.ts` and `load-server.ts` do the following:
- run the real API against a new local file database;
- refuse any non-`file:` URL and read no `.env`;
- simulate database round trips and Turso's single-writer locking;
- optionally simulate AI with a configurable latency;
- simulate learners working through a full day.

The method is described in `LOAD_TEST.md`. **It was never run against production.**

## 9. Concurrency results

Measured on an Apple M1, one Node process, simulated 30 ms database round trip, 1–3 s pause between a learner's actions. CPU is the share of one core.

| Concurrent users | P95 latency | Error rate | CPU (avg / peak) | Memory (peak RSS) | Bottleneck | Status |
|---|---|---|---|---|---|---|
| 5 | 320 ms | 0% | 5% / 19% | 217 MB | database round trips (latency floor) | OK |
| 10 | 301 ms | 0% | 6% / 19% | 238 MB | database round trips | OK |
| 25 | 302 ms | 0% | 11% / 22% | 258 MB | database round trips | OK |
| 50 | 304 ms | 0% | 19% / 39% | 239 MB | database round trips | OK |
| 100 | 310 ms | 0% | 28% / 51% | 274 MB | database round trips | OK (was 8.4 s before the fix) |
| 250 | 319 ms | 0% | 41% / 59% | 292 MB | database round trips | OK |
| 500 | 377 ms | 0% | 68% / 108% | 323 MB | CPU of the single Node process | OK, near the limit |
| 1000 | 2,290 ms | 0.72% | 95% / 118% | 377 MB | CPU saturated (single process) | Degraded |

**This was measured on a development machine, not on Render.** Estimates for Render instances are in `LOAD_TEST.md`:
- Free (0.1 CPU): about 30–50 concurrent learners;
- Starter (0.5 CPU): about 150–250;
- Standard (1 CPU): about 300–500.

These Render figures are **not measured**.

## 10. Bottlenecks found and fixed

| Problem | Evidence | Fix |
|---|---|---|
| Interactive transactions held Turso's write lock across round trips | P95 8.4 s and lock waits up to 9 s at 100 learners | Word answer, reveal and daily pairings are now single atomic batches |
| Local SQLite: overlapping writes failed with `SQLITE_BUSY` | 500 errors at 25 learners | One connection for local file databases |
| Session looked up up to 4 times per request | audit | Looked up once per request |
| Full-table scans | `EXPLAIN QUERY PLAN` | 6 additive indexes; the "hardest words" query rewritten |
| Static vocabulary re-read for every learner every day (up to a few thousand rows) | audit | In-memory cache |

Every fix has tests, including concurrent double answers and concurrent first visits to a group.

## 11. Scalability and pricing (Phase 7)

Prices were checked on the official pages on 2026-12-20.

**Turso** ([pricing page](https://turso.tech/pricing)). The page notes that Turso is now part of Supabase.

| Plan | Price per month | Rows read | Rows written | Storage | Overage |
|---|---|---|---|---|---|
| Free | $0 | 500M | 10M | 5 GB | none listed |
| Developer | $4.99, billed yearly | 2.5B | 25M | 9 GB | $1 per billion reads, $1 per million writes, $0.75/GB |
| Scaler | $24.92, billed yearly | 100B | 100M | 24 GB | $0.80 per billion reads, $0.80 per million writes, $0.50/GB |

**Render** ([pricing page](https://render.com/pricing), [free tier docs](https://render.com/docs/free)):

| Instance | Price per month | CPU | RAM | Notes |
|---|---|---|---|---|
| Free | $0 | 0.1 | 512 MB | sleeps after 15 min idle, about 1 min to wake; 750 hours/month |
| Starter | $7 | 0.5 | 512 MB | |
| Standard | $25 | 1 | 2 GB | |

Bandwidth on the Hobby workspace: 5 GB/month included, then $0.15/GB.

## 12. Cost by daily active users

**Assumptions.** These are estimates built from local measurements. Real Turso billing numbers were **not measured**, because that would have meant reading production usage.

| Input | Value | Basis |
|---|---|---|
| Rows read per active learner-day | about 4,000 | 3 × the 1,300 rows returned, since billed reads are higher than rows returned |
| Rows written per active learner-day | about 70 | measured |
| Storage per active learner-day | about 15 KB | measured |
| Reference data | 52 MB | fixed |
| Bandwidth per active learner-day | about 0.25 MB | measured |
| Peak concurrency | about 3% of daily active users | assumption |
| AI | off | current setting |

Storage is shown **after 12 months** at that number of daily active users.

| Daily active users | Monthly DB reads | Monthly DB writes | Storage | AI costs | Hosting costs | Total monthly cost |
|---|---|---|---|---|---|---|
| 50 | about 6M | about 0.1M | about 0.3 GB | $0 | $0 (Render Free, Turso Free); $7 with Starter to avoid cold starts | **$0–7** |
| 500 | about 60M | about 1M | about 2.8 GB | $0 | $7 (Starter; Turso Free) | **about $7** |
| 5,000 | about 600M | about 10.5M | about 27 GB | $0 | $25 Standard + $5 bandwidth + $19 Turso Developer (incl. storage overage) | **about $49** |
| 50,000 | about 6B | about 105M | about 270 GB | $0 | about $100 for 4× Standard (not measured) + $56 bandwidth + about $154 Turso Scaler (storage $125) | **about $310** |

**Where the free tiers end:**
- Turso Free covers reads and writes up to about 4,000 daily active users.
- Turso Free storage (5 GB) lasts about 2 years at 500 daily active users, and about 11 months at 1,000.
- Render Free is fine for testing, but it sleeps when idle.

## 13. AI cost review (Phase 9)

- **Current AI cost: $0** (`AI_PROVIDER=none`). No AI calls were made during this work. The load test used a mock provider.
- **The safeguards were already in place and are confirmed by the load test:**
  - per-user daily quotas (word 30, grammar 15, grading 12, solo 6, appeal 3);
  - a global daily cap (`AI_DAILY_GLOBAL_LIMIT`, default 400 calls);
  - a cache of word judgements.
- **Measured call size:** about 1,400 characters of input (about 400–500 tokens). Output is estimated at about 150 tokens.

**If AI is enabled.** Prices are Anthropic first-party prices per call, with the cap at 400 calls/day (about 12,000 calls/month):

| Model | Cost per call | Monthly cost with the cap | Uncapped at 50,000 daily active users (3 calls/day) |
|---|---|---|---|
| Claude Haiku 5.5 | about $0.00013 | at most about $1.50 | about $560 |
| Claude Sonnet 5.5 | about $0.0025 | at most about $30 | about $11,000 |

Keep the global cap. Raise it only together with a budget, and prefer the cheapest model that grades well.

## 14. Frontend and backend performance (Phase 10)

**Frontend.** It was already in good shape, so it was left unchanged to keep the design untouched:
- every page is loaded lazily;
- the first load is about 158 KB compressed (JavaScript and CSS) plus fonts;
- hashed assets are cached for a year, with precompressed Brotli and gzip;
- the service worker caches the app shell and, network-first, the learner's own Today, Words and Me data.

**API responses** are small: 0.4–4 KB each, and about 34 KB for a learner's whole session. Adding response compression wasn't justified.

**Backend:**
- the database changes in sections 7 and 10;
- AI calls run outside database transactions, so a slow AI response never holds a lock;
- memory stays at 217–377 MB under load, within Render's 512 MB.

## 15. Monitoring and logging (Phase 11), commit 0bb12d8

`server/observe.ts` writes JSON lines to stdout, which Render keeps (7 days on Hobby). Three event types:
- `slow_request`: any request above `LOG_SLOW_MS`, default 1,500 ms;
- `server_error`: includes a `requestId`, which is also returned to the client;
- `summary`: every `LOG_SUMMARY_MINUTES`, default 15. It has per-route counts, P50/P95, 5xx count, memory and event-loop delay.

**Privacy:**
- routes are logged as patterns (`/api/users/:username`), never as real paths;
- user ids, IP addresses, cookies, query strings and request or response bodies are never logged;
- error messages are redacted.

Tests: `tests/unit/observe.test.ts`. Both variables are documented in `.env.example` and `docs/DEPLOY.md`.

No paid monitoring was added. For uptime, Render's health check on `/api/health` is enough. That check does not query the database.

## 16. Verification (Phase 12)

| Check | Result |
|---|---|
| Unit and API tests (`vitest`) | **379 passed**, 1 skipped (31 files) |
| Type check (`tsc -b`, strict) | clean |
| Lint | **not configured in this project** (no ESLint config or script); the strict type check is the static check. No linter was added. |
| Production build (`npm run build`) | passes; Brotli and gzip copies generated |
| Database compatibility | migrations are additive only (009: `CREATE INDEX IF NOT EXISTS`); no data changed; existing ids preserved |
| Safe load tests | local file database only; refuses remote URLs |
| Browser check on the isolated local server | a new learner answered a word ("Correct", +10 XP); reveal +4 XP; word statuses right; group created; matches load; request-id header present; no new console errors |
| Production | not touched: no deploy, no push, no queries |

**Critical self-review:**
- **Local mode now uses one database connection.** I checked every transaction body for calls that bypass the transaction, which would now wait forever. There are none.
- **The new batches use SQLite's `changes()`** to make a statement depend on the one before it. This was verified with the embedded libSQL engine, **not against Turso**. Turso runs the same SQLite engine and executes a batch's statements in order on one connection, so I expect identical behaviour. Still, run one word answer on a staging database after deploying (section 17).
- **The concurrent matchmaking batch only pairs players who don't already have an exchange today.** A concurrent pass can still overwrite the day's "unmatched" note with an older plan. That note is display-only.

## 17. Risks, limitations and what was not measured

**Not measured:**
- real Turso latency and billed rows read (the reads estimate uses a 3× factor);
- Render CPU speed (capacity is extrapolated from the M1);
- real AI latency and quality;
- end-to-end Playwright tests (not run in this phase);
- the 50,000-user hosting setup.

**Content:**
- the curated sentences are not reviewed by native speakers;
- difficulty grading ignores tense and mood.

**Before relying on the new batches in production:** answer a word, reveal one, and open a group page on a Turso branch or staging database. Alternatively, run the test suite against a local `turso dev` server. That needs a CLI install, which I did not do without your permission.

**Storage dominates long-term cost.** Practice-session item lists, review logs and rate-limit rows are kept forever. A retention policy (Stage 4) would cap this.

## 18. Scaling roadmap

| Stage | Daily active users | What to do | Cost per month |
|---|---|---|---|
| 1 | up to about 50 | Current setup: Render Free and Turso Free. Accept cold starts. Watch the `summary` logs. | $0 |
| 2 | about 50–1,000 | Render Starter ($7) to remove cold starts. Keep Turso Free. Check Turso usage monthly. | about $7 |
| 3 | about 1,000–5,000 | Render Standard (1 CPU, 2 GB). Turso Developer once reads pass about 500M/month or storage passes 5 GB. Convert the remaining interactive transactions (sentences, evaluations) to batches. | about $25–50 |
| 4 | about 5,000–20,000 | Retention policy for practice-session item lists, review logs and rate-limit rows. Turso Scaler. Render Pro workspace for more bandwidth. Alerting from the `summary` logs. | about $50–150 |
| 5 | about 20,000–50,000 and beyond | Several app instances behind Render's load balancer (the app is stateless; caches are per instance). Consider Turso read replicas near Render. Measure before adding anything else. Redis or a queue only if logs show contention it would fix. | about $300+ |

## Commits on `iteration-6-review` (not pushed)

| Commit | Change |
|---|---|
| 2793420 | Optional Practice fix |
| b10b0d8 | Sentence grading and curated drafts |
| affcbd4 | Catalog-served, level-aware sentences |
| 8432a43 | Database audit, indexes and fewer round trips |
| 4ec66c2 | Load test; batches instead of lock-holding transactions; local single connection; vocabulary caches |
| 0bb12d8 | Privacy-conscious logging |

The report and documentation updates are committed on top.

**Environment variables:**
- New, both optional: `LOG_SLOW_MS` and `LOG_SUMMARY_MINUTES`.
- Unchanged: `AI_PROVIDER=none` and `AI_DAILY_GLOBAL_LIMIT`.

**Rollback.** Revert the commits. Migration 009 only adds indexes, which are harmless to keep.
