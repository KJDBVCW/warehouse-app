# Đánh giá nghiệp vụ kho từ hồ sơ ca dữ liệu mẫu

Ngày rà soát: 29/12/2026
Phạm vi: mã nguồn nhánh `gd36-tinh-gon-phan-he-kho` (cập nhật đến GĐ37), nhật ký tiến độ và hồ sơ UAT/Local đã ghi trong [`thi-diem-kho-nvl.md`](../yeu-cau/thi-diem-kho-nvl.md), [`kiem-thu-luong-kho-va-hash-chain.md`](kiem-thu-luong-kho-va-hash-chain.md), cùng các bộ kiểm thử lặp lại GĐ9, GĐ13, GĐ36, GĐ37 và lần kiểm tra trực tiếp Local 5173 ngày 30/11/2026.

## Kết luận sử dụng trong khóa luận

Phần mềm bao phủ được một chuỗi nghiệp vụ kho quan trọng: đơn mua → nhận lô → QC/cách ly → chuyển vào ô cất → kiểm kê → giải trình/phê duyệt chênh lệch → điều chỉnh sổ. Hệ thống cũng có ca riêng cho truy xuất lô qua sản xuất và đối chiếu lượng giao với lượng khách nhận.

Các kết quả dưới đây là **kiểm thử nghiệp vụ trên dữ liệu mẫu của nguyên mẫu**, không phải thí điểm hoặc số liệu quan sát tại kho doanh nghiệp. Có thể dùng để chứng minh quy tắc hoạt động và tính nhất quán của hệ thống; không dùng để kết luận giảm thất thoát, giảm thời gian lao động hay nâng năng suất thực tế.

## Kết quả định lượng đã có trong hồ sơ

### Ca nhận NVL, QC, cất hàng và kiểm kê hai vòng

| Chỉ số | Kết quả quan sát trong hồ sơ | Cách hiểu/giới hạn |
| --- | ---: | --- |
| Lượng nhập lô mẫu | 10 kg | Đơn mua `DMH2026-00007`, phiếu nhập `NK2026-00011`. |
| Lượng chuyển vào ô cất | 10 kg | Sau khi tài khoản QC kết luận lô đạt; tài khoản lập phiếu bị chặn khi thử kết luận QC. |
| Vòng đếm 1 | 9 kg | Một lô mẫu tại phạm vi kiểm kê đã tạo. |
| Hội đồng xác minh/vòng 2 | 9 kg | Kết quả độc lập khớp nhau trong hồ sơ mẫu. |
| Chênh lệch cuối | −1 kg | Thiếu 1 kg so với tồn sổ 10 kg; bằng 10% lượng sổ của riêng lô mẫu này. |
| Xử lý sau phê duyệt | Điều chỉnh −1 kg; tồn còn 9 kg | Hồ sơ ghi tồn sau điều chỉnh khớp 9 kg tại thời điểm kiểm kê. |
| Kiểm soát duyệt | Duyệt sai thứ tự bị chặn; duyệt hợp lệ sinh một phiếu điều chỉnh | Hệ thống trả lại cùng chứng từ khi gửi lặp; hồ sơ không ghi nhận điều chỉnh lặp. |

**Diễn giải:** trong ca mẫu, phép đối chiếu từ 10 kg trên sổ xuống 9 kg đếm được đã phát hiện chênh thiếu 1 kg. Đây là bằng chứng rằng quy trình kiểm kê và xử lý chênh lệch hoạt động cho tình huống mẫu. Vì chỉ có một lô và một phạm vi đếm, không được gọi 90% là “độ chính xác tồn kho toàn kho”.

### Các ca kiểm chứng nghiệp vụ liên quan

