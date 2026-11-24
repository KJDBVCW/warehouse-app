-- GĐ2: danh mục (Thiết kế Phần 1, mục 4).
-- Quy ước: số lượng lưu số nguyên × 1000 (cột *_milli). Danh mục không xóa, chỉ ngừng theo dõi (BR11).

CREATE TABLE warehouses (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name           TEXT NOT NULL,
  address        TEXT NOT NULL DEFAULT '',
  type           TEXT NOT NULL CHECK (type IN ('raw', 'finished', 'scrap', 'goods')),
  keeper_user_id INTEGER REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     INTEGER REFERENCES users(id),
  updated_at     TEXT,
  updated_by     INTEGER REFERENCES users(id)
);

-- Quyền theo kho (BR17)
CREATE TABLE user_warehouses (
  user_id      INTEGER NOT NULL REFERENCES users(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  PRIMARY KEY (user_id, warehouse_id)
);

CREATE TABLE zones (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  code         TEXT NOT NULL COLLATE NOCASE,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('receiving', 'storage', 'quarantine', 'shipping', 'scrap')),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by   INTEGER REFERENCES users(id),
  updated_at   TEXT,
  updated_by   INTEGER REFERENCES users(id),
  UNIQUE (warehouse_id, code)
);

CREATE TABLE bins (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id           INTEGER NOT NULL REFERENCES zones(id),
  warehouse_id      INTEGER NOT NULL REFERENCES warehouses(id),
  code              TEXT NOT NULL COLLATE NOCASE,
  bin_type          TEXT NOT NULL DEFAULT 'pallet' CHECK (bin_type IN ('pallet', 'shelf', 'floor')),
  capacity_milli    INTEGER CHECK (capacity_milli IS NULL OR capacity_milli > 0),
  capacity_unit     TEXT CHECK (capacity_unit IS NULL OR capacity_unit IN ('pallet', 'kg')),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'inactive')),
  allow_mixed_items INTEGER NOT NULL DEFAULT 0 CHECK (allow_mixed_items IN (0, 1)),
  allow_mixed_lots  INTEGER NOT NULL DEFAULT 1 CHECK (allow_mixed_lots IN (0, 1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by        INTEGER REFERENCES users(id),
  updated_at        TEXT,
  updated_by        INTEGER REFERENCES users(id),
  UNIQUE (warehouse_id, code)
);
CREATE INDEX idx_bins_zone ON bins (zone_id);

CREATE TABLE item_groups (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT NOT NULL,
  parent_id  INTEGER REFERENCES item_groups(id),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT,
  updated_by INTEGER REFERENCES users(id)
);

-- Khu được gán cho nhóm hàng (bước 3 của gợi ý Putaway)
CREATE TABLE zone_item_groups (
  zone_id       INTEGER NOT NULL REFERENCES zones(id),
  item_group_id INTEGER NOT NULL REFERENCES item_groups(id),
  PRIMARY KEY (zone_id, item_group_id)
);

CREATE TABLE units (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT,
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE partners (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  is_customer INTEGER NOT NULL DEFAULT 0 CHECK (is_customer IN (0, 1)),
  is_supplier INTEGER NOT NULL DEFAULT 0 CHECK (is_supplier IN (0, 1)),
  tax_code    TEXT NOT NULL DEFAULT '',
  address     TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by  INTEGER REFERENCES users(id),
  updated_at  TEXT,
  updated_by  INTEGER REFERENCES users(id),
  CHECK (is_customer = 1 OR is_supplier = 1)
);

CREATE TABLE items (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  code                 TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name                 TEXT NOT NULL,
  item_type            TEXT NOT NULL CHECK (item_type IN ('raw', 'finished', 'semi', 'tool', 'scrap', 'goods')),
  group_id             INTEGER REFERENCES item_groups(id),
  base_unit_id         INTEGER NOT NULL REFERENCES units(id),
  lot_tracked          INTEGER NOT NULL DEFAULT 0 CHECK (lot_tracked IN (0, 1)),
  default_warehouse_id INTEGER REFERENCES warehouses(id),
  min_stock_milli      INTEGER CHECK (min_stock_milli IS NULL OR min_stock_milli >= 0),
  max_stock_milli      INTEGER CHECK (max_stock_milli IS NULL OR max_stock_milli >= 0),
  planned_cost         REAL CHECK (planned_cost IS NULL OR planned_cost >= 0),
  costing_by_warehouse INTEGER NOT NULL DEFAULT 1 CHECK (costing_by_warehouse IN (0, 1)),
  spec                 TEXT NOT NULL DEFAULT '',
  color                TEXT NOT NULL DEFAULT '',
  image_file           TEXT,
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by           INTEGER REFERENCES users(id),
  updated_at           TEXT,
  updated_by           INTEGER REFERENCES users(id)
);
CREATE INDEX idx_items_group ON items (group_id);

-- Đơn vị phụ: 1 đơn vị phụ = ratio đơn vị chính (ví dụ 1 bao = 25 kg)
CREATE TABLE item_units (
  item_id INTEGER NOT NULL REFERENCES items(id),
  unit_id INTEGER NOT NULL REFERENCES units(id),
  ratio   REAL    NOT NULL CHECK (ratio > 0),
  PRIMARY KEY (item_id, unit_id)
);

-- POG: ô cố định của mặt hàng
CREATE TABLE item_bin_assignments (
  item_id  INTEGER NOT NULL REFERENCES items(id),
  bin_id   INTEGER NOT NULL REFERENCES bins(id),
  priority INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (item_id, bin_id)
);

CREATE TABLE lots (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id             INTEGER NOT NULL REFERENCES items(id),
  lot_no              TEXT NOT NULL COLLATE NOCASE,
  mfg_date            TEXT,
  exp_date            TEXT,
  supplier_id         INTEGER REFERENCES partners(id),
  production_order_id INTEGER, -- khóa ngoại tới production_orders thêm ở GĐ4
  status              TEXT NOT NULL DEFAULT 'available'
                      CHECK (status IN ('available', 'quarantine', 'expired', 'locked')),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by          INTEGER REFERENCES users(id),
  updated_at          TEXT,
  updated_by          INTEGER REFERENCES users(id),
  UNIQUE (item_id, lot_no)
);
CREATE INDEX idx_lots_exp ON lots (exp_date);

-- Định mức: sản xuất (nguyên vật liệu) hoặc lắp ráp (thành phần bộ)
CREATE TABLE boms (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id        INTEGER NOT NULL REFERENCES items(id),
  bom_type       TEXT NOT NULL CHECK (bom_type IN ('production', 'assembly')),
  base_qty_milli INTEGER NOT NULL CHECK (base_qty_milli > 0),
  valid_from     TEXT,
  valid_to       TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  note           TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     INTEGER REFERENCES users(id),
  updated_at     TEXT,
  updated_by     INTEGER REFERENCES users(id)
);
-- BR13: mỗi thành phẩm có tối đa một định mức đang hiệu lực (theo loại)
CREATE UNIQUE INDEX uq_boms_active ON boms (item_id, bom_type) WHERE is_active = 1;

CREATE TABLE bom_lines (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_id    INTEGER NOT NULL REFERENCES boms(id),
  item_id   INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_id   INTEGER NOT NULL REFERENCES units(id)
);
CREATE INDEX idx_bom_lines_bom ON bom_lines (bom_id);
