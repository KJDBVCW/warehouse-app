# Nghiệm thu kỹ thuật GĐ7 (27/11/2026)

**Đạt trên dữ liệu mẫu và Chrome giả lập tablet.** Kiểm tra trên nhánh `gd7-tich-hop-gd6d`. Còn xác nhận thao tác trên tablet thật trước khi triển khai.

## Một tháng từ nhập số dư đầu kỳ đến khóa sổ

Sinh riêng kỳ 10/2026 qua API nghiệp vụ với 500 mã hàng, 4 kho và 10 tài khoản. Lượt chạy có nhập mua hai lần, trả nhà cung cấp, sản xuất, chuyển kho và xử lý chênh lệch, lắp ráp, bán và nhận trả hàng, hóa đơn và kiểm kê. Kỳ đã tính giá và khóa sổ. API chặn bỏ ghi sổ phiếu nhập trong kỳ với mã `BR08_PERIOD_LOCKED`. Tồn theo kho, ô, mã hàng và lô khớp với 514 dòng sổ kho khi đối chiếu hai chiều.

Dashboard và Biểu đồ kho khớp báo cáo Nhập–Xuất–Tồn cho kỳ 01–31/10/2026. Đơn vị tiền là đồng.

| Phạm vi | Giá trị nhập | Giá trị xuất | Giá trị tồn cuối |
| --- | ---: | ---: | ---: |
| Tổng quan | 382.087.400 | 862.200 | 381.225.200 |
| HH | 16.027.200 | 4.200 | 16.023.000 |
| NVL | 285.809.700 | 572.000 | 285.237.700 |
| PL | 21.131.100 | 0 | 21.131.100 |
| TP | 59.123.600 | 290.200 | 58.833.400 |

Báo cáo tổng quan loại luân chuyển nội bộ khỏi giá trị nhập và xuất. Báo cáo từng kho ghi nhận luân chuyển của kho đó.

## Tra cứu, phân quyền và khôi phục

- Chrome giả lập chạm ở 768 × 1.024 và 1.024 × 768 px. Chọn tháng 10/2026 trên Dashboard hiển thị ngày chốt 31/10/2026. Tìm `PP-001` và `NK2026-00001` đều trả về đúng phiếu nhập. Đã mở chi tiết phiếu từ kết quả tìm theo mã hàng. Tài khoản kho HH thấy chứng từ thuộc kho HH khi tìm `BB-001`, không thấy kết quả ngoài quyền khi tìm `PP-001` và không thấy nút xuất Excel.
- API từ chối bằng HTTP 403 khi tài khoản kho HH chọn kho NVL trong Tra cứu hoặc gọi Biểu đồ kho NVL. Ca hồi quy kiểm tra tìm mã hàng trên 11 loại chứng từ.
- Thử sao lưu và khôi phục bằng API trên cơ sở dữ liệu mẫu. 12 bảng nghiệp vụ khớp trước và sau khôi phục. SQLite qua kiểm tra toàn vẹn và khóa ngoại. Kết quả biểu đồ của cả năm phạm vi khớp lại sau khôi phục. Lần tích hợp trước đã xác nhận nâng migration `014` lên `015` trên bản sao.
- Toàn bộ 138 ca kiểm thử server và bản build production đạt.
