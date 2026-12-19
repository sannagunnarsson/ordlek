-- Iteration 4: Spanish (es) and Italian (it).
-- 1) user_languages: rebuild so the lang CHECK allows es/it (SQLite cannot alter a CHECK). Nothing references this table.
--    Rows are copied unchanged; column order and defaults are identical to 001_init.sql.
CREATE TABLE user_languages_new (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('fr','sv','zh','ja','es','it')),
  level TEXT NOT NULL,
  level_set_by TEXT NOT NULL DEFAULT 'manual' CHECK (level_set_by IN ('manual','placement')),
  started_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lang)
);
INSERT INTO user_languages_new (user_id, lang, level, level_set_by, started_at)
  SELECT user_id, lang, level, level_set_by, started_at FROM user_languages;
DROP TABLE user_languages;
ALTER TABLE user_languages_new RENAME TO user_languages;

-- 2) vocab_forms: inflected surface form -> lemma entry (seeded from data/vocab/<lang>.json "forms"; reference data only).
--    tag = 'lemma' for the headword itself, otherwise 'form'.
CREATE TABLE IF NOT EXISTS vocab_forms (
  lang TEXT NOT NULL,
  form TEXT NOT NULL,
  vocab_id TEXT NOT NULL,
  tag TEXT,
  PRIMARY KEY (lang, form, vocab_id)
);
CREATE INDEX IF NOT EXISTS vocab_forms_lookup ON vocab_forms(lang, form);
