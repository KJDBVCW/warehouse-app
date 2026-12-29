-- GĐ36 (nâng cấp): Sổ sự kiện bất biến (append-only) cho lịch sử sổ kho
-- Không xóa, không sửa đè dòng đã ghi sổ:
--   - POST: ghi nhận dòng ghi sổ mới
--   - UNPOST_REVERSAL: ghi dòng đảo liên kết chứng từ gốc khi bỏ ghi sổ
--   - COST_ADJUST: ghi sự kiện điều chỉnh giá khi chạy tính giá bình quân cuối kỳ
CREATE TABLE IF NOT EXISTS stock_ledger_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_seq INTEGER NOT NULL UNIQUE,
  event_type TEXT NOT NULL CHECK (event_type IN ('POST', 'UNPOST_REVERSAL', 'COST_ADJUST')),
  ledger_id INTEGER,
  ref_ledger_id INTEGER,
  document_id INTEGER NOT NULL,
  line_id INTEGER NOT NULL,
  posting_date TEXT NOT NULL,
  period_ym INTEGER NOT NULL,
  warehouse_id INTEGER NOT NULL,
  bin_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  lot_id INTEGER,
  qty_in_milli INTEGER NOT NULL DEFAULT 0,
  qty_out_milli INTEGER NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  value_in INTEGER NOT NULL DEFAULT 0,
  value_out INTEGER NOT NULL DEFAULT 0,
  value_in_delta INTEGER NOT NULL DEFAULT 0,
  value_out_delta INTEGER NOT NULL DEFAULT 0,
  cost_source TEXT NOT NULL,
  actor_user_id INTEGER,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reason TEXT NOT NULL DEFAULT '',
  before_json TEXT,
  after_json TEXT,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_events_doc ON stock_ledger_events (document_id);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_events_ref ON stock_ledger_events (ref_ledger_id);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_events_type ON stock_ledger_events (event_type);
