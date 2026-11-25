# GĐ6B – Sơ đồ kho (POG layout) và QR trong vận hành kho

Chủ dự án yêu cầu ngày 25/11/2026. **Làm sau khi GĐ6 đạt kiểm tra lần 2 và đã merge `main`, trước GĐ7.** Nhánh: `gd6b-so-do-kho`.

Áp dụng toàn bộ nguyên tắc `GEMINI.md` mục 2 (không tự thêm; quản lý chặt, rủi ro thấp; truy vết) và mục 6 (lệnh cấm, dấu `[SAN-SANG-KIEM-TRA]`). Migration mới (`012_…`), không sửa migration cũ. Không thêm thư viện ngoài danh sách; được dùng `html5-qrcode` (đã có trong kế hoạch, dùng cho camera máy tính bảng).

---

## Phần A – Sơ đồ kho (POG layout)

### A0. Mẫu giao diện (chủ dự án đã xem 25/11/2026)
Giao diện tối giản, cùng màu xanh với trang Quy trình, 4 cấp:
1. **Tổng quan các kho**: mỗi kho một khối, tên kho, số ô, % đang dùng, thanh tỷ lệ Trống / Đang dùng / Gần đầy / Khóa; chú giải màu luôn hiện; bấm vào kho → cấp 2.
2. **Mặt bằng kho**: vẽ đúng tỷ lệ, thước tỷ lệ (ví dụ 10 m); khu tô màu theo loại khu; kệ tô màu theo mức đầy, ghi mã kệ, số tầng × số ngăn; ghi bề rộng lối đi; bấm vào kệ → cấp 3.
3. **Mặt đứng kệ**: lưới tầng (trên cao ở trên) × ngăn; mỗi ô ghi mã ô, mặt hàng · lô; ô có POG cố định đang trống viền nét đứt; ô đang chọn viền đậm; dòng kích thước ô dưới lưới; bấm vào ô → cấp 4.
4. **Chi tiết ô**: kích thước, vị trí (tầng, ngăn), sức chứa và % đang dùng, hàng + lô + HSD + SL, POG cố định, mã QR `LOC:`; nút In nhãn QR ô, Thẻ kho, Danh sách kiểm kê của kệ.

### A1. Dữ liệu kích thước (đơn vị: **cm, số nguyên**)
| Đối tượng | Thêm |
|---|---|
| Kho | chiều dài, chiều rộng mặt bằng; màu hiển thị |
| Khu | vị trí và kích thước trên mặt bằng kho (x, y, dài, rộng); màu theo loại khu |
| **Kệ** (bảng mới `racks`) | thuộc khu; mã kệ; vị trí và kích thước trên mặt bằng (x, y, dài, sâu), hướng (ngang/dọc), chiều cao; số tầng; số ngăn mỗi tầng |
| Ô | thuộc kệ (tầng, ngăn) **hoặc** ô sàn (vị trí x, y riêng); kích thước ô (rộng, sâu, cao) |

Ràng buộc (chặn khi lưu, mã lỗi `BR-LY…`):
- Khu nằm trong mặt bằng kho; kệ nằm trong khu; các khu không chồng nhau; các kệ không chồng nhau; ô của kệ không vượt kích thước kệ.
- **Không thu nhỏ** kho/khu/kệ làm đối tượng bên trong nằm ra ngoài.
- Ô **đang có tồn hoặc đã có phát sinh**: không đổi mã, không chuyển sang kệ/khu khác, không xóa (BR-V3, BR11) – chỉ được đổi kích thước nếu vẫn hợp lệ.
- Mọi thay đổi bố cục ghi nhật ký trước/sau trong cùng transaction.

### A2. Trang đầu – sơ đồ tổng quan các kho
- Mỗi kho (chỉ kho được phân quyền) là một khối màu, kèm: số ô, % ô đang dùng, số ô khóa.
- Màu theo **mức sử dụng** (chú giải luôn hiện): Trống · Đang dùng · Gần đầy (≥ 80% sức chứa, chỉ ô đo được sức chứa) · Khóa. Ô có POG cố định nhưng đang trống: viền riêng.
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
  - Tạo kệ và ô mới; mã ô sinh theo mẫu `<mã khu><số kệ 2 chữ số>-<tầng>-<ngăn 2 chữ số>` (ví dụ `A01-1-03`), không trùng mã có sẵn.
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

