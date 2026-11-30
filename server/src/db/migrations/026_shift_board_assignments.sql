CREATE TABLE shift_board_assignments (
  source_key TEXT PRIMARY KEY,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  assignee_id INTEGER NOT NULL REFERENCES users(id),
  due_date TEXT NOT NULL,
  shift_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
