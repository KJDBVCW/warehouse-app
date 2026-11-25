# GĐ6B – Sơ đồ kho (POG layout) và QR trong vận hành kho

Chủ dự án yêu cầu ngày 25/11/2026. **Làm sau khi GĐ6 đạt kiểm tra lần 2 và đã merge `main`, trước GĐ7.** Nhánh: `gd6b-so-do-kho`.

Tham khảo cách vẽ sơ đồ kho bằng Excel của MISA AMIS: https://amis.misa.vn/236409/ve-so-do-kho-hang-trong-excel/ (khảo sát mặt bằng, mã vị trí thống nhất, sheet sơ đồ tách sheet dữ liệu, bảng màu có chú giải, đánh dấu cửa và lối đi, giữ sơ đồ đơn giản).

Áp dụng toàn bộ nguyên tắc `GEMINI.md` mục 2 (không tự thêm; quản lý chặt, rủi ro thấp; truy vết) và mục 6 (lệnh cấm, dấu `[SAN-SANG-KIEM-TRA]`). Migration mới (`012_…`), không sửa migration cũ. Không thêm thư viện ngoài danh sách; được dùng `html5-qrcode` (đã có trong kế hoạch, dùng cho camera máy tính bảng).

---

## Phần A – Sơ đồ kho (POG layout)

### A0. Mẫu giao diện (chủ dự án đã xem và chốt 25/11/2026)
Phong cách chung: **nền trắng**, khối màu nổi (mỗi khối có cạnh bóng đậm cùng màu, tạo cảm giác 3D, rê chuột khối nhích lên), có **mốc định hướng** ở trên cùng và **bảng chú giải bo tròn** ở dưới (màu + tên + số liệu ngắn) – kiểu sơ đồ chỗ ngồi sự kiện.

1. **Tổng quan nhà máy** – **bản vẽ khuôn viên nhà máy đúng tỷ lệ** (không phải danh sách thẻ; xem `docs/review/gd6b-lan1.md` H5): cổng là mốc trên cạnh khuôn viên; mỗi kho/khu tạm là một khối **đặt đúng vị trí**, **tô màu theo loại kho** (NVL, thành phẩm, hàng hóa, kho xử lý, kho tái chế, kho hủy, khu nhận hàng, khu xuất hàng; bãi xe/container không chứa hàng). Trên khối: tên kho (chữ lớn), số ô, % đang dùng, lưu ý ngắn (gần đầy, số lô chờ xử lý/chờ hủy). Chú giải dưới: màu – loại kho – số ô · %. Bấm khối → cấp 2. Màu loại kho dùng thống nhất ở mọi màn hình.
2. **Bên trong kho** (mặt bằng đúng tỷ lệ): mốc trên cùng "CỬA NHẬP", "CỬA XUẤT" (theo vị trí cửa khai báo); khu tô theo loại khu; **kệ tô theo mức đầy** (gần đầy ≥ 80% · đang dùng · còn trống < 40%; lô chờ kiểm tra; lô hết hạn/sai điều kiện bảo quản); lối đi màu xám ghi bề rộng; ô sàn; trên khối kệ ghi mã kệ, tầng × ngăn, % đầy. Chú giải dưới. Bấm kệ → cấp 3.
3. **Mặt đứng kệ – kiểu planogram** (nhìn chính diện):
   - Thước bên trái ghi **số tầng và chiều cao từng tầng (cm)**; các **khoang kệ đặt cạnh nhau**, tên trên đầu (ví dụ `A-01 · 2/4`), **khoang đang chọn viền đỏ**; thước chiều rộng khoang (cm) dưới mỗi khoang.
   - Hàng trên từng tầng vẽ bằng **khối màu** (không dùng ảnh sản phẩm): bao = khối bo tròn, thùng = khối vuông, số khối theo số lượng (quy về đơn vị đóng gói), mỗi mặt hàng một màu cố định, ghi mã hàng × số lượng; tầng trống ghi "Trống"; ô vuông nhỏ góc tầng = nhãn QR ô. Chú giải màu – mã – tên – quy cách dưới sơ đồ.
   - Ô có POG cố định đang trống: viền nét đứt. Bấm vào tầng/ô → cấp 4.
