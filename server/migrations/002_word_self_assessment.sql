-- Allow self-assessed word answers. Used when the dictionary has no glosses in the learner's translation
-- language (e.g. French→Swedish) and no AI provider is configured: we can't grade, so the learner compares
-- their answer with the English glosses and decides. SQLite can't alter a CHECK, so rebuild the table.
CREATE TABLE word_attempts_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL,
  assignment_id TEXT,
  answer TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('correct','incorrect','revealed')),
  method TEXT NOT NULL CHECK (method IN ('dictionary','dictionary_typo','ai','reveal','self')),
  client_key TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, client_key)
);
INSERT INTO word_attempts_new SELECT id, user_id, vocab_id, assignment_id, answer, verdict, method, client_key, created_at FROM word_attempts;
DROP TABLE word_attempts;
ALTER TABLE word_attempts_new RENAME TO word_attempts;
CREATE INDEX IF NOT EXISTS idx_word_attempts_user ON word_attempts (user_id, created_at);
