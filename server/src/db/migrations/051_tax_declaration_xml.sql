ALTER TABLE tax_declarations ADD COLUMN taxpayer_code TEXT;
ALTER TABLE tax_declarations ADD COLUMN amendment_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tax_declarations ADD COLUMN form_reference TEXT;
ALTER TABLE tax_declarations ADD COLUMN xml_version TEXT;

DROP INDEX tax_declarations_draft_period;
CREATE UNIQUE INDEX tax_declarations_active_xml_period
  ON tax_declarations(taxpayer_code, form_code, period_start, period_end, amendment_no)
  WHERE status = 'draft' AND taxpayer_code IS NOT NULL;

CREATE TABLE tax_declaration_xml (
  declaration_id INTEGER PRIMARY KEY REFERENCES tax_declarations(id),
  original_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  xml_bytes BLOB NOT NULL
);