4. **Chi tiết ô**: kích thước, vị trí (tầng, ngăn), sức chứa và % đang dùng, hàng + lô + HSD + SL, POG cố định, mã QR `LOC:`; nút In nhãn QR ô, Thẻ kho, Danh sách kiểm kê của kệ.

### A1. Dữ liệu kích thước (đơn vị: **cm, số nguyên**)
| Đối tượng | Thêm |
|---|---|
| Kho | chiều dài, chiều rộng mặt bằng; màu hiển thị |
| Khu | vị trí và kích thước trên mặt bằng kho (x, y, dài, rộng); màu theo loại khu |
| **Kệ** (bảng mới `racks`) | thuộc khu; mã kệ; vị trí và kích thước trên mặt bằng (x, y, dài, sâu), hướng (ngang/dọc), chiều cao; số tầng; số ngăn mỗi tầng |
| Ô | thuộc kệ (tầng, ngăn) **hoặc** ô sàn (vị trí x, y riêng); kích thước ô (rộng, sâu, cao) |
| Cửa, lối đi | cửa nhập, cửa xuất (vị trí trên cạnh kho, bề rộng); lối đi chính/phụ (vị trí, kích thước) – chỉ để vẽ, không chứa hàng |

Ràng buộc (chặn khi lưu, mã lỗi `BR-LY…`):
- Khu nằm trong mặt bằng kho; kệ nằm trong khu; các khu không chồng nhau; các kệ không chồng nhau; ô của kệ không vượt kích thước kệ.
- **Không thu nhỏ** kho/khu/kệ làm đối tượng bên trong nằm ra ngoài.
- Ô **đang có tồn hoặc đã có phát sinh**: không đổi mã, không chuyển sang kệ/khu khác, không xóa (BR-V3, BR11) – chỉ được đổi kích thước nếu vẫn hợp lệ.
- Mọi thay đổi bố cục ghi nhật ký trước/sau trong cùng transaction.

### A2. Trang đầu – sơ đồ tổng quan các kho
- Mỗi kho (chỉ kho được phân quyền) là một khối màu, kèm: số ô, % ô đang dùng, số ô khóa.
- Màu theo **trạng thái ô** (chú giải luôn hiện, dùng thống nhất ở mọi màn hình và tệp Excel): Trống · Đang dùng · Gần đầy (≥ 80% sức chứa, chỉ ô đo được sức chứa) · Có lô Chờ kiểm tra · Có lô hết hạn · Khóa · Sai điều kiện bảo quản. Lối đi màu xám. Ô có POG cố định nhưng đang trống: viền nét đứt. Màu chỉ phản ánh dữ liệu trong phần mềm – sơ đồ tự cập nhật theo mỗi lần ghi sổ, không cần sửa tay.
- **Bấm vào khối kho → mở rộng** sơ đồ mặt bằng kho đó.

### A3. Mặt bằng kho → kệ → ô
- **Mặt bằng** (nhìn từ trên, vẽ đúng tỷ lệ kích thước): khu (màu theo loại khu), kệ, ô sàn, lối đi; thước tỷ lệ; phóng to/thu nhỏ.
- **Bấm kệ → mặt đứng kệ** (nhìn chính diện): lưới tầng × ngăn, mỗi ô tô màu theo trạng thái, hiện mã ô, mặt hàng/lô chính, **kích thước ô**.
- **Bấm ô → chi tiết**: kích thước, sức chứa, mặt hàng + lô + HSD + SL đang có, POG cố định, trạng thái, nút in nhãn QR ô, liên kết thẻ kho.
- Lọc/tô sáng: theo mặt hàng (ô nào đang chứa / POG của mặt hàng), theo lô, lô sắp hết hạn – **chưa có ngưỡng ngày** (SRS mục 10) nên chỉ tô lô **đã hết hạn**.
- Xem: quyền `CAT_WAREHOUSE view` + quyền kho. Sửa bố cục: `CAT_WAREHOUSE update` + quyền kho.