## Phần D – Đổi loại kho: Kho xử lý và Kho hủy – chủ dự án chốt 25/11/2026

1. **Khu cách ly → Kho xử lý** (loại kho mới): chứa hàng lỗi, hàng khách trả, hàng chưa đạt kiểm tra. Hàng ra khỏi kho xử lý **chỉ theo các cách xử lý**:
   - **Bán** (xuất bán theo đơn bán – lô đang "Chờ kiểm tra"/khóa vẫn bị chặn theo B4 cho đến khi đổi trạng thái lô);
   - **Trả nhà cung cấp** (XK `supplier_return`);
   - các cách khác chủ dự án ghi "…" – **chưa chốt, để trống**, ghi vào "Câu hỏi". Đề xuất để chủ dự án chọn: chuyển về kho thường khi kiểm tra đạt; chuyển sang kho hủy.
   - Mọi lý do xuất/chuyển khác từ kho xử lý bị chặn (`BR-WH1_PROCESSING_OUT_NOT_ALLOWED`).
   - Loại khu "cách ly" đã có: giữ dữ liệu cũ, **không cho tạo mới**; khu cách ly hiện có hiển thị nhắc chuyển sang kho xử lý.
2. **Kho phế liệu → Kho hủy** (đổi tên hiển thị).
   - **Câu hỏi chặn (chưa làm quy tắc mới cho đến khi chủ dự án trả lời):** hiện phế liệu sản xuất nhập vào kho phế liệu và **phế liệu nghiền lại được xuất làm NVL** cho lệnh sản xuất (GĐ4). Nếu kho này thành "kho hủy" (chỉ xuất hủy) thì tái chế bị chặn. Cần chọn: (a) phế liệu tái chế để ở kho riêng khác, kho hủy chỉ xuất hủy; hoặc (b) kho hủy vẫn cho xuất làm NVL tái chế.
   - Trong lúc chờ: chỉ đổi tên hiển thị, giữ nguyên quy tắc hiện tại.

## Phần E – Điều kiện bảo quản – chủ dự án chốt **chặn** 25/11/2026
- **Mặt hàng**: yêu cầu bảo quản (chọn nhiều): khô ráo/kiểm soát độ ẩm, tránh nắng – nhiệt, hàng dễ cháy, hóa chất; nhiệt độ tối đa, độ ẩm tối đa (không bắt buộc, theo hướng dẫn nhà sản xuất – **không tự đặt giá trị**).
- **Kho / khu**: khả năng đáp ứng (cùng danh sách) và nhiệt độ, độ ẩm thiết kế.
- **Chặn** lưu, gửi duyệt, ghi sổ, nhận chuyển kho, sinh sơ đồ/POG khi ô thuộc khu không đáp ứng đủ yêu cầu của mặt hàng (`BR-ST1_STORAGE_CONDITION`); Putaway chỉ gợi ý ô đạt. Thông báo nêu rõ thiếu điều kiện nào.
- Sơ đồ kho: lọc "hàng đang để sai điều kiện" (hàng đã nằm sẵn trước khi khai báo điều kiện) – chỉ hiện, không tự chuyển.

