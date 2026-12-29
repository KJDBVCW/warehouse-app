# Kiểm thử luồng kho đầu cuối, Sổ sự kiện bất biến (Hash Chain) & Checkpoint độc lập

Ngày cập nhật: 29/12/2026  
Phạm vi: kiểm thử tự động lặp lại được trên dữ liệu mẫu tại [`server/tests/gd36_e2e_hash_chain.test.js`](../../server/tests/gd36_e2e_hash_chain.test.js).  
Nguồn dữ liệu: **dữ liệu mẫu kiểm thử nguyên mẫu**, không phải số liệu vận hành tại kho doanh nghiệp. Mọi bước kiểm thử (ghi sổ, bỏ ghi sổ, tính giá, xuất checkpoint, khóa kỳ, xác minh toàn vẹn, đối chiếu checkpoint) đều chạy qua API thật và được ghi lại trong `audit_logs`.

---

## 1. Kiến trúc giữ lịch sử sổ kho bất biến & Checkpoint độc lập

1. **Sổ sự kiện sổ kho bất biến (`stock_ledger_events` – [`054_immutable_ledger_events_and_checkpoints.sql`](../../server/src/db/migrations/054_immutable_ledger_events_and_checkpoints.sql)):**
   - **Không xóa, không sửa đè dòng đã ghi sổ và không niêm phong lại mất dấu vết.**
   - **`POST`:** ghi nhận dòng ghi sổ mới vào `stock_ledger_events` (`SHA-256`, chuẩn hóa Unicode **NFC**, `chain_seq`, `prev_hash`, `row_hash`).
   - **`UNPOST_REVERSAL`:** khi bỏ ghi sổ hợp lệ có lý do, dòng `POST` cũ giữ nguyên tuyệt đối; hệ thống nối thêm **dòng đảo** liên kết `ref_ledger_id` & `document_id`, ghi rõ người thao tác, thời điểm, lý do, dữ liệu trước/sau và mã hash chain cũ → mới, đồng thời ghi `LEDGER_CHAIN_APPEND` vào `audit_logs` trong cùng transaction.
   - **`COST_ADJUST`:** khi chạy tính giá bình quân cuối kỳ hợp lệ, dòng `POST` cũ giữ nguyên tuyệt đối; hệ thống nối thêm **sự kiện điều chỉnh giá** liên kết `ref_ledger_id`, lưu `unit_cost / value_in / value_out` trước/sau, chênh lệch `value_*_delta` và hash chain cũ → mới + `LEDGER_CHAIN_APPEND` trong `audit_logs`.
2. **Checkpoint độc lập ngoài SQLite ([`server/src/core/ledgerCheckpoints.js`](../../server/src/core/ledgerCheckpoints.js)):**
   - Xuất mốc `headSeq`, `headHash`, `merkleRoot`, `eventCount`, `fileHash` thành tệp JSON riêng ngoài tệp SQLite (thư mục `LEDGER_CHECKPOINT_DIR`, đặt thuộc tính chỉ đọc `0o444`).
   - Hỗ trợ xuất thủ công **cuối ca / cuối ngày** (`POST /api/audit-logs/ledger-checkpoints`) và **tự động xuất khi khóa sổ kỳ** (`lockPeriod`).
   - Màn hình đối chiếu tại **Quản trị hệ thống → Nhật ký thao tác** ([`AuditTab.jsx`](../../client/src/modules/admin/AuditTab.jsx)) cho phép kiểm tra toàn vẹn hiện tại, xuất/tải tệp checkpoint JSON, đối chiếu từ danh sách hoặc tải lên tệp checkpoint độc lập để kiểm tra.

---

## 2. Kết quả kiểm thử lặp lại (Thao tác hợp lệ & 7 ca giả mạo)