### A4. Thay đổi kích thước kho và sinh sơ đồ (POG layout)
- Màn hình "Sinh sơ đồ": nhập kích thước kho, chọn khu; nhập **kích thước kệ, số tầng, số ngăn, kích thước ô, bề rộng lối đi** (bắt buộc nhập – **không tự đặt giá trị mặc định**), hướng kệ.
- Hệ thống tính số kệ xếp vừa và **hiện bản xem trước** (vẽ trên mặt bằng, số kệ, số ô sẽ tạo, ô sẽ ngừng dùng) – chưa ghi gì.
- Bấm Xác nhận mới ghi, trong **một transaction**:
  - Tạo kệ và ô mới; mã ô sinh theo cấu trúc thống nhất **Khu–Kệ–Tầng–Ngăn** `<mã khu>-<kệ 2 số>-<tầng 2 số>-<ngăn 2 số>` (ví dụ `A-01-02-03`; QR `LOC:<mã kho>/A-01-02-03` đã gồm mã kho), không trùng mã có sẵn.
  - Ô cũ **còn trống và chưa từng phát sinh** mà không còn chỗ trong bố cục mới → chuyển **Ngừng theo dõi** (không xóa).
  - Ô **có tồn hoặc đã phát sinh** mà không còn chỗ → **chặn**, liệt kê ô cần chuyển hàng trước (`BR-LY2_BIN_IN_USE`).
- Sau khi sinh: được gán POG cho ô mới; in nhãn QR hàng loạt cho ô mới.

### A5. Danh sách in phục vụ kiểm kê
- Từ sơ đồ (chọn kho / khu / kệ) hoặc từ **phiếu kiểm kê đã chụp tồn**: in PDF và xuất Excel.
- Sắp theo **đường đi**: khu → kệ → tầng → ngăn.
- Cột: STT, mã ô (kèm **QR ô**), mã hàng, tên hàng, lô, HSD, ĐVT, **SL đếm (để trống)**, ghi chú, chữ ký người đếm / người kiểm tra, ngày.
- Mặc định **đếm mù – không in SL sổ sách** (giảm sai lệch do nhìn số sổ). Tùy chọn in SL sổ sách chỉ người có quyền `STOCKTAKE approve`; bản in ghi rõ "Có SL sổ sách".
- In từ phiếu kiểm kê: dùng số liệu đã chụp, đầu trang có số phiếu kiểm kê và QR `DOC:<số phiếu>`; file Excel in ra **nhập ngược lại được** bằng mẫu `stocktake-counts` đã có.
- Quyền: `STOCKTAKE view` + quyền kho. Mỗi lần in ghi nhật ký (ai, phạm vi, có SL sổ sách hay không).

---

## Phần B – QR trong vận hành kho

Định dạng giữ nguyên: `LOC:<kho>/<ô>`, `ITM:<mã hàng>`, `LOT:<mã hàng>/<số lô>`, `DOC:<số chứng từ>`. Thêm `RCK:<kho>/<kệ>` cho nhãn kệ. Máy quét USB gõ vào ô quét như bàn phím; máy tính bảng dùng camera (`html5-qrcode`).

