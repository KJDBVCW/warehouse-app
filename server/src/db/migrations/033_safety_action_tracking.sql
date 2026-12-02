ALTER TABLE warehouse_safety_checks ADD COLUMN action_status TEXT NOT NULL DEFAULT 'not_required'
  CHECK (action_status IN ('not_required', 'open', 'in_progress', 'closed'));
ALTER TABLE warehouse_safety_checks ADD COLUMN action_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE warehouse_safety_checks ADD COLUMN action_due_date TEXT;
ALTER TABLE warehouse_safety_checks ADD COLUMN closure_note TEXT NOT NULL DEFAULT '';
ALTER TABLE warehouse_safety_checks ADD COLUMN closed_by INTEGER REFERENCES users(id);
ALTER TABLE warehouse_safety_checks ADD COLUMN closed_at TEXT;

UPDATE warehouse_safety_checks
SET action_status = CASE WHEN overall_status = 'fail' THEN 'open' ELSE 'not_required' END;

CREATE INDEX idx_safety_checks_action_status ON warehouse_safety_checks(warehouse_id, action_status, action_due_date);
