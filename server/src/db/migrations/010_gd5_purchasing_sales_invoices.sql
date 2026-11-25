-- GĐ5: Đơn mua hàng (DMH), Đơn bán hàng (DBH), Hóa đơn & đối chiếu, Đính kèm dùng chung cho chứng từ thương mại.
-- Không sửa migration 001..009.

-- 1. Đơn mua hàng (DMH, MH11)
CREATE TABLE purchase_orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  doc_date       TEXT    NOT NULL,
  posting_date   TEXT    NOT NULL,
  expected_date  TEXT,
  supplier_id    INTEGER NOT NULL REFERENCES partners(id),
  status         TEXT    NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled')),
  receipt_status TEXT    NOT NULL DEFAULT 'not_received'
                 CHECK (receipt_status IN ('not_received', 'partial', 'received')),
  subtotal       INTEGER NOT NULL DEFAULT 0,
  tax_total      INTEGER NOT NULL DEFAULT 0,
  grand_total    INTEGER NOT NULL DEFAULT 0,
  note           TEXT    NOT NULL DEFAULT '',
  version        INTEGER NOT NULL DEFAULT 1,
  approved_at    TEXT,
  approved_by    INTEGER REFERENCES users(id),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     INTEGER NOT NULL REFERENCES users(id),
  updated_at     TEXT,
  updated_by     INTEGER REFERENCES users(id)
);
CREATE INDEX idx_po_status ON purchase_orders (status);
CREATE INDEX idx_po_supplier ON purchase_orders (supplier_id);
CREATE INDEX idx_po_date ON purchase_orders (posting_date);

CREATE TABLE purchase_order_lines (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id                INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  line_no                 INTEGER NOT NULL,
  item_id                 INTEGER NOT NULL REFERENCES items(id),
  unit_id                 INTEGER NOT NULL REFERENCES units(id),
  qty_milli               INTEGER NOT NULL CHECK (qty_milli > 0),
  ratio                   REAL    NOT NULL DEFAULT 1 CHECK (ratio > 0),
  base_qty_milli          INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_price              REAL    NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  tax_rate                REAL    NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  line_amount             INTEGER NOT NULL DEFAULT 0,
  tax_amount              INTEGER NOT NULL DEFAULT 0,
  received_base_qty_milli INTEGER NOT NULL DEFAULT 0,
  note                    TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_po_lines_order ON purchase_order_lines (order_id);

-- 2. Đơn bán hàng (DBH, MH12)
CREATE TABLE sales_orders (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  doc_date        TEXT    NOT NULL,
  posting_date    TEXT    NOT NULL,
  expected_date   TEXT,
  customer_id     INTEGER NOT NULL REFERENCES partners(id),
  status          TEXT    NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled')),
  delivery_status TEXT    NOT NULL DEFAULT 'not_delivered'
                  CHECK (delivery_status IN ('not_delivered', 'partial', 'delivered')),
  subtotal        INTEGER NOT NULL DEFAULT 0,
  tax_total       INTEGER NOT NULL DEFAULT 0,
  grand_total     INTEGER NOT NULL DEFAULT 0,
  note            TEXT    NOT NULL DEFAULT '',
  version         INTEGER NOT NULL DEFAULT 1,
  approved_at     TEXT,
  approved_by     INTEGER REFERENCES users(id),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by      INTEGER NOT NULL REFERENCES users(id),
  updated_at      TEXT,
  updated_by      INTEGER REFERENCES users(id)
);
CREATE INDEX idx_so_status ON sales_orders (status);
CREATE INDEX idx_so_customer ON sales_orders (customer_id);
CREATE INDEX idx_so_date ON sales_orders (posting_date);

CREATE TABLE sales_order_lines (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id                 INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  line_no                  INTEGER NOT NULL,
  item_id                  INTEGER NOT NULL REFERENCES items(id),
  unit_id                  INTEGER NOT NULL REFERENCES units(id),
  qty_milli                INTEGER NOT NULL CHECK (qty_milli > 0),
  ratio                    REAL    NOT NULL DEFAULT 1 CHECK (ratio > 0),
  base_qty_milli           INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_price               REAL    NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  tax_rate                 REAL    NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  line_amount              INTEGER NOT NULL DEFAULT 0,
  tax_amount               INTEGER NOT NULL DEFAULT 0,
  delivered_base_qty_milli INTEGER NOT NULL DEFAULT 0,
  note                     TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_so_lines_order ON sales_order_lines (order_id);

-- 3. Hóa đơn mua / bán & đối chiếu (MH13)
CREATE TABLE invoices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  direction      TEXT    NOT NULL CHECK (direction IN ('purchase', 'sales')),
  serial_no      TEXT    NOT NULL,
  invoice_no     TEXT    NOT NULL,
  invoice_date   TEXT    NOT NULL,
  posting_date   TEXT    NOT NULL,
  partner_id     INTEGER NOT NULL REFERENCES partners(id),
  subtotal       INTEGER NOT NULL DEFAULT 0,
  tax_total      INTEGER NOT NULL DEFAULT 0,
  grand_total    INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT    NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  cancel_reason  TEXT    NOT NULL DEFAULT '',
  cancelled_at   TEXT,
  cancelled_by   INTEGER REFERENCES users(id),
  note           TEXT    NOT NULL DEFAULT '',
  version        INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     INTEGER NOT NULL REFERENCES users(id),
  updated_at     TEXT,
  updated_by     INTEGER REFERENCES users(id)
);
-- Không trùng (chiều + đối tác + ký hiệu + số) với các hóa đơn còn hiệu lực
CREATE UNIQUE INDEX uq_invoices_active_key
  ON invoices (direction, partner_id, LOWER(serial_no), LOWER(invoice_no))
  WHERE status <> 'cancelled';
CREATE INDEX idx_invoices_partner ON invoices (partner_id);
CREATE INDEX idx_invoices_date ON invoices (invoice_date);

CREATE TABLE invoice_lines (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id     INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_no        INTEGER NOT NULL,
  item_id        INTEGER NOT NULL REFERENCES items(id),
  unit_id        INTEGER NOT NULL REFERENCES units(id),
  qty_milli      INTEGER NOT NULL CHECK (qty_milli > 0),
  ratio          REAL    NOT NULL DEFAULT 1 CHECK (ratio > 0),
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  unit_price     REAL    NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  tax_rate       REAL    NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  line_amount    INTEGER NOT NULL DEFAULT 0,
  tax_amount     INTEGER NOT NULL DEFAULT 0,
  note           TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_invoice_lines_inv ON invoice_lines (invoice_id);

CREATE TABLE invoice_document_links (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by  INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (invoice_id, document_id)
);
CREATE INDEX idx_inv_doc_links_doc ON invoice_document_links (document_id);

-- 4. Đính kèm dùng chung cho đơn mua, đơn bán, hóa đơn (áp dụng đủ L1–L4)
CREATE TABLE entity_attachments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type   TEXT    NOT NULL CHECK (entity_type IN ('purchase_orders', 'sales_orders', 'invoices')),
  entity_id     INTEGER NOT NULL,
  original_name TEXT    NOT NULL,
  stored_file   TEXT    NOT NULL,
  mime_type     TEXT    NOT NULL,
  file_size     INTEGER NOT NULL,
  uploaded_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  uploaded_by   INTEGER NOT NULL REFERENCES users(id),
  removed_at    TEXT,
  removed_by    INTEGER REFERENCES users(id),
  remove_reason TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_entity_att_ref ON entity_attachments (entity_type, entity_id);
