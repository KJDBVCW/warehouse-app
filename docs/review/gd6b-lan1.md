# Kết quả kiểm tra GĐ6B – lần 1 (Claude, 25/11/2026)

Nhánh `gd6b-so-do-kho` – commit `98fe738` … `0c14b1b` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **CHƯA ĐẠT – chưa merge.** Cập nhật theo quyết định chủ dự án: bỏ cảm biến (H1), M365 nhân viên tự kết nối + sửa bảo mật (H2), 2 lỗi hiển thị (H3, H4), sơ đồ tổng quan dạng mặt bằng nhà máy (H5), vài điểm nhỏ. Phần lớn chức năng đạt.

`npm test` 112/112 pass (tệp mồi trong `server/data/uploads`, `server/data/backups` còn nguyên), client build OK, thêm `html5-qrcode` (đúng danh sách cho phép). Migration `012_` không sửa file cũ.
**Nâng cấp dữ liệu thật**: Claude tạo CSDL bằng mã `main` (kho NVL, kho phế liệu, khu cách ly, ô, mặt hàng, phiếu đã ghi sổ, tồn) rồi chạy mã GĐ6B → áp dụng `012`, không mất dòng nào, khóa ngoại sạch, `integrity_check` ok, khóa ngoại bật lại; kho `scrap` cũ hiển thị là Kho hủy, khu cách ly cũ giữ nguyên (đúng D2, D4).
Giao diện: Claude chạy ứng dụng, sinh sơ đồ 2 khu × 6 kệ × 5 tầng × 8 ngăn (480 ô), chụp màn hình 3 cấp.

## Đạt
| Mục | Bằng chứng |
|---|---|
| Tổng quan nhà máy | Mốc "CỔNG NHẬP – XUẤT", khối màu nổi theo loại kho, số ô / % / thanh tỷ lệ, chú giải loại kho + trạng thái ô, nền trắng |
| Mặt bằng | Đúng tỷ lệ, thước tỷ lệ, cửa nhập/xuất, lối đi ghi bề rộng, khu, kệ, tooltip, lọc theo mặt hàng / hết hạn / sai điều kiện |
| Mặt đứng kệ | Tầng + chiều cao bên trái, kệ đang chọn viền đỏ, ô ghi mã, hàng × SL, kích thước ô, nhãn QR kệ `RCK:` |
| Sinh sơ đồ | Mã `A-01-01-01`, 480 ô đúng số, có xem trước (Gemini test: xem trước không ghi, ô có tồn → `BR-LY2`) |
| Loại kho | NK thẳng vào kho hủy bị chặn; kho xử lý 4 hướng ra; đổi loại kho chỉ khi trống (Gemini test) |
| Điều kiện bảo quản | Hàng cần khô vào khu không đạt → `BR-ST1_STORAGE_CONDITION` |
| Cảm biến | Khóa sai → 401 `SENSOR_UNAUTHORIZED`; ghi tay kho không có quyền → 403; Gemini test băm khóa, bất thường, 3 chu kỳ/15 phút, việc ghi tay, không sửa/xóa |
| QR B1–B7, DS kiểm kê, Excel tải về | Gemini test đầy đủ |

## Lỗi phải sửa (đã cập nhật theo quyết định chủ dự án 22:42, 25/11/2026 – thay mọi bản trước)

### H1 – BỎ chức năng cảm biến
Bỏ toàn bộ Phần F. Gỡ route `/api/sensor-*`, `/api/sensors/*`, endpoint nhận số đo công khai, tab "Cảm biến T/H", cảnh báo cảm biến trên sơ đồ, test cảm biến. Không sửa `012_` – tạo `013_` xóa bảng cảm biến. **Giữ** Phần E (điều kiện bảo quản, `BR-ST1`) và nhiệt độ/độ ẩm **thiết kế** của khu (chỉ khai báo).

### H2 – BỎ kết nối Microsoft 365 (thay bằng vẽ Excel rồi tải lên)
Gỡ OAuth, Graph, token, `MS365_*` trong `.env.example`/config, màn hình kết nối, `docs/huong-dan/ket-noi-microsoft-365.md`, test M365; `013_` xóa bảng token/M365. Làm **Phần C mới** trong `docs/yeu-cau/gd6b-so-do-kho-va-qr.md` (tệp mẫu, tải lên, đối chiếu sheet Mặt bằng ↔ Kệ, lỗi theo địa chỉ ô, xem trước + xác nhận, lưu tệp mỗi lần tải, link hướng dẫn MISA) và **A4 mới** (tự sinh chỉ xuất tệp Excel, không ghi CSDL).

