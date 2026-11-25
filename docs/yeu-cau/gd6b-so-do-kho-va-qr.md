# GĐ6B – Sơ đồ kho (POG layout) và QR trong vận hành kho

Chủ dự án yêu cầu ngày 25/11/2026. **Làm sau khi GĐ6 đạt kiểm tra lần 2 và đã merge `main`, trước GĐ7.** Nhánh: `gd6b-so-do-kho`.

Áp dụng toàn bộ nguyên tắc `GEMINI.md` mục 2 (không tự thêm; quản lý chặt, rủi ro thấp; truy vết) và mục 6 (lệnh cấm, dấu `[SAN-SANG-KIEM-TRA]`). Migration mới (`012_…`), không sửa migration cũ. Không thêm thư viện ngoài danh sách; được dùng `html5-qrcode` (đã có trong kế hoạch, dùng cho camera máy tính bảng).

---

## Phần A – Sơ đồ kho (POG layout)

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

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
- [ ] Ràng buộc kích thước: chồng lấn, nằm ngoài, thu nhỏ làm rơi đối tượng → bị chặn; ô có tồn/đã phát sinh không xóa, không đổi mã, không chuyển kệ.
- [ ] Trang tổng quan đúng màu theo mức sử dụng; bấm kho → mặt bằng đúng tỷ lệ → kệ → mặt đứng → ô chi tiết đúng số liệu tồn.
- [ ] Sinh sơ đồ: xem trước không ghi gì; xác nhận tạo đúng số kệ/ô, mã không trùng; ô trống chưa phát sinh → Ngừng theo dõi; ô có tồn → `BR-LY2`, không ghi gì.
- [ ] Danh sách kiểm kê: đúng thứ tự đường đi, mặc định không có SL sổ sách, có QR ô; Excel nhập ngược lại được; có nhật ký.
- [ ] B1–B7 chạy được bằng ô quét (giả lập máy quét USB) và camera; quét sai ô/lô ở B3 báo lỗi; không tự ghi sổ; có lưu vết quét.
- [ ] Mọi quy tắc GĐ3–GĐ6 vẫn đúng; `npm test` toàn bộ pass (có test mới); build OK; `npm test` không đụng `server/data`.

## Quyết định của Claude khi soạn – chủ dự án xác nhận sau
1. Đơn vị kích thước: cm, số nguyên.
2. Thông số sinh sơ đồ (kệ, ô, lối đi) bắt buộc nhập, không có mặc định.
3. Mã ô sinh tự động `A01-1-03`.
4. Gần đầy = ≥ 80% sức chứa (chỉ áp dụng ô đo được sức chứa).
5. Danh sách kiểm kê mặc định đếm mù; in SL sổ sách cần quyền duyệt kiểm kê.
6. Thêm mã QR kệ `RCK:`; QR `DOC:` in trên 01-VT, 02-VT.
7. Quét xác nhận khi soạn hàng không bắt buộc trước khi gửi duyệt.
