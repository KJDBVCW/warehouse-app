CREATE TABLE receipt_form_templates (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  columns_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
);

CREATE TABLE delivery_receipt_lines (
  trip_doc_id INTEGER NOT NULL REFERENCES delivery_trip_docs(id),
  line_id INTEGER NOT NULL REFERENCES inventory_document_lines(id),
  source_line_id INTEGER REFERENCES sales_order_lines(id),
  received_milli INTEGER NOT NULL CHECK (received_milli >= 0),
  PRIMARY KEY (trip_doc_id, line_id)
);
CREATE INDEX idx_delivery_receipt_sales_line ON delivery_receipt_lines(source_line_id);

ALTER TABLE delivery_trips ADD COLUMN received_by TEXT;
ALTER TABLE delivery_trips ADD COLUMN receipt_reference TEXT;
ALTER TABLE delivery_trips ADD COLUMN received_recorded_by INTEGER REFERENCES users(id);
ALTER TABLE delivery_trips ADD COLUMN received_recorded_at TEXT;
ALTER TABLE delivery_trip_docs ADD COLUMN received_by TEXT;
ALTER TABLE delivery_trip_docs ADD COLUMN receipt_reference TEXT;
