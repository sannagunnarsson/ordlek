-- Iteration 3: practice centre, spaced repetition, memory aids, personal notes, favourites, collections.
-- Additive only: no existing table or row is changed. Practice never touches daily_words, score_events or matches.

-- Dictionary senses (distinct grammatical meanings, JSON array; NULL = use translations/pos as before).
ALTER TABLE vocabulary ADD COLUMN senses TEXT;

-- One scheduling card per user, word and direction. Column names follow ts-fsrs's Card.
CREATE TABLE srs_cards (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  lang TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('target_meaning','meaning_target','hanzi_pinyin','pinyin_hanzi','kanji_reading')),
  state INTEGER NOT NULL DEFAULT 0,          -- 0 new, 1 learning, 2 review, 3 relearning
  due TEXT NOT NULL,                         -- ISO timestamp
  stability REAL NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 0,
  elapsed_days INTEGER NOT NULL DEFAULT 0,
  scheduled_days INTEGER NOT NULL DEFAULT 0,
  learning_steps INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  successes INTEGER NOT NULL DEFAULT 0,      -- reviews graded hard/good/easy
  last_review TEXT,
  suspended INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, vocab_id, direction)
);
CREATE INDEX srs_cards_due ON srs_cards(user_id, lang, due);

CREATE TABLE srs_reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  grade INTEGER NOT NULL CHECK (grade BETWEEN 1 AND 4),   -- 1 again, 2 hard, 3 good, 4 easy
  state_before INTEGER NOT NULL,
  due_before TEXT,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  scheduled_days INTEGER NOT NULL,
  session_id TEXT,
  duration_ms INTEGER,
  reviewed_at TEXT NOT NULL
);
CREATE INDEX srs_reviews_user ON srs_reviews(user_id, reviewed_at);
CREATE INDEX srs_reviews_word ON srs_reviews(user_id, vocab_id);

CREATE TABLE practice_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL,
  mode TEXT NOT NULL,          -- flashcards, review, match, translate, gap, build, tones, characters, listening, dictation, timed, mixed
  source TEXT NOT NULL,        -- today, studied, difficult, favorites, known, level, pos, collection, due, words
  filters TEXT NOT NULL DEFAULT '{}',
  items TEXT NOT NULL DEFAULT '[]',  -- JSON: the generated exercises (server keeps the answers)
  size INTEGER NOT NULL,
  correct INTEGER NOT NULL DEFAULT 0,
  answered INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX practice_sessions_user ON practice_sessions(user_id, started_at);

CREATE TABLE practice_answers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item INTEGER NOT NULL,
  vocab_id TEXT,
  exercise TEXT NOT NULL,
  answer TEXT NOT NULL,
  expected TEXT NOT NULL,
  correct INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (session_id, item)
);
CREATE INDEX practice_answers_mistakes ON practice_answers(user_id, vocab_id, correct);

CREATE TABLE word_favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, vocab_id)
);

-- Private to the user: never returned to anyone else.
CREATE TABLE word_notes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  note TEXT NOT NULL DEFAULT '',
  mnemonic TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, vocab_id)
);

-- Reusable memory aids (seeded from data/memory/*.json). verified = 1 only for etymology taken from a cited source.
CREATE TABLE memory_aids (
  id TEXT PRIMARY KEY,
  vocab_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('visual','components','association','grammar','compare','etymology')),
  verified INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,       -- JSON {sv, en, parts?, example?}
  source TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX memory_aids_vocab ON memory_aids(vocab_id);

-- Saved user memory aids from the shared set ("Spara").
CREATE TABLE saved_memory_aids (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  aid_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, aid_id)
);

CREATE TABLE practice_collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  lang TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE practice_collection_items (
  collection_id TEXT NOT NULL REFERENCES practice_collections(id) ON DELETE CASCADE,
  vocab_id TEXT NOT NULL REFERENCES vocabulary(id),
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, vocab_id)
);

CREATE TABLE practice_goals (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_cards INTEGER NOT NULL DEFAULT 20 CHECK (daily_cards BETWEEN 5 AND 200),
  updated_at TEXT NOT NULL
);