| # | Tình huống | Quét | Hệ thống làm |
|---|---|---|---|
| B1 | Tra cứu nhanh (ô quét chung, đã có) | LOC / RCK / ITM / LOT / DOC | Ô: hàng đang chứa; kệ: mặt đứng kệ; hàng: tồn theo ô; lô: tồn + truy xuất; phiếu: mở phiếu. **Thêm: tô sáng vị trí trên sơ đồ kho** |
| B2 | Nhập kho – cất hàng | ITM/LOT rồi LOC | Thêm/chọn dòng, điền ô. Ô khác gợi ý Putaway/POG → cảnh báo, ô khóa/khác kho → chặn |
| B3 | Xuất kho – soạn hàng | Danh sách soạn theo đường đi (FEFO); quét LOC rồi LOT/ITM từng dòng | Đánh dấu dòng **đã quét xác nhận**; sai ô / sai lô / lô khóa, hết hạn → báo lỗi ngay, không đánh dấu |
| B4 | Nhận chuyển kho | DOC rồi LOC từng dòng | Mở phiếu, điền ô đến, nhập SL thực nhận (đã có phần mở phiếu) |
| B5 | Kiểm kê | LOC → danh sách hàng trong ô; LOT/ITM → nhập SL đếm | Hàng không có trong danh sách chụp tồn → thêm dòng "phát sinh khi đếm" (SL sổ sách 0) |
| B6 | Chuyển vị trí trong kho | LOC đi → LOT/ITM → LOC đến | Tạo nháp phiếu chuyển vị trí |
| B7 | In nhãn | – | Nhãn ô, **nhãn kệ (mới)**, nhãn lô, nhãn mặt hàng; **in QR `DOC:` trên 01-VT, 02-VT** |

Quy tắc chung:
- Quét chỉ **điền dữ liệu / xác nhận**; không tự gửi duyệt, không tự ghi sổ.
- Mỗi lần quét xác nhận ở B3, B5 lưu vết (ai, lúc nào, mã quét) để truy vết.
- **Không bắt buộc** quét xác nhận đủ dòng trước khi gửi duyệt (chưa có yêu cầu – nếu cần bắt buộc thì ghi câu hỏi); phiếu hiện rõ "x/y dòng đã quét".
- Quét mã không có quyền kho → không hiện dữ liệu (BR17).
- Trang **"Hướng dẫn QR"** trong phân hệ Hàng hóa và kho: sơ đồ 7 tình huống trên (kiểu sơ đồ giống trang Quy trình), mỗi tình huống mở đúng màn hình.

---

## Phần C – Sơ đồ kho trên Excel Online (Microsoft 365) – chủ dự án chốt 25/11/2026

Người dùng xem và sửa sơ đồ kho bằng **Excel Online của tài khoản Microsoft 365 công ty** mà họ đăng nhập.
- **Kết nối**: mỗi người dùng tự liên kết tài khoản Microsoft 365 của mình (đăng nhập Microsoft, cấp quyền truy cập tệp). Cần quản trị viên Microsoft 365 của công ty đăng ký ứng dụng và cấp quyền – thông tin kết nối (tenant, client id, secret) đặt trong `server/.env`, **không ghi vào mã nguồn, không ghi nhật ký**. Token của người dùng lưu mã hóa, thu hồi được. Gọi Microsoft Graph bằng `fetch` có sẵn của Node; **cần thư viện xác thực Microsoft thì hỏi chủ dự án trước** (mục 2.5).
- **Xuất sơ đồ đề xuất ra Excel**: tạo tệp trong thư mục OneDrive/SharePoint do quản trị chỉ định, gồm:
  - sheet **Khu**, **Kệ**, **Ô**: bảng số liệu (mã, vị trí x/y, kích thước, tầng, ngăn, loại, trạng thái) – đây là phần **được sửa và đọc ngược lại**;
  - sheet **Sơ đồ**: lưới ô tô màu vẽ mặt bằng và mặt đứng kệ theo tỷ lệ – **chỉ để xem, in**; phần mềm không đọc ngược sheet này (vẽ lại mỗi lần xuất).
