-- 006: community groups (iteration 4, section 17). Additive and backward compatible.
-- Existing groups stay private ('private' default) and keep all members, messages, invites and history.
-- Access control lives in the API (SQLite has no row-level security); every group route checks membership/role server-side.
-- group_members.role keeps its CHECK: 'admin' is the stored value for the Moderator role.

ALTER TABLE groups ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE groups ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public'));
-- Existing groups were capped at 50 members; new ones default to 10 in the API. Existing rows get the new maximum (30).
ALTER TABLE groups ADD COLUMN max_members INTEGER NOT NULL DEFAULT 30 CHECK (max_members BETWEEN 2 AND 30);
ALTER TABLE groups ADD COLUMN level_min TEXT;          -- NULL = all levels
ALTER TABLE groups ADD COLUMN level_max TEXT;
ALTER TABLE groups ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'open' CHECK (join_policy IN ('open','request'));
ALTER TABLE groups ADD COLUMN last_activity_at TEXT;

UPDATE groups SET last_activity_at = COALESCE(
  (SELECT MAX(c.created_at) FROM chat_messages c WHERE c.group_id = groups.id AND c.created_at > groups.created_at), groups.created_at);

CREATE INDEX groups_discovery ON groups(visibility, lang, last_activity_at DESC);
CREATE INDEX groups_activity ON groups(visibility, last_activity_at DESC);

-- Unread tracking: messages newer than last_read_at (or joined_at when NULL) are unread.
ALTER TABLE group_members ADD COLUMN last_read_at TEXT;
CREATE INDEX group_members_role ON group_members(group_id, role);

ALTER TABLE chat_messages ADD COLUMN reply_to TEXT REFERENCES chat_messages(id) ON DELETE SET NULL;

CREATE TABLE group_join_requests (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at TEXT NOT NULL,
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT
);
CREATE UNIQUE INDEX group_join_requests_pending ON group_join_requests(group_id, user_id) WHERE status = 'pending';
CREATE INDEX group_join_requests_group ON group_join_requests(group_id, status, created_at);
CREATE INDEX group_join_requests_user ON group_join_requests(user_id, status);

CREATE TABLE group_bans (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_bans_user ON group_bans(user_id);

CREATE TABLE user_blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked ON user_blocks(blocked_id);

-- Reports can target a message (existing rows), a user or a group.
ALTER TABLE reports ADD COLUMN target_type TEXT NOT NULL DEFAULT 'message' CHECK (target_type IN ('message','user','group'));
ALTER TABLE reports ADD COLUMN target_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed'));
ALTER TABLE reports ADD COLUMN resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reports ADD COLUMN resolved_at TEXT;
ALTER TABLE reports ADD COLUMN resolution_note TEXT;
CREATE UNIQUE INDEX reports_user_once ON reports(group_id, reporter_id, target_user_id) WHERE target_type = 'user';
CREATE UNIQUE INDEX reports_group_once ON reports(group_id, reporter_id) WHERE target_type = 'group';
CREATE INDEX reports_status ON reports(status, created_at);

-- Existing members start with everything read (no flood of "unread" on first load).
UPDATE group_members SET last_read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
