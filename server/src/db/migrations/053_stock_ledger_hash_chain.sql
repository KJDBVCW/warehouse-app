-- GĐ36: Hash chain chống sửa ngầm cho bảng sổ kho stock_ledger
ALTER TABLE stock_ledger ADD COLUMN chain_seq INTEGER;
ALTER TABLE stock_ledger ADD COLUMN prev_hash TEXT;
ALTER TABLE stock_ledger ADD COLUMN row_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_stock_ledger_chain_seq ON stock_ledger (chain_seq);

-- Bảng neo đầu chuỗi (head anchor) giúp phát hiện xóa dòng cuối hoặc cắt cụt bảng stock_ledger
CREATE TABLE IF NOT EXISTS stock_ledger_chain_head (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  head_seq INTEGER NOT NULL DEFAULT 0,
  head_hash TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
