-- GĐ3: Lõi kho – chứng từ kho chung, lịch sử duyệt, sổ kho, tồn kho hiện tại.
-- Thiết kế Phần 1, mục 6–7. Số lượng lưu số nguyên × 1000 (*_milli), tiền số nguyên đồng.

CREATE TABLE inventory_documents (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no            TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  doc_date          TEXT    NOT NULL,
  doc_type          TEXT    NOT NULL CHECK (doc_type IN ('NK', 'XK', 'CK', 'LR', 'DK')),
  reason            TEXT    NOT NULL,
  warehouse_id      INTEGER NOT NULL REFERENCES warehouses(id),
  dest_warehouse_id INTEGER REFERENCES warehouses(id),
  partner_id        INTEGER REFERENCES partners(id),
  source_type       TEXT,
  source_id         INTEGER,
  status            TEXT    NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled')),
  transfer_status   TEXT CHECK (transfer_status IS NULL OR transfer_status IN ('in_transit', 'received', 'discrepancy')),
  posted_at         TEXT,
  posted_by         INTEGER REFERENCES users(id),
  received_at       TEXT,
  received_by       INTEGER REFERENCES users(id),
  note              TEXT    NOT NULL DEFAULT '',
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by        INTEGER NOT NULL REFERENCES users(id),
  updated_at        TEXT,
  updated_by        INTEGER REFERENCES users(id)
);
CREATE INDEX idx_inv_docs_type_date ON inventory_documents (doc_type, doc_date);
CREATE INDEX idx_inv_docs_warehouse ON inventory_documents (warehouse_id);
CREATE INDEX idx_inv_docs_status ON inventory_documents (status);

CREATE TABLE inventory_document_lines (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id        INTEGER NOT NULL REFERENCES inventory_documents(id) ON DELETE CASCADE,
  line_no            INTEGER NOT NULL,
  item_id            INTEGER NOT NULL REFERENCES items(id),
  unit_id            INTEGER NOT NULL REFERENCES units(id),
  qty_milli          INTEGER NOT NULL CHECK (qty_milli > 0),
  ratio              REAL    NOT NULL DEFAULT 1 CHECK (ratio > 0),
  base_qty_milli     INTEGER NOT NULL CHECK (base_qty_milli > 0),
  lot_id             INTEGER REFERENCES lots(id),
  bin_id             INTEGER NOT NULL REFERENCES bins(id),
  dest_bin_id        INTEGER REFERENCES bins(id),
  received_qty_milli INTEGER CHECK (received_qty_milli IS NULL OR received_qty_milli >= 0),
  line_role          TEXT CHECK (line_role IS NULL OR line_role IN ('component', 'finished')),
  unit_cost          REAL    NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  amount             INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  keep_manual_cost   INTEGER NOT NULL DEFAULT 0 CHECK (keep_manual_cost IN (0, 1)),
  source_line_id     INTEGER,
  note               TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_inv_lines_doc ON inventory_document_lines (document_id);
CREATE INDEX idx_inv_lines_item ON inventory_document_lines (item_id);

-- Lịch sử duyệt dùng chung cho mọi loại chứng từ có duyệt 2 cấp (BR-D6).
CREATE TABLE approval_histories (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_type TEXT    NOT NULL,
  doc_id   INTEGER NOT NULL,
  level    INTEGER CHECK (level IS NULL OR level IN (1, 2)),
  action   TEXT    NOT NULL CHECK (action IN ('submit', 'approve', 'reject', 'unpost', 'cancel')),
  user_id  INTEGER NOT NULL REFERENCES users(id),
  comment  TEXT    NOT NULL DEFAULT '',
  acted_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_approval_histories_doc ON approval_histories (doc_type, doc_id, id);

-- Sổ kho là nguồn sự thật (BR01, T2). Chỉ service ghi sổ (core/posting/) được ghi bảng này.
CREATE TABLE stock_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  posting_date  TEXT    NOT NULL,
  period_ym     INTEGER NOT NULL,
  document_id   INTEGER NOT NULL REFERENCES inventory_documents(id),
  line_id       INTEGER NOT NULL REFERENCES inventory_document_lines(id),
  warehouse_id  INTEGER NOT NULL REFERENCES warehouses(id),
  bin_id        INTEGER NOT NULL REFERENCES bins(id),
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES lots(id),
  qty_in_milli  INTEGER NOT NULL DEFAULT 0 CHECK (qty_in_milli >= 0),
  qty_out_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_out_milli >= 0),
  unit_cost     REAL    NOT NULL DEFAULT 0,
  value_in      INTEGER NOT NULL DEFAULT 0,
  value_out     INTEGER NOT NULL DEFAULT 0,
  cost_source   TEXT    NOT NULL DEFAULT 'receipt'
                CHECK (cost_source IN ('receipt', 'opening', 'costing', 'manual', 'planned', 'provisional')),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_stock_ledger_item_wh_date ON stock_ledger (item_id, warehouse_id, posting_date, id);
CREATE INDEX idx_stock_ledger_doc ON stock_ledger (document_id);

-- Tồn kho hiện tại ở mức chi tiết nhất (Kho + Ô + Mặt hàng + Lô), dựng lại được từ sổ kho (BR04).
-- Dùng chỉ mục duy nhất với COALESCE(lot_id, 0) vì SQLite coi NULL khác NULL trong UNIQUE thông thường.
CREATE TABLE stock_balances (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  bin_id       INTEGER NOT NULL REFERENCES bins(id),
  item_id      INTEGER NOT NULL REFERENCES items(id),
  lot_id       INTEGER REFERENCES lots(id),
  qty_milli    INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli >= 0)
);
CREATE UNIQUE INDEX uq_stock_balances_key ON stock_balances (warehouse_id, bin_id, item_id, COALESCE(lot_id, 0));
CREATE INDEX idx_stock_balances_item_wh ON stock_balances (item_id, warehouse_id);
CREATE INDEX idx_stock_balances_bin ON stock_balances (bin_id);
