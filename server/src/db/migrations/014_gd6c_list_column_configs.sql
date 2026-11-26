-- GĐ6C: Cấu hình cột danh sách chứng từ dùng chung toàn công ty (chỉ ADMIN sửa)
CREATE TABLE IF NOT EXISTS list_column_configs (
  screen_key   TEXT PRIMARY KEY,
  columns_json TEXT NOT NULL,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by   INTEGER REFERENCES users(id)
);