## Phần F – Cảm biến nhiệt độ, độ ẩm – chủ dự án chốt **lấy từ cảm biến** 25/11/2026
- Danh mục **thiết bị đo**: mã, tên, gắn với kho/khu, trạng thái; mỗi thiết bị một **khóa API riêng** (chỉ hiện một lần khi tạo, lưu dạng băm, thu hồi được).
- API nhận số đo: `POST /api/sensor-readings` (khóa API của thiết bị; thời điểm đo, nhiệt độ, độ ẩm). Chặn số đo trùng/thời điểm tương lai; không có API sửa/xóa số đo.
- Ngưỡng cảnh báo lấy từ điều kiện thiết kế của khu (Phần E). Vượt ngưỡng → cảnh báo trên sơ đồ kho (khu nhấp nháy/đổi màu) và danh sách cảnh báo; thiết bị không gửi số quá thời gian → cảnh báo "mất tín hiệu" (**khoảng thời gian chưa chốt – ghi câu hỏi**).
- Biểu đồ nhiệt độ, độ ẩm theo khu (GĐ7 có Recharts).
- **Chưa biết loại thiết bị và cách thiết bị gửi dữ liệu** → GĐ6B chỉ làm API nhận + công cụ giả lập gửi số đo để test; nối thiết bị thật khi chủ dự án cung cấp thông tin thiết bị.

---

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
- [ ] Ràng buộc kích thước: chồng lấn, nằm ngoài, thu nhỏ làm rơi đối tượng → bị chặn; ô có tồn/đã phát sinh không xóa, không đổi mã, không chuyển kệ.
- [ ] Trang tổng quan đúng màu theo mức sử dụng; bấm kho → mặt bằng đúng tỷ lệ → kệ → mặt đứng → ô chi tiết đúng số liệu tồn.
- [ ] Sinh sơ đồ: xem trước không ghi gì; xác nhận tạo đúng số kệ/ô, mã không trùng; ô trống chưa phát sinh → Ngừng theo dõi; ô có tồn → `BR-LY2`, không ghi gì.
- [ ] Danh sách kiểm kê: đúng thứ tự đường đi, mặc định không có SL sổ sách, có QR ô; Excel nhập ngược lại được; có nhật ký.
- [ ] B1–B7 chạy được bằng ô quét (giả lập máy quét USB) và camera; quét sai ô/lô ở B3 báo lỗi; không tự ghi sổ; có lưu vết quét.
- [ ] Excel Online: xuất tệp có sheet số liệu + sheet sơ đồ; lấy thay đổi có so sánh trước/sau, kiểm tra ràng buộc, sai một dòng không ghi gì; không có bí mật trong mã nguồn/nhật ký; mất kết nối vẫn tải tệp về máy được (test dùng Graph giả lập, không gọi Microsoft thật).
- [ ] Kho xử lý chỉ ra theo cách xử lý đã chốt; khu cách ly không tạo mới được; kho hủy đổi tên, quy tắc theo câu trả lời của chủ dự án.
- [ ] Điều kiện bảo quản chặn đúng ở lưu/gửi duyệt/ghi sổ/nhận CK/sinh sơ đồ; Putaway chỉ gợi ý ô đạt.
- [ ] Cảm biến: khóa API băm, nhận số đo, cảnh báo vượt ngưỡng; không có API sửa/xóa số đo.
- [ ] Mọi quy tắc GĐ3–GĐ6 vẫn đúng; `npm test` toàn bộ pass (có test mới); build OK; `npm test` không đụng `server/data`.

## Quyết định của Claude khi soạn – chủ dự án xác nhận sau
1. Đơn vị kích thước: cm, số nguyên.
2. Thông số sinh sơ đồ (kệ, ô, lối đi) bắt buộc nhập, không có mặc định.
3. Mã ô sinh tự động `A01-1-03`.
4. Gần đầy = ≥ 80% sức chứa (chỉ áp dụng ô đo được sức chứa).
5. Danh sách kiểm kê mặc định đếm mù; in SL sổ sách cần quyền duyệt kiểm kê.
6. Thêm mã QR kệ `RCK:`; QR `DOC:` in trên 01-VT, 02-VT.
7. Quét xác nhận khi soạn hàng không bắt buộc trước khi gửi duyệt.
8. Excel Online: sheet số liệu được sửa và đọc ngược; sheet sơ đồ chỉ xem; áp dụng thay đổi phải xem so sánh và xác nhận.
9. Khu cách ly cũ giữ dữ liệu, không cho tạo mới.
10. Cảm biến: mỗi thiết bị một khóa API; GĐ6B làm API + giả lập, nối thiết bị thật sau.
