CREATE TABLE prepaid_expense_register (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  department TEXT NOT NULL,
  doc_date TEXT NOT NULL,
  original_value INTEGER NOT NULL CHECK(original_value > 0),
  reference TEXT NOT NULL,
  note TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE TABLE tool_cost_adjustments (
  id INTEGER PRIMARY KEY,
  equipment_id INTEGER NOT NULL REFERENCES equipment_register(id),
  doc_date TEXT NOT NULL,
  delta INTEGER NOT NULL CHECK(delta <> 0),
  reason TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX idx_tool_cost_adjustments ON tool_cost_adjustments(equipment_id, doc_date);
CREATE TABLE cost_allocation_plans (
  id INTEGER PRIMARY KEY,
  equipment_id INTEGER UNIQUE REFERENCES equipment_register(id),
  prepaid_id INTEGER UNIQUE REFERENCES prepaid_expense_register(id),
  start_month TEXT NOT NULL,
  months INTEGER NOT NULL CHECK(months BETWEEN 1 AND 120),
  created_by INTEGER NOT NULL REFERENCES users(id),
  CHECK((equipment_id IS NULL) <> (prepaid_id IS NULL))
);
CREATE TABLE cost_allocations (
  id INTEGER PRIMARY KEY,
  plan_id INTEGER NOT NULL REFERENCES cost_allocation_plans(id),
  period_month TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  department TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  UNIQUE(plan_id, period_month)
);
CREATE INDEX idx_cost_allocations_month ON cost_allocations(period_month);
