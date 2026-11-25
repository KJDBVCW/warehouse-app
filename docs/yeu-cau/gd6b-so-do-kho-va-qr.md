# GĐ6B – Sơ đồ kho (POG layout) và QR trong vận hành kho

Chủ dự án yêu cầu ngày 25/11/2026. **Làm sau khi GĐ6 đạt kiểm tra lần 2 và đã merge `main`, trước GĐ7.** Nhánh: `gd6b-so-do-kho`.

> **CẬP NHẬT 25/11/2026 (sau kiểm tra lần 1) – chủ dự án chốt, ưu tiên hơn mọi nội dung cũ bên dưới:**
> 1. **Bỏ hoàn toàn Phần F (cảm biến, ghi tay, cảnh báo nhiệt ẩm).** Gỡ code, route, màn hình, test liên quan. Điều kiện bảo quản (Phần E) **giữ nguyên**.
> 2. **Bỏ kết nối Microsoft 365 / Excel Online (Phần C cũ).** Gỡ OAuth, Graph, token, biến `MS365_*`.
> 3. **Sơ đồ kho tạo bằng Excel rồi tải lên** – xem Phần C mới. Đây là **đường duy nhất** để tạo/sửa bố cục khu, kệ, ô trên sơ đồ.
> 4. **Tự sinh sơ đồ (A4) giữ lại nhưng chỉ xuất ra tệp Excel đúng mẫu** để nhân viên chỉnh rồi tải lên – không ghi thẳng vào hệ thống.
> 5. **Sơ đồ tổng quan nhà máy vẽ theo vị trí thật** (không phải danh sách kho) – người có quyền **kéo thả** trên phần mềm (A2 mới).
> 6. Không sửa `012_`: tạo migration **`013_`** xóa các bảng cảm biến và Microsoft 365 (chưa có dữ liệu thật). Ghi lại trong tiến độ.
> 7. Tệp `docs/huong-dan/ket-noi-microsoft-365.md` (nếu có) **không dùng nữa** – xóa cùng phần M365. Mọi yêu cầu trước đó "giữ M365 cho nhân viên tự kết nối" đã bị thay bằng quyết định bỏ M365 (22:42, 25/11/2026).
> 9. **POG có chức năng thật – xem Phần G** (quy cách đóng gói, sức chứa theo kiện, chặn vượt sức chứa, chặn ngoài POG, Kho hàng mới, bổ sung hàng).
> 8. Sơ đồ nhà máy (A2): khai báo kích thước khuôn viên, cổng, đường nội bộ, bãi xe, xưởng; mỗi kho có vị trí x, y và xoay 0°/90° trên khuôn viên; có hướng Bắc + thước tỷ lệ; biểu tượng cảnh báo trên khối kho (lô hết hạn / sai điều kiện / chờ xử lý).

Tham khảo cách vẽ sơ đồ kho bằng Excel của MISA AMIS: https://amis.misa.vn/236409/ve-so-do-kho-hang-trong-excel/ (khảo sát mặt bằng, mã vị trí thống nhất, sheet sơ đồ tách sheet dữ liệu, bảng màu có chú giải, đánh dấu cửa và lối đi, giữ sơ đồ đơn giản).

Áp dụng toàn bộ nguyên tắc `GEMINI.md` mục 2 (không tự thêm; quản lý chặt, rủi ro thấp; truy vết) và mục 6 (lệnh cấm, dấu `[SAN-SANG-KIEM-TRA]`). Migration mới (`012_…`), không sửa migration cũ. Không thêm thư viện ngoài danh sách; được dùng `html5-qrcode` (đã có trong kế hoạch, dùng cho camera máy tính bảng).

---

## Phần A – Sơ đồ kho (POG layout)

### A0. Mẫu giao diện (chủ dự án đã xem và chốt 25/11/2026)
Phong cách chung: **nền trắng**, khối màu nổi (mỗi khối có cạnh bóng đậm cùng màu, tạo cảm giác 3D, rê chuột khối nhích lên), có **mốc định hướng** ở trên cùng và **bảng chú giải bo tròn** ở dưới (màu + tên + số liệu ngắn) – kiểu sơ đồ chỗ ngồi sự kiện.

