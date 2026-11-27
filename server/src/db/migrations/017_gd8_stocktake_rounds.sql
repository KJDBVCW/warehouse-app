ALTER TABLE stocktakes ADD COLUMN two_rounds INTEGER NOT NULL DEFAULT 0 CHECK (two_rounds IN (0, 1));

CREATE TABLE stocktake_round_assignments (
  stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id),
  round        INTEGER NOT NULL CHECK (round IN (1, 2)),
  counter_id   INTEGER NOT NULL REFERENCES users(id),
  team_names   TEXT NOT NULL,
  workplace    TEXT NOT NULL,
  PRIMARY KEY (stocktake_id, round)
);

CREATE TABLE stocktake_round_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  stocktake_id  INTEGER NOT NULL REFERENCES stocktakes(id),
  round         INTEGER NOT NULL CHECK (round IN (1, 2)),
  kind          TEXT NOT NULL CHECK (kind IN ('count', 'verify')),
  user_id       INTEGER NOT NULL REFERENCES users(id),
  note          TEXT NOT NULL DEFAULT '',
  signed_mime   TEXT,
  signed_sheet  BLOB,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (stocktake_id, round, kind)
);

CREATE TABLE stocktake_round_values (
  record_id INTEGER NOT NULL REFERENCES stocktake_round_records(id),
  line_id   INTEGER NOT NULL REFERENCES stocktake_lines(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli >= 0),
  PRIMARY KEY (record_id, line_id)
);

CREATE TABLE stocktake_round_searches (
  line_id       INTEGER PRIMARY KEY REFERENCES stocktake_lines(id),
  assignee_id   INTEGER NOT NULL REFERENCES users(id),
  instructions  TEXT NOT NULL,
  assigned_by   INTEGER NOT NULL REFERENCES users(id),
  searched_area TEXT,
  result        TEXT,
  evidence      TEXT,
  qty_milli     INTEGER CHECK (qty_milli >= 0),
  reported_at   TEXT,
  final_milli   INTEGER CHECK (final_milli >= 0),
  final_reason  TEXT,
  confirmed_by  INTEGER REFERENCES users(id),
  confirmed_at  TEXT
);
