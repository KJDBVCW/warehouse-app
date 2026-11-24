-- GĐ3 (sửa lần 1 theo docs/review/gd3-lan1.md):
-- A3: Lưu thông tin lô mới trên dòng phiếu nháp; chỉ tạo bản ghi `lots` khi ghi sổ.
-- B3: Lưu vết mọi người dùng từng lập/sửa chứng từ để chặn duyệt (mở rộng BR-D1).

ALTER TABLE inventory_document_lines ADD COLUMN new_lot_no TEXT;
ALTER TABLE inventory_document_lines ADD COLUMN new_lot_mfg_date TEXT;
ALTER TABLE inventory_document_lines ADD COLUMN new_lot_exp_date TEXT;

CREATE TABLE document_editors (
  doc_type TEXT    NOT NULL,
  doc_id   INTEGER NOT NULL,
  user_id  INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (doc_type, doc_id, user_id)
);
CREATE INDEX idx_document_editors_doc ON document_editors (doc_type, doc_id);
