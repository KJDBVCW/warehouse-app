# Nghiệm thu kỹ thuật GĐ6D (27/11/2026)

**ĐẠT** trên nhánh `gd6d-lockfile-review` tại `7d8232d`, theo [yêu cầu GĐ6D](../yeu-cau/gd6d-ve-excel-bo-qr-ton-theo-vi-tri.md).

- **Sơ đồ Excel.** Trên Chrome, tải được mẫu hai trang tính, tệp sai mã kho báo đúng ô `Khuôn viên!D6`, tệp hợp lệ hiện bản xem trước và áp dụng sau xác nhận. Kiểm thử tự động bao phủ khóa chỉnh hình học ngoài luồng Excel và chặn xác nhận hai lần.
- **Nhãn và vị trí.** Kiểm thử tự động xác nhận đã gỡ chức năng QR, giữ lịch sử quét, in nhãn chữ và gợi ý vị trí theo POG và sức chứa. `npm ci` cài mới thành công sau khi đồng bộ lockfile.
- **Tồn theo vị trí.** Trên Chrome, nút **Danh sách hàng** mở đúng báo cáo đã lọc kho HH và số liệu khớp Nhập–Xuất–Tồn (NXT). Tài khoản được xem sơ đồ nhưng thiếu quyền xem báo cáo không thấy nút và nhận HTTP 403 khi gọi báo cáo. Kiểm thử tự động bao phủ đối chiếu theo ngày, đơn vị tính, hàng đi đường, xem nguồn, xuất Excel/PDF và chặn xuất khi lệch NXT.
- **Nâng cấp và hồi quy.** Kiểm thử nâng SQLite từ migration `014` lên `015` đạt. Toàn bộ 133 ca kiểm thử server và build production đều đạt. Thao tác trên trình duyệt dùng bản sao cơ sở dữ liệu mẫu.
