CREATE TABLE opening_accounting_records (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('account', 'customer', 'supplier', 'employee', 'tools', 'assets', 'prepaid', 'wip')),
  opening_date TEXT NOT NULL,
  record_code TEXT NOT NULL COLLATE NOCASE,
  subject TEXT NOT NULL,
  partner_id INTEGER REFERENCES partners(id),
  source_reference TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  details_json TEXT NOT NULL CHECK(json_valid(details_json)),
  status TEXT NOT NULL DEFAULT 'recorded' CHECK(status IN ('recorded', 'cancelled')),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  cancelled_by INTEGER REFERENCES users(id),
  cancel_reason TEXT,
  cancelled_at TEXT
);
CREATE UNIQUE INDEX uq_opening_accounting_active ON opening_accounting_records(kind, opening_date, record_code)
  WHERE status = 'recorded';
CREATE INDEX idx_opening_accounting_list ON opening_accounting_records(kind, opening_date, id);
