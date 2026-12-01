CREATE TABLE approval_modes (
  doc_type   TEXT PRIMARY KEY,
  mode       TEXT NOT NULL CHECK (mode IN ('level1', 'level2', 'both'))
);

ALTER TABLE approval_histories ADD COLUMN approval_mode TEXT
  CHECK (approval_mode IS NULL OR (action = 'submit' AND approval_mode IN ('level1', 'level2', 'both')));
