CREATE TABLE stocktake_resolution_minutes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  stocktake_id  INTEGER NOT NULL REFERENCES stocktakes(id),
  revision      INTEGER NOT NULL CHECK (revision > 0),
  status        TEXT NOT NULL CHECK (status IN ('pending_accountant','pending_director','rejected','posted')),
  explanation   TEXT NOT NULL,
  plan_json     TEXT NOT NULL,
  created_by    INTEGER NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  accountant_id INTEGER REFERENCES users(id),
  accountant_at TEXT,
  accountant_note TEXT,
  director_id   INTEGER REFERENCES users(id),
  director_at   TEXT,
  director_note TEXT,
  rejected_by   INTEGER REFERENCES users(id),
  rejected_at   TEXT,
  reject_note   TEXT,
  relocation_doc_id INTEGER REFERENCES inventory_documents(id),
  UNIQUE (stocktake_id, revision)
);

CREATE UNIQUE INDEX stocktake_minutes_active ON stocktake_resolution_minutes(stocktake_id) WHERE status <> 'rejected';
