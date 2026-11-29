CREATE TABLE document_extra_fields (
  id INTEGER PRIMARY KEY,
  doc_type TEXT NOT NULL,
  label TEXT NOT NULL,
  label_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'number', 'date')),
  hint TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  UNIQUE (doc_type, label_key),
  UNIQUE (id, doc_type)
);

CREATE TABLE document_extra_values (
  field_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL,
  document_id INTEGER NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (doc_type, document_id, field_id),
  FOREIGN KEY (field_id, doc_type) REFERENCES document_extra_fields (id, doc_type)
);
