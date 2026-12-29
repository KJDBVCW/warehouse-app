# GĐ32 – Theo dõi xử lý nhà cung cấp giao thiếu

## Phạm vi nghiệp vụ

Kho ghi nhận lượng thực nhận trên phiếu nhập và đối chiếu với đơn mua. Khi đã nhận một phần, người có quyền nhận kho hoặc cập nhật đơn mua được lập một phương án cho phần còn chờ. Hệ thống lưu mặt hàng, số lượng đang xử lý, người theo dõi, hạn, lý do và tham chiếu chứng từ.

Hai phương án:

1. **Chờ nhà cung cấp giao bù:** lưu ngày nhà cung cấp cam kết, bằng chứng cam kết và người theo dõi. Chỉ hoàn tất sau khi lượng giao bù đã có trên phiếu nhập ghi sổ, gắn đúng đơn mua và dòng nguồn.
2. **Lái xe mua trực tiếp, nộp hóa đơn:** lái xe tự thanh toán giá thực tế của lượng thiếu, nộp tên lái xe, số/ngày hóa đơn và tổng tiền đã trả. Hồ sơ chờ người có quyền `PURCHASE_ORDER:approve` duyệt; doanh nghiệp tự gán quyền này cho vai trò phù hợp (thường là người mua hàng, không mặc định Ban giám đốc). Khi duyệt, lượng thiếu được khóa trên đơn mua gốc để không nhận trùng từ nhà cung cấp. Sau đó kho lập phiếu nhập lý do Khác theo hàng thực nhận, ghi đơn giá theo hóa đơn; hồ sơ chỉ hoàn tất khi gắn phiếu nhập đã ghi sổ có đúng mặt hàng, số lượng, số hóa đơn và cùng kho với đợt nhận ban đầu. Tổng tiền hóa đơn được lưu trên hồ sơ duyệt, không mặc định bằng giá trị nhập kho vì có thể khác cách xử lý thuế. Không tạo đơn mua thay thế.

## Kiểm soát

- Chỉ mở xử lý thiếu khi đơn mua đã duyệt và có nhận thực tế một phần. Lượng cho từng dòng do người dùng ghi; hệ thống không tự điền số lượng thực nhận.
- Mỗi lượng đang chờ duyệt được giữ chỗ để phiếu nhập khác không thể ghi nhận trùng. Từ chối đề nghị sẽ giải phóng phần giữ chỗ.
- Với phương án chờ giao bù, phiếu NK đợt sau phải gắn đúng đơn mua gốc và dòng nguồn. Khi ghi sổ làm số nhận lũy kế đủ số lượng cam kết, đơn mua tự chuyển sang **Đã nhận đủ** và hồ sơ giao bù tự hoàn tất trong cùng giao dịch. Nếu bỏ ghi sổ làm số lượng không còn đủ, hồ sơ tự mở lại và ghi nhật ký.
- Người lập không được tự duyệt hóa đơn mua trực tiếp. Người duyệt cần có quyền `PURCHASE_ORDER:approve`; vai trò được công ty tự cấu hình trong ma trận quyền.
- Tạo hoặc duyệt hồ sơ không tự ghi tăng tồn. Hàng lái xe mua chỉ tăng tồn qua phiếu nhập kho đã duyệt/ghi sổ và được liên kết vào hồ sơ.
- Mỗi tạo, duyệt, từ chối và hoàn tất được ghi nhật ký cùng giao dịch dữ liệu.
- Không tạo đơn mua mới, công nợ hay thanh toán trong luồng này. Hồ sơ chỉ lưu chứng từ hóa đơn/giá trị để duyệt và truy vết; thanh toán trực tiếp do lái xe thực hiện.

## Kiểm thử nghiệp vụ

- Chặn ghi nhận yêu cầu trên đơn chưa duyệt/chưa nhận một phần, dòng sai, số lượng bằng 0, vượt phần còn lại và dòng lặp.
- Khi đang chờ duyệt mua trực tiếp, chặn phiếu nhập gốc nhận trùng lượng đang giữ.
- Nhận giao bù qua phiếu NK đợt 2 gắn đúng đơn mua gốc; tự cập nhật trạng thái đơn và hồ sơ khi đủ lượng. Bỏ ghi sổ phiếu làm giảm lượng nhận phải mở lại hồ sơ giao bù.
- Chỉ người được phân quyền khác người lập được duyệt; kiểm tra từ chối giải phóng lượng giữ.
- Duyệt hóa đơn khóa đúng lượng trên đơn gốc nhưng không tự ghi tồn; phiếu nhập trực tiếp cần đúng mặt hàng/lượng, số hóa đơn trong diễn giải và cùng kho với đợt nhận trước. Tổng tiền hóa đơn được lưu để người duyệt đối chiếu, chưa dùng làm điều kiện so khớp với giá trị nhập kho.
- Từ chối hồ sơ giải phóng lượng; sai/mất phiếu nhập, sai kho, sai hàng/lượng hoặc số hóa đơn trên diễn giải không khớp đều không thể hoàn tất. Tổng tiền hóa đơn được lưu riêng với giá trị nhập kho (có thể khác do xử lý thuế).
