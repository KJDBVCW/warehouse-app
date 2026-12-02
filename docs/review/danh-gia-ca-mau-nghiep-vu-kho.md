# Đánh giá nghiệp vụ kho từ hồ sơ ca dữ liệu mẫu

Ngày rà soát: 02/12/2026
Phạm vi: mã nguồn `main`, nhật ký tiến độ và hồ sơ UAT/Local đã ghi trong [`thi-diem-kho-nvl.md`](../yeu-cau/thi-diem-kho-nvl.md), gồm ca GĐ9, GĐ13 và lần kiểm tra trực tiếp Local 5173 ngày 30/11/2026.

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

## Khoảng cách nghiệp vụ và mức xử lý đến GĐ33

| Mức ưu tiên | Khoảng cách | Đã triển khai trong phần mềm | Phần còn để nghiệm thu hoặc cấu hình thực tế |
| --- | --- | --- | --- |
| Cao | Chưa có ca nghiệm thu tại kho thật | Không thể khép bằng lập trình. Các ca GĐ9, GĐ13 và Local 5173 hiện là kiểm thử trên dữ liệu mẫu/tài khoản thử. | Cần thủ kho xác nhận, số đo thao tác thật và đối chiếu sổ doanh nghiệp. Giữ ngoài kết luận đánh giá chức năng cho đến khi có hồ sơ thực địa. |
| Cao | Ngoại lệ tại cửa nhận/giao | GĐ13 tách ghi sổ, rời kho và thực nhận; có giao thiếu. GĐ31 xử lý lô cách ly chuyển hủy. GĐ32 theo dõi giao bù, đóng thiếu và mua bù bằng đơn riêng. | Chưa chứng minh đủ các tình huống xe trễ, thừa/hỏng, hàng chờ, nhận/giao nhiều lần và chứng từ điều chỉnh theo quy trình công ty. Ca thực tế cần xác nhận quyền, trạng thái và biểu mẫu. |
| Cao | Bố trí và an toàn kho | GĐ6B, GĐ10, GĐ21–22 có sơ đồ, sức chứa cơ bản và checklist. GĐ33 bổ sung người phụ trách, hạn và trạng thái đóng hành động khắc phục an toàn. | Chưa có dữ liệu tải trọng từng tầng kệ, giới hạn xếp chồng, hàng tương kỵ hoặc đo khoảng trống xe nâng. Cần hồ sơ thiết bị và khảo sát mặt bằng để cấu hình ngưỡng an toàn. |
| Trung bình–cao | Chỉ số điều hành | Có báo cáo tồn/tuổi hàng, báo cáo giao đúng hạn và GĐ33 thêm tỷ lệ QC theo lô nhà cung cấp/tháng. Dashboard đã ghi rõ phần trăm ô có hàng là tỷ lệ đếm vị trí, không phải tải trọng. | Chưa có một bộ KPI thống nhất gồm độ chính xác tồn, sai soạn, thời gian nhận–cất, tỷ lệ giao đủ/đúng hạn và mức sử dụng sức chứa vật lý. Cần chốt định nghĩa, kỳ đo và nguồn dữ liệu trước khi báo cáo. |
| Trung bình | QC nhà cung cấp | GĐ9 lưu kết quả đạt/không đạt, tiêu chí, nhận xét và mã tham chiếu bằng chứng. GĐ33 tổng hợp tỷ lệ lỗi theo số lô đã có kết luận. | Chưa có tiêu chí lấy mẫu theo mặt hàng, quản lý tệp COA và hành động khắc phục nhà cung cấp. Không tự đặt chuẩn lấy mẫu vì phải theo quy cách chất lượng doanh nghiệp. |
| Trung bình | Tích hợp và thiết bị | Đã có QR qua webcam/tệp ảnh, nhập mã bằng bàn phím/đầu đọc USB và in nhãn PDF. | ERP/MES, cân điện tử, máy quét theo giao thức riêng, máy in trực tiếp và cảm biến cần thiết bị/API thật để tích hợp, kiểm tra; tạm để ngoài phần lập trình hiện tại. |
| Phạm vi | Thanh toán đơn hàng | GĐ12 có lịch thanh toán nhiều đợt và chặn điều phối khi chưa đủ điều kiện giao. | Chưa nối nguồn tài chính làm nguồn sự thật. Khi doanh nghiệp có hệ thống tài chính, kho nên nhận trạng thái được phép giao từ đó, tránh ghi nhận khoản thu trùng ở hai phân hệ. |

