-- GĐ1: phân quyền, cấu hình duyệt, kỳ, số chứng từ, thông tin doanh nghiệp.
-- user_warehouses (quyền theo kho) sẽ thêm ở GĐ2 cùng bảng warehouses.

-- Quyền của vai trò trên từng mã chức năng (Thiết kế Phần 2, mục 6).
-- Vai trò ADMIN có toàn quyền trong code, không cần dòng ở bảng này.
CREATE TABLE role_permissions (
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  function_code TEXT    NOT NULL,
  action        TEXT    NOT NULL,
  PRIMARY KEY (role_id, function_code, action)
);

-- Ai duyệt cấp nào cho loại chứng từ nào. role_id NULL = chưa chốt (để trống).
CREATE TABLE approval_configs (
  doc_type   TEXT    NOT NULL,
  level      INTEGER NOT NULL CHECK (level IN (1, 2)),
  role_id    INTEGER REFERENCES roles(id),
  updated_at TEXT,
  updated_by INTEGER REFERENCES users(id),
  PRIMARY KEY (doc_type, level)
);

-- Kỳ tháng (BR08: không thao tác chứng từ trong kỳ đã khóa)
CREATE TABLE periods (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  year           INTEGER NOT NULL,
  month          INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  lock_status    TEXT    NOT NULL DEFAULT 'open' CHECK (lock_status IN ('open', 'locked')),
  costing_status TEXT    NOT NULL DEFAULT 'not_costed'
                 CHECK (costing_status IN ('not_costed', 'costed', 'needs_recost')),
  last_costed_at TEXT,
  locked_at      TEXT,
  locked_by      INTEGER REFERENCES users(id),
  UNIQUE (year, month)
);

-- Bộ đếm số chứng từ theo tiền tố và năm
CREATE TABLE doc_sequences (
  prefix        TEXT    NOT NULL,
  year          INTEGER NOT NULL,
  current_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (prefix, year)
);

-- Thông tin doanh nghiệp in trên mẫu biểu (một dòng duy nhất)
CREATE TABLE company_info (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  name       TEXT NOT NULL DEFAULT '',
  address    TEXT NOT NULL DEFAULT '',
  tax_code   TEXT NOT NULL DEFAULT '',
  updated_at TEXT,
  updated_by INTEGER REFERENCES users(id)
);
INSERT INTO company_info (id) VALUES (1);

CREATE INDEX idx_audit_logs_user ON audit_logs (user_id);
