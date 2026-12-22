-- Content reports with categories, corrections approved by an administrator, and the daily reminder's log.
-- Additive only: three new tables. The reports collected so far are copied; the old table stays as it is.
-- Rollback: the previous version of the app ignores these tables.

CREATE TABLE IF NOT EXISTS content_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,                       -- answer, translation, missing, example, difficulty, other (shared/reports.ts)
  vocab_id TEXT NOT NULL DEFAULT '',            -- '' when the report is about a sentence only
  sentence_id TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL,
  translation_lang TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT '',
  exercise TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  expected TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT '',
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected','resolved')),
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, category, vocab_id, sentence_id, answer)   -- the same report twice is one row
);
CREATE INDEX IF NOT EXISTS content_reports_queue ON content_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS content_reports_word ON content_reports(vocab_id, status);
CREATE INDEX IF NOT EXISTS content_reports_decider ON content_reports(decided_by);

INSERT OR IGNORE INTO content_reports (id, user_id, category, vocab_id, lang, translation_lang, level, exercise, answer, expected, verdict, comment, status, created_at)
  SELECT r.id, r.user_id, 'answer', r.vocab_id, substr(r.vocab_id, 1, instr(r.vocab_id, ':') - 1), u.translation_lang, COALESCE(v.level, ''), r.exercise, r.answer, r.expected, r.verdict, r.comment,
         CASE r.status WHEN 'accepted' THEN 'approved' ELSE r.status END, r.created_at
    FROM evaluation_reports r JOIN users u ON u.id = r.user_id LEFT JOIN vocabulary v ON v.id = r.vocab_id;

-- Never written by the vocabulary import, so a correction survives every reseed. kind: accept = one more right answer,
-- primary = the translation shown first.
CREATE TABLE IF NOT EXISTS vocab_corrections (
  id TEXT PRIMARY KEY,
  vocab_id TEXT NOT NULL,
  translation_lang TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('accept','primary')),
  value TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (vocab_id, translation_lang, kind, value)
);
CREATE INDEX IF NOT EXISTS vocab_corrections_author ON vocab_corrections(created_by);

-- One row per user and local day: claimed before the reminder is sent, so a retried or overlapping run sends nothing twice.
CREATE TABLE IF NOT EXISTS reminder_log (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, day)
);
