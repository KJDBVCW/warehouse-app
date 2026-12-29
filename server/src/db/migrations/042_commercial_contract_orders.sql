CREATE TABLE IF NOT EXISTS commercial_contract_orders (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES commercial_documents(id),
  purchase_order_id INTEGER UNIQUE REFERENCES purchase_orders(id),
  sales_order_id INTEGER UNIQUE REFERENCES sales_orders(id),
  linked_by INTEGER NOT NULL REFERENCES users(id),
  CHECK ((purchase_order_id IS NOT NULL) <> (sales_order_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_commercial_contract_orders_contract ON commercial_contract_orders(contract_id);
