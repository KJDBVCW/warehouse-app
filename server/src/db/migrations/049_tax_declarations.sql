CREATE TABLE tax_declarations (
  id INTEGER PRIMARY KEY,
  form_code TEXT NOT NULL,
  period_type TEXT NOT NULL CHECK (period_type IN ('month', 'quarter', 'year')),
  period_year INTEGER NOT NULL,
  period_number INTEGER,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  amounts_json TEXT NOT NULL,
  source_reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'cancelled')),
  cancel_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (period_end >= period_start),
  CHECK (CASE period_type
    WHEN 'month' THEN period_number IS NOT NULL AND period_number BETWEEN 1 AND 12
    WHEN 'quarter' THEN period_number IS NOT NULL AND period_number BETWEEN 1 AND 4
    ELSE period_number IS NULL END)
);
CREATE UNIQUE INDEX tax_declarations_draft_period
  ON tax_declarations(form_code, period_start, period_end) WHERE status = 'draft';
