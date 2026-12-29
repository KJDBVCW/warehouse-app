# Dữ liệu mẫu các phân hệ bổ sung

Bộ `MAU261203` được ghi qua API của Local 5173. Nguồn số liệu là tình huống mô phỏng cho doanh nghiệp sản xuất nhựa. Tìm theo mã, số chứng từ hoặc nội dung `MAU261203` tùy màn hình.

| Màn hình | Hồ sơ tra cứu | Kết quả đối chiếu |
| --- | --- | --- |
| Danh mục | 22 mục tham chiếu có mã bắt đầu bằng `MAU261203`; hai đối tác mẫu mở tại danh mục đối tác | Danh mục Ngân hàng, CCDC, TSCĐ, nhân viên, tài khoản, điều khoản thanh toán và các nhóm mới có dữ liệu. Những mục thuế tham chiếu để trống thuế suất. |
| Số dư ban đầu | `MAU261203-CHOT` và `SDN2026-00001` | Tám hồ sơ số dư theo nhóm, gồm tài khoản, công nợ khách hàng/nhà cung cấp/nhân viên, CCDC, TSCĐ, chi phí trả trước và chi phí dở dang. Số dư tài khoản ngân hàng mẫu là 30.000.000 đồng. |
| Tiền mặt | Quỹ `MAU261203-QUY`. Thu `PT2026-00001`, chi `PC2026-00001`, kiểm kê `KQ2026-00001`, phiếu hủy `PC2026-00002`, phiếu nháp `PC2026-00003`. | Sổ 11.700.000 đồng, thực đếm 11.650.000 đồng, thiếu 50.000 đồng. Phiếu hủy và phiếu nháp không làm thay đổi số dư. API chặn người lập tự xác nhận. |
| Tiền gửi | Tài khoản `MAU261203-BANK`, báo có `BC2026-00001`, báo nợ `BN2026-00001`, sao kê `DCNH2026-00001`, báo có nháp `BC2026-00002`. | Sổ và sao kê cùng 43.800.000 đồng. Báo có nháp chưa cộng vào số dư. |
| Tiền gửi → Khế ước đi vay | `MAU261203-KU` | Giải ngân 20.000.000 đồng. Chi 6.200.000 đồng gồm 6.000.000 đồng gốc và 200.000 đồng lãi/phí. Còn dư nợ gốc 14.000.000 đồng. |
| Công cụ dụng cụ, chi phí trả trước | `MAU261203-XE`, `MAU261203-CAN`, `MAU261203-BH` | Xe đẩy được điều chuyển, kiểm kê đủ, tăng giá trị 120.000 đồng và phân bổ tháng 11/2026 là 210.000 đồng. Cân hỏng được ghi giảm. Bảo hiểm kho phân bổ 1.000.000 đồng/tháng. |
| Tài sản cố định | `MAU261203-EP`, `MAU261203-NA`, `MAU261203-MAYCU` | Có điều chuyển, kiểm kê, kế hoạch, khấu hao tháng 11/2026 là 4.000.000 đồng, đánh giá lại, chuyển quyền sở hữu từ thuê tài chính và ghi giảm. |
| Mua hàng, Bán hàng, Báo cáo → Thuế | `HDM2026-00001`, `HDB2026-00001`, `BGH2026-00001`, `MAU261203001`, `MAU261203002` | Có hợp đồng mua, hợp đồng bán, báo giá, hóa đơn đầu vào/ra và hồ sơ giảm giá. Bảng kê GTGT có cả hai chiều. Hóa đơn là bản ghi mô phỏng trong ứng dụng. |
| Thuế → Khai thuế | Hồ sơ 1–5, nguồn chứa `MAU261203` | XML mô phỏng lưu trữ gồm 01/GTGT tháng lần đầu và bổ sung, 05/KK-TNCN quý, 05/QTT-TNCN và 03/TNDN năm. Các file ghi rõ chỉ dùng kiểm thử, không dùng nộp thuế. |
| Báo cáo → Báo cáo tài chính | Bộ nội bộ kỳ 01–03/12/2026, phiên bản 1, nguồn `MAU261203` | Tiền cuối kỳ 55.500.000 đồng khớp báo cáo lưu chuyển tiền tệ và tình hình tài chính. Khi cố ý tăng tiền cuối kỳ thêm 1 đồng, API từ chối lưu. |

## Ca nhập tay ở Giá thành

Mở **Giá thành → Tính giá thành thành phẩm**. Nhập dở dang đầu kỳ 7.500.000 đồng, nguyên vật liệu 30.000.000 đồng, nhân công 8.000.000 đồng, sản xuất chung đã phân bổ 6.000.000 đồng, dở dang cuối kỳ 3.500.000 đồng và sản lượng 4.000 hộp. Tổng giá thành là 48.000.000 đồng, tương đương 12.000 đồng/hộp. Tab **Kết chuyển chi phí** thể hiện 48.000.000 đồng sang thành phẩm và 3.500.000 đồng còn ở dở dang cuối kỳ. Màn hình chỉ lưu kết quả trong phiên làm việc. Báo cáo chi phí nguyên vật liệu theo lệnh đã có hai lệnh từ dữ liệu Local trước đó.

## Cách xem báo cáo theo kỳ

- Chọn tháng 11/2026 cho báo cáo phân bổ CCDC, chi phí trả trước và chọn năm 2026 cho khấu hao TSCĐ.
- Chọn khoảng 01–03/12/2026 cho báo cáo tiền, bảng kê GTGT hoặc dùng bộ báo cáo tài chính đã lưu.
- Tài khoản xác nhận mẫu `mau261203-xac-nhan` đã khóa và thu hồi các quyền tạm sau lượt chạy.
