ALTER TABLE purchase_order_lines
  ADD COLUMN closed_base_qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (closed_base_qty_milli >= 0);

CREATE TABLE purchase_shortage_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  resolution_type TEXT NOT NULL CHECK (resolution_type IN ('supplier_backorder','close_shortage','emergency_purchase')),
  status TEXT NOT NULL CHECK (status IN ('waiting_supplier','awaiting_approval','approved','rejected','completed')),
  due_date TEXT NOT NULL,
  responsible_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence_reference TEXT NOT NULL DEFAULT '',
  supplier_commitment_date TEXT,
  estimated_total_minor INTEGER CHECK (estimated_total_minor IS NULL OR estimated_total_minor > 0),
  decision_note TEXT NOT NULL DEFAULT '',
  replacement_order_id INTEGER REFERENCES purchase_orders(id),
  created_by INTEGER NOT NULL REFERENCES users(id),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_purchase_shortage_order ON purchase_shortage_cases(purchase_order_id, created_at DESC);
CREATE UNIQUE INDEX idx_purchase_shortage_replacement_order ON purchase_shortage_cases(replacement_order_id)
  WHERE replacement_order_id IS NOT NULL;

CREATE TABLE purchase_shortage_case_lines (
  case_id INTEGER NOT NULL REFERENCES purchase_shortage_cases(id),
  purchase_order_line_id INTEGER NOT NULL REFERENCES purchase_order_lines(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  received_before_milli INTEGER NOT NULL CHECK (received_before_milli >= 0),
  PRIMARY KEY (case_id, purchase_order_line_id)
);
