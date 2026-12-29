# Kế hoạch triển khai

Chốt ngày 24/11/2026 (K1–K3 theo đề xuất, K4: code trên GitHub `KJDBVCW/warehouse-app`).

## Thư viện

React, Vite, Express, better-sqlite3 (12.x – có bản dựng sẵn cho Node 24 Windows), Ant Design, React Router, TanStack Query, Day.js, Zod, bcryptjs, jsonwebtoken, cookie-parser, ExcelJS, PDFKit + font DejaVu (`dejavu-fonts-ttf`), multer, Vitest + supertest, `qrcode` và `html5-qrcode` *(bổ sung lại theo phê duyệt chủ dự án cho GĐ10 – quét QR qua Webcam laptop và tệp ảnh QR)*. Dự kiến: Recharts (GĐ7).

Không thêm thư viện ngoài danh sách khi chưa hỏi chủ dự án.

## Thứ tự các giai đoạn

Làm từng giai đoạn; mỗi giai đoạn kết thúc bằng một bản chạy được, có kiểm thử, để chủ dự án (và Claude) kiểm tra trước khi làm tiếp.

| GĐ | Nội dung | Điều kiện hoàn thành | Trạng thái |
| --- | --- | --- | --- |
| 0 | Khung dự án: workspaces, Vite, Express, SQLite, migration, lỗi chung, đăng nhập, khung trang, menu 10 phân hệ, ô quét QR | Đăng nhập admin và thấy đủ menu | ✅ Xong |
| 1 | Quản trị: người dùng, vai trò, ma trận quyền, cấu hình duyệt, nhật ký, kỳ, số chứng từ, doanh nghiệp, sao lưu | Người dùng không có quyền bị chặn đúng chỗ | ✅ Xong |
| 2 | Danh mục: kho–khu–ô, vật tư, đơn vị, định mức, đối tác, lô, POG, nhãn QR, giải mã QR, nhập Excel danh mục, quyền kho | Nhập Excel 500 mã hàng và in nhãn QR ô | ✅ Xong |
| 3 | Lõi kho: phiếu kho chung, duyệt 2 cấp, service ghi sổ, sổ kho, tồn hiện tại; phiếu nhập, phiếu xuất, gợi ý Putaway và FEFO, số dư đầu kỳ, thẻ kho, danh sách chờ duyệt | Nhập rồi xuất qua đủ 2 cấp duyệt; thẻ kho đúng; xuất âm và xuất lô hết hạn bị chặn | ✅ Xong |
| 4 | Chuyển kho 2 bước + biên bản chênh lệch, lắp ráp / tháo dỡ, lệnh sản xuất, kiểm kê, trang Quy trình | Một lệnh SX chạy trọn vòng, truy xuất được lô TP về lô hạt nhựa | ✅ Xong |
| 5 | Đơn mua, đơn bán, sinh phiếu kho từ đơn, hóa đơn và đối chiếu | Đơn mua nhận 2 lần: "nhận một phần" rồi "đã nhận đủ" | ✅ Xong |
| 6 | Tính giá bình quân cuối kỳ (theo kho / không theo kho), khóa sổ, 01-VT, 02-VT, S12-DN, NXT, xuất Excel / PDF | Số liệu tính giá khớp bảng tính tay cho cùng bộ dữ liệu | ✅ Xong |
| 6B | Sơ đồ kho (mặt bằng nhà máy kéo thả, mặt bằng kho tỷ lệ, planogram theo kiện), vẽ Excel 50cm/ô & tải lên, tự sinh ra Excel, QR vận hành B1–B7 + camera, loại kho (xử lý/hủy/tái chế/hàng mới), điều kiện bảo quản, POG có chức năng thật (quy cách, sức chứa kiện, bổ sung hàng, báo cáo tuân thủ) | Sơ đồ nhà máy & 3 cấp kho đạt; Excel 50cm/ô đối chiếu nguyên tử; POG G1–G7, QR B1–B7, BR-ST1, BR-WH1–4 đều pass | ✅ Xong |
| 6C | Chuẩn hóa danh sách, phân trang, tìm kiếm, cột tham chiếu 2 chiều, một chứng từ nhiều góc nhìn và nâng cấp form | Toàn bộ 11 màn hình danh sách chuẩn hóa theo `docs/yeu-cau/gd6c-danh-sach-va-tham-chieu.md` | ✅ Xong |
| 6D | Vẽ sơ đồ kho chỉ bằng Excel, bỏ QR và báo cáo Tồn theo vị trí (kèm 2 điểm nhỏ GĐ6B) | Làm theo `docs/yeu-cau/gd6d-ve-excel-bo-qr-ton-theo-vi-tri.md` | ✅ Đạt [nghiệm thu kỹ thuật](review/gd6d-lan1.md) trên nhánh GĐ6D |
| 7 | Dashboard, tab Biểu đồ kho, tra cứu chứng từ, dữ liệu giả lập đầy đủ, kiểm thử tổng thể, kiểm tra tablet | Chạy một tháng nghiệp vụ giả lập từ đầu đến khóa sổ | Đạt [nghiệm thu kỹ thuật](review/gd7-lan1.md), đã triển khai cục bộ trên Windows, còn xác nhận trên tablet thật trước khi dùng qua mạng nội bộ |
| 8 | Sơ đồ kho từ mặt bằng, chuẩn hóa mã vị trí và POG, kiểm kê hai vòng và biên bản xử lý chênh lệch | Chạy trọn một đợt ở khu thí điểm. Biển, sơ đồ, phiếu đếm và sổ sau xử lý đối chiếu được | Đã chạy trọn đợt trên khu mẫu HH-TD/A và kiểm thử bổ sung kệ, tầng, ô sàn, hàng theo lô. Còn nghiệm thu tại khu thực địa. Xem [kết quả đợt mẫu](04-tien-do.md) và [yêu cầu GĐ8](yeu-cau/gd8-so-do-pog-kiem-ke.md) |
| 9 | Chuyển đổi số vận hành kho. Kiểm tra chất lượng lô, giao việc theo ca, kiểm kê luân phiên, truy xuất phục vụ thu hồi, giữ hàng và đề nghị mua NVL | Mỗi nghiệp vụ có kiểm thử riêng, tra được chứng từ gốc và phân quyền theo kho | Đã lập trình đủ sáu hạng mục và nghiệm thu kỹ thuật trên dữ liệu mẫu. Còn thí điểm theo quy trình và dữ liệu doanh nghiệp |
| 10 | Chuẩn bị vận hành. Sao lưu hồ sơ, phục hồi thử và chuẩn bị nghiệm thu tại kho | Mở ứng dụng từ bản phục hồi riêng, tải được tệp đính kèm và đối chiếu được sổ kho, tồn và hồ sơ | Sao lưu đầy đủ và phục hồi thử đạt trên hai bộ dữ liệu mẫu. Rà soát ổn định đạt 152 ca tự động và mở được 41 màn hình hoặc tab trên Chrome. Chờ nghiệm thu thực địa |
| 10 QR | Quét mã QR qua Webcam laptop và tệp ảnh QR (không cần điện thoại), sinh ảnh PNG / PDF tem khổ lớn ≥ 6×6 cm và ghi nhật ký `qr_scan_logs` | Quét được bằng Webcam laptop + tệp ảnh `.png`/`.jpg`, kiểm tra chặt quyền kho (`BR17`) và không nới lỏng POG | ✅ Xong |
| 11 | Gợi ý cách nhập, thêm cột ngay trong bảng vật tư, và cấu hình trường ở đầu phiếu | Thêm và đặt tên cột trên phiếu nhập, nhập giá trị riêng cho từng dòng rồi lưu và mở lại. Trường ở đầu phiếu có thể hiện trong danh sách và xuất Excel. | Đã triển khai và kiểm tra trên dữ liệu mẫu |
| 14 | Gọn màn hình điều hành và tra cứu, giữ Tìm kiếm thông minh | Mở đúng tra cứu, biểu đồ và đối chiếu theo quyền và chứng từ nguồn. Việc hàng lỗi xuất hiện trên Điều hành ca. | Đã triển khai trong nhánh GĐ14 |
| 15 | Bảng tùy chỉnh mẫu phiếu nhập và quản lý mẫu dùng chung | Lưu và áp dụng bố cục, khôi phục mẫu chuẩn, kiểm tra quyền dùng chung và dữ liệu mẫu phiên bản cũ. | Đã triển khai trong nhánh GĐ15 |
| 16 | Chuẩn hóa Excel và PDF của chứng từ và báo cáo kho | Excel và PDF của 01-VT/02-VT dùng cùng dữ liệu, báo cáo dài có tiêu đề lặp, tệp Excel có vùng in và các mẫu nhập lại đọc được. | Đã triển khai trong nhánh GĐ16 |
| 17 | Bộ chọn loại nhập và cấu hình cột thống nhất | Bộ chọn hiển thị đúng chứng từ nguồn và có đường vào nhận chuyển kho. Cột bổ sung của NK được cấu hình ở Hàng tiền. | Đã kiểm tra trên Local 5173 |
| 18 | Đồng nhất giao diện thiết lập tài khoản, bảo mật và mẫu phiếu | Cùng kiểu ngăn bên phải, lỗi biểu mẫu hiển thị đúng và dùng được ở chiều rộng 390 px. | Đã kiểm tra trên Local 5173 |
| 19 | Đăng nhập bằng họ tên tiếng Việt | Chấp nhận tên có dấu và khoảng trắng, tìm và phân công theo khóa chuẩn hóa, phát hiện tên trùng. | Đã triển khai trong nhánh GĐ19 |
| 20 | Kiểm thử vòng đời kho và các luồng kho đặc biệt | Có kết quả theo từng ca và xác định điểm lệch rủi ro cao. | [Đã kiểm thử](review/gd20-kiem-thu-kho.md) |
| 21 | Sơ đồ kho theo mặt bằng nhìn từ trên xuống | Mở đúng kho, dùng tọa độ thực khi có và hiển thị theo khu khi thiếu tọa độ. | Đã kiểm tra trên Local 5173 |
| 22 | Sơ đồ tổng quan khuôn viên nhà máy | Mở minh họa mặc định, chuyển sang bản đang áp dụng để vào kho thực tế. Định vị kho, khai báo khu nhận/xuất và văn phòng trên Excel theo quyền, đối chiếu bản xem trước trước khi áp dụng. | Đã kiểm tra trên Local 5173 và kiểm thử vòng tải lên, áp dụng, tải về trên cơ sở dữ liệu kiểm thử |
| 23 | Tên đăng nhập theo họ tên không dấu | Gợi ý và lưu tên đăng nhập không dấu, bảo toàn mật khẩu và họ tên, chặn trùng sau chuẩn hóa. | Đã kiểm tra trên Local 5173 |
| 24 | Chỉnh sửa thông tin vai trò | Người được cấp quyền đổi tên và mô tả. Bảo toàn mã, người dùng, quyền và cấp duyệt. Ghi nhật ký trước và sau. | Đã kiểm tra trên Local 5173 |
| 25 | Cấu hình cấp duyệt theo loại chứng từ | Chọn để trống/chưa chốt, riêng cấp 1, riêng cấp 2 hoặc cả hai. Chưa chốt thì không gửi duyệt được. Phiếu giữ số cấp theo lần gửi duyệt. Cấp cuối ghi sổ đúng một lần. | Đã có ba chế độ; bổ sung lựa chọn chưa chốt |
| 26 | Hồ sơ kiểm thử kho và điều hướng | Dữ liệu lưu được ở các màn vận hành. Một lối vào Thẻ kho và nút Kiểm kê luân phiên trong Kiểm kê. | [KT26-1201 trên Local 5173](review/gd26-kiem-thu-du-lieu-kho.md) |
| 27 | Vị trí nút Sửa vai trò | Sửa vai trò từ khung danh sách. Lưu quyền từ ma trận. | Kiểm tra trên Local 5173 |
| 28 | Thứ tự tab phân hệ Kho | Quy trình đứng đầu và mở mặc định. Điều hành ca vẫn mở được từ tab thứ hai. | Kiểm tra trên Local 5173 |
| 29 | Đầu phiếu kho và tra chứng từ nguồn | Tra số hoặc nhập tham chiếu cạnh loại nghiệp vụ ở phiếu nhập, xuất, chuyển, lắp ráp/tháo dỡ và số dư đầu kỳ. | Kiểm tra trên Local 5173 |
| 30 | Đồng nhất biểu mẫu chứng từ | Menu Hóa đơn, đầu phiếu nhập nhất quán, bánh răng và mẫu riêng cho từng loại chứng từ. | Đã kiểm tra trên Local 5173 |
| 31 | Chuyển lô cách ly từ Kho xử lý sang Kho hủy | Chứng từ gốc khớp lô. Quyền nhận được kiểm tra. Nhận thiếu tạo một biên bản và không nhận lặp. | Đã triển khai |
| 32 | Theo dõi nhà cung cấp giao thiếu | Chờ giao bù hoặc lái xe mua trực tiếp lượng thiếu, nộp hóa đơn cho vai trò được phân quyền duyệt; nhận hàng qua phiếu nhập riêng, không lập đơn mua mới. | Đang cập nhật theo quy trình nghiệp vụ đã chốt |
| 33 | KPI QC nhà cung cấp và đóng khắc phục an toàn | Tổng hợp tỷ lệ QC từ hồ sơ đã kết luận; checklist an toàn có người phụ trách, hạn, trạng thái và kết quả đóng. | Đã lập trình; KPI và trạng thái cần đối chiếu dữ liệu doanh nghiệp |

