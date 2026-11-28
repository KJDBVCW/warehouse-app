-- =========================================================================
-- GĐ10 (Mở rộng vận hành): Kiểm soát điều kiện bảo quản, An toàn PCCC,
-- Hàng hư hỏng, Bàn giao ca kho vận và Điều phối chuyến giao hàng (Tuần 6, 7, 8).
-- =========================================================================

-- 1. Nhật ký kiểm tra nhiệt độ & độ ẩm theo khu (so với ngưỡng thiết kế trên zones)
CREATE TABLE IF NOT EXISTS warehouse_env_checks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id    INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id         INTEGER NOT NULL REFERENCES zones(id),
  check_date      TEXT    NOT NULL,
  shift           TEXT    NOT NULL DEFAULT 'morning' CHECK (shift IN ('morning', 'afternoon', 'night')),
  temperature     REAL,
  humidity        REAL,
  is_out_of_range INTEGER NOT NULL DEFAULT 0 CHECK (is_out_of_range IN (0, 1)),
  alert_message   TEXT    NOT NULL DEFAULT '',
  note            TEXT    NOT NULL DEFAULT '',
  checked_by      INTEGER NOT NULL REFERENCES users(id),
  checked_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_env_checks_wh_date ON warehouse_env_checks (warehouse_id, check_date DESC);

-- 2. Checklist kiểm tra an toàn kho & PCCC
CREATE TABLE IF NOT EXISTS warehouse_safety_checks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id    INTEGER NOT NULL REFERENCES warehouses(id),
  check_date      TEXT    NOT NULL,
  shift           TEXT    NOT NULL DEFAULT 'morning' CHECK (shift IN ('morning', 'afternoon', 'night')),
  aisle_clear     INTEGER NOT NULL DEFAULT 1 CHECK (aisle_clear IN (0, 1)),
  fire_safety_ok  INTEGER NOT NULL DEFAULT 1 CHECK (fire_safety_ok IN (0, 1)),
  stacking_ok     INTEGER NOT NULL DEFAULT 1 CHECK (stacking_ok IN (0, 1)),
  housekeeping_ok INTEGER NOT NULL DEFAULT 1 CHECK (housekeeping_ok IN (0, 1)),
  overall_status  TEXT    NOT NULL CHECK (overall_status IN ('pass', 'fail')),
  findings        TEXT    NOT NULL DEFAULT '',
  action_plan     TEXT    NOT NULL DEFAULT '',
  checked_by      INTEGER NOT NULL REFERENCES users(id),
  checked_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_safety_checks_wh_date ON warehouse_safety_checks (warehouse_id, check_date DESC);

-- 3. Phiếu ghi nhận hàng hư hỏng / hàng lỗi định kỳ
CREATE TABLE IF NOT EXISTS warehouse_damage_reports (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no                 TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  warehouse_id           INTEGER NOT NULL REFERENCES warehouses(id),
  bin_id                 INTEGER REFERENCES bins(id),
  item_id                INTEGER NOT NULL REFERENCES items(id),
  lot_id                 INTEGER REFERENCES lots(id),
  damaged_qty_milli      INTEGER NOT NULL CHECK (damaged_qty_milli > 0),
  severity               TEXT    NOT NULL DEFAULT 'minor' CHECK (severity IN ('minor', 'major', 'unusable')),
  defect_type            TEXT    NOT NULL DEFAULT '',
  note                   TEXT    NOT NULL DEFAULT '',
  lot_quarantined        INTEGER NOT NULL DEFAULT 0 CHECK (lot_quarantined IN (0, 1)),
  status                 TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'cancelled')),
  resolution_note        TEXT    NOT NULL DEFAULT '',
  linked_transfer_doc_id INTEGER REFERENCES inventory_documents(id),
  reported_by            INTEGER NOT NULL REFERENCES users(id),
  reported_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_by            INTEGER REFERENCES users(id),
  resolved_at            TEXT,
  cancel_reason          TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_damage_reports_wh_status ON warehouse_damage_reports (warehouse_id, status);

-- 4. Phiếu bàn giao ca kho vận
CREATE TABLE IF NOT EXISTS shift_handovers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  warehouse_id  INTEGER NOT NULL REFERENCES warehouses(id),
  handover_date TEXT    NOT NULL,
  from_shift    TEXT    NOT NULL CHECK (from_shift IN ('morning', 'afternoon', 'night')),
  to_shift      TEXT    NOT NULL CHECK (to_shift IN ('morning', 'afternoon', 'night')),
  from_user_id  INTEGER NOT NULL REFERENCES users(id),
  to_user_id    INTEGER REFERENCES users(id),
  snapshot_json TEXT    NOT NULL DEFAULT '{}',
  notes         TEXT    NOT NULL DEFAULT '',
  instructions  TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  confirmed_at  TEXT,
  confirm_note  TEXT    NOT NULL DEFAULT '',
  cancel_reason TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_shift_handovers_wh_date ON shift_handovers (warehouse_id, handover_date DESC);

-- 5. Điều phối chuyến giao hàng & theo dõi giao nhận (Tuần 6)
CREATE TABLE IF NOT EXISTS delivery_trips (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no              TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  warehouse_id        INTEGER NOT NULL REFERENCES warehouses(id),
  planned_date        TEXT    NOT NULL,
  planned_time        TEXT    NOT NULL DEFAULT '',
  carrier_name        TEXT    NOT NULL DEFAULT '',
  driver_name         TEXT    NOT NULL DEFAULT '',
  driver_phone        TEXT    NOT NULL DEFAULT '',
  vehicle_plate       TEXT    NOT NULL DEFAULT '',
  status              TEXT    NOT NULL DEFAULT 'planned'
                      CHECK (status IN ('planned', 'loading', 'in_transit', 'delivered', 'issue', 'cancelled')),
  actual_depart_at    TEXT,
  actual_delivered_at TEXT,
  issue_note          TEXT    NOT NULL DEFAULT '',
  issue_resolution    TEXT    NOT NULL DEFAULT '',
  note                TEXT    NOT NULL DEFAULT '',
  created_by          INTEGER NOT NULL REFERENCES users(id),
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cancel_reason       TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_delivery_trips_wh_date ON delivery_trips (warehouse_id, planned_date DESC);

CREATE TABLE IF NOT EXISTS delivery_trip_docs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id          INTEGER NOT NULL REFERENCES delivery_trips(id) ON DELETE CASCADE,
  inventory_doc_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  customer_name    TEXT    NOT NULL DEFAULT '',
  delivery_status  TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (delivery_status IN ('pending', 'delivered', 'partial', 'returned', 'issue')),
  delivered_note   TEXT    NOT NULL DEFAULT '',
  UNIQUE (trip_id, inventory_doc_id)
);
CREATE INDEX IF NOT EXISTS idx_delivery_trip_docs_doc ON delivery_trip_docs (inventory_doc_id);