1. **Tổng quan nhà máy**: mốc trên cùng "CỔNG NHẬP – XUẤT"; mỗi kho/khu tạm là một khối **tô màu theo loại kho** (NVL, thành phẩm, hàng hóa, kho xử lý, kho tái chế, kho hủy, khu nhận hàng, khu xuất hàng; bãi xe/container không chứa hàng). Trên khối: tên kho (chữ lớn), số ô, % đang dùng, lưu ý ngắn (gần đầy, số lô chờ xử lý/chờ hủy). Chú giải dưới: màu – loại kho – số ô · %. Bấm khối → cấp 2. Màu loại kho dùng thống nhất ở mọi màn hình.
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

### A2. Trang đầu – sơ đồ tổng quan nhà máy (vẽ theo vị trí thật)
- Mặt bằng nhà máy: ranh giới, **cổng chính**, đường nội bộ, các **kho** (khối màu nổi theo loại kho, ghi tên, số ô, % đang dùng, thanh tỷ lệ, lưu ý ngắn), **công trình không chứa hàng** (xưởng sản xuất, bãi xe/container, văn phòng…) vẽ nét đứt/màu xám. Chú giải loại kho bên dưới. Bấm khối kho → mặt bằng kho đó.
- **Chế độ chỉnh sửa (kéo thả)** – quyền `CAT_WAREHOUSE update`: kéo khối để đổi vị trí, kéo góc để đổi kích thước (bước 1 m), thêm/xóa công trình không chứa hàng, đường, cổng; bật lưới căn chỉnh; **Lưu** mới ghi (có xác nhận), **Hủy** bỏ thay đổi. Chặn chồng lấn và ra ngoài ranh giới. Mỗi lần lưu ghi nhật ký trước/sau. Kích thước khối kho trên sơ đồ nhà máy chỉ để hiển thị, không ảnh hưởng mặt bằng bên trong kho.
- Kho chưa đặt vị trí → nằm ở dải "Chưa xếp vị trí" bên cạnh để kéo vào.

### A3. Mặt bằng kho → kệ → ô
- **Mặt bằng** (nhìn từ trên, vẽ đúng tỷ lệ kích thước): khu (màu theo loại khu), kệ, ô sàn, lối đi; thước tỷ lệ; phóng to/thu nhỏ.
- **Bấm kệ → mặt đứng kệ** (nhìn chính diện): lưới tầng × ngăn, mỗi ô tô màu theo trạng thái, hiện mã ô, mặt hàng/lô chính, **kích thước ô**.
- **Bấm ô → chi tiết**: kích thước, sức chứa, mặt hàng + lô + HSD + SL đang có, POG cố định, trạng thái, nút in nhãn QR ô, liên kết thẻ kho.
- Lọc/tô sáng: theo mặt hàng (ô nào đang chứa / POG của mặt hàng), theo lô, lô sắp hết hạn – **chưa có ngưỡng ngày** (SRS mục 10) nên chỉ tô lô **đã hết hạn**.
- Xem: quyền `CAT_WAREHOUSE view` + quyền kho. Sửa bố cục: `CAT_WAREHOUSE update` + quyền kho.

### A4. Tự sinh sơ đồ → **xuất ra tệp Excel** (không ghi thẳng)
- Màn hình "Tự sinh sơ đồ": chọn kho, khu; nhập kích thước kệ, số tầng, số ngăn, chiều cao tầng, kích thước ô, bề rộng lối đi, hướng kệ (**bắt buộc nhập, không mặc định**).
- Hệ thống tính số kệ xếp vừa, hiện **bản xem trước**, rồi **tải về tệp Excel đúng mẫu Phần C** (sheet Mặt bằng đã vẽ sẵn + sheet Kệ đã điền) – **không ghi gì vào CSDL**.
- Nhân viên mở tệp, chỉnh theo thực tế, rồi tải lên theo Phần C.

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

## Phần C – Vẽ sơ đồ kho bằng Excel rồi tải lên (chủ dự án chốt 25/11/2026)

**Tệp mẫu** (`GET /api/layout/excel-template?warehouseId=` – tải về có sẵn dữ liệu hiện tại của kho, kho mới thì trống):
1. Sheet **Hướng dẫn**: quy ước bên dưới + link bài hướng dẫn MISA.
2. Sheet **Mặt bằng**: lưới ô vuông, **mỗi ô Excel = 50 cm**, góc trên trái = gốc tọa độ kho; ghi sẵn kích thước kho ở ô tiêu đề. Nhân viên **gộp ô, tô màu, ghi mã ở ô gộp** theo quy ước:
   - `KHU:<mã khu> <loại>` (loại: NHAN, LUUTRU, XUAT…), `KE:<mã kệ>` (kệ), `SAN:<mã ô sàn>` (ô sàn), `LOIDI <bề rộng cm>` (lối đi), `CUA:NHAP` / `CUA:XUAT` (cửa, đặt trên mép kho).
   - Vị trí, kích thước lấy từ **vùng ô gộp** (số ô × 50 cm). Màu chỉ để nhìn, không dùng để đọc.