## GĐ12 – Điều hành soạn hàng và bàn giao

1. Cho thủ kho giao việc kiểm soạn trên phiếu xuất gắn lệnh sản xuất hoặc đơn bán. Dùng mã ô, hàng, lô và số lượng để chặn sai tại kho. Người kiểm xác nhận và lưu người nhận trước khi gửi duyệt.
2. Cho đơn bán có nhiều đợt thanh toán theo hợp đồng. Kế toán kho xác nhận số thu theo từng đợt. Kiểm điều kiện trước khi cho chuyến xuất phát hoặc ghi nhận bàn giao. Lưu quyết định ngoại lệ của giám đốc.
3. Nghiệm thu kỹ thuật bằng ca sai mã, sai lô, thu một phần, duyệt ngoại lệ và đối chiếu tồn sau ghi sổ. Kiểm tra nâng cấp dữ liệu trên bản sao trước khi triển khai.

## GĐ13 – Mẫu phiếu nhập và điều hành ca

1. Dùng mẫu nghiệp vụ trên phiếu nhập và bổ sung menu mẫu riêng, quản lý mẫu và phím tắt vào chi tiết.
2. Đối chiếu số ghi sổ xuất, mốc rời kho và số khách thực nhận. Chạy ca bị chặn do thiếu tiền, sau đó ghi nhận giao thiếu.
3. Gom việc từ nghiệp vụ nguồn vào màn Điều hành ca, có người phụ trách, hạn và liên kết nguồn. Lưu hồ sơ kết quả trên bản diễn tập Windows riêng.

## Dữ liệu giả lập

~10 người dùng đủ 9 vai trò; 4 kho (NVL, TP, hàng hóa, phế liệu), mỗi kho vài khu và vài chục ô; ~500 mã hàng (hạt nhựa, phụ gia, hạt màu, bao bì, thành phẩm chai/hộp/ống, phế liệu); định mức cho thành phẩm và vài bộ combo; số dư đầu kỳ và nghiệp vụ 12 tháng (có thể tới 24). Sinh bằng chính các API nghiệp vụ để tồn và sổ kho luôn khớp.

## Kiểm thử tự động bắt buộc

- Service ghi sổ: tồn theo kho, ô, lô sau mỗi loại phiếu; chặn xuất âm; bỏ ghi sổ dựng lại tồn đúng.
- Duyệt 2 cấp: chuyển trạng thái đúng; chặn tự duyệt và một người duyệt cả 2 cấp; tự ghi sổ sau cấp 2.
- Tính giá: so với kết quả tính tay (theo kho, không theo kho, chuyển kho vòng, hàng bán trả lại).
- Khóa sổ: chặn mọi thay đổi trong kỳ đã khóa.
