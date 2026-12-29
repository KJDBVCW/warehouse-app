-- pragma:foreign_keys_off
-- Preserve all existing cases and links while adding the direct driver purchase route.
CREATE TABLE purchase_shortage_cases_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  resolution_type TEXT NOT NULL CHECK (resolution_type IN (
    'supplier_backorder','close_shortage','emergency_purchase','driver_purchase_invoice'
  )),
  status TEXT NOT NULL CHECK (status IN ('waiting_supplier','awaiting_approval','approved','rejected','completed')),
  due_date TEXT NOT NULL,
  responsible_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence_reference TEXT NOT NULL DEFAULT '',
  supplier_commitment_date TEXT,
  estimated_total_minor INTEGER CHECK (estimated_total_minor IS NULL OR estimated_total_minor > 0),
  decision_note TEXT NOT NULL DEFAULT '',
  replacement_order_id INTEGER REFERENCES purchase_orders(id),
  driver_name TEXT NOT NULL DEFAULT '',
  invoice_number TEXT NOT NULL DEFAULT '',
  invoice_date TEXT,
  receipt_document_id INTEGER REFERENCES inventory_documents(id),
  created_by INTEGER NOT NULL REFERENCES users(id),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO purchase_shortage_cases_new (
  id,purchase_order_id,resolution_type,status,due_date,responsible_name,reason,evidence_reference,
  supplier_commitment_date,estimated_total_minor,decision_note,replacement_order_id,created_by,reviewed_by,
  reviewed_at,created_at,updated_at
)
SELECT id,purchase_order_id,resolution_type,status,due_date,responsible_name,reason,evidence_reference,
  supplier_commitment_date,estimated_total_minor,decision_note,replacement_order_id,created_by,reviewed_by,
  reviewed_at,created_at,updated_at FROM purchase_shortage_cases;

CREATE TABLE purchase_shortage_case_lines_new (
  case_id INTEGER NOT NULL REFERENCES purchase_shortage_cases_new(id),
  purchase_order_line_id INTEGER NOT NULL REFERENCES purchase_order_lines(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  received_before_milli INTEGER NOT NULL CHECK (received_before_milli >= 0),
  PRIMARY KEY (case_id, purchase_order_line_id)
);
INSERT INTO purchase_shortage_case_lines_new (case_id,purchase_order_line_id,qty_milli,received_before_milli)
SELECT case_id,purchase_order_line_id,qty_milli,received_before_milli FROM purchase_shortage_case_lines;

DROP TABLE purchase_shortage_case_lines;
DROP TABLE purchase_shortage_cases;
ALTER TABLE purchase_shortage_cases_new RENAME TO purchase_shortage_cases;
ALTER TABLE purchase_shortage_case_lines_new RENAME TO purchase_shortage_case_lines;

CREATE INDEX idx_purchase_shortage_order ON purchase_shortage_cases(purchase_order_id, created_at DESC);
CREATE UNIQUE INDEX idx_purchase_shortage_replacement_order ON purchase_shortage_cases(replacement_order_id)
  WHERE replacement_order_id IS NOT NULL;
CREATE UNIQUE INDEX idx_purchase_shortage_receipt_document ON purchase_shortage_cases(receipt_document_id)
  WHERE receipt_document_id IS NOT NULL;
