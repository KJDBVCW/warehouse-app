ALTER TABLE receipt_form_templates ADD COLUMN layout_json TEXT;
ALTER TABLE receipt_form_templates ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0 CHECK (is_shared IN (0,1));
