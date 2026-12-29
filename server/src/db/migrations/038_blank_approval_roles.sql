CREATE TABLE approval_modes_new (
  doc_type TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('level1', 'level2', 'both'))
);

INSERT INTO approval_modes_new (doc_type, mode)
SELECT doc_type, CASE WHEN mode = 'unconfigured' THEN 'both' ELSE mode END
FROM approval_modes;

DROP TABLE approval_modes;
ALTER TABLE approval_modes_new RENAME TO approval_modes;
