-- pragma:foreign_keys_off
-- GĐ6B: Sơ đồ kho (POG layout), QR vận hành, Excel Online (Microsoft 365),
--       loại kho mở rộng (xử lý, tái chế, hủy), điều kiện bảo quản và cảm biến nhiệt độ / độ ẩm.

-- =========================================================================
-- 1. Mở rộng bảng `warehouses` (loại kho mới + kích thước cm + màu + ĐK bảo quản + cửa/lối đi)
-- =========================================================================
CREATE TABLE warehouses_new (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  code                    TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name                    TEXT    NOT NULL,
  address                 TEXT    NOT NULL DEFAULT '',
  type                    TEXT    NOT NULL CHECK (type IN ('raw', 'finished', 'goods', 'processing', 'recycling', 'disposal', 'scrap')),
  keeper_user_id          INTEGER REFERENCES users(id),
  status                  TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  length_cm               INTEGER CHECK (length_cm IS NULL OR length_cm > 0),
  width_cm                INTEGER CHECK (width_cm IS NULL OR width_cm > 0),
  display_color           TEXT    NOT NULL DEFAULT '',
  storage_conditions_json TEXT    NOT NULL DEFAULT '[]',
  design_temp_max         REAL,
  design_humidity_max     REAL,
  doors_json              TEXT    NOT NULL DEFAULT '[]',
  aisles_json             TEXT    NOT NULL DEFAULT '[]',
  created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by              INTEGER REFERENCES users(id),
  updated_at              TEXT,
  updated_by              INTEGER REFERENCES users(id)
);

INSERT INTO warehouses_new
  (id, code, name, address, type, keeper_user_id, status, created_at, created_by, updated_at, updated_by)
SELECT
   id, code, name, address, type, keeper_user_id, status, created_at, created_by, updated_at, updated_by
FROM warehouses;

DROP TABLE warehouses;
ALTER TABLE warehouses_new RENAME TO warehouses;

-- =========================================================================
-- 2. Mở rộng bảng `zones` (vị trí & kích thước cm + màu + ĐK bảo quản)
-- =========================================================================
ALTER TABLE zones ADD COLUMN x_cm                    INTEGER CHECK (x_cm IS NULL OR x_cm >= 0);
ALTER TABLE zones ADD COLUMN y_cm                    INTEGER CHECK (y_cm IS NULL OR y_cm >= 0);
ALTER TABLE zones ADD COLUMN length_cm               INTEGER CHECK (length_cm IS NULL OR length_cm > 0);
ALTER TABLE zones ADD COLUMN width_cm                INTEGER CHECK (width_cm IS NULL OR width_cm > 0);
ALTER TABLE zones ADD COLUMN display_color           TEXT    NOT NULL DEFAULT '';
ALTER TABLE zones ADD COLUMN storage_conditions_json TEXT    NOT NULL DEFAULT '[]';
ALTER TABLE zones ADD COLUMN design_temp_max         REAL;
ALTER TABLE zones ADD COLUMN design_humidity_max     REAL;

-- =========================================================================
-- 3. Bảng mới `racks` (Kệ trong khu)
-- =========================================================================
CREATE TABLE racks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id   INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id        INTEGER NOT NULL REFERENCES zones(id),
  code           TEXT    NOT NULL COLLATE NOCASE,
  x_cm           INTEGER NOT NULL CHECK (x_cm >= 0),
  y_cm           INTEGER NOT NULL CHECK (y_cm >= 0),
  length_cm      INTEGER NOT NULL CHECK (length_cm > 0),
  depth_cm       INTEGER NOT NULL CHECK (depth_cm > 0),
  orientation    TEXT    NOT NULL DEFAULT 'horizontal' CHECK (orientation IN ('horizontal', 'vertical')),
  height_cm      INTEGER NOT NULL CHECK (height_cm > 0),
  levels         INTEGER NOT NULL CHECK (levels >= 1),
  bays_per_level INTEGER NOT NULL CHECK (bays_per_level >= 1),
  status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     INTEGER REFERENCES users(id),
  updated_at     TEXT,
  updated_by     INTEGER REFERENCES users(id),
  UNIQUE (warehouse_id, code)
);
CREATE INDEX idx_racks_zone ON racks (zone_id);
CREATE INDEX idx_racks_wh ON racks (warehouse_id);