- **Đọc thay đổi từ Excel**: không tự áp dụng. Người có quyền `CAT_WAREHOUSE update` + quyền kho bấm "Lấy thay đổi từ Excel" → phần mềm đọc tệp, **kiểm tra toàn bộ ràng buộc A1/A4** (chồng lấn, nằm ngoài, ô có tồn/đã phát sinh…), hiện **bản so sánh trước/sau** kèm người sửa cuối trên Excel và thời điểm → bấm Xác nhận mới ghi, trong một transaction; lỗi ở bất kỳ dòng nào thì không ghi gì và liệt kê lỗi theo dòng.
- Lưu bản tệp Excel đã đọc (như TV6) và ghi nhật ký: ai lấy, từ tệp nào, phiên bản nào, thay đổi gì.
- Người sửa được tệp Excel là do quyền chia sẻ trên Microsoft 365; **quyền áp dụng vào phần mềm** vẫn theo phân quyền của phần mềm.
- Mất kết nối Microsoft 365: phần mềm vẫn chạy bình thường, chỉ chức năng Excel Online báo không khả dụng. Có thêm nút **tải tệp Excel về máy** (cùng định dạng) để dự phòng.

## Phần D – Loại kho: Kho xử lý, Kho hủy, Kho phế liệu tái chế – chủ dự án chốt 25/11/2026

1. **Khu cách ly → Kho xử lý** (loại kho mới): hàng lỗi, hàng khách trả, hàng chưa đạt kiểm tra. Hàng ra khỏi kho xử lý **chỉ theo 4 cách xử lý**:
   - **Bán** (XK `sales` theo đơn bán – lô "Chờ kiểm tra"/khóa vẫn bị chặn theo B4 cho đến khi đổi trạng thái lô);
   - **Trả nhà cung cấp** (XK `supplier_return`);
   - **Chuyển về kho thường khi kiểm tra đạt** (CK; bắt buộc ghi kết quả kiểm tra + đính kèm biên bản nếu có);
   - **Chuyển sang kho hủy** (CK).
   - Mọi lý do xuất/chuyển khác từ kho xử lý bị chặn (`BR-WH1_PROCESSING_OUT_NOT_ALLOWED`).
   - Loại khu "cách ly" đã có: giữ dữ liệu cũ, **không cho tạo mới**.
2. **Kho phế liệu → Kho hủy**: **chỉ xuất hủy** (XK `disposal`); hàng vào kho hủy chỉ bằng chuyển kho hoặc phiếu xử lý. Không xuất bán, không xuất sản xuất (`BR-WH2_DISPOSAL_OUT_ONLY`).
3. **Kho phế liệu tái chế** (loại kho mới): nhận phế liệu từ lệnh sản xuất (NK `production_scrap`) và là nơi **xuất phế liệu nghiền lại làm NVL** cho lệnh sản xuất. Các chỗ trong mã nguồn đang dựa vào loại kho `scrap` cho tái chế (nhập phế liệu từ LSX, xuất NVL từ kho phế liệu, gợi ý Putaway khu phế liệu) **chuyển sang loại kho tái chế**.
4. Đổi loại của kho đã có: chỉ được khi kho **không còn tồn và không có phiếu đang mở**; ghi nhật ký. Không tự động chuyển đổi dữ liệu cũ.

## Phần E – Điều kiện bảo quản – chủ dự án chốt **chặn** 25/11/2026
- **Mặt hàng**: yêu cầu bảo quản (chọn nhiều): khô ráo/kiểm soát độ ẩm, tránh nắng – nhiệt, hàng dễ cháy, hóa chất; nhiệt độ tối đa, độ ẩm tối đa (không bắt buộc, theo hướng dẫn nhà sản xuất – **không tự đặt giá trị**).
- **Kho / khu**: khả năng đáp ứng (cùng danh sách) và nhiệt độ, độ ẩm thiết kế.
- **Chặn** lưu, gửi duyệt, ghi sổ, nhận chuyển kho, sinh sơ đồ/POG khi ô thuộc khu không đáp ứng đủ yêu cầu của mặt hàng (`BR-ST1_STORAGE_CONDITION`); Putaway chỉ gợi ý ô đạt. Thông báo nêu rõ thiếu điều kiện nào.
- Sơ đồ kho: lọc "hàng đang để sai điều kiện" (hàng đã nằm sẵn trước khi khai báo điều kiện) – chỉ hiện, không tự chuyển.

