-- Ordlek schema v1 (SQLite / libSQL). Timestamps are ISO strings (UTC). Days are 'YYYY-MM-DD'.
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(username) BETWEEN 3 AND 24),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'sun',          -- illustrated avatar key
  avatar_color TEXT NOT NULL DEFAULT 'lime',
  ui_lang TEXT NOT NULL DEFAULT 'en' CHECK (ui_lang IN ('en','sv')),
  translation_lang TEXT NOT NULL DEFAULT 'en' CHECK (translation_lang IN ('en','sv')),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  active_lang TEXT,
  profile_visibility TEXT NOT NULL DEFAULT 'groups' CHECK (profile_visibility IN ('public','groups','private')),
  onboarded INTEGER NOT NULL DEFAULT 0,
  primary_group_id TEXT,
  created_at TEXT NOT NULL,
  last_active_day TEXT
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE user_languages (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('fr','sv','zh','ja')),
  level TEXT NOT NULL,
  level_set_by TEXT NOT NULL DEFAULT 'manual' CHECK (level_set_by IN ('manual','placement')),
  started_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lang)
);

-- Vocabulary (seeded from data/vocab/*.json; see docs/DATASETS.md)
CREATE TABLE vocab_sources (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT, license TEXT NOT NULL, license_url TEXT, attribution TEXT, used_for TEXT
);
CREATE TABLE vocabulary (
  id TEXT PRIMARY KEY,
  lang TEXT NOT NULL,
  lemma TEXT NOT NULL,
  reading TEXT,
  traditional TEXT,
  pos TEXT NOT NULL,
  level TEXT NOT NULL,
  level_source TEXT NOT NULL CHECK (level_source IN ('official','dataset','estimated')),
  freq_rank INTEGER,
  translations TEXT NOT NULL,   -- JSON {en:[], sv?:[]}
  grammar TEXT NOT NULL DEFAULT '{}',
  forms TEXT NOT NULL DEFAULT '[]',
  example TEXT,
  illustration TEXT,
  sources TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX vocabulary_pick ON vocabulary(lang, level, freq_rank);

CREATE TABLE sentence_bank (
  id TEXT PRIMARY KEY,           -- e.g. tatoeba:12345
  lang TEXT NOT NULL,
  text TEXT NOT NULL,
  translations TEXT NOT NULL,    -- JSON {en:[], sv?:[]}
  words TEXT NOT NULL DEFAULT '[]',
  length INTEGER NOT NULL
);
CREATE INDEX sentence_bank_lang ON sentence_bank(lang, length);

-- Daily words ----------------------------------------------------------------
CREATE TABLE daily_assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  day TEXT NOT NULL,
  level TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('individual','group')),
  group_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, lang, day)
);
CREATE TABLE daily_words (
  assignment_id TEXT NOT NULL REFERENCES daily_assignments(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  replaced_vocab_id TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','correct','incorrect','revealed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_answer TEXT,
  PRIMARY KEY (assignment_id, slot)
);
-- Shared group words for a day (so every member gets identical words)
CREATE TABLE group_daily_words (
  group_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  level TEXT NOT NULL,
  day TEXT NOT NULL,
  vocab_ids TEXT NOT NULL,       -- JSON array of 3
  PRIMARY KEY (group_id, lang, level, day)
);

CREATE TABLE user_vocab (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  first_seen_day TEXT NOT NULL,
  last_seen_day TEXT NOT NULL,
  times_seen INTEGER NOT NULL DEFAULT 1,
  times_correct INTEGER NOT NULL DEFAULT 0,
  known INTEGER NOT NULL DEFAULT 0,
  known_at TEXT,
  PRIMARY KEY (user_id, vocab_id)
);
CREATE INDEX user_vocab_seen ON user_vocab(user_id, first_seen_day);

CREATE TABLE word_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL,
  assignment_id TEXT,
  answer TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('correct','incorrect','revealed')),
  method TEXT NOT NULL CHECK (method IN ('dictionary','dictionary_typo','ai','reveal')),
  client_key TEXT,               -- idempotency key from offline queue
  created_at TEXT NOT NULL,
  UNIQUE (user_id, client_key)
);

-- Groups ---------------------------------------------------------------------
CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  invite_code TEXT NOT NULL UNIQUE,
  word_mode TEXT NOT NULL DEFAULT 'individual' CHECK (word_mode IN ('shared','individual')),
  allow_mixed_levels INTEGER NOT NULL DEFAULT 1,
  allow_mixed_languages INTEGER NOT NULL DEFAULT 1,
  lang TEXT,                     -- required when mixed languages are not allowed / shared words
  level TEXT,                    -- required when shared words and mixed levels are not allowed
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TEXT NOT NULL
);
CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  joined_at TEXT NOT NULL,
  joined_day TEXT NOT NULL,      -- group-tz day; eligible for matches from the next day
  muted_until TEXT,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members(user_id);
CREATE TABLE group_invites (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  invited_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  created_at TEXT NOT NULL,
  UNIQUE (group_id, invited_user_id)
);

-- Matches --------------------------------------------------------------------
CREATE TABLE group_days (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '[]', -- JSON: unmatched players + reasons
  PRIMARY KEY (group_id, day)
);
CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  week TEXT NOT NULL,
  lang TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pair','trio')),
  created_at TEXT NOT NULL
);
CREATE INDEX matches_group_day ON matches(group_id, day);
CREATE TABLE match_links (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  translator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sentence_id TEXT REFERENCES sentences(id) ON DELETE SET NULL, -- attached when the author submits
  PRIMARY KEY (match_id, author_id),
  UNIQUE (match_id, translator_id)
);
CREATE INDEX match_links_translator ON match_links(translator_id);

-- One original sentence per user per language per day, reused across all their matches.
CREATE TABLE sentences (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  day TEXT NOT NULL,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 2 AND 400),
  original_text TEXT NOT NULL,    -- before accepting any corrections (private to author)
  intended_translation TEXT NOT NULL CHECK (length(intended_translation) BETWEEN 1 AND 600),
  translation_lang TEXT NOT NULL,
  word_found INTEGER NOT NULL,
  feedback TEXT,                  -- JSON AI grammar feedback (private to author)
  created_at TEXT NOT NULL,
  UNIQUE (author_id, lang, day)
);

CREATE TABLE translations (
  id TEXT PRIMARY KEY,
  sentence_id TEXT NOT NULL REFERENCES sentences(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  translator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 600),
  translation_lang TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (match_id, translator_id)
);

CREATE TABLE evaluations (
  id TEXT PRIMARY KEY,
  translation_id TEXT NOT NULL REFERENCES translations(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('ai','exact_match','author','admin','concession','pending')),
  verdict TEXT NOT NULL CHECK (verdict IN ('correct','incorrect','pending')),
  explanation TEXT,
  suggested TEXT,
  mistakes TEXT NOT NULL DEFAULT '[]',
  confidence REAL,
  decided_by TEXT,
  model TEXT,
  is_current INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX evaluations_translation ON evaluations(translation_id, is_current);

CREATE TABLE appeals (
  id TEXT PRIMARY KEY,
  translation_id TEXT NOT NULL REFERENCES translations(id) ON DELETE CASCADE,
  appellant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_evaluation_id TEXT NOT NULL REFERENCES evaluations(id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 600),
  status TEXT NOT NULL CHECK (status IN ('open','resolved','needs_manual')),
  reassessment_evaluation_id TEXT,
  final_evaluation_id TEXT,
  resolved_by TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  UNIQUE (translation_id, appellant_id)
);

-- Points ledger: append-only, idempotent via unique ref.
CREATE TABLE score_events (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  translation_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL CHECK (points IN (-1, 1)),
  reason TEXT NOT NULL,
  day TEXT NOT NULL,
  week TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX score_events_week ON score_events(group_id, week);
CREATE INDEX score_events_user ON score_events(user_id);

CREATE TABLE xp_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  amount INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, kind, ref)
);
CREATE INDEX xp_events_user_day ON xp_events(user_id, day);

CREATE TABLE day_completions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  lang TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE solo_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_id TEXT NOT NULL REFERENCES sentence_bank(id),
  day TEXT NOT NULL,
  answer TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('correct','incorrect','self_correct','self_incorrect','pending')),
  method TEXT NOT NULL CHECK (method IN ('ai','exact_match','self')),
  feedback TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, bank_id)
);

-- Social ---------------------------------------------------------------------
CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT
);
CREATE INDEX chat_messages_group ON chat_messages(group_id, created_at);
CREATE TABLE message_reactions (
  message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE sentence_reactions (
  sentence_id TEXT NOT NULL REFERENCES sentences(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (sentence_id, user_id, emoji)
);
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (message_id, reporter_id)
);

CREATE TABLE weekly_results (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  week TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  winner INTEGER NOT NULL,
  PRIMARY KEY (group_id, week, user_id)
);

CREATE TABLE notification_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  reminder_time TEXT NOT NULL DEFAULT '19:00',
  match_updates INTEGER NOT NULL DEFAULT 1
);

-- Abuse & cost controls ------------------------------------------------------
CREATE TABLE ai_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, kind)
);
CREATE TABLE ai_cache (
  key TEXT PRIMARY KEY,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
