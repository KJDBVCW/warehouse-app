-- GĐ6D: Vẽ sơ đồ khuôn viên nhà máy bằng Excel (1 m/ô), bỏ QR (giữ nguyên bảng qr_scan_logs cũ không xóa cứng).

-- 1. Lưu lịch sử mọi lần tải lên tệp Excel khuôn viên nhà máy (kể cả tệp bị từ chối)
CREATE TABLE factory_excel_imports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name    TEXT    NOT NULL,
  stored_file  TEXT    NOT NULL,
  file_size    INTEGER NOT NULL DEFAULT 0,
  status       TEXT    NOT NULL DEFAULT 'preview' CHECK (status IN ('preview', 'applied', 'rejected')),
  errors_json  TEXT    NOT NULL DEFAULT '[]',
  diff_json    TEXT    NOT NULL DEFAULT '{}',
  plan_json    TEXT    NOT NULL DEFAULT '{}',
  uploaded_by  INTEGER NOT NULL REFERENCES users(id),
  uploaded_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  confirmed_by INTEGER REFERENCES users(id),
  confirmed_at TEXT
);
CREATE INDEX idx_factory_excel_imports_id ON factory_excel_imports (id DESC);

-- 2. Chuyển quyền in nhãn cũ (nếu có trong dữ liệu nâng cấp từ main) sang quyền in của Kho, khu, ô (CAT_WAREHOUSE:print)
INSERT OR IGNORE INTO role_permissions (role_id, function_code, action)
SELECT role_id, 'CAT_WAREHOUSE', 'print'
FROM role_permissions
WHERE function_code = 'CAT_QR' AND action = 'print';