3. Sheet **Kệ**: mỗi kệ một dòng – mã kệ, khu, số tầng, số ngăn, chiều cao từng tầng (cm, cách nhau dấu `;`), kích thước ô (rộng × sâu × cao cm), sức chứa ô, cho trộn hàng/lô.
4. Sheet **Ô sàn** (nếu có): mã, kích thước, sức chứa.

**Tải lên** (`POST /api/layout/warehouses/:id/excel-upload`, quyền `CAT_WAREHOUSE update` + quyền kho):
- Đọc tệp → **kiểm tra toàn bộ**: mã trên sheet Mặt bằng phải khớp sheet Kệ (thiếu/thừa đều báo), mã trùng, ô gộp chồng nhau, ra ngoài kho, kệ nằm ngoài khu, ràng buộc A1 (ô có tồn/đã phát sinh không đổi mã, không chuyển kệ, không xóa), điều kiện bảo quản (Phần E).
- Có lỗi → **không ghi gì**, liệt kê lỗi theo **sheet + địa chỉ ô Excel** (ví dụ "Mặt bằng!F12: kệ A-07 không có trong sheet Kệ").
- Không lỗi → **bản xem trước**: vẽ mặt bằng mới cạnh mặt bằng hiện tại + bảng thay đổi (khu/kệ/ô thêm, đổi kích thước, ngừng dùng) → bấm **Xác nhận** mới ghi, trong một transaction. Mã ô sinh theo `Khu-Kệ-Tầng-Ngăn` (`A-01-02-03`).
- **Lưu chính tệp đã tải lên** mỗi lần (kể cả lần lỗi, đánh dấu "bị từ chối"), xem danh sách các lần tải, **tải lại tệp cũ**, xem ai tải, lúc nào, thay đổi gì (như TV6). Ghi nhật ký.
- Trên màn hình tải lên: nút **Tải tệp mẫu**, link **"Hướng dẫn vẽ sơ đồ kho bằng Excel"**: https://amis.misa.vn/236409/ve-so-do-kho-hang-trong-excel/ (mở tab mới).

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

## Phần F – (ĐÃ BỎ 25/11/2026: cảm biến nhiệt độ, độ ẩm – không làm)

## Phần G – POG có chức năng thật (chủ dự án chốt 25/11/2026)

### G1. Quy cách đóng gói của mặt hàng (mọi vật tư)
- Mỗi mặt hàng có **quy cách đóng gói chính**: dạng kiện (`bao`, `thùng`, `cuộn`, `ống/thanh`, `chai/can`, `phuy`, `pallet`, `khác`), **số lượng mỗi kiện** (theo ĐVT chính), **kích thước kiện D × R × C (cm)**, trọng lượng kiện (kg), **số lớp xếp chồng tối đa**, hướng đặt (nằm / đứng). Nhập ở form vật tư và Excel danh mục vật tư.
- Mặt hàng **chưa khai báo quy cách** thì không gán POG được (`BR-PG0_PACKAGING_REQUIRED`) và chỉ cất ở kho/khu không áp POG (G3).
- Mặt đứng kệ vẽ **đúng dạng kiện và đúng tỷ lệ kích thước kiện trong ô** (bao bo tròn, thùng vuông, cuộn tròn có lõi, ống dài, chai, phuy, pallet có đế); số kiện vẽ = số kiện thực có; kiện còn trống trong sức chứa vẽ nét đứt.

### G2. POG của từng ô
- Mỗi ô: danh sách **mặt hàng được phép** + thứ tự ưu tiên; **sức chứa tối đa (số kiện)** – hệ thống **gợi ý** = ⌊rộng ô / rộng kiện⌋ × ⌊sâu ô / sâu kiện⌋ × min(⌊cao ô / cao kiện⌋, số lớp tối đa) (thử cả 2 hướng xoay ngang, lấy số lớn hơn), người có quyền sửa được nhưng **không lớn hơn số gợi ý**; **mức tối thiểu (số kiện)** để bổ sung.
- Nhập/sửa POG: sheet **"POG"** trong tệp Excel sơ đồ (mã ô, mã hàng, ưu tiên, tối đa kiện – để trống = gợi ý, tối thiểu kiện) và trên màn hình chi tiết ô. Kiểm tra như Phần C (lỗi theo địa chỉ ô, xem trước, xác nhận, nhật ký).
- Số kiện của một lượng hàng = **làm tròn lên** (SL / SL mỗi kiện) – kiện lẻ tính 1 kiện.

