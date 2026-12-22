# Ordlek

**Live:** https://ordlek.onrender.com

A social language-learning game for small groups of friends. Every day you get three words in the language you're learning
(French, Spanish, Italian, Swedish, Mandarin or Japanese), translate them, pick one, and write a sentence with it. A friend translates your
sentence: if they get it right they score, and if they miss, you score. There's also solo practice, group chat, streaks, XP,
weekly standings, and notifications (a bell in the app, and push if you turn it on).

- Stack: React 19 + TypeScript + Vite + Tailwind v4 (`src/`), a Hono API (`server/`), libSQL/SQLite, and shared game logic
  (`shared/`).
- Decisions and status: [PROJECT_STATE.md](PROJECT_STATE.md). Design system: [docs/DESIGN.md](docs/DESIGN.md).
  Data, licences and attribution: [docs/DATASETS.md](docs/DATASETS.md).
- Deployment: [docs/DEPLOY.md](docs/DEPLOY.md). Database: [docs/TURSO.md](docs/TURSO.md). Performance, load test and cost:
  [docs/perf/REPORT.md](docs/perf/REPORT.md).

## Run locally

You need Node 24 or newer. The server runs TypeScript directly using Node's type stripping; this was developed on Node 26.

```bash
npm install
```

```bash
npm run dev
```

This starts the API on http://localhost:8790 and Vite on http://localhost:5173. Open the Vite address. On first start, the
API creates `ordlek.db`, runs migrations and seeds the vocabulary (about 12,000 words and 10,000 example sentences) from
`data/`. To reseed after changing data or the cleaning rules:

```bash
npm run db:seed
```

No `.env` is needed. To configure the database or AI, copy `.env.example` to `.env`.

> **Careful:** if your `.env` sets `DATABASE_PROVIDER=turso`, `npm run dev` talks to the production database. Use the
> default local database (`DATABASE_PROVIDER=local`) for development and testing.

### AI is optional

With `AI_PROVIDER=none` (the default), the app works fully but honestly says no AI is in use:

| Task | Without AI | With AI |
|---|---|---|
| Your translation of a daily word | Matched against dictionary glosses ("dictionary check"). If your translation language has no glosses for that word, you assess yourself. | Semantic grading |
| Friend's translation of your sentence | Exact match is accepted; otherwise you (the author) review it. Disputes go to an admin, another member, or a concession. | Semantic grading with an explanation; appeals get one AI reassessment, then manual review |
| Grammar check of your sentence | "Not available" | Suggestions you can accept or ignore |
| Solo practice | Self-assessment | Semantic grading |

The free options are a local model through Ollama (`AI_PROVIDER=openai`, default base URL `http://localhost:11434/v1`) or a free
tier of an OpenAI-compatible API such as Gemini or Groq (set `AI_BASE_URL`, `AI_MODEL` and `AI_API_KEY`). `anthropic` uses the paid
Claude API. AI calls have per-user daily limits plus a global cap (`AI_DAILY_GLOBAL_LIMIT`), and results are cached.

## Test

```bash
npx tsc --noEmit -p .
```

```bash
npm test
```

```bash
npm run test:e2e
```

- `npm test` runs Vitest: pure game logic in `shared/`, plus API tests against an in-memory database.
- `npm run test:e2e` runs Playwright on desktop and mobile viewports against a production build on port 4173, using a separate
  `e2e.db`. It needs a Chromium: run `npx playwright install chromium` once, or point it at an existing one with
  `CHROME_PATH=/path/to/chrome npm run test:e2e`.

## Production

Ordlek runs at **https://ordlek.onrender.com** as one Node process on a free Render Web Service (Frankfurt). It serves the
API under `/api` and the built frontend from the same origin. All data lives in a Turso database (AWS eu-north-1).
`render.yaml` is the Render Blueprint, and [docs/DEPLOY.md](docs/DEPLOY.md) has every setting.

- **Deploys are manual** from the Render Dashboard (auto-deploy is off).
- **Secrets** (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`) are set only in the Render Dashboard, never in the repository.
- **AI is off** in production (`AI_PROVIDER=none`).
- **Push notifications** need a VAPID key pair (`npm run push:keys`, then two environment variables). They are free and use no
  third-party service; without the keys only the in-app bell is on. See [docs/DEPLOY.md](docs/DEPLOY.md#web-push).
- **Daily reminders** also need `CRON_SECRET` and a free scheduler, because the free server sleeps. See
  [docs/DEPLOY.md](docs/DEPLOY.md#daily-reminders).
- **Free-tier sleep:** the service spins down after 15 minutes without traffic, so the first visit after that takes about
  a minute. Users stay signed in because sessions are stored in Turso.
- **Startup safety:** the server refuses to start with missing database settings or an empty Turso database, and refuses
  destructive migrations on an existing database.
- **Logs** are JSON lines in Render's log view (`slow_request`, `server_error` with a request id, and a periodic
  `summary`). They contain route patterns only, no user ids, IP addresses or request bodies.

To run it elsewhere: `npm run build:web`, then `node server/node.ts`, with `NODE_ENV=production`, `DATABASE_PROVIDER=turso`
and the Turso variables set. Behind a proxy, set `TRUST_PROXY=1` so that rate limits use the real client address.

### Cost

| Item | Now (small group) | Notes |
|---|---|---|
| Render | $0 | Free web service; sleeps when idle. About $7/month for an always-on instance. |
| Turso | $0 | Free tier. Ordlek uses about 15 KB per active learner per day. |
| AI | $0 | Off. A free Gemini/Groq tier or local Ollama also costs nothing; the paid Claude API needs your approval. |

Estimates for larger audiences (from about $7/month at 500 daily users) are in
[docs/perf/REPORT.md](docs/perf/REPORT.md).

## Project layout

```
src/            React app (pages/, components/, lib/ for api, i18n, session, PWA, reminders)
server/         Hono API: app.ts (middleware, CSRF), routes/, services/ (words, sentences, matches, solo, progress), ai/, migrations/
shared/         Pure, unit-tested logic: scoring, matchmaking, word detection, levels, XP, streaks
data/           Generated vocabulary + sentence bank (see docs/DATASETS.md); scripts/vocab/ rebuilds it
public/         PWA manifest, service worker, icons, illustrations
tests/          unit/ (Vitest API tests), e2e/ (Playwright)
```
