CREATE TABLE IF NOT EXISTS time_entries (
  id          INTEGER  PRIMARY KEY AUTOINCREMENT,
  description TEXT,
  started_at  DATETIME NOT NULL,
  stopped_at  DATETIME,
  deleted_at  DATETIME,
  created_at  DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_time_entries_stopped_at
  ON time_entries (stopped_at);

CREATE INDEX IF NOT EXISTS idx_time_entries_started_at
  ON time_entries (started_at);
