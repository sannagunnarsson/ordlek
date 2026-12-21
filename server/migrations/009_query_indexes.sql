-- Indexes for queries that scanned whole tables (found with EXPLAIN QUERY PLAN, scripts/perf/db-audit.ts).
-- Additive only: no table, column or row changes. Rollback: DROP INDEX for each (nothing depends on them).
CREATE INDEX IF NOT EXISTS matches_day ON matches(day);                          -- pairing: other groups' matches today
CREATE INDEX IF NOT EXISTS translations_translator ON translations(translator_id);  -- stats, match history
CREATE INDEX IF NOT EXISTS translations_sentence ON translations(sentence_id);      -- match history (as author)
CREATE INDEX IF NOT EXISTS weekly_results_user ON weekly_results(user_id);          -- stats: weeks won
CREATE INDEX IF NOT EXISTS srs_reviews_session ON srs_reviews(session_id);          -- practice session summary
CREATE INDEX IF NOT EXISTS group_invites_user ON group_invites(invited_user_id, status); -- pending invitations
