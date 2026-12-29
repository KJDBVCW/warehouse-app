CREATE TABLE money_accounts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank')),
  code TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  UNIQUE (kind, code)
);

CREATE TABLE money_entries (
  id INTEGER PRIMARY KEY,
  doc_no TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES money_accounts(id),
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening', 'receipt', 'payment', 'check')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  created_by INTEGER NOT NULL REFERENCES users(id),
  confirmed_by INTEGER REFERENCES users(id),
  book_amount INTEGER
);
CREATE INDEX idx_money_entries_account ON money_entries(account_id, status, entry_date, id);
CREATE UNIQUE INDEX uq_money_opening ON money_entries(account_id) WHERE kind = 'opening' AND status = 'confirmed';
CREATE INDEX idx_money_reference ON money_entries(account_id, reference COLLATE NOCASE)
  WHERE reference <> '' AND status = 'confirmed' AND kind IN ('receipt', 'payment');

CREATE TABLE equipment_register (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('tool', 'asset')),
  code TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  registered_date TEXT NOT NULL,
  department TEXT NOT NULL,
  responsible_name TEXT NOT NULL,
  initial_value INTEGER NOT NULL CHECK (initial_value > 0),
  reference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (kind, code)
);
CREATE TABLE equipment_events (
  id INTEGER PRIMARY KEY,
  equipment_id INTEGER NOT NULL REFERENCES equipment_register(id),
  event_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'move', 'check', 'retire')),
  note TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_equipment_events_register ON equipment_events(equipment_id, event_date, id);
