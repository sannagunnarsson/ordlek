-- Vocabulary rebuild (2026-12): the sentence bank is replaced on reseed. Rows that a user has already
-- answered must stay (solo_attempts references them), so outdated rows are retired instead of deleted.
ALTER TABLE sentence_bank ADD COLUMN retired INTEGER NOT NULL DEFAULT 0;
-- Reading aids for the sentence: {"pinyin": "..."} for zh, {"ruby": [[base, reading|null], ...]} for ja.
ALTER TABLE sentence_bank ADD COLUMN extra TEXT;
