-- Notification centre and Web Push. Additive only: three new tables, no change to existing tables or rows.
-- `kind` has no CHECK list on purpose: a later kind (daily and streak reminders) needs no table rebuild. The allowed
-- values live in shared/notifications.ts and are validated by the API.
-- Rollback: the previous version of the app ignores these tables.

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,          -- recipient
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,                                             -- one row per recipient and event, whatever is retried
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  read_at TEXT,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS notifications_recent ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(user_id) WHERE read_at IS NULL; -- the bell's counter
CREATE INDEX IF NOT EXISTS notifications_group ON notifications(group_id);  -- cascades when a group is deleted
CREATE INDEX IF NOT EXISTS notifications_actor ON notifications(actor_id);  -- SET NULL when an account is deleted

-- One row per browser/device. The endpoint is unique: signing in to another account on the same device moves it.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);

-- Only choices that differ from the default are stored (no row = the kind's default in shared/notifications.ts).
CREATE TABLE IF NOT EXISTS notification_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  PRIMARY KEY (user_id, kind)
);
