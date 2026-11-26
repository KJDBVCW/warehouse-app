# Kết quả kiểm tra GĐ6C lần 1 (Codex, 26/11/2026)

**CHƯA ĐẠT.** Đối chiếu `gd6c-danh-sach-tham-chieu` tại `1f5a083` với `main` tại `347ccf9` và [yêu cầu GĐ6C](../yeu-cau/gd6c-danh-sach-va-tham-chieu.md). Các mục dưới đây là nội dung bàn giao để Gemini sửa trên nhánh GĐ6C.

## Lỗi cần sửa

### H1 – Tham chiếu bỏ mất hóa đơn thay thế (B1–B2)

`addUnique` gộp theo `type:docNo`. Hóa đơn đã hủy có thể giữ liên kết với phiếu kho, còn hóa đơn thay thế có thể dùng lại cùng ký hiệu và số. Kiểm tra API trên SQLite `:memory:` với hai hóa đơn cùng mã `A/001` gắn vào một phiếu nhập cho thấy API chỉ trả hóa đơn đã hủy, ID 1. Hóa đơn hiệu lực, ID 2, bị loại. Cột và dòng Tham chiếu vì vậy có thể dẫn người dùng tới hóa đơn đã hủy trong khi hóa đơn đang có hiệu lực không xuất hiện. Gộp theo loại và ID bản ghi trước khi che ID theo quyền, rồi kiểm tra cả hai chiều. [Gộp tham chiếu](../../server/src/modules/documents/references.js#L144) · [Quy tắc khóa hóa đơn](../../server/src/modules/invoices/service.js#L70)

### H2 – Xuất Excel cắt ở 5.000 chứng từ (A1)

API lấy duy nhất một trang 5.000 dòng rồi mới lọc các ID đã chọn. Danh sách lọc có trên 5.000 dòng sẽ bị cắt khi xuất và file vẫn ghi số dòng đã cắt như tổng bản ghi. Nếu chọn chứng từ sau mốc này thì chứng từ được chọn cũng bị bỏ khỏi file. Xuất toàn bộ bản ghi khớp bộ lọc hoặc các ID đủ quyền đã chọn, giữ thứ tự danh sách và kiểm tra số dòng cùng dòng Tổng của Excel với hơn 5.000 bản ghi. Đã xác nhận giới hạn và thứ tự xử lý qua mã nguồn. Lần chạy mẫu lớn qua API bị ngắt kết nối trước khi đọc được tệp. [Trang dữ liệu dùng để xuất](../../server/src/modules/documents/routes.js#L290) · [Lọc ID sau khi lấy trang](../../server/src/modules/documents/routes.js#L379)

### H3 – Menu Xem hiển thị thao tác không thực hiện được (A2)

Mục **Đính kèm** luôn hiện với phiếu Nháp và mở màn hình mặc định, kể cả khi người xem không có quyền tải tệp lên. Mục **Bỏ ghi sổ** hiện với mọi phiếu đã ghi sổ nếu tài khoản có quyền `unpost`, kể cả phiếu sinh từ kiểm kê hoặc xử lý chênh lệch. Server luôn chặn bỏ ghi sổ riêng lẻ với hai nguồn này. Dùng cùng điều kiện nghiệp vụ ở menu và form, cho mục Đính kèm mở đúng phần tệp. [Menu phiếu kho](../../client/src/modules/warehouse/InventoryDocTab.jsx#L347) · [Điều kiện đính kèm trong form](../../client/src/modules/warehouse/InventoryDocModal.jsx#L2090) · [Quy tắc bỏ ghi sổ ở server](../../server/src/modules/inventory/service.js#L2048)

### H4 – Tìm chứng từ nguồn chỉ trong 100 kết quả đầu (D)

Ô nguồn trên form phiếu kho tìm cục bộ trong trang đầu gồm tối đa 100 chứng từ. Với trả hàng, hai truy vấn còn lọc lý do mua hoặc bán sau khi tải trang, nên phiếu nguồn hợp lệ có thể nằm ngoài kết quả dù số phiếu được gõ chính xác. Chuyển tìm theo số chứng từ và lọc lý do sang truy vấn server, giữ các điều kiện hiện tại về trạng thái và quyền. Kiểm tra với phiếu nguồn hợp lệ ngoài trang đầu. [Truy vấn chứng từ nguồn](../../client/src/modules/warehouse/InventoryDocModal.jsx#L233)

## Kiểm thử và phạm vi xác minh

- `npm.cmd run build` đạt. Vite cảnh báo bundle lớn hơn ngưỡng mặc định.
- `npm.cmd test` hai lần đều đạt 122/123. Ca nhập ô Excel rồi in QR trong `catalog.test.js` chạm timeout 5 giây. `npm.cmd test -w server -- --maxWorkers=1 --minWorkers=1` đạt 123/123, gồm 9 ca GĐ6C và kiểm tra snapshot `server/data` trong bộ test.
- Đã đối chiếu code cho 11 loại chứng từ dùng khung chung, modal tham chiếu, 4 tab Mua/Bán và cấu hình cột của ADMIN. Kiểm thử sẵn có bao phủ các chuỗi tham chiếu chính, lọc theo quyền và hai tab Nhập mua/Xuất bán ở API. Chưa thao tác giao diện trên trình duyệt để xác nhận modal xếp chồng, kéo thanh chia hoặc quyền hiển thị menu và cả 4 tab.
- Cột **Tổng tiền** và **Giá trị nhập kho** ở Nhập mua hiện lấy cùng `totalAmount`. Chưa có định nghĩa riêng trong yêu cầu về cách tính hai chỉ tiêu, nên cần làm rõ nếu chủ dự án muốn hai số khác nhau. [Cột trên danh sách Nhập mua](../../client/src/modules/warehouse/InventoryDocTab.jsx#L214)
- Đã gọi Gemini CLI `0.71.1` ở chế độ chỉ đọc để đối chiếu độc lập. CLI dừng vì chưa có phương thức xác thực trong phiên này, nên kết luận trên là của Codex dựa trên bản Gemini đã bàn giao.
