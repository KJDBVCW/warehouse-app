-- GĐ3 (B8 + TV1..TV8 theo docs/review/gd3-b8-truong-du-lieu.md):
-- Không sửa migration 001..005.
-- B8: ngày hạch toán, người giao/nhận hàng, kèm theo chứng từ gốc, theo chứng từ số/ngày, đính kèm.
-- TV3..TV6: lưu trữ dòng sổ kho khi bỏ ghi sổ, lần ghi sổ + ảnh chụp ghi sổ, chứng từ điều chỉnh, lưu file Excel gốc.

-- TV6: Lịch sử và tệp gốc mỗi lần nhập Excel
CREATE TABLE import_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  template      TEXT    NOT NULL,
  original_name TEXT    NOT NULL,
  stored_file   TEXT    NOT NULL,
  mime_type     TEXT    NOT NULL,
  file_size     INTEGER NOT NULL,
  total_rows    INTEGER NOT NULL,
  result_json   TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by    INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_import_runs_template ON import_runs (template, id);

-- B8 & TV4..TV6: Bổ sung cột trên inventory_documents
ALTER TABLE inventory_documents ADD COLUMN posting_date TEXT;
UPDATE inventory_documents SET posting_date = doc_date WHERE posting_date IS NULL;

ALTER TABLE inventory_documents ADD COLUMN contact_partner_id INTEGER REFERENCES partners(id);
ALTER TABLE inventory_documents ADD COLUMN contact_name TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_documents ADD COLUMN attached_doc_count INTEGER NOT NULL DEFAULT 0 CHECK (attached_doc_count >= 0);
ALTER TABLE inventory_documents ADD COLUMN external_doc_no TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_documents ADD COLUMN external_doc_date TEXT;
ALTER TABLE inventory_documents ADD COLUMN posting_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory_documents ADD COLUMN adjusted_document_id INTEGER REFERENCES inventory_documents(id);
ALTER TABLE inventory_documents ADD COLUMN import_run_id INTEGER REFERENCES import_runs(id);

CREATE INDEX idx_inv_docs_posting_date ON inventory_documents (posting_date);
CREATE INDEX idx_inv_docs_adjusted ON inventory_documents (adjusted_document_id);

-- B8: Đính kèm tệp trên chứng từ (lưu tệp trên đĩa server, không lưu blob trong DB)
CREATE TABLE document_attachments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id   INTEGER NOT NULL REFERENCES inventory_documents(id) ON DELETE CASCADE,
  original_name TEXT    NOT NULL,
  stored_file   TEXT    NOT NULL,
  mime_type     TEXT    NOT NULL,
  file_size     INTEGER NOT NULL,
  uploaded_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  uploaded_by   INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_doc_attachments_doc ON document_attachments (document_id);

-- TV3: Lưu nguyên các dòng sổ kho bị gỡ khi bỏ ghi sổ (chỉ thêm, không có API sửa/xóa)
CREATE TABLE stock_ledger_archives (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id        INTEGER NOT NULL REFERENCES inventory_documents(id),
  posting_seq        INTEGER NOT NULL,
  unposted_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unposted_by        INTEGER NOT NULL REFERENCES users(id),
  unpost_reason      TEXT    NOT NULL,
  original_ledger_id INTEGER NOT NULL,
  posting_date       TEXT    NOT NULL,
  period_ym          INTEGER NOT NULL,
  line_id            INTEGER NOT NULL,
  warehouse_id       INTEGER NOT NULL,
  bin_id             INTEGER NOT NULL,
  item_id            INTEGER NOT NULL,
  lot_id             INTEGER,
  qty_in_milli       INTEGER NOT NULL,
  qty_out_milli      INTEGER NOT NULL,
  unit_cost          REAL    NOT NULL,
  value_in           INTEGER NOT NULL,
  value_out          INTEGER NOT NULL,
  cost_source        TEXT    NOT NULL
);
CREATE INDEX idx_ledger_archives_doc ON stock_ledger_archives (document_id, posting_seq, id);

-- TV4: Ảnh chụp đầu phiếu + toàn bộ dòng tại mỗi lần ghi sổ (chỉ thêm, không có API sửa/xóa)
CREATE TABLE document_posting_snapshots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id   INTEGER NOT NULL REFERENCES inventory_documents(id),
  posting_seq   INTEGER NOT NULL,
  posted_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  posted_by     INTEGER NOT NULL REFERENCES users(id),
  doc_version   INTEGER NOT NULL,
  snapshot_json TEXT    NOT NULL,
  UNIQUE (document_id, posting_seq)
);
CREATE INDEX idx_posting_snapshots_doc ON document_posting_snapshots (document_id, posting_seq);
