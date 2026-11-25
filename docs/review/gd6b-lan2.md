# Kiểm tra GĐ6B – lần 2 (nhánh `gd6b-so-do-kho`, commit 6f9cad6)

**Kết luận: ĐẠT – merge vào `main`.** Còn 2 điểm nhỏ ghi ở mục 4, chuyển sang làm cùng GĐ6C (không chặn).

## 1. Kiểm tra chung
| Hạng mục | Kết quả |
|---|---|
| `npm test` | 114/114 đạt; các tệp mồi trong `server/data` còn nguyên |
| `npm run build` | Đạt |
| Nâng cấp từ CSDL của `main` (chạy 012 + 013) | Đạt – không mất dữ liệu, `foreign_key_check` và `integrity_check` sạch |
| H1 bỏ cảm biến, H2 bỏ M365 | Đạt – grep mã và tài liệu không còn sót; migration 013 đã xóa bảng |

## 2. Các mục sửa của lần 1
| Mục | Kiểm tra độc lập | Kết quả |
|---|---|---|
| H3 Màu kệ theo % đầy | Nạp 96 ô có tồn 0 / 1 / ½ / max−1 / max kiện, rồi xem mặt bằng kho | Đạt – kệ tô màu theo % đầy, có chú giải 4 mức và cảnh báo |
| H4 Kiện vẽ theo số lượng | Mặt đứng kệ A-01: ô 6/12, 11/12, 1/30, 15/30, 0/20… | Đạt – số kiện vẽ đúng số lượng; ô trống hiện "Trống (POG: …)" và kích thước ô |
| H5 Sơ đồ khuôn viên nhà máy | `PUT /layout/factory` với cổng, đường nội bộ, xưởng, bãi xe và 5 kho | Đạt – vẽ theo không gian thực, tỷ lệ 10 m, hướng Bắc, % đầy từng kho; kho chưa xếp vị trí (K-MOI) nằm ở cột "Chưa xếp vị trí" |
| H6 Phần G – POG chức năng | Kiểm thử độc lập: sức chứa gợi ý ⌊W/w⌋×⌊D/d⌋×min(⌊H/h⌋, xếp chồng) có thử xoay; max nhập tay không vượt gợi ý; BR-PG1, BR-PG2; Kho hàng mới chỉ xuất qua chuyển kho (BR-WH3); việc bổ sung hàng; báo cáo tuân thủ | Đạt |

## 3. Vẽ Excel và tải lên (Phần C), tự sinh sơ đồ (A4)
| Kịch bản | Kết quả |
|---|---|
| Tự sinh → xuất Excel | Đếm bảng `racks`, `bins`, `zones`, `item_bin_assignments`, `warehouse_excel_imports` trước và sau: **không đổi** → chỉ xuất tệp, không ghi CSDL. Tệp có 5 sheet: Hướng dẫn, Mặt bằng, Kệ, Ô sàn, POG |
| Tải lên tệp lỗi (đổi một ô `KE:` thành mã không có, thêm `CUA:SAI`) | Bị từ chối (`canConfirm=false`) và báo lỗi theo địa chỉ ô, ví dụ `Mặt bằng!B5`, `Kệ!A2`. CSDL không đổi, **tệp vẫn được lưu** vào lịch sử |
| Tải lên tệp đúng | Trả về bảng xem trước (`diff`: số khu, kệ, ô tạo mới, cập nhật, ngưng dùng) và chưa ghi gì cho tới khi xác nhận |
| Xác nhận | Tạo 8 kệ, 96 ô; ghi nhật ký `LAYOUT_EXCEL_PREVIEW` và `LAYOUT_EXCEL_APPLY` (lưu cả trước và sau) |
| Xác nhận lần 2 cùng tệp | Bị chặn `LAYOUT_IMPORT_ALREADY_APPLIED` |
| Lịch sử tải lên và tải lại tệp gốc | Đạt – tải lại đúng kích thước tệp gốc (17 944 byte) |
| Link hướng dẫn MISA | Có trên màn hình, ngay cạnh nút "Vẽ Excel & Tải lên" |

## 4. Điểm nhỏ (làm cùng GĐ6C, không chặn merge)
1. **Nhãn cổng bị lặp ở sơ đồ khuôn viên:** cổng khai báo ở mép **dưới**, nhưng ngoài nhãn nhỏ đúng chỗ, còn một nhãn đen lớn "Cổng chính" luôn hiện ở **mép trên**. Hai nhãn này dễ làm người xem hiểu sai vị trí cổng. Cần bỏ nhãn cố định, chỉ vẽ cổng theo `wall` và `offsetCm`.
2. **Mặt đứng kệ cần cuộn ngang khi kệ có 8 ngăn trở lên** (khung 1440 px chỉ hiện khoảng 6,5 ngăn), và không có dấu hiệu cho biết còn ngăn ở bên phải. Cần thêm nút thu nhỏ hoặc bóng mờ ở mép phải để báo "còn nữa".

Ảnh: `gd6b-lan2-tong-quan.png`, `gd6b-lan2-mat-dung-ke.png`.
