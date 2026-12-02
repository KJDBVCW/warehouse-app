-- Opening stock is a cutover event. Preserve the chosen status for newly
-- created lots so opening stock can be loaded as usable, quarantined, or held.
ALTER TABLE inventory_document_lines
  ADD COLUMN new_lot_status TEXT NOT NULL DEFAULT 'available'
  CHECK (new_lot_status IN ('available', 'quarantine', 'locked'));

CREATE INDEX IF NOT EXISTS idx_inv_docs_opening_balance_warehouse
  ON inventory_documents (warehouse_id, doc_type, status);
