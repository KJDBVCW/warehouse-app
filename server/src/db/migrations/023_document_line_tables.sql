CREATE TABLE document_line_tables (
  doc_type TEXT NOT NULL,
  document_id INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  PRIMARY KEY (doc_type, document_id)
);
