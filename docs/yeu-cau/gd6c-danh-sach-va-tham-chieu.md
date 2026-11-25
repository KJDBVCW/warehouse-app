# GĐ6C – Danh sách chứng từ dạng chính – chi tiết và liên kết tham chiếu giữa các chứng từ

Chủ dự án yêu cầu ngày 25/11/2026, theo mẫu màn hình MISA AMIS (danh sách Nhập kho, Mua hàng; form Phiếu nhập kho, Chứng từ mua hàng). **Làm sau GĐ6B, trước GĐ7.** Nhánh: `gd6c-danh-sach-tham-chieu`.

Áp dụng toàn bộ `GEMINI.md` mục 2 và 6. Chỉ làm giao diện và liên kết hiển thị; **không thêm nghiệp vụ mới** (không công nợ, thanh toán, chiết khấu, chi phí mua hàng, tài khoản Nợ/Có – các mục này đã chốt để trống). Nếu cần migration thì tạo file mới, không sửa file cũ.

---

## A. Danh sách chứng từ kiểu chính – chi tiết (áp dụng cho mọi loại)
Áp dụng cho: Nhập kho, Xuất kho, Chuyển kho, Lắp ráp/tháo dỡ, Lệnh sản xuất, Kiểm kê, Số dư đầu kỳ, Đơn mua, Đơn bán, Hóa đơn, Biên bản chênh lệch. Dùng **một khung danh sách dùng chung** cho mọi loại, không viết lại cho từng màn hình.

1. **Thanh công cụ** (trái → phải): **nút mũi tên góc ⤶ (xuống rồi sang trái) ở đầu thanh** như mẫu MISA – bấm để **ẩn/hiện bảng Chi tiết** bên dưới (tạm hiểu theo mẫu; chủ dự án xác nhận lại chức năng), Thực hiện hàng loạt ▾ (**chỉ** In hàng loạt và Xuất Excel các dòng đã chọn – không duyệt/ghi sổ hàng loạt), Lọc ▾ (khoảng thời gian, trạng thái, kho, đối tác, người lập), nhãn khoảng thời gian đang lọc (mặc định **"Đầu năm tới hiện tại"**), ô Tìm kiếm (số chứng từ, diễn giải, mã/tên đối tác, mã hàng), Làm mới, Xuất Excel danh sách, ⚙ cài đặt cột (theo quyết định đã chốt: cấu hình chung cả công ty, chỉ ADMIN), nút **Thêm | ⌄** (hai phần, cùng kiểu nút ghép với "Xem | ⌄": bấm chữ Thêm lập phiếu theo lý do mặc định, bấm phần mũi tên chọn lý do/loại phiếu).
2. **Bảng trên – danh sách chứng từ**: ô chọn; Ngày hạch toán; Số chứng từ (link mở phiếu); Diễn giải; Tổng tiền; Người giao/nhận; Loại (lý do); **Trạng thái** (Nháp / Chờ duyệt cấp 1 / Chờ duyệt cấp 2 / Đã ghi sổ / Đã hủy – thẻ màu); **Tham chiếu** (các số chứng từ liên quan, xem mục B); cột Chức năng: **nút ghép "Xem | ⌄"** (chủ dự án chọn kiểu 2): một khối có viền mảnh màu xanh dương, phần trái chữ **Xem** (mở phiếu), phần phải **mũi tên chevron nét mảnh ⌄** ngăn bằng vạch dọc, mỗi phần đổi nền nhạt khi rê chuột – bấm phần mũi tên mở menu thả xuống theo trạng thái và quyền (ví dụ Nháp: Sửa, Gửi duyệt, Đính kèm, Lịch sử, Hủy phiếu; Chờ duyệt: Duyệt, Từ chối, Lịch sử; Đã ghi sổ: In 01-VT/02-VT, In nhãn QR lô, Lịch sử, Bỏ ghi sổ – thao tác hủy/bỏ ghi sổ tách bằng đường kẻ, chữ màu đỏ; đầy đủ: Sửa, Gửi duyệt, Duyệt, In 01-VT/02-VT, Lịch sử chứng từ, Bỏ ghi sổ, Hủy… – mục không có quyền không hiện). Dòng **Tổng** cuối bảng (tổng tiền các dòng đang lọc). Sắp xếp theo cột; mặc định ngày hạch toán mới nhất trước.
3. **Bảng dưới – "Chi tiết"**: bấm một dòng ở bảng trên → hiện các dòng hàng của chứng từ đó (STT, Mã hàng, Tên hàng, Kho/Ô, Lô, ĐVT, SL, Đơn giá, Thành tiền), dòng Tổng. Đường chia giữa 2 bảng **kéo được**; giữa đường chia có **nút viên tròn nhỏ có viền chứa chevron nét mảnh ⌄** (chủ dự án chọn kiểu A) nằm đè lên đường kẻ – bấm thu gọn bảng dưới (chevron quay lên ⌃), bấm lại mở ra; rê chuột đổi nền nhạt. Toàn bộ mũi tên trong khung danh sách dùng **chevron nét mảnh**, không dùng tam giác đặc ▼.
4. Phân trang: "20 / 50 / 100 bản ghi trên 1 trang", Trước – số trang – Sau; "Tổng số: N bản ghi".
5. Dòng đang chọn tô nền nhạt; nhấp đúp mở phiếu.
6. Quyền: chỉ thấy chứng từ của kho được phân quyền (BR17); số tiền theo quyền xem như hiện tại.

