ALTER TABLE tax_declarations ADD COLUMN draft_header_json TEXT;

DROP INDEX tax_declarations_active_xml_period;
CREATE UNIQUE INDEX tax_declarations_active_xml_period
  ON tax_declarations(taxpayer_code, form_code, period_start, period_end, amendment_no)
  WHERE status = 'draft' AND taxpayer_code IS NOT NULL AND draft_header_json IS NULL;
CREATE UNIQUE INDEX tax_declarations_active_native_period
  ON tax_declarations(taxpayer_code, form_code, period_start, period_end, amendment_no)
  WHERE status = 'draft' AND draft_header_json IS NOT NULL;