**Phạm vi đã làm ở GĐ33:** báo cáo tỷ lệ QC lỗi theo hồ sơ hiện có, theo dõi và đóng hành động khắc phục trong checklist an toàn, sửa cách diễn đạt KPI ô có hàng. **Không đánh dấu nghiệm thu tại kho thật** và không xem các phần trống cần chuẩn doanh nghiệp là đã hoàn tất.

## Đối chiếu nguyên tắc nghiệp vụ kho

1. **Truy xuất theo sự kiện:** GS1 mô tả sự kiện truy xuất qua đối tượng/lô, thời gian, địa điểm, ngữ cảnh nghiệp vụ và điều kiện. Mô hình hiện có chứng từ, lô, vị trí, người thao tác và trạng thái; kết nối dữ liệu cảm biến/điều kiện bảo quản tự động chưa được chứng minh. Tham khảo [GS1 EPCIS](https://ref.gs1.org/standards/epcis/) và [GS1 Traceability Checklist](https://www.gs1.org/docs/traceability/GS1_Traceability_Checklist_Assessors_Guide_V1.0.pdf).
2. **Kiểm soát vị trí và an toàn:** sơ đồ, ô chứa, sức chứa cơ bản, kiểm tra an toàn và báo hư hỏng hỗ trợ điều hành. Trước triển khai thật cần kiểm tra thêm tải trọng kệ/tầng, cách xếp bao/pallet, khu vực hàng không tương thích, lối đi xe nâng và việc đóng hành động khắc phục. OSHA nhấn mạnh phải kiểm tra kệ, không vượt tải, xếp hàng ổn định và giữ lối đi thông thoáng: [OSHA — Warehousing Hazards and Solutions](https://www.osha.gov/warehousing/hazards-solutions).
3. **Phân tách nhiệm vụ:** ca mẫu thể hiện người lập, QC, hội đồng, kế toán và người phê duyệt theo vai trò; bước sai quyền/sai thứ tự bị chặn. Khi nghiệm thu cần cấu hình lại đúng nhân sự và phạm vi kho thực tế.
4. **Tồn kho và truy nguyên:** phải tiếp tục đối chiếu tại cùng mốc giữa số đếm, tồn theo ô/lô, thẻ kho và sổ kho. Không dùng số dư báo cáo ở thời điểm khác để kết luận có chênh lệch.

## Cách trình bày trung thực trong khóa luận

Nên gọi phần này là **“kiểm thử nghiệm thu có kiểm soát trên bộ dữ liệu mẫu”** hoặc **“đánh giá chức năng bằng kịch bản nghiệp vụ”**. Ghi rõ dữ liệu 10 kg/9 kg và 200 kg/180 kg là dữ liệu mẫu từ hồ sơ Local/UAT. Không ghi là thí điểm tại doanh nghiệp và không suy ra tiết kiệm thời gian khi chưa đo.

Để có kết quả ngoài thực địa, dùng cùng biểu mẫu trong hồ sơ ca, ghi thời điểm bắt đầu/kết thúc từng bước, số người và phạm vi ô/lô, rồi xin thủ kho xác nhận. Nếu không tiếp cận được kho thật, giữ kết quả này như bằng chứng kiểm thử và nêu giới hạn nghiên cứu.
