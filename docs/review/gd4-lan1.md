# Kết quả kiểm tra GĐ4 – lần 1 (Claude, 25/11/2026)

Nhánh `gd4-kho-mo-rong` – commit `6902bcd` … `61e35fd` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **CHƯA ĐẠT – chưa merge.** 6 lỗi phải sửa (2 nghiêm trọng). Phần lớn chức năng đạt.

`npm test` 76/76 pass (có tệp mồi trong `server/data/uploads` – vẫn còn sau khi chạy), client build OK, migration cũ không bị sửa (thêm `008_`). Kiểm tra độc lập bằng kịch bản riêng của Claude (không đưa vào repo).

## Đạt
| Mục | Bằng chứng |
|---|---|
| CK 2 bước | Kho đi giảm, hàng đang vận chuyển, Thủ kho kho đến nhận (quét `DOC:`), kho đến tăng theo giá xuất kho đi |
| Chặn khi nhận | Người không có quyền kho đến → 403; ADMIN → 422; người lập tự nhận → `BR-D1_SELF_RECEIVE`; nhận 2 lần → `INVALID_TRANSFER_STATUS`; ngày nhận < ngày xuất → `BR-D8_RECEIVE_BEFORE_SHIP`; kỳ khóa → `BR08_PERIOD_LOCKED` |
| Bỏ ghi sổ CK | Đang vận chuyển: kho đi trả lại đúng, hết đang vận chuyển. Đã nhận: bị chặn |
| Chuyển vị trí trong kho | Ô cũ giảm, ô mới tăng, tổng kho không đổi; cùng kho khác vị trí bắt buộc; BR10 |
| LR | Lắp ráp, tháo dỡ trong một lần ghi sổ; thiếu thành phần → `BR03`, không ghi dòng sổ nào |
| LSX | Trọn vòng (Gemini test): chưa cấu hình duyệt → `APPROVAL_NOT_CONFIGURED`; ADMIN, người lập không duyệt được; xuất NVL 2 lần, vượt định mức bắt buộc lý do; TP sinh lô `<số LSX>-01`, giá kế hoạch; phế liệu; trả NVL; đóng lệnh (BR16); báo cáo định mức – thực tế; truy xuất lô TP → lô hạt nhựa |
| Chứng từ nguồn | LSX chưa duyệt → `INVALID_SOURCE_DOC`; loại nguồn lạ → 400; người khác sửa LSX → `BR-D7_NOT_CREATOR` |
| Kiểm kê | Chụp tồn, `BR-K1` chặn phiếu ngày ≤ chốt, phiếu sau chốt vẫn ghi sổ; số đếm tay + Excel; bắt buộc nguyên nhân; duyệt Hội đồng → BGĐ sinh NK thừa / XK thiếu; kỳ khóa → `BR08` |
| Lý do hệ thống | Lập tay `transfer_loss`, `stocktake_surplus` → `BR-R1_SYSTEM_REASON_ONLY` |
| Tồn kho | Dựng lại tồn từ sổ kho khớp; không có tồn âm |

## Lỗi phải sửa

### G1 – NGHIÊM TRỌNG: bỏ ghi sổ được phiếu thừa/thiếu sinh từ kiểm kê
Tái hiện: kiểm kê đã duyệt xong (KK `posted`) → Kế toán kho bỏ ghi sổ phiếu XK thiếu kiểm kê → 200, phiếu về Nháp, **phiếu kiểm kê vẫn "Đã ghi sổ"** → kết quả kiểm kê và tồn kho lệch nhau, không có dấu hiệu trên phiếu kiểm kê.
Sửa: phiếu có `source_type` kiểm kê **không được bỏ ghi sổ, sửa, hủy riêng lẻ** (lỗi `BR-K2_STOCKTAKE_DOC_LOCKED`). Muốn sửa kết quả kiểm kê thì lập phiếu kiểm kê mới (hoặc chứng từ điều chỉnh TV5). Áp dụng tương tự cho phiếu sinh từ biên bản chênh lệch đã hoàn tất (xem G3).

