ALTER TABLE receipt_form_templates ADD COLUMN doc_type TEXT NOT NULL DEFAULT 'NK'
  CHECK (doc_type IN ('NK', 'XK', 'CK', 'LR', 'DK', 'HD', 'DMH', 'DBH', 'LSX', 'KK'));

CREATE INDEX idx_receipt_form_templates_doc_type
  ON receipt_form_templates(doc_type, archived, user_id);
