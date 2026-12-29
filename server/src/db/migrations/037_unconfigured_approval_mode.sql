CREATE TABLE approval_modes_new (
  doc_type TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('unconfigured', 'level1', 'level2', 'both'))
);

INSERT INTO approval_modes_new (doc_type, mode)
SELECT doc_type, mode FROM approval_modes;

DROP TABLE approval_modes;
ALTER TABLE approval_modes_new RENAME TO approval_modes;

INSERT OR IGNORE INTO approval_modes (doc_type, mode)
SELECT doc_type,
  CASE
    WHEN MAX(CASE WHEN level = 1 AND role_id IS NOT NULL THEN 1 ELSE 0 END) = 1
     AND MAX(CASE WHEN level = 2 AND role_id IS NOT NULL THEN 1 ELSE 0 END) = 1 THEN 'both'
    WHEN MAX(CASE WHEN level = 1 AND role_id IS NOT NULL THEN 1 ELSE 0 END) = 1 THEN 'level1'
    WHEN MAX(CASE WHEN level = 2 AND role_id IS NOT NULL THEN 1 ELSE 0 END) = 1 THEN 'level2'
    ELSE 'unconfigured'
  END
FROM approval_configs
GROUP BY doc_type;

UPDATE approval_modes
SET mode = 'unconfigured'
WHERE (mode IN ('level1', 'both') AND NOT EXISTS (
         SELECT 1 FROM approval_configs ac WHERE ac.doc_type = approval_modes.doc_type AND ac.level = 1 AND ac.role_id IS NOT NULL
       ))
   OR (mode IN ('level2', 'both') AND NOT EXISTS (
         SELECT 1 FROM approval_configs ac WHERE ac.doc_type = approval_modes.doc_type AND ac.level = 2 AND ac.role_id IS NOT NULL
       ));

UPDATE approval_configs
SET role_id = NULL
WHERE doc_type IN (SELECT doc_type FROM approval_modes WHERE mode = 'unconfigured');