| Luồng | Số liệu đã ghi | Ý nghĩa kiểm chứng |
| --- | --- | --- |
| Giao hàng | Xuất 200 kg, khách xác nhận nhận 180 kg, thiếu 20 kg (10%) | Tách được lượng xuất với lượng khách nhận và lưu phần thiếu. Đây là ca dữ liệu mẫu riêng, không gộp với ca kiểm kê 10 kg. |
| Sản xuất/truy xuất | Cấp 3 kg NVL, nhập 12 hộp thành phẩm; lô thành phẩm truy về lô NVL | Kiểm tra liên kết nguồn–đích trong một kịch bản mẫu. Không đủ cơ sở suy ra tỷ lệ hao hụt sản xuất vì khác đơn vị và hồ sơ không cung cấp định mức/khối lượng quy đổi tương ứng. |
| Kiểm thử kỹ thuật | Một lần tải API Điều hành ca được ghi 16 ms trên máy diễn tập | Chỉ là một lượt đo API, không phải thời gian xử lý của nhân viên và không đại diện hiệu năng nhiều người dùng. |

## Các chỉ số chưa có dữ liệu để kết luận

- Thời gian kiểm đếm vòng 1/vòng 2, thời gian lập danh sách lệch, thời gian truy xuất lô và thời gian chờ phê duyệt.
- Số người tham gia, số ô/lô/mã hàng trong mẫu đủ rộng, số dòng khớp và lệch trên toàn phạm vi.
- Nguyên nhân chênh lệch và tỷ lệ chênh lệch được tìm thấy/giải quyết trước khi điều chỉnh.
- So sánh với quy trình cũ trên cùng phạm vi, cùng nhân lực và cùng mốc cắt tồn.
- Xác nhận của thủ kho hoặc kế toán doanh nghiệp tại địa điểm làm việc.

Do đó, hồ sơ hiện hỗ trợ **đánh giá chức năng bằng kịch bản kiểm thử**, chưa chứng minh hiệu quả kinh tế hoặc mức giảm thất thoát ngoài thực tế.

## Định nghĩa 5 trạng thái tồn kho thống nhất (đồng bộ BR05 – GĐ37)

Để tránh mâu thuẫn giữa quy tắc đơn bán hàng (`BR05`) và chức năng giữ hàng chủ động (`STOCK_RESERVATION`), toàn bộ SRS (`docs/01-srs.md`), API (`GET /api/stock/available`), màn hình và báo cáo thống nhất 5 trạng thái tồn kho sau tại cùng một thời điểm:

| Trạng thái tồn | Trường API (`summary`) | Định nghĩa và nguồn dữ liệu |
| --- | --- | --- |
| **Tồn thực tế** | `physicalQty` | Tổng số lượng đang hiện hữu trong kho theo `stock_balances` / `stock_ledger` (bao gồm cả lô đạt, lô chờ QC, lô khóa và lô hết hạn). |
| **Tồn cách ly / chờ QC / khóa / hết hạn** | `unavailableQty` | Phần của tồn thực tế chưa được phép xuất bán/sản xuất do lô ở trạng thái `quarantine`, `failed`, `locked` hoặc đã quá hạn sử dụng (`exp_date < ngày hiện tại`). |
| **Tồn đã giữ** | `reservedQty` | Phần tồn đạt điều kiện xuất nhưng đang được giữ chủ động có thời hạn theo chứng từ trong `stock_reservations` (`status = 'active'`). Đơn bán hàng (`DBH`) **không tự động giữ hàng** (`BR05`); việc giữ hàng được thực hiện chủ động tại phân hệ `Kho → Giữ hàng`. |
| **Tồn khả dụng** | `availableQty` | Lượng sẵn sàng xuất ngay: `max(0, Tồn thực tế − Tồn cách ly/khóa/hết hạn − Tồn đã giữ)`. |
| **Hàng đang vận chuyển** | `inTransitQty` | Lượng đã xuất khỏi kho nguồn trong chuyển kho 2 bước nhưng kho đích chưa xác nhận nhận (`in_transit_ledger` đang mở); không tính vào tồn thực tế của kho đích cho đến khi hoàn tất bước nhận. |

## Khoảng cách nghiệp vụ và mức xử lý đến GĐ37

