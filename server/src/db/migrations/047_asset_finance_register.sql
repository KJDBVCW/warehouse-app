ALTER TABLE equipment_register ADD COLUMN ownership TEXT NOT NULL DEFAULT 'owned' CHECK(ownership IN ('owned','finance_lease'));
ALTER TABLE equipment_register ADD COLUMN lease_reference TEXT NOT NULL DEFAULT '';

CREATE TABLE asset_finance_events (
  id INTEGER PRIMARY KEY,
  asset_id INTEGER NOT NULL REFERENCES equipment_register(id),
  kind TEXT NOT NULL CHECK(kind IN ('plan','depreciation','revaluation','ownership')),
  effective_date TEXT NOT NULL,
  period_month TEXT,
  amount INTEGER,
  department TEXT NOT NULL,
  reference TEXT NOT NULL,
  note TEXT NOT NULL,
  state_json TEXT CHECK(state_json IS NULL OR json_valid(state_json)),
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE UNIQUE INDEX uq_asset_depreciation_period ON asset_finance_events(asset_id, period_month) WHERE kind = 'depreciation';
CREATE INDEX idx_asset_finance_history ON asset_finance_events(asset_id, id);
CREATE INDEX idx_asset_finance_period ON asset_finance_events(kind, period_month);
