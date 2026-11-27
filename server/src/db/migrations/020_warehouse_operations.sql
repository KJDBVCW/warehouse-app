CREATE TABLE warehouse_tasks (
  id INTEGER PRIMARY KEY,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  assignee_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  shift_name TEXT NOT NULL,
  due_date TEXT NOT NULL,
  instructions TEXT NOT NULL,
  document_id INTEGER REFERENCES inventory_documents(id),
  replenishment_id INTEGER REFERENCES replenishment_tasks(id),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'done', 'exception', 'cancelled')),
  result_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (document_id IS NULL OR replenishment_id IS NULL)
);
CREATE INDEX idx_warehouse_tasks_scope ON warehouse_tasks(warehouse_id, assignee_id, status, due_date);
CREATE UNIQUE INDEX idx_warehouse_tasks_active_document ON warehouse_tasks(document_id)
  WHERE status IN ('assigned', 'in_progress');
CREATE UNIQUE INDEX idx_warehouse_tasks_active_replenishment ON warehouse_tasks(replenishment_id)
  WHERE status IN ('assigned', 'in_progress');

CREATE TABLE cycle_count_plans (
  id INTEGER PRIMARY KEY,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  zone_id INTEGER NOT NULL REFERENCES zones(id),
  first_date TEXT NOT NULL,
  interval_days INTEGER NOT NULL CHECK(interval_days BETWEEN 1 AND 365),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE UNIQUE INDEX idx_cycle_count_active_zone ON cycle_count_plans(zone_id) WHERE active = 1;
CREATE TABLE cycle_count_runs (
  stocktake_id INTEGER PRIMARY KEY REFERENCES stocktakes(id),
  plan_id INTEGER NOT NULL REFERENCES cycle_count_plans(id),
  due_date TEXT NOT NULL
);
CREATE INDEX idx_cycle_count_runs_plan ON cycle_count_runs(plan_id, stocktake_id);