| Mức ưu tiên | Khoảng cách | Đã triển khai trong phần mềm (đến GĐ37) | Phần còn để nghiệm thu hoặc cấu hình thực tế |
| --- | --- | --- | --- |
| Cao | Chưa có ca nghiệm thu tại kho thật | Không thể khép bằng lập trình. Các ca GĐ9, GĐ13, GĐ36, GĐ37 và Local 5173 hiện là kiểm thử trên dữ liệu mẫu/tài khoản thử. | Cần thủ kho xác nhận, số đo thao tác thật và đối chiếu sổ doanh nghiệp. Giữ ngoài kết luận đánh giá chức năng cho đến khi có hồ sơ thực địa. |
| Cao | Quy tắc giữ hàng và khái niệm tồn kho | GĐ37 đã thống nhất 5 trạng thái tồn kho (`physicalQty`, `unavailableQty`, `reservedQty`, `availableQty`, `inTransitQty`), đồng bộ `BR05` trên SRS, API `GET /api/stock/available` và cảnh báo đơn bán hàng. | Khi vận hành thực tế cần chốt ai được quyền tạo/hủy giữ hàng (`STOCK_RESERVATION`) và thời hạn giữ tối đa theo chính sách kinh doanh. |
| Cao | Ngoại lệ tại cửa nhận/giao và điều chỉnh | GĐ13 tách ghi sổ, rời kho và thực nhận; GĐ31 xử lý lô cách ly chuyển hủy; GĐ32 chốt quy trình giao thiếu NCC gồm **2 phương án duy nhất** (chờ NCC giao bù hoặc lái xe mua trực tiếp + trình hóa đơn duyệt, nhập bằng phiếu `NK` Khác, không tự đóng thiếu và không tạo đơn mua mới); GĐ34 thêm xử lý khách nhận thiếu (`sales_return` / `reship_issue`); GĐ37 bổ sung kiểm thử lặp lại (`gd37_variants_and_plastic_traceability.test.js`) cho nhận nhiều đợt, hàng hỏng khóa lô, xe trễ, khách nhận thiếu 2 hướng và chứng từ điều chỉnh liên kết chứng từ gốc (`adjustedDocumentId`). | Ca thực tế cần xác nhận quyền, thời hạn xử lý ngoại lệ và biểu mẫu ký nhận của doanh nghiệp. |
| Cao | Tính toàn vẹn sổ kho & phạm vi phân hệ | GĐ36 tinh gọn 6 phân hệ kế toán thuần ngoài phạm vi kho; bổ sung sổ sự kiện sổ kho bất biến (`stock_ledger_events`, hash chain SHA-256 + Merkle Root, dòng đảo `UNPOST_REVERSAL`, sự kiện `COST_ADJUST`) và checkpoint đọc-chỉ ngoài SQLite kèm màn hình đối chiếu và kiểm thử giả mạo (`gd36_e2e_hash_chain.test.js`). | Khi triển khai thực tế cần lưu bản sao checkpoint sang kho lưu trữ/máy chủ tách quyền với máy chủ ứng dụng. |
| Trung bình–cao | QC nhà cung cấp & bằng chứng COA | GĐ9 lưu kết quả đạt/không đạt, tiêu chí, nhận xét và mã tham chiếu; GĐ33 tổng hợp tỷ lệ lỗi theo lô; GĐ37 hiển thị rõ **Tiêu chí áp dụng** và **Bằng chứng / COA** (mở trực tiếp liên kết nếu là URL) trên màn hình QC đầu vào. | Chưa cấu hình quy tắc lấy mẫu (AQL/số lượng mẫu) theo từng mặt hàng và hành động khắc phục NCC; chỉ cấu hình sau khi có tiêu chuẩn chất lượng chính thức của doanh nghiệp. |
| Trung bình | Biến thể sản xuất nhựa (phạm vi kho) | GĐ37 đã bổ sung kiểm thử lặp lại cho trộn nhiều lô NVL gốc, dùng lại nhựa nghiền tái chế (kho `recycling`), cấp thêm/thay thế NVL có lý do vượt định mức (`overBomReason`), nhập thành phẩm nhiều đợt khi lệnh vẫn mở (sản xuất dở dang) và truy xuất thu hồi lô 2 chiều. | Giữ trong phạm vi quản lý kho và truy xuất lô; không mở rộng thành MRP/MES hoặc tính giá thành sản xuất đầy đủ khi chưa chốt phạm vi. |
| Trung bình | Bố trí và an toàn kho (OSHA) | GĐ6B, GĐ10, GĐ21–22 có sơ đồ, POG tinh gọn kèm hướng dẫn 3 bước cho người mới, sức chứa cơ bản và checklist; GĐ33 bổ sung theo dõi đóng hành động khắc phục; GĐ37 giữ trống các ngưỡng tải trọng tầng kệ, chiều cao xếp tối đa và lối xe nâng kèm cảnh báo cấu hình rõ ràng theo khuyến nghị OSHA. | Không tự đặt số tải trọng giả định; cần hồ sơ kỹ thuật kệ và khảo sát mặt bằng thực tế trước khi nhập ngưỡng. |
| Trung bình | Bộ KPI điều hành kho thống nhất | Đã có báo cáo tồn/tuổi hàng, giao đúng hạn, tỷ lệ QC lỗi và chốt bộ định nghĩa 5 KPI thống nhất bên dưới (kèm công thức và nguồn dữ liệu). | Chỉ công bố chỉ số khi có dữ liệu kiểm thử hoặc đo thực địa đủ phạm vi; không dùng số liệu ca mẫu đơn lẻ để kết luận hiệu suất toàn kho. |
| Trung bình | Tích hợp thiết bị và thanh toán | Đã có QR qua webcam/tệp ảnh, nhập mã USB, in nhãn PDF và đối chiếu lịch thanh toán đơn hàng. | ERP/MES, cân điện tử, máy in trực tiếp, cảm biến nhiệt ẩm và nguồn tài chính làm nguồn sự thật cho trạng thái thanh toán nằm ngoài phạm vi lập trình hiện tại. |

