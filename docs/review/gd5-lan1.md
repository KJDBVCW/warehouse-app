# Kết quả kiểm tra GĐ5 – lần 1 (Claude, 25/11/2026)

Nhánh `gd5-mua-ban` – commit `b92800a`, `c8d3a82`, `f7aef35` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **CHƯA ĐẠT – chưa merge.** 1 lỗi phải sửa, 2 điểm nhỏ. Phần còn lại đạt.

`npm test` 90/90 pass (tệp mồi trong `server/data/uploads` còn nguyên), client build OK, migration mới `010_` (không sửa migration cũ). Test cũ chỉ đổi để gắn đơn mua/bán theo BR-MB1 (đúng yêu cầu). Kiểm tra độc lập bằng kịch bản riêng của Claude.

## Đạt
| Mục | Bằng chứng |
|---|---|
| Đơn mua / đơn bán | Chưa cấu hình duyệt → `APPROVAL_NOT_CONFIGURED`; duyệt 2 cấp; ADMIN, người lập, người từng sửa không duyệt; đơn đã duyệt không sửa, không hủy (`BR07_POSTED_IMMUTABLE`); hủy nháp bắt buộc lý do |
| Nhận 2 lần | Nhận một phần → Đã nhận đủ; 2 phiếu nháp cộng vượt còn lại → `BR09`; bỏ ghi sổ → quay về Nhận một phần |
| Nguồn bắt buộc | NK mua không có đơn → `BR-MB1`; khác nhà cung cấp → `BR-MB2`; dòng không khớp mặt hàng của dòng đơn → `INVALID_SOURCE_ITEM` |
| Trả NCC / hàng bán trả lại | Bắt buộc phiếu gốc đã ghi sổ, đúng NCC/khách, kho, hàng, lô; không vượt SL; giá trả lại = giá xuất gốc |
| Đơn bán | Cảnh báo tồn không đủ nhưng vẫn lưu; FEFO đúng; giao một phần → đủ; `BR03`, `BR09` |
| Hóa đơn | Tổng tự tính; trùng số → `BR-HD2`; liên kết sai đối tác/chiều/phiếu chưa ghi sổ bị chặn; người không có quyền kho của phiếu → 403; đối chiếu Khớp/Lệch (trả lại tính âm); danh sách chưa đối chiếu; kỳ khóa; hủy bắt buộc lý do |
| Bỏ ghi sổ phiếu đã có hóa đơn | Bị chặn `BR-HD1_LINKED_TO_INVOICE` |
| Tồn kho | Dựng lại tồn từ sổ kho khớp |

## Lỗi phải sửa

### H1 – Một phiếu kho liên kết được vào nhiều hóa đơn đang hiệu lực
Tái hiện: phiếu NK đã liên kết hóa đơn A → tạo hóa đơn B cùng nhà cung cấp → liên kết cùng phiếu NK → 200. Số lượng của phiếu bị tính vào đối chiếu của cả 2 hóa đơn, danh sách "chưa đối chiếu" coi phiếu là đã có hóa đơn dù 2 hóa đơn đều lệch.
Sửa (chặt): mỗi phiếu kho chỉ liên kết với **một** hóa đơn chưa hủy (lỗi `BR-HD3_DOCUMENT_ALREADY_INVOICED`, nêu số hóa đơn đang giữ phiếu). Hủy hóa đơn thì phiếu được giải phóng. Nếu thực tế có trường hợp một lần nhận hàng tách nhiều hóa đơn → ghi vào "Câu hỏi" để chủ dự án quyết, không tự nới.

## Điểm nhỏ (sửa cùng lúc)
- XK bán từ đơn bán với **mặt hàng không có trong đơn**, và NK mua từ đơn **thiếu `sourceLineId`**: hiện báo `BR09_EXCEED_SOURCE_REMAINING` (gây hiểu nhầm). Báo đúng `INVALID_SOURCE_ITEM` / thiếu dòng nguồn.

## Tiêu chí đạt lần 2
1. H1 và điểm nhỏ có test và pass; `npm test` toàn bộ pass; client build OK; không đụng `server/data`.
2. Các mục "Đạt" vẫn đạt.
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.