-- =========================================================================
-- 4. Mở rộng bảng `bins` (thuộc kệ tầng/ngăn hoặc ô sàn + kích thước cm)
-- =========================================================================
ALTER TABLE bins ADD COLUMN rack_id   INTEGER REFERENCES racks(id);
ALTER TABLE bins ADD COLUMN level_no  INTEGER CHECK (level_no IS NULL OR level_no >= 1);
ALTER TABLE bins ADD COLUMN bay_no    INTEGER CHECK (bay_no IS NULL OR bay_no >= 1);
ALTER TABLE bins ADD COLUMN x_cm      INTEGER CHECK (x_cm IS NULL OR x_cm >= 0);
ALTER TABLE bins ADD COLUMN y_cm      INTEGER CHECK (y_cm IS NULL OR y_cm >= 0);
ALTER TABLE bins ADD COLUMN width_cm  INTEGER CHECK (width_cm IS NULL OR width_cm > 0);
ALTER TABLE bins ADD COLUMN depth_cm  INTEGER CHECK (depth_cm IS NULL OR depth_cm > 0);
ALTER TABLE bins ADD COLUMN height_cm INTEGER CHECK (height_cm IS NULL OR height_cm > 0);
CREATE INDEX idx_bins_rack ON bins (rack_id);

-- =========================================================================
-- 5. Mở rộng `items` (điều kiện bảo quản – Phần E)
-- =========================================================================
ALTER TABLE items ADD COLUMN storage_conditions_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE items ADD COLUMN max_temp                REAL;
ALTER TABLE items ADD COLUMN max_humidity            REAL;

-- =========================================================================
-- 6. Mở rộng chứng từ kho & kiểm kê cho Kho xử lý (D1) và QR vận hành (B3, B5)
-- =========================================================================
ALTER TABLE inventory_documents ADD COLUMN inspection_result TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_document_lines ADD COLUMN scanned_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (scanned_confirmed IN (0, 1));
ALTER TABLE inventory_document_lines ADD COLUMN scanned_at        TEXT;
ALTER TABLE inventory_document_lines ADD COLUMN scanned_by        INTEGER REFERENCES users(id);
ALTER TABLE stocktake_lines ADD COLUMN is_unexpected INTEGER NOT NULL DEFAULT 0 CHECK (is_unexpected IN (0, 1));

-- Lưu vết mọi lượt quét xác nhận ở B3 (xuất soạn hàng), B5 (kiểm kê) – chỉ thêm, không sửa/xóa
CREATE TABLE qr_scan_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  context_type  TEXT    NOT NULL CHECK (context_type IN ('picking', 'stocktake', 'putaway', 'receive', 'relocate', 'lookup')),
  context_id    INTEGER,
  line_id       INTEGER,
  raw_code      TEXT    NOT NULL,
  resolved_type TEXT,
  resolved_id   INTEGER,
  result_status TEXT    NOT NULL CHECK (result_status IN ('confirmed', 'error', 'warning')),
  message       TEXT    NOT NULL DEFAULT '',
  scanned_by    INTEGER NOT NULL REFERENCES users(id),
  scanned_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ip            TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_qr_scan_logs_ctx ON qr_scan_logs (context_type, context_id);

-- =========================================================================
-- 7. Phần C – Kết nối Excel Online (Microsoft 365) & lưu trữ tệp nhập
-- =========================================================================
CREATE TABLE ms365_user_tokens (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id),
  ms_account_email TEXT    NOT NULL DEFAULT '',
  ms_display_name  TEXT    NOT NULL DEFAULT '',
  access_token_enc TEXT    NOT NULL,
  refresh_token_enc TEXT   NOT NULL DEFAULT '',
  expires_at       TEXT    NOT NULL,
  scope            TEXT    NOT NULL DEFAULT '',
  linked_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE warehouse_excel_links (
  warehouse_id          INTEGER PRIMARY KEY REFERENCES warehouses(id),
  drive_id              TEXT    NOT NULL DEFAULT '',
  item_id               TEXT    NOT NULL DEFAULT '',
  file_name             TEXT    NOT NULL DEFAULT '',
  web_url               TEXT    NOT NULL DEFAULT '',
  last_exported_at      TEXT,
  last_exported_by      INTEGER REFERENCES users(id),
  last_imported_at      TEXT,
  last_imported_by      INTEGER REFERENCES users(id),
  last_etag             TEXT    NOT NULL DEFAULT '',
  last_modified_by_name TEXT    NOT NULL DEFAULT '',
  last_modified_at      TEXT
);