## Phần F – ĐÃ BỎ (chủ dự án quyết định 25/11/2026 – không làm cảm biến). Nội dung dưới chỉ giữ để tham khảo, KHÔNG làm

### (Đã bỏ) Cảm biến nhiệt độ, độ ẩm và ghi tay dự phòng
- Danh mục **thiết bị đo**: mã, tên, gắn với kho/khu, **chu kỳ gửi (phút)**, trạng thái; mỗi thiết bị một **khóa API riêng** (chỉ hiện một lần khi tạo, lưu dạng băm, thu hồi được).
- API nhận số đo: `POST /api/sensor-readings` (khóa API của thiết bị; thời điểm đo, nhiệt độ, độ ẩm). Chặn số đo trùng, thời điểm tương lai. Không có API sửa/xóa số đo.
- **Số đo bất thường về vật lý** (ngoài dải đo của thiết bị khai báo) → đánh dấu "nghi thiết bị lỗi", không dùng để cảnh báo vượt ngưỡng, báo như mất tín hiệu.
- **Mất tín hiệu** (đề xuất ít rủi ro): quá **3 chu kỳ gửi liên tiếp** không nhận được số đo, **và không quá 15 phút** kể từ số đo cuối – lấy mốc nào đến trước → khu chuyển trạng thái "Mất tín hiệu", cảnh báo cho thủ kho kho đó.
- **Ghi tay khi cảm biến hỏng / mất tín hiệu**: trong thời gian khu mất tín hiệu, hệ thống tạo việc **"Cần ghi tay"** cho thủ kho kho đó:
  - Thủ kho nhập số đo tay (nhiệt độ, độ ẩm, thời điểm đo, ghi chú, có thể đính kèm ảnh nhiệt kế); lưu nguồn = **ghi tay**, người ghi, lúc ghi; không sửa/xóa được, chỉ thêm bản điều chỉnh có lý do.
  - Tần suất ghi tay: **2 giờ một lần trong giờ làm việc** (chủ dự án chốt 25/11/2026; giờ làm việc lấy theo thiết lập doanh nghiệp – chưa có thì ghi câu hỏi). Quá hạn chưa ghi → cảnh báo lên Trưởng kho.
  - Lý do giữ ghi tay: không để khoảng trống dữ liệu điều kiện bảo quản – phát hiện kịp hạt hút ẩm bị ẩm, có bằng chứng khi khiếu nại chất lượng / đánh giá ISO, truy vết lô lỗi.
  - Số đo tay cũng được so với ngưỡng như số đo cảm biến.
  - Khi cảm biến gửi lại số đo hợp lệ → hết "Mất tín hiệu", dừng việc ghi tay; lịch sử ghi rõ khoảng thời gian dùng ghi tay.
- Ngưỡng cảnh báo lấy từ điều kiện thiết kế của khu (Phần E). Vượt ngưỡng → cảnh báo trên sơ đồ kho và danh sách cảnh báo.
- Biểu đồ nhiệt độ, độ ẩm theo khu, phân biệt điểm đo cảm biến và ghi tay (GĐ7 có Recharts).
- **Chưa biết loại thiết bị và cách thiết bị gửi dữ liệu** → GĐ6B làm API nhận + công cụ giả lập gửi số đo để test; nối thiết bị thật khi chủ dự án cung cấp thông tin thiết bị.

