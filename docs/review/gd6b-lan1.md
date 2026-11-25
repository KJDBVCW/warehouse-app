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

## Lỗi phải sửa

### H1 – BỎ chức năng cảm biến (chủ dự án quyết định 25/11/2026)
Thay cho lỗi H1 cũ (mất tín hiệu không tự phát hiện): **bỏ toàn bộ Phần F – cảm biến, ghi tay nhiệt độ/độ ẩm**.
- Gỡ route `/api/sensor-*`, `/api/sensors/*`, endpoint nhận số đo công khai, tab "Cảm biến T/H", cảnh báo cảm biến trên sơ đồ, test cảm biến.
- Bảng cảm biến đã tạo ở `012_`: **không sửa migration cũ**; tạo `013_` xóa các bảng cảm biến (chưa có dữ liệu thật). Ghi lại trong tiến độ.
- **Giữ** Phần E (điều kiện bảo quản của mặt hàng và kho/khu, chặn `BR-ST1`) và các trường nhiệt độ/độ ẩm **thiết kế** của khu (thông tin khai báo, không đo).

### H2 – NGHIÊM TRỌNG (bảo mật): Kết nối Microsoft 365 – nhân viên tự đăng nhập, phải kiểm tra `state`; luồng thật đang hỏng
Chủ dự án chốt: **có màn hình để từng nhân viên tự đăng nhập kết nối Microsoft 365 của mình**, kèm hướng dẫn.
- `POST /api/ms365/callback` hiện chỉ nhận `code`, **không kiểm tra `state`** → kẻ xấu có thể khiến người dùng liên kết vào tài khoản Microsoft của kẻ xấu. `state` hiện là HMAC cố định theo user → dùng lại được mãi.
- `MS365_REDIRECT_URI` mặc định trỏ `/api/integrations/microsoft365/callback` – **không có route** → kết nối thật lỗi, chỉ chạy với Graph giả lập.
Sửa:
- **Màn hình "Kết nối Microsoft 365"** (Tài khoản ▸ Kết nối Microsoft 365, và nút "Excel Online" trên Sơ đồ kho): trạng thái (chưa cấu hình / chưa kết nối / đã kết nối: email), nút **Kết nối**, **Ngắt kết nối**, liên kết **Hướng dẫn** mở `docs/huong-dan/ket-noi-microsoft-365.md` (hiển thị trong ứng dụng). Chưa cấu hình trên máy chủ → hiện "Quản trị chưa cấu hình kết nối Microsoft 365" + hướng dẫn Phần 1.
- **Trang web `/ms365/callback`** của ứng dụng đọc `code` + `state` từ địa chỉ rồi gọi API; mặc định `MS365_REDIRECT_URI=<địa chỉ ứng dụng>/ms365/callback`.
- `state` **ngẫu nhiên**, lưu kèm user + hạn **10 phút**, **dùng một lần**; callback bắt buộc `state` khớp đúng user đang đăng nhập; sai/hết hạn/đã dùng → từ chối, ghi nhật ký.
- Khóa mã hóa token: biến riêng **`MS365_TOKEN_KEY`** (bắt buộc khi bật M365), không suy ra từ `JWT_SECRET`. Thêm vào `.env.example`.
- Test: state sai, dùng lại, của user khác, hết hạn; chưa cấu hình; ngắt kết nối xóa token.
- Hướng dẫn đã có sẵn: `docs/huong-dan/ket-noi-microsoft-365.md` (Claude soạn) – cập nhật nếu tên menu/route thực tế khác.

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

## Bổ sung theo chủ dự án (25/11/2026, sau khi xem ảnh giao diện)