CREATE TABLE warehouse_excel_imports (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id   INTEGER NOT NULL REFERENCES warehouses(id),
  source         TEXT    NOT NULL CHECK (source IN ('excel_online', 'file_upload')),
  file_name      TEXT    NOT NULL,
  stored_file    TEXT    NOT NULL,
  ms_etag        TEXT    NOT NULL DEFAULT '',
  ms_modified_by TEXT    NOT NULL DEFAULT '',
  ms_modified_at TEXT,
  summary_json   TEXT    NOT NULL DEFAULT '{}',
  imported_by    INTEGER NOT NULL REFERENCES users(id),
  imported_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_wh_excel_imports_wh ON warehouse_excel_imports (warehouse_id);

-- =========================================================================
-- 8. Phần F – Cảm biến nhiệt độ / độ ẩm & ghi tay dự phòng (append-only)
-- =========================================================================
CREATE TABLE sensor_devices (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  code              TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name              TEXT    NOT NULL,
  warehouse_id      INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id           INTEGER NOT NULL REFERENCES zones(id),
  interval_minutes  INTEGER NOT NULL CHECK (interval_minutes >= 1 AND interval_minutes <= 1440),
  temp_min          REAL    NOT NULL DEFAULT -40,
  temp_max          REAL    NOT NULL DEFAULT 85,
  humidity_min      REAL    NOT NULL DEFAULT 0,
  humidity_max      REAL    NOT NULL DEFAULT 100,
  api_key_hash      TEXT    NOT NULL,
  api_key_prefix    TEXT    NOT NULL,
  status            TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'revoked')),
  last_reading_at   TEXT,
  signal_lost_since TEXT,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by        INTEGER REFERENCES users(id),
  updated_at        TEXT,
  updated_by        INTEGER REFERENCES users(id),
  CHECK (temp_min < temp_max),
  CHECK (humidity_min < humidity_max)
);
CREATE INDEX idx_sensor_devices_zone ON sensor_devices (zone_id);
CREATE INDEX idx_sensor_devices_wh ON sensor_devices (warehouse_id);

CREATE TABLE sensor_readings (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id          INTEGER REFERENCES sensor_devices(id),
  warehouse_id       INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id            INTEGER NOT NULL REFERENCES zones(id),
  source             TEXT    NOT NULL CHECK (source IN ('sensor', 'manual')),
  measured_at        TEXT    NOT NULL,
  temperature        REAL    NOT NULL,
  humidity           REAL    NOT NULL,
  is_anomaly         INTEGER NOT NULL DEFAULT 0 CHECK (is_anomaly IN (0, 1)),
  anomaly_reason     TEXT    NOT NULL DEFAULT '',
  is_temp_alert      INTEGER NOT NULL DEFAULT 0 CHECK (is_temp_alert IN (0, 1)),
  is_humidity_alert  INTEGER NOT NULL DEFAULT 0 CHECK (is_humidity_alert IN (0, 1)),
  note               TEXT    NOT NULL DEFAULT '',
  attachment_file    TEXT,
  recorded_by        INTEGER REFERENCES users(id),
  adjusts_reading_id INTEGER REFERENCES sensor_readings(id),
  adjust_reason      TEXT    NOT NULL DEFAULT '',
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX uq_sensor_readings_device_time
  ON sensor_readings (device_id, measured_at)
  WHERE source = 'sensor' AND device_id IS NOT NULL;
CREATE INDEX idx_sensor_readings_zone_time ON sensor_readings (zone_id, measured_at);

CREATE TABLE manual_reading_tasks (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id         INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id              INTEGER NOT NULL REFERENCES zones(id),
  device_id            INTEGER REFERENCES sensor_devices(id),
  started_at           TEXT    NOT NULL,
  due_at               TEXT    NOT NULL,
  completed_at         TEXT,
  completed_reading_id INTEGER REFERENCES sensor_readings(id),
  escalated_at         TEXT,
  status               TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled')),
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_manual_tasks_zone_status ON manual_reading_tasks (zone_id, status);

CREATE TABLE sensor_signal_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id    INTEGER NOT NULL REFERENCES sensor_devices(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id      INTEGER NOT NULL REFERENCES zones(id),
  event_type   TEXT    NOT NULL CHECK (event_type IN ('signal_lost', 'signal_restored', 'anomaly')),
  started_at   TEXT    NOT NULL,
  ended_at     TEXT,
  note         TEXT    NOT NULL DEFAULT '',
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_sensor_signal_events_zone ON sensor_signal_events (zone_id, started_at);
