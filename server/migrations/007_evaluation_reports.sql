-- Iteration 5: learners can report an answer evaluation they think is wrong. Additive only.
-- Reports are stored for content review; they never change the learner's statistics by themselves.
CREATE TABLE evaluation_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('daily','practice')),
  exercise TEXT NOT NULL,
  answer TEXT NOT NULL,
  expected TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL,
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, vocab_id, exercise, answer)
);
CREATE INDEX evaluation_reports_status ON evaluation_reports(status, created_at);