### H6 – Làm Phần G (POG có chức năng thật) trong `docs/yeu-cau/gd6b-so-do-kho-va-qr.md`
Quy cách đóng gói, sức chứa theo kiện, chặn vượt sức chứa và ngoài POG, Kho hàng mới, việc bổ sung hàng, báo cáo tuân thủ, soạn hàng/kiểm kê theo kiện. H4 (số khối theo số lượng) làm theo G1.

### H3 – Kệ trên mặt bằng tô màu sai mức đầy
Kệ đầy 60% (24/40 ô) tô màu **Gần đầy (≥ 80%)** vì đang lấy "trạng thái xấu nhất" của các ô. A0 mục 2: kệ tô **theo mức đầy** (≥ 80% gần đầy, 40–80% đang dùng, < 40% còn trống). Trạng thái đặc biệt (có lô hết hạn, sai điều kiện, khóa, chờ kiểm tra) hiện bằng **biểu tượng/viền cảnh báo** trên khối kệ, không đổi màu mức đầy. Chú giải cập nhật tương ứng.

### H4 – Khối hàng trên mặt đứng kệ không theo số lượng
Ô 200 kg, 600 kg, 950 kg đều vẽ **8 khối** giống nhau. A0 mục 3: số khối theo số lượng quy về đơn vị đóng gói (ví dụ bao 25 kg → 8 khối = 200 kg); quá nhiều thì vẽ tối đa N khối kèm "× số lượng". Mặt hàng không có đơn vị đóng gói → 1 khối, độ rộng theo % sức chứa ô.

### H5 – Sơ đồ tổng quan chỉ là danh sách kho, chưa giống mặt bằng nhà máy (chủ dự án yêu cầu 25/11/2026)
Hiện các kho xếp thành lưới thẻ. Yêu cầu: **mặt bằng khuôn viên nhà máy vẽ đúng tỷ lệ**, các kho nằm **đúng vị trí thực tế**, theo mẫu Claude đề xuất trong `docs/yeu-cau/gd6b-so-do-kho-va-qr.md` mục A0.1:
- Khai báo **khuôn viên** (dài, rộng – cm, trong thông tin doanh nghiệp), **cổng** (vị trí trên cạnh, bề rộng, nhãn), **đường nội bộ**, **bãi xe/container**, **khu nhận/xuất tạm ngoài trời** (vị trí, kích thước – chỉ để vẽ, không chứa hàng).
- Mỗi kho có **vị trí và kích thước trên khuôn viên** (x, y; dài/rộng lấy từ kích thước kho; xoay 0°/90°). Ràng buộc: nằm trong khuôn viên, không chồng nhau, không đè đường nội bộ (`BR-LY…`).
- Vẽ: nền trắng, viền khuôn viên, cổng như mốc "STAGE", đường nội bộ xám có nhãn, mỗi kho là **khối màu nổi theo loại kho** đúng hình dáng, trên khối: tên kho, % đang dùng, thanh tỷ lệ nhỏ, biểu tượng cảnh báo (có lô hết hạn / sai điều kiện / chờ xử lý); hướng Bắc + thước tỷ lệ; chú giải dưới. Bấm kho → mặt bằng kho (đã có).
- Kho **chưa đặt vị trí**: nằm ở khay "Chưa đặt vị trí" bên cạnh; người có quyền `CAT_WAREHOUSE update` **kéo thả** vào khuôn viên hoặc nhập số; lưu trong transaction, ghi nhật ký.

## Điểm nhỏ (sửa cùng lúc)
- `db/migrate.js`: `foreign_key_check` đang chạy **sau** khi đã commit migration → nếu vi phạm thì migration vẫn đã ghi. Chạy kiểm tra **trong** transaction, vi phạm thì rollback.
- NK thẳng vào kho hủy báo mã `BR-WH2_DISPOSAL_OUT_ONLY` – đổi mã/thông báo cho đúng chiều vào (ví dụ `BR-WH2_DISPOSAL_IN_TRANSFER_ONLY`).
- Mặt bằng: kệ hàng cuối khu B vẽ đè lên viền kho (lệch vài px) – kiểm tra làm tròn tỷ lệ.

## Tiêu chí đạt lần 2
1. H1–H5 và điểm nhỏ có test và pass; `npm test` toàn bộ pass; build OK; không đụng `server/data`.
2. Các mục "Đạt" vẫn đạt; nâng cấp CSDL từ `main` vẫn không mất dữ liệu.
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.

---
