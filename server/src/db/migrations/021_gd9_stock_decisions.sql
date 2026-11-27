CREATE TABLE stock_reservations (
  id INTEGER PRIMARY KEY,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  bin_id INTEGER NOT NULL REFERENCES bins(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  lot_id INTEGER REFERENCES lots(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('DBH', 'LSX')),
  source_id INTEGER NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  expires_on TEXT NOT NULL,
  baseline_ledger_id INTEGER NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  released_at TEXT,
  released_by INTEGER REFERENCES users(id),
  release_note TEXT
);
CREATE INDEX idx_stock_reservations_key ON stock_reservations(warehouse_id, bin_id, item_id, lot_id, expires_on) WHERE released_at IS NULL;
CREATE INDEX idx_stock_reservations_source ON stock_reservations(source_type, source_id, item_id);

CREATE TABLE material_purchase_drafts (
  order_id INTEGER PRIMARY KEY REFERENCES purchase_orders(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  need_by TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id)
);

CREATE INDEX idx_stock_ledger_lot ON stock_ledger(lot_id, warehouse_id, document_id);
