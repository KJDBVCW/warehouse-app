-- GĐ34: Cấu hình quy tắc nghiệp vụ kho & chính sách mật khẩu/phiên đăng nhập

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO system_settings (key, value, description) VALUES
  ('po_underdelivery_tolerance_pct', '5', 'Tỷ lệ (%) dung sai giao thiếu đơn mua để cảnh báo và gợi ý đóng phần thiếu'),
  ('lot_expiry_warning_days', '30', 'Số ngày cảnh báo lô hàng sắp hết hạn'),
  ('production_over_issue_tolerance_pct', '5', 'Tỷ lệ (%) dung sai tối đa khi xuất NVL vượt định mức BOM'),
  ('password_min_length', '8', 'Độ dài tối thiểu của mật khẩu'),
  ('login_max_attempts', '5', 'Số lần đăng nhập sai liên tiếp tối đa trước khi khóa tạm'),
  ('login_lockout_minutes', '15', 'Số phút khóa tạm tài khoản sau khi đăng nhập sai quá giới hạn'),
  ('session_ttl_hours', '8', 'Thời hạn phiên đăng nhập tính theo giờ (1 ca làm việc)');

ALTER TABLE items
  ADD COLUMN underdelivery_tolerance_pct REAL CHECK (underdelivery_tolerance_pct IS NULL OR (underdelivery_tolerance_pct >= 0 AND underdelivery_tolerance_pct <= 100));

ALTER TABLE items
  ADD COLUMN expiry_warning_days INTEGER CHECK (expiry_warning_days IS NULL OR expiry_warning_days >= 0);

ALTER TABLE users
  ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users
  ADD COLUMN locked_until TEXT;

CREATE TABLE IF NOT EXISTS delivery_shortage_resolutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_doc_id INTEGER NOT NULL REFERENCES delivery_trip_docs(id),
  line_id INTEGER NOT NULL REFERENCES inventory_document_lines(id),
  action_type TEXT NOT NULL CHECK (action_type IN ('sales_return', 'reship_issue')),
  follow_up_doc_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_delivery_shortage_res_line
  ON delivery_shortage_resolutions(trip_doc_id, line_id);
CREATE INDEX IF NOT EXISTS idx_delivery_shortage_res_doc
  ON delivery_shortage_resolutions(follow_up_doc_id);
