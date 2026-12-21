# Deploying Ordlek on Render (free tier)

One **Render Web Service** runs a single Node process. It serves the API under `/api` and the built frontend from
`dist/` on the same origin, so there is no CORS and one session cookie. All data lives in Turso. Render's disk is
temporary and holds nothing the app needs to keep.

## Settings

| Setting | Value |
|---|---|
| Service type | Web Service (`render.yaml` is a Blueprint for it) |
| Plan | Free |
| Root directory | repository root (leave empty) |
| Runtime | Node (version from `.node-version`: 26) |
| Build command | `npm ci --include=dev && npm run build:web` |
| Start command | `node server/node.ts` |
| Health check path | `/api/health` |
| Region | Frankfurt (closest to the Turso database in AWS eu-north-1) |
| Branch | the branch that contains this work (it is not on `main` yet) |
| Auto-deploy | off (deploy manually from the Dashboard) |

## Environment variables

Enter the secret values in the Render Dashboard only. Never put them in the repository.

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_PROVIDER` | `turso` |
| `TURSO_DATABASE_URL` | secret: your `libsql://…` URL |
| `TURSO_AUTH_TOKEN` | secret: a Turso token for this database |
| `AI_PROVIDER` | `none` |
| `TRUST_PROXY` | `1` |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` |
| `ORDLEK_ADMINS` | optional: usernames that review abuse reports. Register those accounts first. |
| `VAPID_PUBLIC_KEY` | optional: turns on Web Push, together with the private key (`npm run push:keys`) |
| `VAPID_PRIVATE_KEY` | secret: the other half of the pair. Never commit it. |
| `VAPID_SUBJECT` | optional contact for push services, an `https:` or `mailto:` URL. Default: the service's own URL (`RENDER_EXTERNAL_URL`). |
| `LOG_SLOW_MS` | optional, default `1500`: requests slower than this (ms) are logged as `slow_request` |
| `LOG_SUMMARY_MINUTES` | optional, default `15`: interval for the `summary` log line (per-route counts, p50/p95, 5xx, memory); `0` turns it off |

Logs are one JSON object per line (`slow_request`, `server_error` with a `requestId` that the client also receives, and `summary`). They contain route patterns such as `GET /api/users/:username`, never real paths, user ids, IP addresses, query strings or request bodies. Render's log view (7 days on Hobby) is enough; no paid monitoring is needed.

Render sets `PORT` and `RENDER=true` itself. In production the server binds `0.0.0.0:$PORT`.

## Safety built into startup

- **Missing or broken database settings:** the process exits with a message that never contains the token. It never falls back to a local file. With `RENDER=true`, a `file:` database is refused outright.
- **Empty Turso database:** the server refuses to start (unless `ORDLEK_INIT_EMPTY_DB=1`), so it can't look like a fresh, empty app.
- **Destructive migrations:** a migration containing `DROP TABLE`, `DROP COLUMN`, `DELETE FROM` or `TRUNCATE` is refused on an existing database. To run one, set `ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION=1` for a single deploy, after a backup.
- **Vocabulary seeding:** it only runs when the data files change. Their hash is stored in Turso and matches a clean checkout, so the first deploy does not reseed.
- **Housekeeping:** expired sessions and old rate-limit rows are pruned at most once an hour, triggered by traffic. There is no timer, so the idle instance can still spin down.

## Free-tier behaviour

- **Spin-down:** the service sleeps after 15 minutes without traffic, and the first request then takes about a minute. Sessions and data are in Turso, so users stay signed in.
- **Measured locally (production build):**
  - Startup on Turso: about 0.8 s.
  - Memory: about 250 MB after loading all six languages (limit 512 MB).
  - Shutdown on SIGTERM: clean.
- **Static files:** built with brotli and gzip copies (`scripts/compress-dist.mjs`), so compression costs no CPU per request. Hashed assets are cached for a year; `index.html`, `sw.js` and the manifest are revalidated on every load.
- **Chat polling:** only while the chat tab is visible. Every 5 s while it's active, every 15 s after a quiet minute.

## After the first deploy

1. Open `https://<service>.onrender.com/api/health`. It should return `{"status":"ok"}`.
2. In the Render logs, confirm the line `Database: turso (<host>)`.
3. Check that rate limits are per visitor. Register from two different networks (for example Wi-Fi and mobile data); both should work. If sign-ups from different people start failing with "too many attempts", the client address header isn't reaching the app. Report it before inviting more users.
4. Sign in with an existing account and check Today, a group and the chat.

## Web Push

Push goes from this server straight to the browser makers' own push services (Google, Mozilla, Microsoft, Apple), which are
free. No third-party service or extra dependency is used. Without the VAPID keys push is off; the bell and the notification
centre still work.

1. Run `npm run push:keys` in a terminal of your own. It prints a new pair and stores nothing.
2. Render → the service → **Environment** → add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
3. Deploy. Under **Me → Notifications**, turn on push and press **Send a test**.

Keep the pair for good. A new pair disconnects every device until its owner turns push on again.
On iPhone and iPad push works only from the Home Screen app (iOS 16.4 or later); the app explains the steps.

A free Render instance sleeps after 15 minutes without traffic. That does not lose notifications: every notification is
caused by a request, which has already woken the server. Scheduled reminders would need something to wake it, which is one
reason they are not built yet.

## Deploying iteration 6

- **Migration `010_notifications.sql`** runs by itself at startup. It adds three tables (`notifications`, `push_subscriptions`,
  `notification_settings`) and their indexes, and changes no existing table or row.
- **Corrected word meanings** are also written at the first start: about 1,100 vocabulary rows, reference data only. Later starts
  write nothing until the data files change.
- **Sentences** ship with the app (`data/sentences`), not in the database.
- **Rollback:** redeploy the previous commit. It ignores the new tables. On its first start it writes only its own older
  overrides, so most corrected meanings stay, which is harmless.

## Local production run

```bash
npm run build:web
npm start   # NODE_ENV=production, reads .env
```