### A7. Phiếu xuất kho làm tương tự phiếu nhập kho (chủ dự án yêu cầu 25/11/2026)
Danh sách **Xuất kho** dùng đúng khung và các nút như Nhập kho (mũi tên ⤶ đầu thanh, Thực hiện hàng loạt ▾, Lọc ▾, Đầu năm tới hiện tại, Tìm kiếm, Làm mới, Excel, ⚙, Thêm | ▼; bảng trên có Trạng thái, Tham chiếu, Xem ▼; đường chia ▼; bảng Chi tiết). Khác nhập kho ở: cột **Người nhận / Khách hàng** thay cho Người giao; bảng Chi tiết có cột Lô + HSD (theo FEFO); menu ▼ khi Đã ghi sổ có **In 02-VT**; Tham chiếu tới đơn bán, hóa đơn bán, hàng bán trả lại, lệnh sản xuất, kiểm kê, biên bản hao hụt. Form phiếu xuất cũng có dòng Tham chiếu như form phiếu nhập. Các màn hình Chuyển kho, Lắp ráp, Lệnh sản xuất, Kiểm kê dùng cùng khung.

## B. Tham chiếu hai chiều giữa các chứng từ
1. Trên **form** mọi chứng từ, dòng **"Tham chiếu"** (cạnh "Kèm theo … chứng từ gốc", như mẫu MISA) liệt kê **tất cả** chứng từ liên quan dưới dạng link số chứng từ, kèm loại và trạng thái khi rê chuột:
   | Chứng từ | Hiện tham chiếu tới |
   |---|---|
   | Đơn mua | các phiếu nhập mua, phiếu trả NCC, hóa đơn mua liên quan |
   | Phiếu nhập mua | đơn mua nguồn, hóa đơn mua đã liên kết, phiếu trả NCC gắn phiếu này |
   | Đơn bán | các phiếu xuất bán, hàng bán trả lại, hóa đơn bán |
   | Phiếu xuất bán | đơn bán nguồn, hóa đơn bán, phiếu hàng bán trả lại |
   | Lệnh sản xuất | các phiếu xuất NVL, nhập TP, nhập phế liệu, trả NVL |
   | Phiếu kho từ LSX | lệnh sản xuất |
   | Chuyển kho | biên bản chênh lệch, phiếu xử lý chênh lệch (hao hụt / chuyển ngược / bổ sung) |
   | Kiểm kê | phiếu thừa, phiếu thiếu sinh ra |
   | Phiếu điều chỉnh (TV5) | phiếu gốc; phiếu gốc hiện các phiếu điều chỉnh |
   | Hóa đơn | các phiếu kho đã liên kết |
