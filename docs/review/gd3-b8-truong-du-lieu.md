# GĐ3 – Bổ sung trường dữ liệu phiếu nhập/xuất (B8)

Người dùng chốt ngày 25/11/2026, **sau** đợt sửa lần 1. Làm trên nhánh `gd3-loi-kho`, có test cho mỗi quy tắc lõi, cập nhật `docs/01-srs.md` và `docs/04-tien-do.md`. Không thêm gì ngoài danh sách.

## Trường dữ liệu phiếu nhập/xuất (tham khảo mẫu MISA)
Thêm bằng migration mới (không sửa 004). Áp dụng cho NK, XK (và DK với các trường phù hợp).

**Quy tắc lõi (ảnh hưởng tồn kho – bắt buộc làm đúng):**
- **Hai ngày riêng:** `doc_date` = **Ngày chứng từ**, thêm `posting_date` = **Ngày hạch toán**. Mặc định bằng ngày chứng từ; ràng buộc `posting_date >= doc_date` (lỗi `BR-D8_POSTING_BEFORE_DOC_DATE`).
  Sổ kho (`stock_ledger.posting_date`, `period_ym`), thẻ kho, khóa kỳ (BR08), giá tạm, kiểm tra tồn lũy kế (A1), kiểm tra HSD lô (BR-L2) đều tính theo **ngày hạch toán**. Số chứng từ sinh theo năm của ngày chứng từ (giữ như hiện tại).
- **1 phiếu 1 kho:** giữ như hiện tại, không cho kho theo từng dòng.
- **Số chứng từ chỉ tự sinh,** không cho sửa tay (API bỏ qua/không nhận `docNo` từ client).

**Trường thông tin (không bắt buộc, trừ khi ghi rõ):**
| Trường | Áp dụng | Ghi chú |
|---|---|---|
| Mã + Tên người giao hàng | NK, DK | Mã chọn từ danh mục đối tượng (tùy chọn); tên nhập tay, tự điền khi chọn mã, cho sửa |
| Mã + Tên người nhận hàng | XK | Như trên |
| Diễn giải | Tất cả | Đổi nhãn "Ghi chú" phần đầu phiếu thành "Diễn giải"; bắt buộc khi không có chứng từ gốc (B5) |
| Kèm theo … chứng từ gốc | Tất cả | Số nguyên ≥ 0 |
| Theo chứng từ số / ngày | Tất cả | Số và ngày chứng từ bên ngoài (hóa đơn, phiếu giao hàng) |
| Tổng tiền | Tất cả | Hiển thị lớn góc phải, = tổng thành tiền các dòng |
| Đính kèm | Tất cả | Tối đa 5MB/tệp; chỉ pdf, jpg, png, xlsx, docx; lưu trên đĩa server (thư mục cấu hình), không lưu trong DB. Phiếu đã ghi sổ: chỉ được thêm, không được xóa tệp. Kiểm tra quyền kho khi tải về |

**Không làm (để trống):** Lệnh sản xuất, Tham chiếu (GĐ4–5); TK Nợ/TK Có (kế toán làm sau); Chiều dài/rộng/cao.

Phiếu in 01-VT/02-VT và xuất Excel (nếu đã có) hiển thị các trường mới.


## Sửa thêm từ kiểm tra lần 2 (bắt buộc)
- **B5-a:** Ở GĐ3 chưa có chứng từ gốc thật → API **không nhận** `sourceType`/`sourceId` (gửi lên → lỗi validate). Hiện gửi `sourceId` bất kỳ là lách được việc bắt buộc diễn giải.
- **A3-a:** Trùng số lô với lô đã có của cùng mặt hàng nhưng khác HSD/ngày SX → báo `BR-L1_LOT_MISMATCH` **ngay khi lưu và khi gửi duyệt** (giữ kiểm tra lúc ghi sổ).

## Tiêu chí đạt (kiểm tra lần 3)
1. Mỗi quy tắc lõi ở trên (2 ngày, ngày hạch toán dùng cho sổ kho/thẻ kho/khóa kỳ/giá tạm/BR03 lũy kế/HSD, không sửa số chứng từ, đính kèm, B5-a, A3-a) có test và pass; `npm test` toàn bộ pass; client build OK.
2. Toàn bộ quy tắc A1–A3, B1–B7 vẫn đạt.
3. Không có thay đổi ngoài danh sách.