### G3. Chặn (áp dụng khi lưu, gửi duyệt, ghi sổ, nhận chuyển kho, chuyển vị trí, sinh/áp dụng sơ đồ)
- **Vượt sức chứa ô theo kiện → chặn** (`BR-PG1_BIN_CAPACITY_EXCEEDED`, nêu ô, đang có, thêm, tối đa). Thay cho cảnh báo vượt sức chứa kg cũ (BR-V2) ở các ô đã có POG.
- **Cất vào ô không có POG cho mặt hàng đó → chặn** (`BR-PG2_NOT_IN_POG`, gợi ý các ô POG còn chỗ, hoặc **Kho hàng mới** nếu mặt hàng chưa có POG ở kho đó).
- **Phạm vi áp POG**: khu lưu trữ của kho NVL, kho thành phẩm, kho hàng hóa. **Không áp** cho: khu nhận hàng, khu xuất hàng, ô sàn tạm, Kho xử lý, Kho hủy, Kho tái chế, **Kho hàng mới**.
- Tồn **đang có sẵn** sai POG khi bắt đầu áp dụng: không tự chuyển; hiện trong báo cáo tuân thủ (G6); chỉ chặn các lần cất mới.

### G4. Kho hàng mới (loại kho mới)
- Nhận **hàng chưa có POG** (mặt hàng mới, hoặc chưa được gán ô ở kho đích). Vào: phiếu nhập (mọi lý do hợp lệ) và chuyển kho. **Ra: chỉ chuyển kho** sang kho có POG cho mặt hàng đó (ô đến phải có POG và còn sức chứa); mọi lý do xuất khác bị chặn (`BR-WH3_NEW_ITEMS_TRANSFER_ONLY`).
- Trên sơ đồ nhà máy là một khối riêng (màu riêng trong chú giải); danh sách "Hàng chờ xếp POG" (mặt hàng, SL, số ngày nằm chờ) để thủ kho gán POG.

### G5. Bổ sung hàng
- Sau mỗi lần ghi sổ làm giảm tồn một ô POG, nếu số kiện còn lại **< mức tối thiểu** → tạo **việc "Bổ sung"** cho thủ kho kho đó (một việc mở cho mỗi ô + mặt hàng, không tạo trùng): ô cần bổ sung, cần thêm bao nhiêu kiện để đạt tối đa, **gợi ý ô nguồn** (ô khác cùng mặt hàng ưu tiên thấp hơn / khu dự trữ, theo FEFO).
- Thực hiện bằng **chuyển vị trí trong kho** (quét QR B6) – vẫn theo quy trình duyệt hiện có; khi ô đạt ≥ mức tối thiểu thì việc **tự đóng**. Hủy việc phải có lý do. Lịch sử việc lưu đầy đủ (truy vết).
- Màn hình "Việc bổ sung": lọc theo kho/khu/trạng thái; số việc mở hiện trên sơ đồ kho (biểu tượng trên kệ).

### G6. Báo cáo tuân thủ POG
- Hàng nằm **sai ô POG**, ô POG **đang trống**, ô **dưới mức tối thiểu**, tỷ lệ lấp đầy (kiện) theo kệ/khu/kho, hàng nằm Kho hàng mới quá lâu (hiện số ngày, **chưa có ngưỡng** – không cảnh báo tự động). Xuất Excel/PDF.

### G7. Soạn hàng và kiểm kê theo kiện
- Danh sách soạn hàng ghi **số kiện + số lẻ** tại từng ô.
- Kiểm kê: số đếm theo kiện quy đổi; số đếm > sức chứa ô → cảnh báo nhập nhầm.

### Điều kiện hoàn thành bổ sung (Phần G)
- [ ] Công thức gợi ý sức chứa đúng (có test với số liệu cụ thể, cả 2 hướng xoay, giới hạn số lớp); sửa tối đa không được vượt gợi ý.
- [ ] Vượt sức chứa theo kiện và ngoài POG bị chặn ở mọi điểm G3; ngoại lệ đúng phạm vi; tồn cũ sai POG không bị chặn khi xuất.
- [ ] Kho hàng mới chỉ ra bằng chuyển kho tới ô có POG còn chỗ.
- [ ] Việc bổ sung tự tạo, không trùng, tự đóng; gợi ý ô nguồn đúng FEFO.
- [ ] Báo cáo tuân thủ đúng số liệu; mặt đứng kệ vẽ đúng dạng kiện và số kiện.

