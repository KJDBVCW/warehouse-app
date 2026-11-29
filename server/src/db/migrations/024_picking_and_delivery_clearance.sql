CREATE TABLE picking_sources (
  source_type TEXT NOT NULL CHECK (source_type IN ('DBH','LSX')),
  source_id INTEGER NOT NULL,
  PRIMARY KEY (source_type, source_id)
);

CREATE TABLE picking_checks (
  document_id INTEGER PRIMARY KEY REFERENCES inventory_documents(id),
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  worker_id INTEGER NOT NULL REFERENCES users(id),
  checker_id INTEGER REFERENCES users(id),
  handed_to TEXT,
  checked_at TEXT
);

CREATE TABLE picking_scans (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  revision INTEGER NOT NULL,
  line_id INTEGER NOT NULL,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  location_code TEXT NOT NULL,
  item_code TEXT NOT NULL,
  lot_code TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  rejection TEXT,
  scanned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX picking_scans_document ON picking_scans(document_id, revision, line_id);

CREATE TABLE sale_payment_plans (
  order_id INTEGER PRIMARY KEY REFERENCES sales_orders(id),
  currency TEXT NOT NULL,
  total_minor INTEGER NOT NULL,
  exception_reason TEXT,
  exception_by INTEGER REFERENCES users(id),
  exception_at TEXT
);

CREATE TABLE sale_payment_stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES sale_payment_plans(order_id),
  stage_no INTEGER NOT NULL,
  description TEXT NOT NULL,
  due_date TEXT,
  planned_minor INTEGER NOT NULL,
  before_delivery INTEGER NOT NULL CHECK (before_delivery IN (0,1)),
  UNIQUE (order_id, stage_no)
);

CREATE TABLE sale_payment_receipts (
  id INTEGER PRIMARY KEY,
  stage_id INTEGER NOT NULL REFERENCES sale_payment_stages(id),
  received_minor INTEGER NOT NULL,
  reference TEXT NOT NULL COLLATE NOCASE,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  received_on TEXT NOT NULL,
  UNIQUE(stage_id, reference)
);
