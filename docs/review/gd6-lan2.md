# Kết quả kiểm tra GĐ6 – lần 2 (Claude, 25/11/2026)

Phạm vi: K1, K2, điểm nhỏ trong `docs/review/gd6-lan1.md` – commit `0922882`, `6fe5e47` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **ĐẠT – merge vào `main`.**

`npm test` 103/103 pass (tệp mồi trong `server/data/uploads` và `server/data/backups` còn nguyên), client build OK. Claude chạy lại bảng tính tay độc lập.

| Mục | Kết quả | Bằng chứng (tháng 08/2026, dữ liệu như lần 1) |
|---|---|---|
| Bảng tính tay | ✅ | Theo kho: XK K1 660.000, XK K2 456.000. Không theo kho: 667.059, 444.706, tồn 70 / 778.235 – không đổi so với lần 1 |
| K1 – CK nội bộ toàn công ty | ✅ | `period_item_costs` và NXT mặt hàng không theo kho: nhập 170 / 1.890.000, xuất 100 / 1.111.765. NXT toàn công ty của mặt hàng theo kho: nhập 170 / 1.890.000, xuất 100 / 1.116.000, tồn 70 / 774.000 (= 660.000 + 114.000). NXT lọc K1: nhập 150 / 1.650.000, xuất 90 / 990.000 (có CK đi); lọc K2: nhập 50 / 570.000 (có CK đến), xuất 40 / 456.000 |
| K2 – BR14 | ✅ | Chạy tháng 09 với phương pháp khác tháng 08 (theo kho → toàn công ty, toàn công ty → theo kho, cả chạy tất cả) → `BR14_COSTING_METHOD_LOCKED`, không ghi gì |
| Chữ ký 01-VT/02-VT | ✅ | Tiêu đề "Kế toán trưởng (Hoặc bộ phận có nhu cầu xuất)" xuống dòng, không còn chồng chữ |

Các mục "Đạt" ở lần 1 vẫn đạt; toàn bộ test cũ pass.
