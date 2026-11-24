# Kết quả kiểm tra GĐ3 – lần 4 (Claude, 25/11/2026)

Phạm vi: lỗi L1–L4 trong `docs/review/gd3-lan3.md` – commit `e8fa81f`, `3bbdb13` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **ĐẠT – merge vào `main`.**

`npm test` 68/68 pass, client build OK. Migration mới `007_` (không sửa migration cũ). Kiểm tra độc lập bằng kịch bản riêng của Claude (không đưa vào repo).

| Lỗi | Kết quả | Bằng chứng |
|---|---|---|
| L1 – test xóa dữ liệu thật | ✅ | Đặt tệp mồi trong `server/data/uploads/documents` và `imports`, chạy `npm test` → tệp mồi còn nguyên. Khi `:memory:` thư mục tải lên nằm trong thư mục tạm của hệ điều hành |
| L2 – tệp giả mạo | ✅ | `.pdf` nội dung `MZ…` → `BR-F1_FILE_CONTENT_MISMATCH`; pdf, png, jpg, xlsx, docx thật lên được |
| L3 – quyền đính kèm | ✅ | Phiếu nháp: người khác thêm/gỡ → `BR-D7_NOT_CREATOR`. Phiếu đã ghi sổ: người lập và người duyệt thêm được, người chỉ có quyền xem → 403, gỡ → `BR07_POSTED_ATTACHMENT_IMMUTABLE`. Phiếu đã hủy → `DOC_CANCELLED` |
| L4 – gỡ mềm | ✅ | Gỡ không lý do → `BR-D2_REASON_REQUIRED`; gỡ có lý do: tệp vẫn trên đĩa, ẩn khỏi danh sách, hiện trong Lịch sử chứng từ (`removedAttachments`), vẫn tải được; có nhật ký `DOC_ATTACHMENT_DELETE` |

Các mục đạt ở lần 3 (hai ngày, khóa kỳ, HSD, BR03 lũy kế, TV1–TV8, A1–A3, B1–B7): phần lõi ghi sổ không thay đổi ở lần sửa này; toàn bộ test cũ vẫn pass.

## Ghi nhận (không chặn merge)
- xlsx và docx có cùng chữ ký đầu tệp (định dạng zip), nên một tệp zip bất kỳ đổi đuôi thành `.docx` vẫn lên được. Muốn chặt hơn thì kiểm tra cấu trúc bên trong tệp – để lại, chỉ làm khi chủ dự án yêu cầu.
