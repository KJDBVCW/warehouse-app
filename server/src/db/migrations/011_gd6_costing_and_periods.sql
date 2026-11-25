-- GĐ6: Tính giá xuất kho bình quân cuối kỳ (costing_runs, period_item_costs).
-- Không sửa các migration 001..010.

CREATE TABLE costing_runs (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  from_date           TEXT    NOT NULL,
  to_date             TEXT    NOT NULL,
  from_period_ym      INTEGER NOT NULL,
  to_period_ym        INTEGER NOT NULL,
  scope               TEXT    NOT NULL CHECK (scope IN ('all', 'selected')),
  item_ids_json       TEXT,
  by_warehouse_mode   TEXT    NOT NULL DEFAULT 'item_default'
                      CHECK (by_warehouse_mode IN ('item_default', 'by_warehouse', 'company_wide')),
  status              TEXT    NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  backup_file         TEXT    NOT NULL DEFAULT '',
  iterations          INTEGER NOT NULL DEFAULT 1,
  updated_docs        INTEGER NOT NULL DEFAULT 0,
  updated_ledger_rows INTEGER NOT NULL DEFAULT 0,
  warnings_json       TEXT    NOT NULL DEFAULT '[]',
  error_code          TEXT,
  error_message       TEXT,
  started_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at         TEXT,
  run_by              INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_costing_runs_started ON costing_runs (started_at DESC, id DESC);

CREATE TABLE period_item_costs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  period_ym         INTEGER NOT NULL,
  item_id           INTEGER NOT NULL REFERENCES items(id),
  warehouse_id      INTEGER REFERENCES warehouses(id),
  by_warehouse      INTEGER NOT NULL CHECK (by_warehouse IN (0, 1)),
  opening_qty_milli INTEGER NOT NULL DEFAULT 0,
  opening_value     INTEGER NOT NULL DEFAULT 0,
  in_qty_milli      INTEGER NOT NULL DEFAULT 0,
  in_value          INTEGER NOT NULL DEFAULT 0,
  out_qty_milli     INTEGER NOT NULL DEFAULT 0,
  out_value         INTEGER NOT NULL DEFAULT 0,
  closing_qty_milli INTEGER NOT NULL DEFAULT 0,
  closing_value     INTEGER NOT NULL DEFAULT 0,
  unit_cost         REAL    NOT NULL DEFAULT 0,
  costing_run_id    INTEGER REFERENCES costing_runs(id),
  updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX uq_period_item_costs_key
  ON period_item_costs (period_ym, item_id, COALESCE(warehouse_id, 0));
CREATE INDEX idx_period_item_costs_period ON period_item_costs (period_ym);
CREATE INDEX idx_period_item_costs_item ON period_item_costs (item_id, period_ym);
