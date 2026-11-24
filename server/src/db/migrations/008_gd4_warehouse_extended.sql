-- GĐ4: Chuyển kho 2 bước + biên bản chênh lệch, lắp ráp/tháo dỡ, lệnh sản xuất, kiểm kê.
-- Không sửa migration 001..007.

-- Mở rộng inventory_documents & inventory_document_lines cho GĐ4
ALTER TABLE inventory_documents ADD COLUMN received_date TEXT;
ALTER TABLE inventory_document_lines ADD COLUMN over_bom_reason TEXT NOT NULL DEFAULT '';

-- 1. Biên bản chênh lệch chuyển kho (khi SL thực nhận khác SL xuất đi)
CREATE TABLE transfer_discrepancies (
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
  diff_base_qty_milli     INTEGER NOT NULL, -- received - shipped (âm = thiếu, dương = thừa)
  unit_cost               REAL    NOT NULL DEFAULT 0,
  status                  TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
  resolution_type         TEXT    CHECK (resolution_type IS NULL OR resolution_type IN ('transfer_loss', 'return_transfer')),
  resolution_note         TEXT    NOT NULL DEFAULT '',
  resolution_doc_id       INTEGER REFERENCES inventory_documents(id),
  resolved_at             TEXT,
  resolved_by             INTEGER REFERENCES users(id),
  created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by              INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_transfer_disc_doc ON transfer_discrepancies (document_id);
CREATE INDEX idx_transfer_disc_status ON transfer_discrepancies (status);

-- 2. Lệnh sản xuất (LSX, MH19)
CREATE TABLE production_orders (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no                TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  doc_date              TEXT    NOT NULL,
  posting_date          TEXT    NOT NULL,
  item_id               INTEGER NOT NULL REFERENCES items(id),
  bom_id                INTEGER NOT NULL REFERENCES boms(id),
  planned_qty_milli     INTEGER NOT NULL CHECK (planned_qty_milli > 0),
  material_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  finished_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status                TEXT    NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'pending_l1', 'pending_l2', 'approved', 'closed', 'cancelled')),
  lot_seq               INTEGER NOT NULL DEFAULT 0,
  note                  TEXT    NOT NULL DEFAULT '',
  version               INTEGER NOT NULL DEFAULT 1,
  approved_at           TEXT,
  approved_by           INTEGER REFERENCES users(id),
  closed_at             TEXT,
  closed_by             INTEGER REFERENCES users(id),
  close_note            TEXT    NOT NULL DEFAULT '',
  created_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by            INTEGER NOT NULL REFERENCES users(id),
  updated_at            TEXT,
  updated_by            INTEGER REFERENCES users(id)
);
CREATE INDEX idx_prod_orders_status ON production_orders (status);
CREATE INDEX idx_prod_orders_item ON production_orders (item_id);

CREATE TABLE production_order_materials (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id           INTEGER NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  item_id            INTEGER NOT NULL REFERENCES items(id),
  unit_id            INTEGER NOT NULL REFERENCES units(id),
  bom_qty_milli      INTEGER NOT NULL CHECK (bom_qty_milli > 0),
  issued_qty_milli   INTEGER NOT NULL DEFAULT 0,
  returned_qty_milli INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_prod_order_mats_order ON production_order_materials (order_id);

-- 3. Kiểm kê kho (KK, MH21)
CREATE TABLE stocktakes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  doc_date        TEXT    NOT NULL,
  posting_date    TEXT    NOT NULL, -- thời điểm chốt kiểm kê
  warehouse_id    INTEGER NOT NULL REFERENCES warehouses(id),
  scope_type      TEXT    NOT NULL CHECK (scope_type IN ('warehouse', 'item_group', 'zone', 'bin')),
  scope_id        INTEGER,
  status          TEXT    NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'counting', 'pending_l1', 'pending_l2', 'posted', 'cancelled')),
  snapshot_at     TEXT,
  snapshot_by     INTEGER REFERENCES users(id),
  surplus_doc_id  INTEGER REFERENCES inventory_documents(id),
  shortage_doc_id INTEGER REFERENCES inventory_documents(id),
  note            TEXT    NOT NULL DEFAULT '',
  version         INTEGER NOT NULL DEFAULT 1,
  posted_at       TEXT,
  posted_by       INTEGER REFERENCES users(id),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by      INTEGER NOT NULL REFERENCES users(id),
  updated_at      TEXT,
  updated_by      INTEGER REFERENCES users(id)
);
CREATE INDEX idx_stocktakes_wh_status ON stocktakes (warehouse_id, status);

CREATE TABLE stocktake_lines (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  stocktake_id      INTEGER NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
  bin_id            INTEGER NOT NULL REFERENCES bins(id),
  item_id           INTEGER NOT NULL REFERENCES items(id),
  lot_id            INTEGER REFERENCES lots(id),
  book_qty_milli    INTEGER NOT NULL DEFAULT 0,
  counted_qty_milli INTEGER,
  diff_qty_milli    INTEGER NOT NULL DEFAULT 0,
  unit_cost         REAL    NOT NULL DEFAULT 0,
  diff_value        INTEGER NOT NULL DEFAULT 0,
  reason            TEXT    NOT NULL DEFAULT '',
  resolution        TEXT    NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX uq_stocktake_lines_key ON stocktake_lines (stocktake_id, bin_id, item_id, COALESCE(lot_id, 0));
CREATE INDEX idx_stocktake_lines_st ON stocktake_lines (stocktake_id);
