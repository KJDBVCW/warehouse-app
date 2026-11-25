-- GĐ4 lần 2 (sửa G1–G6 theo docs/review/gd4-lan1.md):
-- 1) Bảng sổ vận chuyển riêng (`in_transit_ledger` + `in_transit_ledger_archives`) để không ghi dòng ảo vào thẻ kho kho đi (G4).
-- 2) Mở rộng trạng thái `in_progress` (G3) và phương án xử lý thừa `supplement_transfer` / `return_surplus_physical` (G2) trên `transfer_discrepancies`.

CREATE TABLE in_transit_ledger (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  posting_date         TEXT    NOT NULL,
  period_ym            INTEGER NOT NULL,
  document_id          INTEGER NOT NULL REFERENCES inventory_documents(id),
  transfer_document_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  transfer_line_id     INTEGER NOT NULL REFERENCES inventory_document_lines(id),
  from_warehouse_id    INTEGER NOT NULL REFERENCES warehouses(id),
  to_warehouse_id      INTEGER NOT NULL REFERENCES warehouses(id),
  item_id              INTEGER NOT NULL REFERENCES items(id),
  lot_id               INTEGER REFERENCES lots(id),
  qty_in_milli         INTEGER NOT NULL DEFAULT 0,
  qty_out_milli        INTEGER NOT NULL DEFAULT 0,
  unit_cost            REAL    NOT NULL DEFAULT 0,
  value_in             INTEGER NOT NULL DEFAULT 0,
  value_out            INTEGER NOT NULL DEFAULT 0,
  entry_type           TEXT    NOT NULL CHECK (entry_type IN ('ship', 'receive', 'loss', 'return')),
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_in_transit_transfer ON in_transit_ledger (transfer_document_id, transfer_line_id);
CREATE INDEX idx_in_transit_doc ON in_transit_ledger (document_id);

CREATE TABLE in_transit_ledger_archives (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id            INTEGER NOT NULL REFERENCES inventory_documents(id),
  posting_seq            INTEGER NOT NULL,
  unposted_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unposted_by            INTEGER NOT NULL REFERENCES users(id),
  unpost_reason          TEXT    NOT NULL DEFAULT '',
  original_transit_id    INTEGER NOT NULL,
  posting_date           TEXT    NOT NULL,
  period_ym              INTEGER NOT NULL,
  transfer_document_id   INTEGER NOT NULL,
  transfer_line_id       INTEGER NOT NULL,
  from_warehouse_id      INTEGER NOT NULL,
  to_warehouse_id        INTEGER NOT NULL,
  item_id                INTEGER NOT NULL,
  lot_id                 INTEGER,
  qty_in_milli           INTEGER NOT NULL DEFAULT 0,
  qty_out_milli          INTEGER NOT NULL DEFAULT 0,
  unit_cost              REAL    NOT NULL DEFAULT 0,
  value_in               INTEGER NOT NULL DEFAULT 0,
  value_out              INTEGER NOT NULL DEFAULT 0,
  entry_type             TEXT    NOT NULL
);

-- Dựng lại bảng `transfer_discrepancies` để mở rộng CHECK cho status (pending/in_progress/resolved) và resolution_type (G2, G3)
CREATE TABLE transfer_discrepancies_new (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no                  TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  document_id             INTEGER NOT NULL REFERENCES inventory_documents(id),
  line_id                 INTEGER NOT NULL REFERENCES inventory_document_lines(id),
  item_id                 INTEGER NOT NULL REFERENCES items(id),
  lot_id                  INTEGER REFERENCES lots(id),
  from_warehouse_id       INTEGER NOT NULL REFERENCES warehouses(id),
  to_warehouse_id         INTEGER NOT NULL REFERENCES warehouses(id),
  from_bin_id             INTEGER NOT NULL REFERENCES bins(id),
  to_bin_id               INTEGER REFERENCES bins(id),
  shipped_base_qty_milli  INTEGER NOT NULL,
  received_base_qty_milli INTEGER NOT NULL,
  diff_base_qty_milli     INTEGER NOT NULL,
  unit_cost               REAL    NOT NULL DEFAULT 0,
  status                  TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'resolved')),
  resolution_type         TEXT    CHECK (resolution_type IS NULL OR resolution_type IN ('transfer_loss', 'return_transfer', 'supplement_transfer', 'return_surplus_physical')),
  resolution_note         TEXT    NOT NULL DEFAULT '',
  resolution_doc_id       INTEGER REFERENCES inventory_documents(id),
  resolved_at             TEXT,
  resolved_by             INTEGER REFERENCES users(id),
  created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by              INTEGER NOT NULL REFERENCES users(id)
);

INSERT INTO transfer_discrepancies_new
  (id, doc_no, document_id, line_id, item_id, lot_id, from_warehouse_id, to_warehouse_id,
   from_bin_id, to_bin_id, shipped_base_qty_milli, received_base_qty_milli, diff_base_qty_milli,
   unit_cost, status, resolution_type, resolution_note, resolution_doc_id, resolved_at, resolved_by, created_at, created_by)
SELECT
   id, doc_no, document_id, line_id, item_id, lot_id, from_warehouse_id, to_warehouse_id,
   from_bin_id, to_bin_id, shipped_base_qty_milli, received_base_qty_milli, diff_base_qty_milli,
   unit_cost, status, resolution_type, resolution_note, resolution_doc_id, resolved_at, resolved_by, created_at, created_by
FROM transfer_discrepancies;

DROP TABLE transfer_discrepancies;
ALTER TABLE transfer_discrepancies_new RENAME TO transfer_discrepancies;
CREATE INDEX idx_transfer_disc_doc ON transfer_discrepancies (document_id);
CREATE INDEX idx_transfer_disc_status ON transfer_discrepancies (status);
