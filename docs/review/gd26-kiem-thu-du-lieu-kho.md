# Hồ sơ kiểm thử kho KT26-1201

Thực hiện ngày 01/12/2026 trên Local 5173, kho `DT-LOCAL` (Kho nguyên vật liệu 03). Hồ sơ dùng dữ liệu kiểm thử đã lưu qua API nghiệp vụ. Các kết quả dưới đây được đọc lại sau khi lưu.

| Màn hình | Dữ liệu và kết quả quan sát |
| --- | --- |
| [Chờ duyệt](http://localhost:5173/approvals) | `NK2026-00007` đang chờ cấp 1. Phiếu nhập 1 kg chưa phát sinh dòng thẻ kho. Quản trị theo dõi trạng thái và vai trò cần duyệt. |
| [Quy hoạch vị trí](http://localhost:5173/catalog/pog-ops?warehouseId=3) | Mặt hàng `KT26-1201-PP` quy hoạch vào ô `KT26-01`, ngưỡng 8–20 kiện. Ô trống nên danh sách việc gợi ý bổ sung lên 20 kiện. |
| [Kiểm tra chất lượng](http://localhost:5173/catalog/incoming-quality?q=KT26-1201-QC) | Lô `KT26-1201-QC` có 4 kg, đang Chờ kiểm. Đơn mua `DMH2026-00004` và phiếu nhập đã ghi sổ `NK2026-00008` là chứng từ nguồn. |
| [Phạm vi thu hồi lô](http://localhost:5173/warehouse/recall?itemCode=DT-HAT-01&lotNo=PP-LOCAL-MX3BUV3K) | Dùng lô có sẵn `PP-LOCAL-MX3BUV3K` để truy tới lô thành phẩm `LSX2026-00001-01`. Kết quả có 2 lô, 4 dòng tồn tại kho và 0 dòng giao khách gắn với các lô này. |
| [Giữ hàng](http://localhost:5173/warehouse/reservations?warehouseId=3) | Lượt giữ số 2 đang giữ 1 kg lô `PP-LOCAL-MX3BUV3K` tại ô `DT-LOCAL-B` cho `LSX2026-00002`, hạn 08/12/2026. |
| [Đề nghị mua NVL](http://localhost:5173/warehouse/material-needs?warehouseId=3&needBy=2026-12-15) | Nhu cầu 30 kg, tồn dùng được 6,5 kg, thiếu 23,5 kg. Hệ thống trả về đơn mua nháp có sẵn `DMH2026-00003` cho lượng thiếu. |
| [Thẻ kho S12-DN](http://localhost:5173/reports?tab=s12&warehouseId=3&itemId=8&from=2026-12-01&to=2026-12-01) | Có 1 dòng nhập 4 kg từ `NK2026-00008`. Số lượng đã nhập sổ và tình trạng chờ QC được theo dõi ở hai màn hình tương ứng. |
| [Kiểm kê luân phiên](http://localhost:5173/warehouse/stocktake?view=cycle-count) | Lịch kiểm kê Khu lưu trữ kiểm thử 01, chu kỳ 14 ngày, lần đến hạn 08/12/2026. |

Thẻ kho chỉ còn một lối vào chính ở Báo cáo. Liên kết cũ từ Tổng hợp chuyển đến Báo cáo cùng bộ lọc. Trong Kho → Kiểm kê, nút Kiểm kê luân phiên mở danh sách lịch. Phiếu kiểm kê quản lý đợt đếm và đối chiếu, lịch luân phiên quản lý khu, chu kỳ và ngày đến hạn.

Hai tài khoản dùng khi duyệt đơn mua và phiếu nhập QC đã được khóa lại. Ma trận quyền và cấu hình duyệt dùng trong ca được trả về thiết lập trước đó.
