-- =========================================================================
-- GĐ10: Quét mã QR qua Webcam laptop và tệp ảnh QR
-- Tái sử dụng bảng qr_scan_logs (đã giữ lại từ GĐ6D) và bổ sung nguồn quét
-- để truy vết đầy đủ: webcam / image / usb / manual.
-- =========================================================================

ALTER TABLE qr_scan_logs
  ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'
  CHECK (source IN ('webcam', 'image', 'usb', 'manual'));

CREATE INDEX IF NOT EXISTS idx_qr_scan_logs_user_time
  ON qr_scan_logs (scanned_by, scanned_at DESC);

CREATE INDEX IF NOT EXISTS idx_qr_scan_logs_source_time
  ON qr_scan_logs (source, scanned_at DESC);
