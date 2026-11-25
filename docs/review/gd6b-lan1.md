# Kết quả kiểm tra GĐ6B – lần 1 (Claude, 25/11/2026)

Nhánh `gd6b-so-do-kho` – commit `98fe738` … `0c14b1b` `[SAN-SANG-KIEM-TRA]`.
Kết luận: **CHƯA ĐẠT – chưa merge.** 2 lỗi nghiêm trọng, 2 lỗi phải sửa, vài điểm nhỏ. Phần lớn chức năng đạt.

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

## Lỗi phải sửa

### H1 – NGHIÊM TRỌNG: "Mất tín hiệu" không bao giờ tự phát hiện; người dùng thường giả được thời gian
- Không có tác vụ nền nào kiểm tra tín hiệu: trạng thái chỉ đổi khi ai đó gọi `POST /api/sensors/check-signals`. Thực tế cảm biến hỏng mà không ai bấm → không cảnh báo, không sinh việc ghi tay (trái F).
- API đó nhận `nowIso` từ người dùng chỉ có quyền **xem** (`CAT_WAREHOUSE view`): Claude gọi bằng nhân viên kho với `2099-01-01` → 200, làm đổi trạng thái/việc ghi tay theo thời gian giả (sai dữ liệu truy vết).
Sửa: server tự chạy kiểm tra **mỗi phút** (bật khi chạy thật, tắt khi test – test gọi hàm nội bộ với thời gian giả). API thủ công (nếu giữ) chỉ cho quyền `CAT_WAREHOUSE update`, **luôn dùng giờ máy chủ**, không nhận `nowIso`; ghi nhật ký.

### H2 – NGHIÊM TRỌNG (bảo mật): Kết nối Microsoft 365 không kiểm tra `state`, luồng thật không chạy
- `POST /api/ms365/callback` chỉ nhận `code`, **không kiểm tra `state`** → kẻ xấu có thể khiến người dùng liên kết vào tài khoản Microsoft của kẻ xấu (người dùng xuất/nhập sơ đồ vào tệp do kẻ xấu kiểm soát).
- `state` hiện là HMAC cố định theo user → dùng lại được mãi.
- `MS365_REDIRECT_URI` mặc định `/api/integrations/microsoft365/callback` (GET) **không có route nào** → sau khi đăng nhập Microsoft người dùng gặp trang lỗi; chỉ chạy được với Graph giả lập trong test.
Sửa: `state` ngẫu nhiên, lưu kèm user + hạn 10 phút, **dùng một lần**; callback bắt buộc `state` khớp đúng user, sai/hết hạn → từ chối, ghi nhật ký. Redirect URI trỏ tới **trang của ứng dụng web** (ví dụ `/ms365/callback`) đọc `code` + `state` rồi gọi API. Khóa mã hóa token dùng biến riêng `MS365_TOKEN_KEY` (bắt buộc khi bật M365) thay vì suy ra từ `JWT_SECRET` (đổi JWT không làm hỏng token, và ngược lại). Test: state sai, state dùng lại, state của user khác, hết hạn.

### H3 – Kệ trên mặt bằng tô màu sai mức đầy
Kệ đầy 60% (24/40 ô) tô màu **Gần đầy (≥ 80%)** vì đang lấy "trạng thái xấu nhất" của các ô. A0 mục 2: kệ tô **theo mức đầy** (≥ 80% gần đầy, 40–80% đang dùng, < 40% còn trống). Trạng thái đặc biệt (có lô hết hạn, sai điều kiện, khóa, chờ kiểm tra) hiện bằng **biểu tượng/viền cảnh báo** trên khối kệ, không đổi màu mức đầy. Chú giải cập nhật tương ứng.

### H4 – Khối hàng trên mặt đứng kệ không theo số lượng
Ô 200 kg, 600 kg, 950 kg đều vẽ **8 khối** giống nhau. A0 mục 3: số khối theo số lượng quy về đơn vị đóng gói (ví dụ bao 25 kg → 8 khối = 200 kg); quá nhiều thì vẽ tối đa N khối kèm "× số lượng". Mặt hàng không có đơn vị đóng gói → 1 khối, độ rộng theo % sức chứa ô.

## Điểm nhỏ (sửa cùng lúc)
- `db/migrate.js`: `foreign_key_check` đang chạy **sau** khi đã commit migration → nếu vi phạm thì migration vẫn đã ghi. Chạy kiểm tra **trong** transaction, vi phạm thì rollback.
- NK thẳng vào kho hủy báo mã `BR-WH2_DISPOSAL_OUT_ONLY` – đổi mã/thông báo cho đúng chiều vào (ví dụ `BR-WH2_DISPOSAL_IN_TRANSFER_ONLY`).
- Mặt bằng: kệ hàng cuối khu B vẽ đè lên viền kho (lệch vài px) – kiểm tra làm tròn tỷ lệ.

## Tiêu chí đạt lần 2
1. H1–H4 và điểm nhỏ có test và pass; `npm test` toàn bộ pass; build OK; không đụng `server/data`.
2. Các mục "Đạt" vẫn đạt; nâng cấp CSDL từ `main` vẫn không mất dữ liệu.
3. Commit cuối có `[SAN-SANG-KIEM-TRA]`.
