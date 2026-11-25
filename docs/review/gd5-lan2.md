# Kết quả kiểm tra GĐ5 – lần 2 (Claude, 25/11/2026)

Phạm vi: H1 và điểm nhỏ trong `docs/review/gd5-lan1.md` – commit `92b4ce9` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **ĐẠT – merge vào `main`.**

`npm test` 91/91 pass (tệp mồi trong `server/data/uploads` còn nguyên), client build OK. Test cũ chỉ bổ sung `sourceLineId` theo yêu cầu mới.

| Mục | Kết quả | Bằng chứng |
|---|---|---|
| H1 – một phiếu nhiều hóa đơn | ✅ | Liên kết phiếu đã thuộc hóa đơn khác → `BR-HD3_DOCUMENT_ALREADY_INVOICED`, nêu số hóa đơn đang giữ; danh sách phiếu có thể liên kết không còn phiếu đó; hủy hóa đơn cũ → liên kết được vào hóa đơn mới |
| Mã lỗi | ✅ | NK từ đơn mua thiếu dòng nguồn → `INVALID_SOURCE_ITEM` (Gemini có test cho XK mặt hàng không có trong đơn bán) |

Các mục "Đạt" ở lần 1 vẫn đạt; toàn bộ test cũ pass.