### Quyết định Phần G
18. Chặn vượt sức chứa ô theo kiện; chặn cất ngoài POG; hàng chưa có POG vào **Kho hàng mới** (kho riêng, chỉ ra bằng chuyển kho); có việc bổ sung hàng (chủ dự án chốt).
19. Claude đề xuất (chủ dự án xác nhận sau): kiện lẻ tính 1 kiện; sức chứa sửa tay không vượt gợi ý; POG chỉ áp cho khu lưu trữ của kho NVL/thành phẩm/hàng hóa; tồn cũ sai POG chỉ báo cáo; chưa có ngưỡng ngày cho hàng nằm Kho hàng mới.

---

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
- [ ] Ràng buộc kích thước: chồng lấn, nằm ngoài, thu nhỏ làm rơi đối tượng → bị chặn; ô có tồn/đã phát sinh không xóa, không đổi mã, không chuyển kệ.
- [ ] Giao diện đúng mẫu A0 (nền trắng, khối màu nổi, mốc cổng/cửa, chú giải; tổng quan màu theo loại kho; mặt đứng kệ kiểu planogram có chiều cao tầng, khoang chọn viền đỏ, khối màu theo số lượng); trang tổng quan đúng số liệu; bấm kho → mặt bằng đúng tỷ lệ → kệ → mặt đứng → ô chi tiết đúng số liệu tồn.
- [ ] Áp dụng tệp Excel: ô trống chưa phát sinh không còn trên sơ đồ → Ngừng theo dõi; ô có tồn/đã phát sinh bị bỏ → `BR-LY2`, không ghi gì.
- [ ] Danh sách kiểm kê: đúng thứ tự đường đi, mặc định không có SL sổ sách, có QR ô; Excel nhập ngược lại được; có nhật ký.
- [ ] B1–B7 chạy được bằng ô quét (giả lập máy quét USB) và camera; quét sai ô/lô ở B3 báo lỗi; không tự ghi sổ; có lưu vết quét.
- [ ] Excel: tải tệp mẫu (có dữ liệu hiện tại); tải lên đọc đúng ô gộp `KHU:`/`KE:`/`SAN:`/`LOIDI`/`CUA:` và sheet Kệ; lệch giữa 2 sheet, chồng lấn, ngoài kho, ô có tồn bị đổi → báo lỗi theo địa chỉ ô, không ghi gì; xem trước + xác nhận; lưu tệp mỗi lần tải, tải lại được; có link hướng dẫn MISA.
- [ ] Tự sinh chỉ xuất tệp Excel, không ghi CSDL.
- [ ] Tổng quan nhà máy vẽ theo vị trí; kéo thả/đổi kích thước/lưu/hủy đúng quyền; chặn chồng lấn; có nhật ký.
- [ ] Đã gỡ sạch cảm biến và Microsoft 365 (route, bảng, màn hình, biến môi trường, test).
- [ ] Kho xử lý chỉ ra theo 4 cách xử lý; khu cách ly không tạo mới được; kho hủy chỉ xuất hủy; phế liệu tái chế nhập/xuất ở kho tái chế, LSX vẫn chạy trọn vòng; đổi loại kho chỉ khi kho trống.
- [ ] Điều kiện bảo quản chặn đúng ở lưu/gửi duyệt/ghi sổ/nhận CK/sinh sơ đồ; Putaway chỉ gợi ý ô đạt.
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

## Quyết định bổ sung 25/11/2026 (sau kiểm tra lần 1)
14. Cách vẽ Excel (chủ dự án không chọn → Claude chọn ít sai nhất): sheet Mặt bằng vẽ lưới ô gộp 50 cm/ô + sheet Kệ ghi tầng, ngăn, kích thước; đối chiếu hai sheet khi tải lên.
15. Đính kèm: lưu tệp mỗi lần tải lên + link bài hướng dẫn MISA trên màn hình tải lên.
16. Sơ đồ nhà máy: kéo thả trên phần mềm.
17. Bỏ cảm biến; bỏ Microsoft 365; tự sinh chỉ xuất Excel.
