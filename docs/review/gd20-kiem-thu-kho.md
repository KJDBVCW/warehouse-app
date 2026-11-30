# Kiểm thử danh mục kho và xử lý hàng đặc biệt

Kiểm tra giao diện cổng 5173 bằng tài khoản quản trị. Các ca thay đổi tồn, trạng thái kho và chứng từ chạy qua API trên SQLite trong bộ nhớ. Nhật ký kiểm thử nghiệp vụ bên dưới dùng dữ liệu mẫu.

Kiểm thử hồi quy có 173 ca đạt trên 19 tệp. Build thành công. Các dòng ghi “Lệch” hoặc “Vướng luồng” là kết quả kiểm thử bổ sung, ngoài số ca hồi quy đạt.

```powershell
npm.cmd test -w server -- --maxWorkers=3 --minWorkers=1 --testTimeout=35000 --hookTimeout=60000
```

## Danh mục kho trên Local 5173

| Mã kho | Tên kho | Loại kho |
| --- | --- | --- |
| 16267 | 1 | Nguyên vật liệu |
| DT-AZ-MX3CIB68 | Kho lắp ráp bộ PP | Hàng hóa |
| DT-LOCAL | Kho nguyên vật liệu Local | Nguyên vật liệu |
| DT-TP-LOCAL | Kho thành phẩm Local | Thành phẩm |
| k02 | 2 | Nguyên vật liệu |

Cả năm kho đang hoạt động. Màn **Danh mục → Kho, khu, ô → Thêm kho → Loại kho** có Nguyên vật liệu, Thành phẩm, Hàng hóa, Kho xử lý, Kho phế liệu tái chế, Kho hủy và Kho hàng mới. Loại Kho hủy cũ dùng để đọc và duy trì dữ liệu cũ.

BR11 bảo toàn mã và lịch sử danh mục. Màn kho có **Ngừng theo dõi** cho quyền `CAT_WAREHOUSE:cancel`. API **Dùng lại** yêu cầu `CAT_WAREHOUSE:update`. Thử gọi xóa hẳn trên cơ sở kiểm thử trả 404. Mã đã ngừng theo dõi vẫn bị chặn khi tạo trùng.

## Ma trận ca nghiệp vụ

