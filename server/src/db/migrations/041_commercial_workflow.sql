CREATE TABLE commercial_documents (
  id INTEGER PRIMARY KEY,
  doc_no TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK(direction IN ('purchase', 'sales')),
  kind TEXT NOT NULL CHECK(kind IN ('quotation', 'contract', 'discount')),
  doc_date TEXT NOT NULL,
  valid_to TEXT,
  partner_id INTEGER NOT NULL REFERENCES partners(id),
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  lines_json TEXT NOT NULL DEFAULT '[]',
  invoice_id INTEGER REFERENCES invoices(id),
  sales_order_id INTEGER UNIQUE REFERENCES sales_orders(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'converted', 'cancelled')),
  created_by INTEGER NOT NULL REFERENCES users(id),
  confirmed_by INTEGER REFERENCES users(id)
);
CREATE INDEX idx_commercial_documents_list ON commercial_documents(direction, kind, doc_date, id);
CREATE INDEX idx_commercial_documents_invoice ON commercial_documents(invoice_id, status);
