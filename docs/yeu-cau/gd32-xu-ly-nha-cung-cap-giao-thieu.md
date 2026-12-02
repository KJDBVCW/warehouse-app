# GĐ32 – Theo dõi xử lý nhà cung cấp giao thiếu

## Phạm vi nghiệp vụ

Kho ghi nhận lượng thực nhận trên phiếu nhập và đối chiếu với đơn mua. Khi đã nhận một phần, người có quyền nhận kho hoặc cập nhật đơn mua được lập một phương án cho phần còn chờ. Hệ thống lưu mặt hàng, số lượng đang xử lý, người theo dõi, hạn, lý do và tham chiếu chứng từ.

Ba phương án:

1. **Chờ nhà cung cấp giao bù:** lưu ngày nhà cung cấp cam kết, bằng chứng cam kết và người theo dõi. Chỉ hoàn tất sau khi lượng giao bù đã có trên phiếu nhập ghi sổ, gắn đúng đơn mua và dòng nguồn.
2. **Đề nghị đóng phần còn thiếu:** chờ người có quyền duyệt đơn mua. Khi duyệt, hệ thống khóa đúng lượng được chấp thuận trên các dòng đơn mua. Không sửa lượng đã nhận; lần nhận vượt phần còn mở bị chặn.
3. **Mua bù khẩn cấp:** ghi tổng tiền dự kiến và tham chiếu báo giá/hóa đơn để người có thẩm quyền duyệt. Khi duyệt, khóa lượng tương ứng trên đơn mua gốc để tránh nhận trùng. Người mua tạo một đơn mua riêng đã duyệt cho hàng thay thế; yêu cầu chỉ hoàn tất sau khi liên kết đơn mua riêng có đủ mặt hàng và lượng.

## Kiểm soát

- Chỉ mở xử lý thiếu khi đơn mua đã duyệt và có nhận thực tế một phần. Lượng cho từng dòng do người dùng ghi; hệ thống không tự điền số lượng thực nhận.
- Mỗi lượng đang chờ duyệt được giữ chỗ để phiếu nhập khác không thể ghi nhận trùng. Từ chối đề nghị sẽ giải phóng phần giữ chỗ.
- Người lập không được tự duyệt đóng thiếu hoặc mua bù. Người duyệt cần có quyền `PURCHASE_ORDER:approve`.
- Tạo yêu cầu hoặc duyệt không tự ghi tăng tồn. Hàng mua bù chỉ tăng tồn qua phiếu nhập riêng theo đơn mua bù.
- Mỗi tạo, duyệt, từ chối và hoàn tất được ghi nhật ký cùng giao dịch dữ liệu.
- Chỉ lưu tham chiếu đến thỏa thuận/hóa đơn; không thay thế chức năng đối chiếu hóa đơn, thanh toán hoặc hoàn ứng tài xế.

## Kiểm thử nghiệp vụ

- Chặn ghi nhận yêu cầu trên đơn chưa duyệt/chưa nhận một phần, dòng sai, số lượng bằng 0, vượt phần còn lại và dòng lặp.
- Khi đang chờ duyệt đóng/mua bù, chặn phiếu nhập ghi vượt lượng được phép.
- Cho phép giao bù qua phiếu nhập gắn đơn gốc và chỉ hoàn tất đủ lượng đã theo dõi.
- Chỉ người có quyền khác người lập được duyệt; kiểm tra từ chối giải phóng lượng.
- Duyệt đóng thiếu khóa đúng lượng nhưng không đổi sổ tồn; phiếu nhập sau đó không thể nhận phần đã đóng.
- Mua bù cần được duyệt trước, khóa phần còn thiếu ở đơn gốc, liên kết đơn mua bù đã duyệt đủ mã hàng/số lượng; nhập hàng qua đơn mua riêng.