| Mã | Tình huống | Kết quả quan sát | Minh chứng |
| --- | --- | --- | --- |
| K01 | Tạo kho trống, chọn loại, ngừng rồi dùng lại | Thành công, nhật ký có các lần đổi trạng thái | `gd6b.test.js` |
| K02 | Người thiếu quyền ngừng kho, hoặc gọi xóa hẳn | 403 và 404 tương ứng | `gd6b.test.js` |
| K03 | Tái sử dụng mã kho đã ngừng, hoặc chọn kho đó làm kho mặc định | Chặn | `gd6b.test.js`, `catalog.test.js` |
| K04 | Đổi loại của kho trống, kho còn tồn, kho có phiếu mở | Kho trống đổi được. Kho còn tồn hoặc có phiếu nháp đến bị chặn `BR-WH4_WAREHOUSE_TYPE_LOCKED` | `gd6b.test.js`, thử bổ sung |
| K05 | Ngừng kho đang còn tồn | **Lệch**. API trả 200, kho về `inactive`, lập phiếu mới sau đó bị chặn `INACTIVE_REF` | Thử bổ sung |
| K06 | Ngừng kho đến khi còn chuyến đang vận chuyển, sau đó xác nhận nhận | **Lệch**. Ngừng kho và nhận hàng đều trả 200 | Thử bổ sung |
| K07 | Xóa khỏi sơ đồ ô đã có tồn | Chặn áp dụng tệp Excel `BR-LY2_BIN_IN_USE` | `gd6b.test.js` |
| X01 | Nhập hàng có vấn đề vào Kho xử lý | Phiếu nhập thử ghi sổ và lên tồn | `gd6b.test.js` |
| X02 | Lô mua chờ QC, QC đạt hoặc không đạt | Lô bị giữ theo từng lô. Kết quả đạt mở lô, lô không đạt vẫn bị giữ | `gd5.test.js` |
| X03 | Báo hàng hư, giữ lô và theo dõi trên Điều hành ca | Báo cáo mở và đóng xuất hiện đúng trạng thái | `gd10_ops.test.js` |
| X04 | Kho xử lý trả về kho thường có thông tin QC và chưa có thông tin | Trường hợp có thông tin đi qua duyệt, sang trạng thái vận chuyển, rồi tăng tồn khi nhận. Thiếu thông tin bị chặn `BR-WH1_PROCESSING_OUT_NOT_ALLOWED` | `gd6b.test.js` |
| X05 | Kho xử lý ghi “Không đạt” rồi chuyển về kho thường | **Lệch**. Hệ thống ghi sổ xuất và xác nhận nhận trả 200. Quy tắc đang kiểm tra nội dung có chữ | Thử bổ sung |
| X06 | Kho xử lý lập phiếu xuất hủy trực tiếp, xuất lý do Khác hoặc chuyển sang Kho hàng mới | Chặn `BR-WH1_PROCESSING_OUT_NOT_ALLOWED` | `gd6b.test.js` |
| X07 | Bán hàng hoặc trả nhà cung cấp từ Kho xử lý thiếu nguồn | Chặn `BR-MB1_SOURCE_REQUIRED`. Bán thực tế vẫn phụ thuộc đơn bán, quyền kho và trạng thái lô. Chưa chạy một ca bán trọn vòng riêng từ Kho xử lý | `gd6b.test.js`, đối chiếu quy tắc |
| X08 | Trả nhà cung cấp đúng hoặc khác kho nhập gốc | Trả đúng kho, hàng, lô và số lượng hợp lệ chạy được. Trường hợp kho xuất trả khác kho nhập gốc bị chặn `INVALID_SOURCE_WAREHOUSE`, kể cả nếu vật tư đã được chuyển vào Kho xử lý | `gd5.test.js`, đối chiếu quy tắc |
| X09 | Khách trả hàng, đối chiếu phiếu xuất bán gốc | Nhập trả theo chứng từ gốc và giá xuất chạy được trong luồng bán. Chưa chạy ca chia lượng trả theo nhiều quyết định QC | `gd5.test.js` |
| X10 | Chuyển lô đang cách ly từ Kho xử lý sang Kho hủy | **Vướng luồng**. Tạo phiếu chuyển bị chặn `BR-L2_LOT_NOT_AVAILABLE`. Kho xử lý đồng thời chặn xuất hủy trực tiếp | Thử bổ sung và `gd6b.test.js` |
| H01 | Chuyển hàng khả dụng từ Kho xử lý sang Kho hủy | Ghi sổ xuất đi, chờ nhận; tồn Kho hủy tăng sau khi nhận | `gd6b.test.js` |
| H02 | Xuất hủy tại Kho hủy | Ghi sổ qua hai cấp, giảm đúng tồn và tạo dòng sổ xuất | `gd6b.test.js` |
| H03 | Nhập thẳng, xuất lý do khác hoặc chuyển ra khỏi Kho hủy | Chặn theo BR-WH2. Bán/sản xuất/lắp ráp là các nhánh bị giới hạn trong mã. Số dư đầu kỳ và điều chỉnh kiểm kê hệ thống là nghiệp vụ riêng | `gd6b.test.js`, đối chiếu quy tắc |
| H04 | Lô bị khóa, cách ly hoặc hết hạn | Chặn xuất thông thường. Phiếu xuất trả NCC hoặc xuất hủy được xét ngoại lệ trạng thái lô, đồng thời vẫn chịu ràng buộc loại kho và chứng từ nguồn | `inventory.test.js` |
| T01 | Nhập phế liệu từ lệnh sản xuất, xuất nhựa tái chế cho lệnh và truy xuất lô | Chạy trọn vòng với Kho phế liệu tái chế | `gd4.test.js` |
| T02 | Nhập phế liệu LSX nhầm loại kho, lệnh chưa duyệt hoặc đã đóng | Mã kiểm tra loại kho và trạng thái lệnh. Chưa chạy thêm đầy đủ tổ hợp từng loại kho với từng trạng thái lệnh | Đối chiếu quy tắc kho và LSX |
| M01 | Nhập hàng thiếu POG vào Kho hàng mới và báo cáo chờ xếp | Ghi sổ được, báo cáo có mặt hàng và số ngày chờ | `gd6b.test.js` |
| M02 | Xuất thẳng từ Kho hàng mới hoặc chuyển khi chưa có POG | Chặn. Sau khi cấu hình POG, chuyển và nhận đúng ô thành công | `gd6b.test.js` |
| M03 | Kho thường, sai ô POG, vượt sức chứa, khu nhận hàng tạm, điều kiện bảo quản | Chặn sai ô, vượt kiện, sai điều kiện. Khu nhận hàng có ngoại lệ POG | `gd6b.test.js` |
| C01 | Chuyển kho nhận đủ, nhận thiếu hoặc thừa | Nhận đủ tăng tồn bên nhận. Thiếu/thừa tạo biên bản. Phần thừa chưa xác lập được nguồn không tăng tồn | `gd4.test.js`, `gd6b.test.js` |
| C02 | Sai ô đến, nhận lặp, người ngoài kho, ngày nhận trước ngày gửi | Chặn sai ô, nhận lặp và ngoài kho. Ngày nhận trước ngày gửi bị chặn theo BR-D8 | `gd4.test.js`, `gd6b.test.js`, đối chiếu quy tắc |
| C03 | Kiểm kê theo ô/lô, hai vòng, xử lý chênh lệch | Ghi nhận hai vòng và điều chỉnh một lần sau duyệt | `gd8Minutes.test.js` |
| C04 | Tồn âm, lô sai, kỳ khóa, hai phiếu cùng dùng một lượng tồn | Chặn theo bộ quy tắc tồn, lô và kỳ | `inventory.test.js`, `gd4.test.js` |
| C05 | Tiếp tục dùng Kho hủy cũ, ngừng tạo khu Cách ly cũ | Nâng cấp giữ loại kho và khu cũ. Tạo khu Cách ly mới bị chặn, quy tắc Kho hủy áp dụng cho mã loại cũ | `gd6b.test.js`, đối chiếu quy tắc |