### H5 – Sơ đồ tổng quan phải là **bản vẽ khuôn viên nhà máy**, không phải danh sách thẻ kho
Hiện trang tổng quan chỉ xếp các kho thành lưới thẻ. Yêu cầu: vẽ **mặt bằng khuôn viên** đúng tỷ lệ như mẫu sơ đồ chỗ ngồi đã duyệt:
- Thiết lập doanh nghiệp thêm **kích thước khuôn viên** (cm), **cổng** (vị trí trên cạnh, bề rộng, tên), **đường nội bộ / bãi xe / khu nhận – xuất** (hình chữ nhật, chỉ để vẽ).
- Mỗi kho có **vị trí x, y trên khuôn viên** (kích thước dùng chiều dài/rộng kho đã có) và hướng xoay 0/90°.
- Vẽ: khối kho đúng vị trí và tỷ lệ, màu theo loại kho, khối nổi; tên kho, số ô, % đang dùng trên khối; cổng là mốc ở cạnh khuôn viên; thước tỷ lệ; chú giải dưới.
- Kho **chưa đặt vị trí** → hiện ở khay "Chưa đặt vị trí" bên cạnh bản vẽ.
- Người có quyền `CAT_WAREHOUSE update` **kéo thả** khối kho hoặc nhập số để đặt vị trí; chặn chồng lấn và nằm ngoài khuôn viên; ghi nhật ký trước/sau.
- Bấm khối kho → mặt bằng kho như hiện tại.

### H1 – **Bỏ hoàn toàn cảm biến** (chủ dự án quyết định) – thay cho yêu cầu sửa H1 ở trên
- Bỏ Phần F: danh mục thiết bị đo, API nhận số đo, mất tín hiệu, việc ghi tay, cảnh báo, tab "Cảm biến T/H", các route/màn hình liên quan, test liên quan.
- CSDL: **không sửa migration 012**; thêm migration mới `013_` xóa các bảng cảm biến (đang chưa có dữ liệu thật). Không xóa gì khác.
- **Giữ** Phần E (điều kiện bảo quản – khai báo và chặn `BR-ST1`).
- Cập nhật `docs/yeu-cau/gd6b-so-do-kho-va-qr.md` ghi Phần F đã bỏ.

### H2 – Giữ kết nối Microsoft 365, nhân viên tự làm theo hướng dẫn
- Vẫn phải sửa H2 (state ngẫu nhiên dùng một lần, có hạn; trang `/ms365/callback` của ứng dụng web; `MS365_TOKEN_KEY` riêng).
- Hướng dẫn cho quản trị viên và nhân viên: `docs/huong-dan/ket-noi-microsoft-365.md`. Giao diện và thông báo trong phần mềm phải **khớp đúng các bước, tên nút** trong hướng dẫn này (Kết nối Microsoft 365, Xuất lên Excel Online, Mở trong Excel, Lấy thay đổi từ Excel, Xác nhận, Tải tệp Excel về máy, Nạp tệp Excel, Ngắt kết nối); trong Drawer Excel Online có liên kết "Xem hướng dẫn". `server/.env.example` cập nhật theo hướng dẫn (redirect URI mặc định `http://localhost:5173/ms365/callback`, thêm `MS365_TOKEN_KEY`).

---

## CẬP NHẬT SAU KIỂM TRA (25/11/2026) – chủ dự án đổi yêu cầu
Đọc lại phần **"CẬP NHẬT 25/11/2026"** ở đầu `docs/yeu-cau/gd6b-so-do-kho-va-qr.md` (đã merge vào nhánh này). Hệ quả với danh sách lỗi trên:
- **H1 (cảm biến)**: không sửa – **gỡ toàn bộ phần cảm biến** (Phần F đã bỏ).
- **H2 (Microsoft 365)**: không sửa – **gỡ toàn bộ kết nối Microsoft 365** (Phần C cũ đã bỏ). Thay bằng **vẽ Excel rồi tải lên** (Phần C mới).
- **H3, H4, điểm nhỏ**: vẫn phải sửa.
- **Việc mới**: Phần C mới (tệp mẫu, tải lên, đối chiếu sheet Mặt bằng ↔ Kệ, lỗi theo địa chỉ ô, xem trước, lưu tệp mỗi lần, link hướng dẫn MISA); A4 tự sinh chỉ xuất Excel; A2 sơ đồ nhà máy theo vị trí thật + kéo thả.
- Migration `012_` chưa vào `main` → sửa trực tiếp để bỏ bảng cảm biến/M365.
