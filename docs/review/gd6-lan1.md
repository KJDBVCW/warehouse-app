# Kết quả kiểm tra GĐ6 – lần 1 (Claude, 25/11/2026)

Nhánh `gd6-tinh-gia` – commit `72162ec` … `a713027` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **CHƯA ĐẠT – chưa merge.** 2 lỗi phải sửa, 1 điểm nhỏ. Lõi tính giá đúng.

`npm test` 100/100 pass (tệp mồi trong `server/data/uploads` và `server/data/backups` còn nguyên), client build OK, migration mới `011_`. Claude tự lập bảng tính tay độc lập và chạy lại.

## Đạt – bảng tính tay độc lập của Claude (tháng 08/2026)
Dữ liệu: K1 nhập 100 × 10.000 và 50 × 13.000; K2 nhập 20 × 12.000; K1 xuất 60; CK K1 → K2 30 (nhận đủ); K2 xuất 40.

| Trường hợp | Tính tay | Hệ thống |
|---|---|---|
| Theo kho – K1: đơn giá 1.650.000 / 150 = 11.000; XK 60; CK đi 30 | 660.000; 330.000 | 660.000; 330.000 ✅ |
| Theo kho – K2: (240.000 + 330.000) / 50 = 11.400; XK 40; tồn 10 | 456.000; 114.000 | 456.000; 114.000 ✅ |
| Hàng đang vận chuyển (sổ riêng) bước đi / bước nhận | 330.000 / 330.000 | ✅ |
| Không theo kho: 1.890.000 / 170; XK 60; XK 40; tồn 70 | 667.059; 444.706; 778.235 | ✅ |
| Làm tròn: nhập 3 cái giá trị 10đ, xuất 3 lần 1 cái | 3; 3; 4; tồn 0 = 0đ | ✅ |
| Tháng 09 xuất hết 60 tồn K1 | 660.000 | ✅ |

Khác: chạy 3 vòng hội tụ (CK phụ thuộc); dòng phiếu được cập nhật đơn giá/thành tiền; khóa tháng 09 trước tháng 08 → `BR-P2_PREVIOUS_PERIOD_NOT_LOCKED`; mở khóa không phải kỳ gần nhất → `BR-P3`; mở khóa không lý do → `BR-D2`; tính giá kỳ đã khóa → `BR08`; chạy một phần vật tư không đánh dấu kỳ "đã tính giá". Gemini có test cho CK vòng, hàng bán trả lại, lắp ráp, `BR-C3`, rollback, `BR-C1`, BR14 khi đổi thiết lập mặt hàng, needs_recost, in PDF, NXT/S12-DN khớp sổ.

01-VT / 02-VT: PDF mở được, tiếng Việt đúng, tiền bằng chữ đúng ("Sáu trăm sáu mươi nghìn đồng").

## Lỗi phải sửa

### K1 – Nhập-xuất-tồn toàn công ty còn tính chuyển kho nội bộ
SRS mục 6: "Không theo kho: chuyển kho nội bộ loại khỏi cả nhập và xuất". Đơn giá đã loại đúng, nhưng số liệu `period_item_costs` và báo cáo NXT (không lọc kho) của mặt hàng không theo kho vẫn cộng CK: nhập **200 / 2.223.529** và xuất **130 / 1.445.294**, đúng phải là nhập **170 / 1.890.000**, xuất **100 / 1.111.765** (tồn cuối 70 / 778.235 thì đúng).
Sửa: với mặt hàng không theo kho và với mọi báo cáo **toàn công ty (không lọc kho)**, loại hai bước CK nội bộ (và sổ vận chuyển) khỏi cột nhập, xuất. Báo cáo **lọc theo một kho** vẫn hiện CK đi/đến của kho đó. Test với đúng số liệu trên.

### K2 – Chọn chế độ "theo kho / không theo kho" khi chạy làm trái BR14
Tháng 08 mặt hàng theo kho đã tính; tháng 09 chạy lại với `byWarehouseMode: 'company_wide'` → 201. Cùng năm tài chính, cùng mặt hàng dùng hai phương pháp (trái BR14 – nhất quán trong năm).
Sửa: lựa chọn khi chạy chỉ được trùng phương pháp đã dùng cho mặt hàng đó trong năm tài chính (lần tính đầu tiên trong năm quyết định); khác → `BR14_COSTING_METHOD_LOCKED`, không ghi gì. Màn hình mặc định theo thiết lập mặt hàng.

## Điểm nhỏ
- 02-VT (và 01-VT): tiêu đề cột chữ ký "Kế toán trưởng (Hoặc bộ phận có nhu cầu…)" bị chồng lên dòng "(Ký, họ tên)". Cho tiêu đề xuống dòng/đủ chiều cao.

## Tiêu chí đạt lần 2
1. K1, K2, điểm nhỏ có test và pass; `npm test` toàn bộ pass; build OK; không đụng `server/data`.
2. Các mục "Đạt" vẫn đạt (đặc biệt bảng tính tay ở trên).
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.
