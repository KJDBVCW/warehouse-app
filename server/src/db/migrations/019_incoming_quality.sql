ALTER TABLE items ADD COLUMN incoming_quality INTEGER NOT NULL DEFAULT 0 CHECK (incoming_quality IN (0, 1));

CREATE TABLE incoming_quality_checks (
  lot_id INTEGER PRIMARY KEY REFERENCES lots(id),
  document_id INTEGER NOT NULL REFERENCES inventory_documents(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'passed', 'failed')),
  criteria TEXT,
  result_note TEXT,
  evidence_ref TEXT,
  inspected_by INTEGER REFERENCES users(id),
  inspected_at TEXT
);

CREATE INDEX idx_incoming_quality_document ON incoming_quality_checks(document_id);
