-- pragma:foreign_keys_off
-- GĐ6B lần 2: Gỡ cảm biến (H1) & Microsoft 365 (H2); bổ sung sơ đồ nhà máy (H5),
--             tải lên Excel mặt bằng 50 cm/ô (Phần C mới), và POG có chức năng thật (Phần G).

-- =========================================================================
-- 1. H1 & H2: Xóa các bảng cảm biến và Microsoft 365 (chưa có dữ liệu thật)
-- =========================================================================
DROP TABLE IF EXISTS sensor_signal_events;
DROP TABLE IF EXISTS manual_reading_tasks;
DROP TABLE IF EXISTS sensor_readings;
DROP TABLE IF EXISTS sensor_devices;

DROP TABLE IF EXISTS ms365_user_tokens;
DROP TABLE IF EXISTS warehouse_excel_links;

-- =========================================================================
-- 2. Phần C mới: Bảng lưu mọi lần tải tệp Excel sơ đồ kho (kể cả bị từ chối)
-- =========================================================================
DROP TABLE IF EXISTS warehouse_excel_imports;
CREATE TABLE warehouse_excel_imports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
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
CREATE INDEX idx_wh_excel_imports_wh ON warehouse_excel_imports (warehouse_id, id DESC);

-- =========================================================================
-- 3. H5 + G4: Mở rộng bảng `warehouses` (thêm loại `new_items` và vị trí trên khuôn viên nhà máy)
-- =========================================================================
CREATE TABLE warehouses_new (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  code                    TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name                    TEXT    NOT NULL,
  address                 TEXT    NOT NULL DEFAULT '',
  type                    TEXT    NOT NULL CHECK (type IN ('raw', 'finished', 'goods', 'processing', 'recycling', 'disposal', 'new_items', 'scrap')),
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
  site_x_cm               INTEGER CHECK (site_x_cm IS NULL OR site_x_cm >= 0),
  site_y_cm               INTEGER CHECK (site_y_cm IS NULL OR site_y_cm >= 0),
  site_length_cm          INTEGER CHECK (site_length_cm IS NULL OR site_length_cm > 0),
  site_width_cm           INTEGER CHECK (site_width_cm IS NULL OR site_width_cm > 0),
  site_rotation           INTEGER NOT NULL DEFAULT 0 CHECK (site_rotation IN (0, 90)),
  created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by              INTEGER REFERENCES users(id),
  updated_at              TEXT,
  updated_by              INTEGER REFERENCES users(id)
);

INSERT INTO warehouses_new
  (id, code, name, address, type, keeper_user_id, status,
   length_cm, width_cm, display_color, storage_conditions_json,
   design_temp_max, design_humidity_max, doors_json, aisles_json,
   created_at, created_by, updated_at, updated_by)
SELECT
   id, code, name, address, type, keeper_user_id, status,
   length_cm, width_cm, display_color, storage_conditions_json,
   design_temp_max, design_humidity_max, doors_json, aisles_json,
   created_at, created_by, updated_at, updated_by
FROM warehouses;

DROP TABLE warehouses;
ALTER TABLE warehouses_new RENAME TO warehouses;

-- =========================================================================
-- 4. H5: Mở rộng `company_info` với khuôn viên nhà máy (dài, rộng cm + cổng, đường, công trình)
-- =========================================================================
ALTER TABLE company_info ADD COLUMN site_length_cm   INTEGER CHECK (site_length_cm IS NULL OR site_length_cm > 0);
ALTER TABLE company_info ADD COLUMN site_width_cm    INTEGER CHECK (site_width_cm IS NULL OR site_width_cm > 0);
ALTER TABLE company_info ADD COLUMN site_layout_json TEXT    NOT NULL DEFAULT '{"gates":[],"roads":[],"structures":[]}';

-- =========================================================================
-- 5. Phần C: Lưu chiều cao từng tầng (cm) trên bảng `racks`
-- =========================================================================
ALTER TABLE racks ADD COLUMN level_heights_json TEXT NOT NULL DEFAULT '[]';

-- =========================================================================
-- 6. G1: Quy cách đóng gói chính của mặt hàng
-- =========================================================================
ALTER TABLE items ADD COLUMN pack_type        TEXT CHECK (pack_type IS NULL OR pack_type IN ('bag', 'box', 'roll', 'tube', 'bottle', 'drum', 'pallet', 'other'));
ALTER TABLE items ADD COLUMN pack_qty_milli   INTEGER CHECK (pack_qty_milli IS NULL OR pack_qty_milli > 0);
ALTER TABLE items ADD COLUMN pack_length_cm   INTEGER CHECK (pack_length_cm IS NULL OR pack_length_cm > 0);
ALTER TABLE items ADD COLUMN pack_width_cm    INTEGER CHECK (pack_width_cm IS NULL OR pack_width_cm > 0);
ALTER TABLE items ADD COLUMN pack_height_cm   INTEGER CHECK (pack_height_cm IS NULL OR pack_height_cm > 0);
ALTER TABLE items ADD COLUMN pack_weight_kg   REAL CHECK (pack_weight_kg IS NULL OR pack_weight_kg > 0);
ALTER TABLE items ADD COLUMN pack_max_stack   INTEGER CHECK (pack_max_stack IS NULL OR pack_max_stack >= 1);
ALTER TABLE items ADD COLUMN pack_orientation TEXT CHECK (pack_orientation IS NULL OR pack_orientation IN ('flat', 'upright'));

-- =========================================================================
-- 7. G2: Sức chứa tối đa & mức tối thiểu theo kiện trên POG (`item_bin_assignments`)
-- =========================================================================
ALTER TABLE item_bin_assignments ADD COLUMN max_packs INTEGER CHECK (max_packs IS NULL OR max_packs >= 1);
ALTER TABLE item_bin_assignments ADD COLUMN min_packs INTEGER CHECK (min_packs IS NULL OR min_packs >= 0);

-- =========================================================================
-- 8. G5: Bảng việc bổ sung hàng (`replenishment_tasks`)
-- =========================================================================
CREATE TABLE replenishment_tasks (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id            INTEGER NOT NULL REFERENCES warehouses(id),
  bin_id                  INTEGER NOT NULL REFERENCES bins(id),
  item_id                 INTEGER NOT NULL REFERENCES items(id),
  status                  TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled')),
  current_packs           INTEGER NOT NULL DEFAULT 0,
  min_packs               INTEGER NOT NULL DEFAULT 0,
  max_packs               INTEGER NOT NULL DEFAULT 0,
  needed_packs            INTEGER NOT NULL DEFAULT 0,
  suggested_source_bin_id INTEGER REFERENCES bins(id),
  suggested_lot_id        INTEGER REFERENCES lots(id),
  trigger_doc_id          INTEGER REFERENCES inventory_documents(id),
  closed_doc_id           INTEGER REFERENCES inventory_documents(id),
  cancel_reason           TEXT    NOT NULL DEFAULT '',
  created_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at              TEXT,
  closed_at               TEXT,
  closed_by               INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX uq_replenishment_open ON replenishment_tasks (bin_id, item_id) WHERE status = 'open';
CREATE INDEX idx_replenishment_wh_status ON replenishment_tasks (warehouse_id, status);
