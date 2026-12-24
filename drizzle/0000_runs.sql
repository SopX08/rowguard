CREATE TABLE runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  filename TEXT NOT NULL,
  contract TEXT NOT NULL,
  created_at TEXT NOT NULL,
  total_records INTEGER NOT NULL CHECK(total_records > 0),
  invalid_records INTEGER NOT NULL CHECK(invalid_records >= 0 AND invalid_records <= total_records),
  issue_count INTEGER NOT NULL CHECK(issue_count >= 0),
  score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
  outcome TEXT NOT NULL CHECK(outcome IN ('passed','blocked')),
  report_json TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX runs_created_idx ON runs(created_at DESC, seq DESC);
