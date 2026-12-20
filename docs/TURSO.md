# Turso (hosted libSQL) runbook

Ordlek talks to its database through `@libsql/client`, which works for both a local SQLite file and Turso.
Which one is used is decided in one place: `resolveDbConfig()` in `server/db.ts`.

## Configuration (server-side only, never `VITE_`)

| Variable | Meaning |
|---|---|
| `DATABASE_PROVIDER` | `local` (default in dev) or `turso`. Required in production: with `NODE_ENV=production` and nothing set, the server refuses to start instead of falling back to a local file. |
| `DATABASE_URL` | Local file, default `file:ordlek.db` (only used with `local`). |
| `TURSO_DATABASE_URL` | `libsql://<db>-<org>.turso.io`. Used with `turso` and by `npm run db:turso`. |
| `TURSO_AUTH_TOKEN` | Database token. Same use. Never logged; errors are redacted. |
| `ORDLEK_INIT_EMPTY_DB` | `1` lets the server create the schema in an empty remote database. Leave it unset: normally the data migration creates the schema. |

Filling in the `TURSO_*` values does not change anything by itself. The app only switches when `DATABASE_PROVIDER=turso`.
Locally these values live in `.env`, which is gitignored (as are `.env.*` files, except `.env.example`).

## Commands

```
npm run db:turso -- check                                  # read-only connection test
npm run db:turso -- plan                                   # dry run: local rehearsal + remote state, writes nothing remote
npm run db:turso -- migrate --execute --confirm=<host>     # copy into the EMPTY remote database, then verify
npm run db:turso -- verify                                 # read-only: remote vs a fresh local snapshot
npm run db:turso -- pull --out=<new-file.db>               # rollback: remote -> new local SQLite file
npm run db:turso -- reset --confirm=<host>                 # drop a failed partial copy (refuses if the remote has its own users)
```

`<host>` is the host part of `TURSO_DATABASE_URL`, e.g. `ordlek-me.turso.io`. The tool prints it, never the token.
Each run writes a report and a local snapshot to `~/ordlek-backups/turso-<time>-<command>/`.

## How the copy works

- It refuses a non-empty target, so a retry cannot duplicate data. After a failure, run `reset`, then `migrate` again.
- Tables are created in foreign-key order with the original `CREATE` statements, so constraints, defaults and relationships stay as they are. Indexes are created after the data.
- Rows are copied in rowid order with their original ids and timestamps, using batched multi-row inserts.
- `verify` compares tables, schema text, indexes, row counts, a SHA-256 of every table's contents and `PRAGMA foreign_key_check`.

## Rollback

The original `ordlek.db` is never modified by the tool. To go back, set `DATABASE_PROVIDER=local` and restart.
To keep data written on Turso in the meantime, first run `pull --out=ordlek-from-turso.db` and point `DATABASE_URL` at it.

## Foreign keys

Turso's docs say foreign keys are a per-connection setting that may be off. This database reported them enforced (`check`, 2026-12-20), and a local rehearsal with enforcement on also verified. Deletes that rely on `ON DELETE CASCADE / SET NULL` (account deletion, group deletion, practice collections) go through `deleteRows()`. When enforcement is off, it applies those rules itself inside the same transaction.
