# Kết quả kiểm tra GĐ4 – lần 2 (Claude, 25/11/2026)

Phạm vi: lỗi G1–G6 trong `docs/review/gd4-lan1.md` – commit `528661c`, `94206ca` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **ĐẠT – merge vào `main`.**

`npm test` 78/78 pass (tệp mồi trong `server/data/uploads` còn nguyên), client build OK, migration mới `009_` (không sửa migration cũ; bảng `transfer_discrepancies` được dựng lại để mở rộng trạng thái, giữ nguyên dữ liệu). Test cũ chỉ đổi để gắn LSX theo quy tắc G5. Kiểm tra độc lập bằng kịch bản riêng của Claude.

| Lỗi | Kết quả | Bằng chứng |
|---|---|---|
| G1 – phiếu KK bị bỏ ghi sổ riêng | ✅ | Bỏ ghi sổ / hủy phiếu thiếu kiểm kê → `BR-K2_STOCKTAKE_DOC_LOCKED` |
| G2 – nhận thừa | ✅ | Xuất 5 nhận 8: kho đến chỉ +5, tổng tồn công ty (kể cả đang vận chuyển) không đổi. "CK bổ sung" sau duyệt: kho đi −8, kho đến +8, biên bản Đã xử lý. "Trả lại hàng thừa": bắt buộc ghi chú, không ghi sổ, tổng không đổi |
| G3 – trạng thái biên bản, quyền | ✅ | Người không có quyền kho của phiếu sinh ra → 403, biên bản vẫn Chờ xử lý. Sinh phiếu → Đang xử lý; hủy phiếu → Chờ xử lý; phiếu ghi sổ → Đã xử lý; bỏ ghi sổ phiếu xử lý → `BR-CK2_DISCREPANCY_DOC_LOCKED` |
| G4 – dòng ảo thẻ kho | ✅ | Phiếu hao hụt: 0 dòng trong sổ kho, 1 dòng `loss` trong sổ vận chuyển riêng; tổng tồn giảm đúng 3 (hàng mất), kho đi không đổi. CK trả về: kho đi +2, đang vận chuyển về 0 |
| G5 – bắt buộc LSX | ✅ | NK thành phẩm, XK NVL sản xuất không có LSX → `BR-SX2_PRODUCTION_ORDER_REQUIRED`; LSX đã đóng → `BR16` |
| G6 – kiểm kê trùng phạm vi | ✅ | Ô NVL-02 đang kiểm, chụp tồn phiếu toàn kho → `BR-K3_STOCKTAKE_OVERLAP`; phiếu ô khác (không giao nhau) vẫn được |

Dựng lại tồn từ sổ kho vẫn khớp. Các mục "Đạt" ở lần 1 và quy tắc GĐ3 vẫn đạt (toàn bộ test cũ pass).