---

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
- [ ] Ràng buộc kích thước: chồng lấn, nằm ngoài, thu nhỏ làm rơi đối tượng → bị chặn; ô có tồn/đã phát sinh không xóa, không đổi mã, không chuyển kệ.
- [ ] Giao diện đúng mẫu A0 (nền trắng, khối màu nổi, mốc cổng/cửa, chú giải; tổng quan màu theo loại kho; mặt đứng kệ kiểu planogram có chiều cao tầng, khoang chọn viền đỏ, khối màu theo số lượng); trang tổng quan đúng số liệu; bấm kho → mặt bằng đúng tỷ lệ → kệ → mặt đứng → ô chi tiết đúng số liệu tồn.
- [ ] Sinh sơ đồ: xem trước không ghi gì; xác nhận tạo đúng số kệ/ô, mã không trùng; ô trống chưa phát sinh → Ngừng theo dõi; ô có tồn → `BR-LY2`, không ghi gì.
- [ ] Danh sách kiểm kê: đúng thứ tự đường đi, mặc định không có SL sổ sách, có QR ô; Excel nhập ngược lại được; có nhật ký.
- [ ] B1–B7 chạy được bằng ô quét (giả lập máy quét USB) và camera; quét sai ô/lô ở B3 báo lỗi; không tự ghi sổ; có lưu vết quét.
- [ ] Excel Online: xuất tệp có sheet số liệu + sheet sơ đồ; lấy thay đổi có so sánh trước/sau, kiểm tra ràng buộc, sai một dòng không ghi gì; không có bí mật trong mã nguồn/nhật ký; mất kết nối vẫn tải tệp về máy được (test dùng Graph giả lập, không gọi Microsoft thật).
- [ ] Kho xử lý chỉ ra theo 4 cách xử lý; khu cách ly không tạo mới được; kho hủy chỉ xuất hủy; phế liệu tái chế nhập/xuất ở kho tái chế, LSX vẫn chạy trọn vòng; đổi loại kho chỉ khi kho trống.
- [ ] Điều kiện bảo quản chặn đúng ở lưu/gửi duyệt/ghi sổ/nhận CK/sinh sơ đồ; Putaway chỉ gợi ý ô đạt.
- [ ] Cảm biến: khóa API băm, nhận số đo, cảnh báo vượt ngưỡng; số đo bất thường bị đánh dấu; mất tín hiệu đúng mốc (3 chu kỳ / 15 phút); việc ghi tay sinh ra và kết thúc đúng; số đo tay không sửa/xóa được; không có API sửa/xóa số đo.
- [ ] Mọi quy tắc GĐ3–GĐ6 vẫn đúng; `npm test` toàn bộ pass (có test mới); build OK; `npm test` không đụng `server/data`.

## Quyết định của Claude khi soạn – chủ dự án xác nhận sau
1. Đơn vị kích thước: cm, số nguyên.
2. Thông số sinh sơ đồ (kệ, ô, lối đi) bắt buộc nhập, không có mặc định.
3. Mã ô sinh tự động theo cấu trúc Khu–Kệ–Tầng–Ngăn, ví dụ `A-01-02-03` (theo gợi ý mã vị trí thống nhất của bài MISA).
4. Gần đầy = ≥ 80% sức chứa (chỉ áp dụng ô đo được sức chứa).
5. Danh sách kiểm kê mặc định đếm mù; in SL sổ sách cần quyền duyệt kiểm kê.
6. Thêm mã QR kệ `RCK:`; QR `DOC:` in trên 01-VT, 02-VT.
7. Quét xác nhận khi soạn hàng không bắt buộc trước khi gửi duyệt.
8. Excel Online: sheet số liệu được sửa và đọc ngược; sheet sơ đồ chỉ xem; áp dụng thay đổi phải xem so sánh và xác nhận.
9. Khu cách ly cũ giữ dữ liệu, không cho tạo mới.
10. Cảm biến: mỗi thiết bị một khóa API; GĐ6B làm API + giả lập, nối thiết bị thật sau.
11. Mất tín hiệu: quá 3 chu kỳ gửi hoặc 15 phút (mốc nào đến trước); số đo ngoài dải đo coi như thiết bị lỗi.
12. Ghi tay dự phòng khi mất tín hiệu, 2 giờ một lần trong giờ làm việc (đã chốt).
13. Đổi loại kho chỉ khi kho không còn tồn và không có phiếu đang mở.