| Nhóm / Ca thử | Kịch bản thực hiện trên dữ liệu mẫu | Kết quả mong đợi & thực tế | Trạng thái phát hiện |
| --- | --- | --- | --- |
| **Luồng đầu cuối** | `DMH` (100 kg) → `NK` nhận lô `LOT-E2E-01` vào `REC-01` (cách ly QC) → QC Đạt → `CK` cất vào `A-01` → `LSX` & `XK` cấp SX 40 kg → Kiểm kê 2 vòng 58 kg & duyệt điều chỉnh −2 kg | Tồn cuối khớp **58 kg**, 5 sự kiện `POST` bất biến, `valid: true` | Hợp lệ |
| **Bỏ ghi sổ hợp lệ** | Ghi sổ `NK` 20 kg rồi bỏ ghi sổ có lý do | Dòng `POST` cũ còn nguyên; nối thêm `UNPOST_REVERSAL` + `audit_logs` hash cũ/mới; `valid: true` | Hợp lệ (không mất dấu vết) |
| **Tính giá lại hợp lệ** | Nhập thêm 20 kg @ 40.000 đ rồi chạy tính giá cuối kỳ tháng 11 | Dòng `POST` cũ còn nguyên; nối thêm `COST_ADJUST` + `audit_logs` giá & hash cũ/mới; `valid: true` | Hợp lệ (không mất dấu vết) |
| **Checkpoint cuối ca & khóa kỳ** | Xuất checkpoint cuối ca và khóa kỳ 11/2026 (tự xuất checkpoint `period_lock`) | Tệp JSON lưu ngoài SQLite, đối chiếu qua API trả `valid: true`, ghi `LEDGER_CHECKPOINT_CREATE` & `LEDGER_CHECKPOINT_VERIFY` | Hợp lệ |
| **Ca 1 – Sửa dòng sự kiện** | `UPDATE stock_ledger_events SET qty_out_milli = 39000` (seq = 4) | `valid: false` (`ROW_HASH_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 2 – Xóa dòng giữa** | `DELETE FROM stock_ledger_events` (seq = 2) | `valid: false` (`SEQUENCE_MISMATCH`, `PREV_HASH_MISMATCH`, `HEAD_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 3 – Xóa dòng cuối** | `DELETE FROM stock_ledger_events` (dòng cuối) | `valid: false` (`HEAD_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 4 – Đổi thứ tự dòng** | Hoán đổi seq = 2 và seq = 3 trong `stock_ledger_events` | `valid: false` (`SEQUENCE_MISMATCH` / `ROW_HASH_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 5 – Sửa trực tiếp `stock_ledger`** | `UPDATE stock_ledger SET qty_in_milli = 95000` (bỏ qua `stock_ledger_events`) | `valid: false` (`LEDGER_EVENT_BALANCE_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 6a – Sửa trước checkpoint + viết lại toàn chuỗi (không đối chiếu checkpoint ngoài)** | Sửa dòng seq = 4 rồi tự tính lại toàn bộ `stock_ledger_events` và `stock_ledger_chain_head` trong cùng file SQLite | Kiểm tra nội bộ trả `valid: true` | **KHÔNG PHÁT HIỆN** *(giới hạn 1 file SQLite)* |
| **Ca 6b – Sửa trước checkpoint + viết lại toàn chuỗi (CÓ đối chiếu checkpoint ngoài)** | Cùng dữ liệu Ca 6a, đối chiếu với checkpoint `period_lock` lưu ngoài SQLite | `valid: false` (`CHECKPOINT_HISTORY_TAMPERED`, `CHECKPOINT_MERKLE_MISMATCH`) | **PHÁT HIỆN NGAY** |
| **Ca 7a – Sửa dòng phát sinh MỚI sau checkpoint (không tính lại chuỗi)** | Ghi thêm phiếu tháng 12 sau checkpoint tháng 11, sửa dòng tháng 12 | `valid: false` (`ROW_HASH_MISMATCH`) | **PHÁT HIỆN** |
| **Ca 7b – Sửa dòng phát sinh MỚI sau checkpoint + tự tính lại chuỗi từ sau checkpoint** | Sửa dòng tháng 12 và tính lại hash từ sau mốc checkpoint tháng 11 (khi chưa xuất checkpoint tháng 12) | Đối chiếu với checkpoint tháng 11 cũ trả `valid: true` | **KHÔNG PHÁT HIỆN bằng checkpoint cũ** *(giới hạn cửa sổ giữa 2 checkpoint)* |

---

## 3. Điều kiện phát hiện và giới hạn của cơ chế

### Điều kiện để phát hiện chắc chắn
1. **Chống sửa/xóa/đổi thứ tự từng dòng:** luôn phát hiện ngay nhờ `stock_ledger_events` bất biến (`chain_seq`, `prev_hash`, `row_hash`), bảng neo `stock_ledger_chain_head` và đối chiếu chéo với `stock_ledger`.
2. **Chống kẻ tấn công có toàn quyền file SQLite viết lại toàn chuỗi:** chỉ phát hiện chắc chắn khi **đối chiếu với Checkpoint độc lập lưu ngoài SQLite** tại nơi tài khoản hệ điều hành chạy máy chủ ứng dụng **không thể tự sửa hoặc xóa** (thư mục WORM / máy chủ kế toán–kiểm toán riêng / bản tải về lưu độc lập).

### Giới hạn cần nêu rõ
1. **Cửa sổ giữa hai lần xuất checkpoint (Ca 7b):** dữ liệu phát sinh *sau* mốc checkpoint gần nhất nhưng *trước* mốc checkpoint kế tiếp vẫn có thể bị viết lại toàn phần nếu kẻ tấn công chiếm quyền ghi toàn bộ file SQLite. Cách giảm thiểu là xuất checkpoint định kỳ theo **cuối ca / cuối ngày** và bắt buộc lúc **khóa kỳ**.
2. **Mức độ bảo vệ tệp trên máy cục bộ:** thuộc tính chỉ đọc (`0o444`) trên máy đơn chỉ chống ghi đè nhầm; khi triển khai thật cần tách quyền OS (tài khoản ứng dụng chỉ có quyền ghi tạo mới hoặc gửi sang máy lưu trữ kiểm toán độc lập).
3. **Chưa có chữ ký số cá nhân người duyệt:** cơ chế đảm bảo toàn vẹn lịch sử sổ kho và nhật ký thao tác; xác thực chống chối bỏ ở mức khóa riêng cá nhân (như chữ ký số Schnorr/PKI) là lớp bảo mật mở rộng riêng.

---

## 4. Cách chạy lặp lại kiểm thử

```bash
npx --workspace server vitest run tests/gd36_e2e_hash_chain.test.js
```
