-- GĐ3 (sửa lần 3 theo docs/review/gd3-lan3.md – L4):
-- Không xóa mất tệp đính kèm trên đĩa khi gỡ khỏi phiếu nháp/chờ duyệt;
-- đánh dấu đã gỡ (removed_at, removed_by, remove_reason) và giữ lại trên đĩa để truy vết.

ALTER TABLE document_attachments ADD COLUMN removed_at TEXT;
ALTER TABLE document_attachments ADD COLUMN removed_by INTEGER REFERENCES users(id);
ALTER TABLE document_attachments ADD COLUMN remove_reason TEXT;