**Phạm vi đã hoàn thiện từ GĐ33 đến GĐ37:** tinh gọn đúng phạm vi kho & kế toán kho, sổ sự kiện sổ kho bất biến + checkpoint ngoài SQLite, thống nhất 5 trạng thái tồn kho & `BR05`, hiển thị tiêu chí QC + liên kết COA, cảnh báo cấu hình ngưỡng an toàn OSHA, kiểm thử lặp lại các biến thể giao nhận/điều chỉnh và sản xuất nhựa, chốt bộ định nghĩa KPI thống nhất. **Không đánh dấu nghiệm thu tại kho thật** và không xem các phần trống cần chuẩn doanh nghiệp là đã hoàn tất.

## Bộ KPI điều hành kho thống nhất

Chỉ công bố kết quả cho từng KPI khi có bộ dữ liệu kiểm thử định kỳ hoặc số đo thực địa tương ứng (ghi rõ kỳ đo, phạm vi kho và nguồn dữ liệu).

| STT | Tên KPI | Công thức định nghĩa | Nguồn dữ liệu trong hệ thống | Quy tắc công bố / Giới hạn |
| :-: | --- | --- | --- | --- |
| 1 | **Độ chính xác tồn theo ô/lô** (*Inventory Accuracy*) | `(Số dòng ô/lô khớp sổ không chênh lệch / Tổng số dòng ô/lô được kiểm kê trong kỳ) × 100%` | `stocktakes`, `stocktake_lines` (kết quả đối chiếu sau vòng 2 / xác minh trên cùng mốc cắt tồn) | Phải ghi rõ số lượng ô/lô kiểm kê và kỳ kiểm kê; không gọi kết quả kiểm 1 lô đơn lẻ là độ chính xác toàn kho. |
| 2 | **Tỷ lệ sai soạn** (*Picking Error Rate*) | `(Số dòng xuất/giao phát sinh sai mã hàng, sai lô hoặc sai số lượng so với phiếu xuất / Tổng số dòng đã soạn xuất trong kỳ) × 100%` | `delivery_receipt_lines` (chênh lệch thực nhận), `delivery_shortage_resolutions`, phiếu điều chỉnh `inventory_documents.adjusted_document_id` có nguyên nhân sai soạn | Chỉ tính lỗi phát sinh từ khâu soạn/giao kho; tách riêng với hư hỏng do vận chuyển hoặc khách đổi ý. |
| 3 | **Thời gian nhận–cất** (*Dock-to-Stock Time*) | `Trung bình (Thời điểm ghi sổ phiếu chuyển vào ô cất − Thời điểm ghi nhận hàng đến/lập phiếu nhập lô)` (đơn vị: giờ) | `inventory_documents` (`NK` → `incoming_quality_checks` → `CK` nội bộ / chuyển vị trí cất hàng) và `audit_logs` | Đo trên mẫu thực địa hoặc nhật ký vận hành thật; thời gian chạy script kiểm thử tự động không đại diện cho thời gian thao tác thực tế. |
| 4 | **Tỷ lệ QC không đạt** (*Incoming QC Defect Rate*) | `(Số lô kết luận không đạt / Tổng số lô đã có kết luận QC trong kỳ) × 100%` | `incoming_quality_checks` (báo cáo tỷ lệ QC lỗi theo nhà cung cấp / tháng – GĐ33) | Chỉ tính trên các lô đã có kết luận (`passed` / `failed`), không gộp lô đang chờ kiểm (`quarantine`). |
| 5 | **Tỷ lệ giao đủ & đúng hạn** (*OTIF – On-Time In-Full*) | `(Số chuyến/đơn giao đúng hẹn hoặc trước hẹn VÀ khách xác nhận nhận đủ 100% số lượng / Tổng số chuyến/đơn hoàn tất giao trong kỳ) × 100%` | `delivery_trips`, `delivery_trip_documents`, `delivery_receipts`, `delivery_receipt_lines` | Phải thỏa đồng thời 2 điều kiện **đúng hạn** (không có sự cố `issue` trễ hẹn) và **đủ số lượng** (`received_qty >= shipped_qty`). |