## Ca cần nghiệm thu với quy trình doanh nghiệp

- Một lô hàng trả về được tách số lượng theo quyết định nhập lại, trả nhà cung cấp, tái chế hoặc hủy. Cần xác nhận nghiệp vụ, thẩm quyền duyệt và liên kết theo phần lượng.
- Phân công làm lại hoặc tái chế vật tư không đạt, ghi lại hao hụt, lô đầu vào, lô thành phẩm và số lượng bàn giao. Luồng phế liệu tạo từ lệnh sản xuất đã có kiểm thử.
- Hồ sơ tiêu hủy có người chứng kiến, bằng chứng cân đo, biên bản bàn giao và liên kết sổ kho. Bộ ca hiện xác nhận phiếu xuất hủy và hạch toán số lượng.
- Điều kiện ngừng kho cần thống nhất đối với tồn, hàng đang đi, đơn mở, kiểm kê, lịch sử và vai trò. Ca kho trống đã đạt.

## Thứ tự xử lý theo rủi ro

1. Chặn ngừng kho khi còn tồn, còn hàng đi hoặc đang có hồ sơ mở. Kiểm tra trạng thái kho ở bước nhận.
2. Dùng kết quả QC có trạng thái và tham chiếu rõ cho quyết định chuyển về kho thường. Ca “Không đạt” và chưa có quyết định phải bị chặn.
3. Mở đường xử lý có phê duyệt cho lô đang cách ly chuyển hủy và trả NCC từ kho xử lý, vẫn giữ số lô và chứng từ gốc. Thử cả trường hợp nhận thiếu, nhận lặp và sai quyền.

## Tài liệu đối chiếu thực tế

- Kho cách ly, giữ tồn, giải phóng tồn sau kiểm tra và xử lý hàng hủy. [Microsoft Dynamics 365 – Quarantine orders](https://learn.microsoft.com/en-us/dynamics365/supply-chain/inventory/quarantine-orders)
- Kiểm tra hàng trả lại và tách theo quyết định xử lý. [Microsoft Dynamics 365 – Take returned items through inspection](https://learn.microsoft.com/en-us/dynamics365/supply-chain/sales-marketing/take-returned-items-through-inspection)
- Các bước cách ly, làm lại, tiêu hủy và trả nhà cung cấp. [Microsoft Business Central – Process items that failed a quality inspection](https://learn.microsoft.com/en-us/dynamics365/business-central/qms-non-compliant-processing)