2. Link mở đúng form chứng từ đó (cửa sổ phiếu chồng lên, đóng thì quay lại phiếu trước). Người không có quyền xem chứng từ liên quan: **hiện số chứng từ nhưng không mở được**, rê chuột báo không có quyền.
3. Tham chiếu **chỉ đọc** từ các liên kết đã có (nguồn, `adjusted_document_id`, hóa đơn, biên bản, kiểm kê…) – không cho gõ tay tham chiếu tự do.
4. API dùng chung: `GET /api/documents/:type/:id/references` trả về danh sách liên quan hai chiều (loại, id, số, ngày, trạng thái, quan hệ: nguồn / sinh ra / hóa đơn / điều chỉnh…), đã lọc theo quyền.

## C. Một chứng từ – nhiều góc nhìn (như "Mua hàng" và "Nhập kho" của MISA dùng chung NK00003)
1. Phân hệ **Mua hàng** thêm tab **"Nhập mua"**: liệt kê các **phiếu nhập kho lý do mua hàng** (chính là phiếu NK, cùng số, **không tạo bản ghi thứ hai**), cột: Ngày hạch toán, Số chứng từ, Số hóa đơn (đã liên kết), Nhà cung cấp, Tổng tiền, Giá trị nhập kho, Trạng thái, Tham chiếu, Chức năng. Tab **"Trả lại hàng mua"**: các XK `supplier_return`.
2. Phân hệ **Bán hàng** thêm tab **"Xuất bán"** (XK `sales`) và **"Hàng bán trả lại"** (NK `sales_return`), tương tự.
3. Bấm mở là **cùng form phiếu kho**; khi mở từ Mua hàng, form hiện phần đầu theo góc nhìn mua hàng: khối nhà cung cấp (mã, tên, địa chỉ lấy từ danh mục), người giao hàng, nhân viên mua hàng (người lập đơn mua), diễn giải, kèm theo, tham chiếu, số phiếu nhập, ngày hạch toán, ngày chứng từ; góc phải **Tổng tiền hàng** (lớn). Dữ liệu và quy tắc giống hệt khi mở từ Kho.
4. Quyền: xem tab Nhập mua cần quyền xem đơn mua **và** quyền xem phiếu nhập; lập/sửa vẫn theo quyền phiếu kho (không mở cửa sau).
5. **Không làm**: Trả tiền, công nợ, thanh toán, chiết khấu, chi phí mua hàng, Thêm bằng AI, hợp đồng mua hàng, giảm giá hàng mua.

## D. Form phiếu (đối chiếu mẫu MISA)
Phần đầu và dòng hàng đã làm theo B8 (GĐ3). Bổ sung:
- Thanh trên cùng: tiêu đề "Phiếu nhập kho <số>", ô chọn lý do, ô chọn chứng từ nguồn (lệnh sản xuất / đơn mua / đơn bán… theo lý do, có tìm kiếm), nút ⚙, nút đóng.
- Dòng "Kèm theo [số lượng] chứng từ gốc   Tham chiếu <các link>   …".
- Dưới bảng dòng hàng: "Tổng số: N bản ghi", phân trang dòng hàng khi nhiều dòng; nút Thêm dòng, Xóa hết dòng (chỉ khi được sửa).
- Không hiển thị TK Nợ/Có, chiều dài/rộng/cao (đã chốt để trống / không làm).

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
- [ ] Mọi loại chứng từ dùng chung khung danh sách chính – chi tiết; chọn dòng hiện chi tiết đúng; dòng Tổng đúng theo bộ lọc; mặc định "Đầu năm tới hiện tại"; tìm kiếm, lọc, sắp xếp, phân trang, xuất Excel đúng; Thực hiện hàng loạt chỉ có In và Xuất Excel.
- [ ] Menu Xem ▾ chỉ hiện thao tác hợp lệ theo trạng thái và quyền.
- [ ] Tham chiếu hai chiều đúng cho mọi cặp ở bảng B; link mở đúng phiếu; không quyền thì không mở; API references lọc theo quyền.
- [ ] Tab Nhập mua / Trả lại hàng mua / Xuất bán / Hàng bán trả lại hiện đúng phiếu, cùng số, không có bản ghi trùng; mở ra cùng form; quyền đúng.
- [ ] Không phát sinh nghiệp vụ mới; mọi test cũ pass; `npm test` không đụng `server/data`; build OK.
