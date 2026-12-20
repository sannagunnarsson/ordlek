-- Iteration 6 (Turso preparation): small key/value table for server bookkeeping, e.g. a hash of the lexicon data files
-- so startup can skip rewriting unchanged reference data (saves reads and writes on a metered remote database).
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