## Đối chiếu nguyên tắc nghiệp vụ kho

1. **Truy xuất theo sự kiện:** GS1 mô tả sự kiện truy xuất qua đối tượng/lô, thời gian, địa điểm, ngữ cảnh nghiệp vụ và điều kiện. Mô hình hiện có chứng từ, lô, vị trí, người thao tác và trạng thái; kết nối dữ liệu cảm biến/điều kiện bảo quản tự động chưa được chứng minh. Tham khảo [GS1 EPCIS](https://ref.gs1.org/standards/epcis/) và [GS1 Traceability Checklist](https://www.gs1.org/docs/traceability/GS1_Traceability_Checklist_Assessors_Guide_V1.0.pdf).
2. **Kiểm soát vị trí và an toàn:** sơ đồ, ô chứa, sức chứa cơ bản, kiểm tra an toàn và báo hư hỏng hỗ trợ điều hành. Trước triển khai thật cần kiểm tra thêm tải trọng kệ/tầng, cách xếp bao/pallet, khu vực hàng không tương thích, lối đi xe nâng và việc đóng hành động khắc phục. OSHA nhấn mạnh phải kiểm tra kệ, không vượt tải, xếp hàng ổn định và giữ lối đi thông thoáng: [OSHA — Warehousing Hazards and Solutions](https://www.osha.gov/warehousing/hazards-solutions).
3. **Phân tách nhiệm vụ:** ca mẫu thể hiện người lập, QC, hội đồng, kế toán và người phê duyệt theo vai trò; bước sai quyền/sai thứ tự bị chặn. Khi nghiệm thu cần cấu hình lại đúng nhân sự và phạm vi kho thực tế.
4. **Tồn kho và truy nguyên:** phải tiếp tục đối chiếu tại cùng mốc giữa số đếm, tồn theo ô/lô, thẻ kho và sổ kho. Không dùng số dư báo cáo ở thời điểm khác để kết luận có chênh lệch.

## Cách trình bày trung thực trong khóa luận

Nên gọi phần này là **“kiểm thử nghiệm thu có kiểm soát trên bộ dữ liệu mẫu”** hoặc **“đánh giá chức năng bằng kịch bản nghiệp vụ”**. Ghi rõ dữ liệu 10 kg/9 kg và 200 kg/180 kg là dữ liệu mẫu từ hồ sơ Local/UAT. Không ghi là thí điểm tại doanh nghiệp và không suy ra tiết kiệm thời gian khi chưa đo.

Để có kết quả ngoài thực địa, dùng cùng biểu mẫu trong hồ sơ ca, ghi thời điểm bắt đầu/kết thúc từng bước, số người và phạm vi ô/lô, rồi xin thủ kho xác nhận. Nếu không tiếp cận được kho thật, giữ kết quả này như bằng chứng kiểm thử và nêu giới hạn nghiên cứu.
