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
| `ORDLEK_ADMINS` | optional: usernames that review abuse reports and reports about words. Register those accounts first. |
| `VAPID_PUBLIC_KEY` | optional: turns on Web Push, together with the private key (`npm run push:keys`) |
| `VAPID_PRIVATE_KEY` | secret: the other half of the pair. Never commit it. |
| `VAPID_SUBJECT` | optional contact for push services, an `https:` or `mailto:` URL. Default: the service's own URL (`RENDER_EXTERNAL_URL`). |
| `CRON_SECRET` | secret, optional: lets the scheduler start the daily reminders (see [Daily reminders](#daily-reminders)). At least 16 characters; without it the address does not exist. |
| `LOG_SLOW_MS` | optional, default `1500`: requests slower than this (ms) are logged as `slow_request` |
| `LOG_SUMMARY_MINUTES` | optional, default `15`: interval for the `summary` log line (per-route counts, p50/p95, 5xx, memory); `0` turns it off |

Logs are one JSON object per line (`slow_request`, `server_error` with a `requestId` that the client also receives, and `summary`). They contain route patterns such as `GET /api/users/:username`, never real paths, user ids, IP addresses, query strings or request bodies. Render's log view (7 days on Hobby) is enough; no paid monitoring is needed.

Render sets `PORT` and `RENDER=true` itself. In production the server binds `0.0.0.0:$PORT`.

## Safety built into startup

- **Missing or broken database settings:** the process exits with a message that never contains the token. It never falls back to a local file. With `RENDER=true`, a `file:` database is refused outright.
- **Empty Turso database:** the server refuses to start (unless `ORDLEK_INIT_EMPTY_DB=1`), so it can't look like a fresh, empty app.
- **Destructive migrations:** a migration containing `DROP TABLE`, `DROP COLUMN`, `DELETE FROM` or `TRUNCATE` is refused on an existing database. To run one, set `ORDLEK_ALLOW_DESTRUCTIVE_MIGRATION=1` for a single deploy, after a backup.
- **Vocabulary seeding:** it only runs when the data files change. Their hash is stored in Turso and matches a clean checkout, so the first deploy does not reseed.
- **Housekeeping:** expired sessions and old rate-limit rows are pruned at most once an hour, triggered by traffic. The reminder check that runs every five minutes while the server is awake does not keep it awake: Render only counts incoming traffic.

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
3. Deploy. Under **Profile → Notifications**, turn on push and press **Send test notification**. It says whether the push service accepted the message;
   only you can see whether the phone showed it.

Keep the pair for good. A new pair disconnects every device until its owner turns push on again.
On iPhone and iPad push works only from the Home Screen app (iOS 16.4 or later); the app explains the steps.

A free Render instance sleeps after 15 minutes without traffic. That does not lose duel or group notifications: each is
caused by a request, which has already woken the server. Temporary failures are tried twice more (after 1 and 4 seconds).

## Daily reminders

A reminder is due when the clock in the learner's time zone passes the chosen time, and may be sent up to three hours late,
never the next day. It is skipped when a day has been finished in any language. A row in `reminder_log` is claimed before
sending, so repeated or overlapping runs never send twice.

Nobody can be reminded by a sleeping server, so something outside has to call it:
`POST /api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>`. The answer contains only counts.

**Recommended: the GitHub Actions workflow in `.github/workflows/reminders.yml` (free).** Every 15 minutes, 03-22 UTC.

1. Make a secret in your own terminal: `openssl rand -hex 32`.
2. Render → the service → **Environment** → add it as `CRON_SECRET`, and deploy.
3. GitHub → the repository → **Settings → Secrets and variables → Actions**: add the *secret* `CRON_SECRET` (same value) and
   the *variable* `ORDLEK_URL` = `https://ordlek.onrender.com`.
4. The workflow only runs from the default branch, so it starts after the merge. Test it under **Actions → Daily reminders → Run workflow**.

Until step 3 is done the workflow does nothing. Things to know:

- GitHub may start scheduled runs late or drop some when it is busy. The three-hour window covers that.
- GitHub turns schedules off in a public repository after 60 days without activity. Turn it on again under **Actions**.
- The calls keep the instance awake for about 20 hours a day, roughly 620 hours a month. Render's free plan includes 750 hours
  a month for the whole workspace: enough for Ordlek alone, **not** if you run a second free service there. Then shorten the
  hours in the workflow. A side effect is that the site rarely has to wake up during the day.

| Alternative | Cost | Notes |
|---|---|---|
| A free web scheduler such as cron-job.org | $0 | More punctual than GitHub. Another company holds the secret. |
| Render Cron Job | paid | Not part of the free plan; see Render's pricing page. |
| Always-on Render instance | from $7/month | The server's own five-minute check is then enough; no scheduler needed. |

## Deploying iteration 6

Before: nothing has to be prepared. Set the VAPID keys and `CRON_SECRET` if you want push and reminders.

1. Merge the pull request into `main`.
2. Render → **Manual Deploy → Deploy latest commit**.
3. In the logs, look for `Database: turso (…)` and `server listening`, then open `/api/health`.

What happens at the first start:

- **Migrations `010_notifications.sql` and `011_reports_corrections_reminders.sql`** run by themselves. They add six tables
  (`notifications`, `push_subscriptions`, `notification_settings`, `content_reports`, `vocab_corrections`, `reminder_log`)
  and copy earlier answer reports. No existing table or row is changed.
- **Corrected word meanings** are written: about 1,100 vocabulary rows, reference data only. Later starts write nothing until
  the data files change. Corrections approved by an administrator live in `vocab_corrections` and are applied again after every
  import.
- **Sentences** ship with the app (`data/sentences`), not in the database.
- **Rollback:** redeploy the previous commit. It ignores the new tables. On its first start it writes only its own older
  overrides, so most corrected meanings stay, which is harmless.

**Use of the free database quota.** A report is one row of about 0.5 KB, a notification about 0.4 KB (deleted after 60 days),
a reminder one small row (deleted after a week). One reminder check reads about one row per account plus three per account
with reminders on: with 100 accounts, some 4 million rows a month.

## Checking notifications on real phones

Automated tests use a simulated phone and desktop Chrome. Whether a real phone shows the notification has to be tried. You
need two accounts (A and B) in the same group with the same language, and a phone for A.

**Install.** iPhone: open the site in Safari and follow **Profile → Ordlek on your phone**. Open Ordlek from the Home Screen and sign
in. Android: the same page in Chrome. Check that the icon looks right and that there is no address bar.

**Turn on.** As A on the phone: **Profile → Notifications → Turn on push**, allow, then **Send test notification**.

**Deliver.** For each row, let B (on a computer) write today's sentence or answer A's. Each event is only sent once, so use a
new event each time: B's sentence, B's translation, the result, an invitation to a new group.

| Phone A | Expect |
|---|---|
| Ordlek open | a notification, and the bell counts up without a reload |
| Ordlek in the background | a notification; a tap opens the right duel |
| Ordlek swiped away (closed) | the same |
| Browser tab only (Android) | the same |
| Locked | the notification shows a name, never the sentence, the answer or the group |
| Focus or silent mode on | may be hidden or silent: that is the phone's setting |

**Reminder.** Set the time a few minutes ahead, do not finish today's words, close Ordlek, and run the workflow by hand after
the time has passed. Exactly one reminder should come. Run the workflow again: nothing. Finish the words and try the next
day: nothing.

**Accounts.** Sign out on the phone, let B create an event for A: nothing should arrive. Sign in as B: only B's arrive.

**Blocked.** Block notifications for Ordlek in the phone's settings. Profile → Notifications should say *Blocked* and how to undo it.

## Local production run

```bash
npm run build:web
npm start   # NODE_ENV=production, reads .env
```
