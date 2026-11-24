# Kết quả kiểm tra GĐ3 – lần 3 (Claude, 25/11/2026)

Phạm vi: `docs/review/gd3-b8-truong-du-lieu.md` (B8, B5-a, A3-a, TV1–TV8) – commit `d9dbdb3`, `2a55391`, `6bede15`.
Kết luận: **CHƯA ĐẠT – chưa merge.** 1 lỗi nghiêm trọng + 3 lỗi phải sửa. Phần còn lại đạt.

`npm test` 67/67 pass, client build OK. Migration cũ không bị sửa (thêm `006_`). Kiểm tra độc lập bằng kịch bản riêng của Claude (không đưa vào repo).

## Đạt
| Mục | Bằng chứng |
|---|---|
| Hai ngày | Hạch toán < chứng từ → `BR-D8_POSTING_BEFORE_DOC_DATE`. Chứng từ 27/02, hạch toán 02/03 → sổ kho `posting_date` 02/03, kỳ 202603, thẻ kho tháng 2 = 0 |
| Khóa kỳ theo ngày hạch toán | Khóa T2: chứng từ T2 hạch toán T3 lập được; hạch toán T2 bị `BR08_PERIOD_LOCKED` |
| HSD theo ngày hạch toán | Lô HSD 31/03, xuất bán chứng từ 30/03 hạch toán 02/04 → `BR-L2_LOT_EXPIRED` |
| BR03 lũy kế theo ngày hạch toán | Xuất ngày 01/03 trước ngày hạch toán nhập 02/03 → `BR03_NEGATIVE_STOCK` |
| Số chứng từ | Gửi `docNo` khi tạo/sửa bị bỏ qua, vẫn tự sinh |
| Trường thông tin | Người giao, tên, kèm theo, theo chứng từ số/ngày lưu đúng |
| B5-a / A3-a | `sourceId` → 400; trùng lô khác HSD → `BR-L1_LOT_MISMATCH` ngay khi lưu |
| Đính kèm | > 5MB và .exe bị chặn; người khác kho tải về → 403; phiếu đã ghi sổ thêm được, xóa → `BR07_POSTED_ATTACHMENT_IMMUTABLE` |
| TV1 | Cố ý làm hỏng ghi nhật ký → phiếu không được tạo, gửi duyệt không đổi trạng thái (rollback đúng) |
| TV2 | Hủy, bỏ ghi sổ không lý do → `BR-D2_REASON_REQUIRED` |
| TV3 / TV4 | Bỏ ghi sổ chép dòng sổ kho sang lưu trữ kèm lý do; ghi sổ lại → `posting_count` = 2, ảnh chụp lần 1 và 2 |
| TV5 | Điều chỉnh cho phiếu đã ghi sổ được; cho phiếu chưa ghi sổ → `INVALID_ADJUSTED_DOC`; phiếu gốc hiện danh sách điều chỉnh |
| TV6 | Lưu file Excel gốc + `import_runs` |
| TV7 | API lịch sử: dòng thời gian, lịch sử duyệt, ảnh chụp ghi sổ, dòng sổ kho đã gỡ |
| TV8 | Không có API sửa/xóa nhật ký, lịch sử |
| A1–A3, B1–B7 | Vẫn đạt; dựng lại tồn từ sổ kho khớp |

## Lỗi phải sửa

### L1 – NGHIÊM TRỌNG: chạy `npm test` xóa tệp đính kèm và file Excel thật
Khi test, `DB_PATH=:memory:` nên `uploadDir` = `server/data/uploads` – **trùng thư mục dữ liệu thật**. `tests/inventory.test.js` và `tests/catalog.test.js` gọi `fs.rmSync(...)` thư mục `documents` và `imports` → mất toàn bộ bằng chứng đính kèm và file Excel gốc (vi phạm lệnh cấm GEMINI.md mục 6 và nguyên tắc truy vết).
Tái hiện: tạo `server/data/uploads/documents/REAL.pdf`, chạy `npm test` → thư mục bị xóa.
Sửa: khi `DB_PATH=:memory:` (và trong test) `uploadDir` phải là thư mục tạm riêng (`os.tmpdir()` + thư mục ngẫu nhiên theo tiến trình), giống cách đã làm với thư mục sao lưu. Test chỉ được xóa thư mục tạm của chính nó. Thêm test xác nhận khi `:memory:` thì `uploadDir` không nằm trong `server/data`.

### L2 – Tệp đính kèm giả mạo được chấp nhận
Chỉ kiểm tra đuôi tệp + loại do trình duyệt khai báo. Tệp `.pdf` nội dung là chương trình (`MZ…`) vẫn lưu được.
Sửa: kiểm tra **chữ ký đầu tệp** theo loại: pdf `%PDF`, png `89 50 4E 47`, jpg `FF D8 FF`, xlsx/docx `50 4B 03 04`. Sai → `BR-F1_FILE_CONTENT_MISMATCH`. Không thêm thư viện.

### L3 – Người không lập phiếu thêm được tệp vào phiếu nháp của người khác
Trái B3 (chỉ người lập sửa phiếu nháp). Thủ kho thêm tệp vào phiếu nháp của nhân viên → 201.
Sửa: phiếu **nháp/chờ duyệt**: chỉ người lập thêm/xóa tệp (`BR-D7_NOT_CREATOR`). Phiếu **đã ghi sổ**: chỉ người có quyền trên kho và có quyền `update` hoặc `approve` của loại phiếu được thêm (không xóa). Phiếu đã hủy: không thêm.

### L4 – Xóa tệp ở phiếu nháp xóa luôn tệp trên đĩa (mất dấu vết)
Theo nguyên tắc truy vết (GEMINI.md mục 2.3), không xóa mất bằng chứng.
Sửa: "xóa" = **đánh dấu đã gỡ** (cột `removed_at`, `removed_by`, `remove_reason` bắt buộc – migration mới `007_`), tệp vẫn giữ trên đĩa, không hiện trong danh sách thường nhưng hiện trong Lịch sử chứng từ và tải được bởi người có quyền xem phiếu.

## Tiêu chí đạt lần 4
1. L1–L4 có test và pass; `npm test` toàn bộ pass; client build OK; chạy `npm test` không đụng tới `server/data`.
2. Mọi mục ở bảng "Đạt" vẫn đạt.
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.