### G2 – NGHIÊM TRỌNG: nhận thừa khi chuyển kho làm sai sổ
Tái hiện: CK xuất 5 → kho đến nhận 8 → kho đến **+8 ngay**, kho đi chỉ −5 → tổng công ty tự nhiên **+3**. Xử lý "trả về kho đi" sinh CK kho đến → kho đi 3 → kho đi sổ sách lại **cao hơn thực tế 3** (thực tế đã đưa đi 8). "Xuất hao hụt" thì bị từ chối.
Sửa (chặt, không tạo hàng từ hư không):
- Khi nhận: ghi sổ kho đến **tối đa bằng SL xuất đi**; phần thừa **chưa vào sổ**, chỉ ghi trong biên bản (chờ xử lý).
- Xử lý biên bản thừa, 2 hướng:
  (a) **Xác nhận kho đi xuất thiếu sổ** → sinh phiếu CK bổ sung (xuất kho đi phần thừa, nhập kho đến), duyệt 2 cấp như CK;
  (b) **Trả lại hàng thừa cho kho đi** → không ghi sổ (hàng chưa từng vào sổ kho đến), chỉ đóng biên bản kèm lý do + đính kèm.
- Test: tổng tồn công ty (kể cả đang vận chuyển) không đổi sau mọi bước của chuyển kho.

### G3 – Biên bản chênh lệch chuyển "Đã xử lý" ngay khi mới sinh phiếu nháp
Tái hiện: xử lý biên bản → biên bản `resolved` ngay, phiếu xử lý còn Nháp. Thủ kho kho đến (không có quyền kho đi) xử lý → phiếu XK được tạo **ở kho đi do người không có quyền kho đó lập** → người đó không gửi duyệt, không hủy được (403) → phiếu kẹt, biên bản vẫn "Đã xử lý" (mất dấu chênh lệch).
Sửa:
- Biên bản có trạng thái **Chờ xử lý → Đang xử lý (có phiếu) → Đã xử lý (phiếu đã ghi sổ)**. Phiếu xử lý bị hủy → biên bản về **Chờ xử lý**.
- Người xử lý phải có quyền trên **kho của phiếu được sinh ra** và quyền `create` loại phiếu đó (BR17); thiếu → 403, không sinh gì.
- Phiếu xử lý đã ghi sổ: không bỏ ghi sổ được (như G1).

### G4 – Phiếu xuất hao hụt ghi dòng "ảo" vào thẻ kho kho đi
Tái hiện: phiếu `transfer_loss` ghi **một dòng nhập 2 + một dòng xuất 2** vào ô của kho đi (hàng không có ở đó). Thẻ kho kho đi hiện nhập và xuất không có thật; ở GĐ6 dòng nhập ảo sẽ làm lệch giá bình quân.
Sửa: hàng đang vận chuyển phải là **một vị trí riêng trong sổ kho** (ví dụ cột/bảng sổ vận chuyển, hoặc kho ảo "Đang vận chuyển" ẩn khỏi danh mục kho, không ai được phân quyền). Bước xuất đi: xuất kho đi + nhập vận chuyển; bước nhận: xuất vận chuyển + nhập kho đến; hao hụt: xuất vận chuyển; trả về: xuất vận chuyển + nhập kho đi. Thẻ kho các kho thật không có dòng ảo; hàng đang vận chuyển tính lại được từ sổ kho; dựng lại tồn khớp. Ghi cách làm vào `docs/04-tien-do.md`.

### G5 – Nhập thành phẩm / phế liệu / NVL trả về lập tay không cần lệnh sản xuất
Tái hiện: NK lý do `production_finished` không có `sourceId`, tự nhập số lô `TAY-01` → 201. Lô TP này **không truy xuất được** về NVL, không theo quy tắc sinh lô tự động.
Sửa: từ GĐ4, lý do `production_finished`, `production_scrap`, `material_return` (NK) và `production_material` (XK) **bắt buộc** gắn LSX đã duyệt, chưa đóng (lỗi `BR-SX2_PRODUCTION_ORDER_REQUIRED`). Phiếu cũ trước GĐ4 giữ nguyên.

### G6 – Cho phép 2 phiếu kiểm kê đang mở trùng phạm vi
Tái hiện: phiếu kiểm kê ô NVL-02 đã chụp tồn; lập và chụp tồn tiếp phiếu toàn kho NVL → 200. Hai phiếu cùng đếm một ô → chênh lệch có thể bị điều chỉnh 2 lần.
Sửa: khi chụp tồn, chặn nếu có phiếu kiểm kê khác chưa hoàn tất (chưa `posted`/`cancelled`) **cùng kho có phạm vi giao nhau** (lỗi `BR-K3_STOCKTAKE_OVERLAP`).

## Tiêu chí đạt lần 2
1. G1–G6 có test và pass; `npm test` toàn bộ pass; client build OK; `npm test` không đụng `server/data`.
2. Các mục ở bảng "Đạt" vẫn đạt; mọi quy tắc GĐ3 vẫn đạt.
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.
