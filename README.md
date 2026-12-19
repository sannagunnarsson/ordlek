# Ordlek

A social language-learning game for small groups of friends. Every day you get three words in the language you're learning
(French, Mandarin, Japanese or Swedish), translate them, pick one, and write a sentence with it. A friend translates your
sentence: if they get it right they score, and if they miss, you score. There's also solo practice, group chat, streaks, XP and
weekly standings.

- Stack: React 19 + TypeScript + Vite + Tailwind v4 (`src/`), a Hono API (`server/`), libSQL/SQLite, and shared game logic
  (`shared/`).
- Decisions and status: [PROJECT_STATE.md](PROJECT_STATE.md). Design system: [docs/DESIGN.md](docs/DESIGN.md).
  Data, licences and attribution: [docs/DATASETS.md](docs/DATASETS.md).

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

## Deploy (not done; your call)

Production is one Node process (`npm run build`, then `npm start`) that serves the API and the built frontend. It runs on any
Node host. A zero-cost setup for a group of friends:

1. **Database:** a free Turso database. Set `DATABASE_URL=libsql://…` and `DATABASE_AUTH_TOKEN` as server-side secrets.
2. **App:** a free Node host that runs a long-lived process (Render, Fly.io or Railway free/hobby allowances, or a home server
   or Raspberry Pi). Set `NODE_ENV=production`, which turns on Secure cookies; HTTPS is required.
3. **AI (optional):** a free Gemini or Groq key, or leave AI off.

Behind a proxy, the host must forward `Host` or `X-Forwarded-Host`, because cross-origin requests are rejected by comparing
`Origin` against these. Set `TRUST_PROXY=1` there so that rate limits use the real client address. Serverless platforms such as Vercel would need an adapter around `server/app.ts` (Hono supports this);
that hasn't been built.

### Cost estimate

| Item | Friend group (≤ 30 users) | Notes |
|---|---|---|
| Turso | $0 | Free tier: 5 GB storage, hundreds of millions of row reads per month. Ordlek uses a few MB. |
| Hosting | $0 | Free tiers may sleep when idle, so the first request is slow. |
| AI, none or Ollama | $0 | |
| AI, Gemini/Groq free tier | $0 | Rate-limited; the app caps usage at 400 calls/day by default. |
| AI, Claude API | Roughly $0.003–0.01 per graded sentence with Opus 5.5 | About $5–15/month for 10 active players at the default caps. Needs your approval and billing setup. |
| Push notifications | not built | Web Push (VAPID) is free. |

## Project layout

```
src/            React app (pages/, components/, lib/ for api, i18n, session, PWA, reminders)
server/         Hono API: app.ts (middleware, CSRF), routes/, services/ (words, sentences, matches, solo, progress), ai/, migrations/
shared/         Pure, unit-tested logic: scoring, matchmaking, word detection, levels, XP, streaks
data/           Generated vocabulary + sentence bank (see docs/DATASETS.md); scripts/vocab/ rebuilds it
public/         PWA manifest, service worker, icons, illustrations
tests/          unit/ (Vitest API tests), e2e/ (Playwright)
```
