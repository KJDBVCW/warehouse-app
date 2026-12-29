# Đánh giá toàn diện nghiệp vụ đồ án Warehouse

Ngày rà soát: 29/12/2026  
Phạm vi: tài liệu yêu cầu và tiến độ, điều hướng giao diện, mã nguồn server/client và hồ sơ kiểm thử hiện có. Đây là rà soát tĩnh theo repo; không chạy lại bộ kiểm thử trong lượt này.  
Tài liệu liên quan: [`01-srs.md`](../01-srs.md), [`04-tien-do.md`](../04-tien-do.md), [Checklist 8 khâu kho](checklist-ra-soat-nghiep-vu-kho.md), [Đánh giá ca mẫu](danh-gia-ca-mau-nghiep-vu-kho.md), [Kiểm thử luồng kho và hash chain](kiem-thu-luong-kho-va-hash-chain.md).

## 1. Kết luận điều hành

Đồ án đã đi xa hơn một ứng dụng nhập/xuất tồn cơ bản. Chuỗi nghiệp vụ kho chính đã có từ đơn mua/đơn bán, nhập lô và QC, cất hàng theo vị trí, xuất/soạn/giao, chuyển kho hai bước, sản xuất ở góc độ cấp NVL/nhập thành phẩm, kiểm kê hai vòng, tính giá cuối kỳ đến báo cáo và khóa kỳ. Nền tảng kiểm soát gồm phân quyền theo kho, duyệt, khóa kỳ, nhật ký và lịch sử sổ kho cũng đã được triển khai.

Đánh giá tổng thể: **đủ độ bao phủ chức năng để diễn tập các ca kho mẫu và làm nền cho ca thí điểm có kiểm soát; chưa đủ bằng chứng để kết luận sẵn sàng vận hành kho doanh nghiệp**. Hồ sơ ca mẫu hiện là dữ liệu giả lập, chưa có số đo tại hiện trường hoặc xác nhận của thủ kho doanh nghiệp. Các rủi ro còn lại tập trung vào cấu hình theo quy trình thật, chốt các câu hỏi nghiệp vụ còn mở, kiểm chứng phục hồi/đối chiếu trên đúng bản triển khai và giới hạn rõ các phân hệ phụ trợ chưa phải sổ kế toán chính thức.

Không nên gọi các phần ngoài SRS cốt lõi là thiếu sót của lõi kho. Những phần đó được phân loại riêng ở mục 4 để tránh biến đồ án thành ERP ngoài phạm vi.

## 2. Bản đồ nghiệp vụ hiện có

| Miền nghiệp vụ | Đã có trong hệ thống | Mức đánh giá và bằng chứng trong repo |
| --- | --- | --- |
| Quản trị, người dùng và phân quyền | Tài khoản/role/permission, cấu hình cấp duyệt, giới hạn kho, nhật ký, sao lưu và hồ sơ công ty | **Đã triển khai nền tảng.** Có `modules/admin`, middleware quyền, hồ sơ tiến độ GĐ34/GĐ36; quyền kho cần tiếp tục được cấu hình bằng tài khoản thực tế trước thí điểm. |
| Danh mục hàng và cấu trúc kho | Kho/khu/ô, vật tư, đơn vị/quy đổi, đối tác, lô, định mức, quy hoạch POG, sơ đồ và nhập Excel | **Đã triển khai.** Code tập trung tại `modules/catalog`, `modules/layout`; cần nạp và rà soát dữ liệu chuẩn doanh nghiệp, mã hàng, quy cách kiện, sức chứa và vị trí thật. |
| Mua hàng và nhận hàng | Đơn mua, nhận nhiều đợt, sinh phiếu nhập, lượng còn phải nhận; xử lý giao thiếu theo hai phương án đã chốt | **Đã có các luồng chính.** Có kiểm thử biến thể nhận nhiều đợt ở GĐ37. Đối chiếu hóa đơn mới là đối chiếu lượng/phiếu kho, chưa phải đối chiếu 3 chiều giá trị và công nợ. |
| QC đầu vào và quản lý lô | Lô cách ly/chờ QC, kết luận QC tách vai trò, COA/bằng chứng, cảnh báo hết hạn; chặn xuất lô không phù hợp theo loại nghiệp vụ | **Đã có kiểm soát cốt lõi.** Chưa có quy tắc lấy mẫu/AQL theo tiêu chuẩn doanh nghiệp; chưa kết nối thiết bị đo hoặc hệ thống chất lượng ngoài. |
| Putaway, vị trí và POG | Gợi ý vị trí, chuyển vị trí, sức chứa cơ bản, sơ đồ Excel/mặt bằng, tồn theo vị trí | **Đã có.** Các thông số tải trọng kệ/tầng, chiều cao xếp và khoảng lối xe nâng chủ động để trống chờ hồ sơ hiện trường. Cấu hình sai hoặc thiếu dữ liệu POG có thể làm gợi ý kém hữu ích, dù không thay thế trách nhiệm kiểm tra an toàn. |
| Soạn hàng, giữ hàng và giao nhận | Gợi ý picking, kiểm soạn, giữ hàng có hạn, chuyến giao/bàn giao, kiểm soát thu theo điều kiện, lượng khách nhận và xử lý thiếu | **Đã mở rộng đáng kể.** Kiểm thử GĐ37 có ca khách nhận thiếu, xe trễ và phiếu bù/trả liên kết. Cần chốt thao tác vận hành thực tế giữa thủ kho, bán hàng và kế toán công nợ, nhất là quyền tạo/hủy giữ hàng. |
| Xuất kho và chuyển kho | Phiếu NK/XK dùng chung, duyệt/ghi sổ, chặn âm, chuyển hai bước, hàng đang vận chuyển, biên bản thiếu/thừa và xử lý | **Đã có và có kiểm soát bất biến.** Cần đưa các tình huống mất mát/thừa/nhận thiếu thực tế vào ca UAT và xác nhận ai chịu trách nhiệm xử lý từng trạng thái. |
| Sản xuất nhựa ở góc độ kho | Lệnh sản xuất, BOM, cấp NVL theo lô, nhiều lần cấp/nhập, trả NVL, phế liệu tái chế, truy xuất lô thành phẩm về lô NVL | **Đã có ở phạm vi kho.** GĐ37 có kiểm thử trộn lô, nhựa tái chế, thay thế/vượt định mức và nhập thành phẩm nhiều đợt. Không có MRP/MES hay tập hợp đầy đủ nhân công, chi phí chung và dở dang. |
| Lắp ráp/tháo dỡ | Phiếu LR, xuất thành phần/nhập bộ hoặc ngược lại, quy tắc bảo toàn giá trị khi tính giá | **Đã có.** Cần coi các ca làm tròn và bộ nhiều thành phần là vùng cần kiểm thử hồi quy mỗi lần đổi costing. |
| Kiểm kê | Chụp tồn tại mốc kiểm kê, đếm mù hai vòng, nhập Excel, xác minh/duyệt chênh lệch, sinh phiếu điều chỉnh; chặn phát sinh trong thời gian kiểm kê | **Đã có quy trình mạnh.** Hồ sơ mẫu ghi 10 kg sổ, 9 kg đếm, điều chỉnh -1 kg. Đây chỉ là một lô trong dữ liệu mẫu, không đại diện độ chính xác toàn kho. |
| Giá xuất kho, kỳ và báo cáo | Bình quân cuối kỳ theo kho/không theo kho, xử lý chuyển kho vòng, sao lưu trước tính giá, khóa ghi sổ, khóa kỳ tuần tự; 01-VT/02-VT, S12-DN, NXT và báo cáo theo vị trí/tuổi tồn | **Đã có ở mức kho.** Có hồ sơ kiểm thử tính giá và hash chain. TK Nợ/Có để trống theo phạm vi; báo cáo kho không đồng nghĩa sổ cái. |
| Truy vết và toàn vẹn sổ | Audit trước/sau; sự kiện POST, UNPOST_REVERSAL, COST_ADJUST nối hash; checkpoint ngoài SQLite | **Đã có lớp kiểm soát kỹ thuật.** Hồ sơ GĐ36 nêu rõ checkpoint trên máy đơn không chống được người có toàn quyền OS; cần nơi lưu tách quyền và chu kỳ xuất checkpoint trước triển khai thật. |
| Hóa đơn và báo cáo liên quan | Lưu hóa đơn mua/bán, liên kết phiếu kho, đối chiếu số lượng theo mặt hàng, bảng kê nội bộ | **Có một phần theo SRS.** Không có AP/AR, thanh toán theo từng hóa đơn hoặc hạch toán doanh thu/giá vốn. |

## 3. Khoảng trống trong phạm vi kho và việc cần chốt

### A. Việc cần làm trước hoặc trong ca thí điểm

1. **Chốt và cấu hình dữ liệu thật:** danh sách hàng, đơn vị/quy đổi, lô, nhà cung cấp, kho/khu/ô, POG, quyền theo kho, vai trò duyệt và người thay thế. Đối chiếu cấu hình với mặt bằng, biển vị trí, quy cách bao/pallet và hồ sơ an toàn.
2. **Chạy UAT đầu-cuối trên bản thí điểm riêng:** đơn mua/phiếu nhập → cách ly/QC → chuyển vào ô → xuất/điều chuyển hoặc sản xuất → kiểm kê hai vòng → điều chỉnh → tính giá/báo cáo → đối chiếu sổ. Thu đủ mã chứng từ, ảnh/chứng cứ, mốc thời gian và xác nhận thủ kho theo kịch bản thí điểm.
3. **Diễn tập phục hồi đúng bản triển khai:** phục hồi từ bộ sao lưu độc lập, xác minh file đính kèm, số dư, dòng ledger, hash chain và checkpoint. Chỉ có sao lưu tạo thành công chưa chứng minh khôi phục được môi trường vận hành.
4. **Chốt các câu hỏi còn mở có tác động trực tiếp:** giờ/ca làm việc nếu dùng tác vụ ghi tay dự phòng; mức bắt buộc quét QR khi soạn; chính sách báo lô sắp hết hạn trên sơ đồ (ngưỡng chung hay theo mặt hàng); trường “SL theo chứng từ” và cách xử lý một phiếu kho gắn nhiều hóa đơn; đóng đơn còn thiếu; dung sai cấp NVL khi doanh nghiệp đã có định mức chính thức. Các câu này đang được lưu ở `docs/04-tien-do.md`/SRS, không nên tự đặt mặc định mới.
5. **Chốt trách nhiệm xử lý ngoại lệ:** hàng QC không đạt, hàng hỏng, hàng chuyển kho thừa/thiếu, khách nhận thiếu kéo dài, hủy giữ hàng và phiếu điều chỉnh. Phần mềm đã có trạng thái/thao tác; quy trình và người có thẩm quyền ngoài hiện trường vẫn cần xác nhận.

### B. Thiếu sót chức năng thuộc SRS kho

Qua đối chiếu tài liệu và bề mặt mã nguồn đã rà soát, **chưa thấy một thiếu sót lớn nào của chuỗi kho cốt lõi cần mở giai đoạn code mới trước khi diễn tập**. Phần còn lại chủ yếu là cấu hình/kiểm chứng thực địa và câu hỏi đang để mở. Tuy nhiên, trước khi kết luận bao phủ đầy đủ, cần xác minh thủ công các tiêu chí nghiệm thu cụ thể ở checklist hiện có trên đúng commit/bản chạy dùng cho thí điểm; tài liệu kiểm thử ghi nhận qua nhiều giai đoạn và không tự chứng minh bản cài đặt đang dùng giống hệt.

### C. Cải tiến nên cân nhắc sau UAT, không tự động thêm ngay

- Báo cáo sai lệch kiểm kê theo nguyên nhân, mặt hàng, vị trí và lịch sử điều chỉnh để hỗ trợ điều tra; trước hết xác nhận người dùng cần chỉ số nào.
- Cảnh báo tuổi tồn/hạn dùng và hàng chậm luân chuyển theo tiêu chí doanh nghiệp; chốt ngưỡng và người nhận cảnh báo trước.
- Chuẩn hóa SLA/nhật ký thao tác cho giao nhận và bàn giao ca dựa trên thời gian đo tại kho thật.
- Cải thiện nhập/đồng bộ dữ liệu thiết bị hoặc sao kê chỉ khi quy trình thủ công đã được đo và chủ dự án chốt nguồn dữ liệu, quyền và trách nhiệm.

Đây là đề xuất cho backlog sau UAT, không phải cam kết rằng hệ thống hiện đang lỗi hay yêu cầu đã được phê duyệt.

## 4. Phân biệt ngoài phạm vi hoặc chỉ là sổ theo dõi phụ trợ

Các mục dưới đây **không nên được tính là thiếu của lõi warehouse** theo SRS hiện hành:

- Kế toán tổng hợp, hệ thống tài khoản, bút toán, sổ cái, đối chiếu kho–sổ cái và báo cáo tài chính theo chế độ.
- Công nợ phải thu/phải trả, đối chiếu 3 chiều đầy đủ đơn mua–nhận–hóa đơn theo đơn giá, thanh toán theo hóa đơn.
- MRP/MES và tính giá thành sản phẩm đầy đủ gồm nhân công, chi phí chung, dở dang và phân bổ.
- Khấu hao/ghi sổ TSCĐ, hạch toán phân bổ CCDC vào sổ cái, thuế điện tử và phát hành hóa đơn điện tử.
- Cảm biến nhiệt độ/độ ẩm tự động, AQL/lấy mẫu QC khi chưa có quy chuẩn doanh nghiệp.
- Chi nhánh, FIFO và bình quân tức thời.

Trong repo có một số phân hệ/sổ theo dõi bổ sung như tiền, tài sản, thuế, thương mại, số dư ban đầu kế toán và báo cáo tài chính nội bộ. Chúng hữu ích cho demo giao diện hoặc lưu tham chiếu nhưng một số chưa ghi sổ cái, chưa đồng bộ với nghiệp vụ kho hoặc chưa đủ chức năng kế toán chính thức. Không dùng các màn hình đó làm bằng chứng rằng ERP/kế toán đã hoàn chỉnh.

## 5. Rủi ro và mức ưu tiên

| Ưu tiên | Rủi ro/việc | Vì sao quan trọng | Hướng xử lý |
| --- | --- | --- | --- |
| **P0 – trước ca thật** | Chưa có số đo và xác nhận tại kho doanh nghiệp | Bằng chứng hiện tại là dữ liệu mẫu; chưa chứng minh thời gian, độ chính xác hay mức phù hợp quy trình thực địa | Thực hiện đúng kịch bản thí điểm và bảng 10 tiêu chí; ghi số đo và người xác nhận. |
| **P0 – trước ghi sổ thật** | Dữ liệu, quyền, kỳ và quy trình duyệt chưa được xác nhận bởi đơn vị sử dụng | Sai cấu hình có thể cho sai người thao tác hoặc sai kho; tài khoản ADMIN không phù hợp vận hành hàng ngày | Cấp tài khoản thật theo vai trò/kho, thử âm quyền và thử đủ vòng duyệt trên bản riêng. |
| **P0 – trước khi coi lịch sử là độc lập** | Checkpoint nằm ngoài SQLite nhưng có thể cùng máy/tài khoản OS | Nếu người vận hành có quyền ghi toàn bộ máy, thuộc tính read-only không phải WORM | Tách nơi lưu, quyền OS và người xác nhận checkpoint; đặt lịch cuối ca/cuối ngày. |
| **P1 – cần chốt để tránh kẹt luồng** | Các câu hỏi mở về QR, ca, giao nhận, đơn còn thiếu và hóa đơn | Quyết định ảnh hưởng quy trình thao tác và trách nhiệm giữa các vai trò | Chốt với chủ dự án/doanh nghiệp trước khi đổi quy tắc đã chạy. |
| **P1 – dữ liệu đầu vào** | POG, ngưỡng an toàn, đơn vị đóng gói và chuẩn lô chưa có dữ liệu thật | Gợi ý putaway/picking và cảnh báo phụ thuộc chất lượng dữ liệu | Khảo sát, nhập dữ liệu có nguồn và kiểm tra tại hiện trường. |
| **P2 – ngoài phạm vi lõi** | AP/AR, sổ cái, kế toán giá thành và thuế chính thức chưa hoàn chỉnh | Dễ bị hiểu nhầm vì giao diện đã có một số phân hệ tham chiếu | Giữ nhãn/diễn giải rõ “theo dõi nội bộ”; chỉ mở rộng bằng yêu cầu và phạm vi riêng. |

## 6. Khuyến nghị kết luận cho đồ án

Nên mô tả sản phẩm là **nguyên mẫu điều hành kho có kiểm soát và truy xuất**, đã kiểm thử nhiều quy tắc kho trên dữ liệu giả lập. Có thể khẳng định hệ thống bao phủ luồng nhập–QC–cất–xuất/chuyển–sản xuất–kiểm kê–tính giá–báo cáo ở mức chức năng. Chưa nên khẳng định đã chứng minh giảm thất thoát, tăng năng suất, đạt độ chính xác tồn kho toàn kho hoặc sẵn sàng triển khai đại trà khi chưa có ca thực địa.

Trình tự tiếp theo phù hợp với hướng dẫn dự án: **không mở rộng tính năng trước**; chuẩn bị bản thí điểm riêng, hoàn tất cấu hình và câu hỏi cần thiết, chạy một ca có kiểm soát, rồi dùng số liệu thật để quyết định có cần sửa lỗi hoặc bổ sung nghiệp vụ nào.

## 7. Phương pháp và giới hạn rà soát

- Đối chiếu SRS và nhật ký tiến độ với các route/module hiện diện trong `server/src`, các trang/phân hệ trong `client/src` và danh sách kiểm thử `server/tests`.
- Dùng các hồ sơ review có ngày cập nhật 29/12/2026 làm bằng chứng cho ca đã kiểm tra; không diễn giải kiểm thử dữ liệu mẫu thành kết quả vận hành thật.
- Ở lần đánh giá lại ngày 29/12/2026, đã chạy `npm.cmd test`, chạy lại tuần tự bằng một worker và chạy `npm.cmd run build`. Build đạt nhưng có cảnh báo bundle JS 2,64 MB. Lượt test mặc định không sạch; lượt một worker có 199/199 test case pass nhưng 2 suite fail ở hậu kiểm snapshot do phát hiện `server/data` thay đổi. Không sửa hoặc dọn `server/data` vì không có baseline an toàn để phục hồi. Do đó, đây không phải trạng thái nghiệm thu kiểm thử xanh.

## 8. Chấm điểm tạm theo rubric 10 tiêu chí ca thí điểm

Rubric gốc tại [`thi-diem-kho-nvl.md`](../yeu-cau/thi-diem-kho-nvl.md) quy định mỗi tiêu chí đạt và có minh chứng được 1 điểm; đã thực hiện nhưng minh chứng còn thiếu được 0,5 điểm; chưa thực hiện hoặc có sai sót được 0 điểm. Bảng dưới đây chấm **hồ sơ hiện có trong repo**, không thay cho điểm nghiệm thu một ca thực địa.

| # | Tiêu chí rubric | Điểm tạm | Căn cứ chấm |
| ---: | --- | ---: | --- |
| 1 | Phạm vi lấy từ công việc thật tại kho | **0 / 1** | Chưa có mã kho/khu/ô và xác nhận của thủ kho tại doanh nghiệp. Ca 10 kg/1 lô là dữ liệu mẫu. |
| 2 | Người trực tiếp làm kho sử dụng hệ thống | **0 / 1** | Có thao tác bằng nhiều vai trò/tài khoản mẫu và Local, nhưng chưa có bằng chứng người lao động kho thật trực tiếp tham gia ca. |
| 3 | Kết quả có người phụ trách xác nhận | **0 / 1** | Chưa có nhận xét hoặc chữ ký xác nhận thực địa của thủ kho doanh nghiệp. |
| 4 | Đo thời gian kiểm kê và đối chiếu | **0 / 1** | Chưa ghi thời gian vòng 1, vòng 2 và lập danh sách lệch. Số 16 ms là thời gian tải một API, không phải thời gian thao tác kiểm kê/đối chiếu. |
| 5 | Đo chênh lệch tồn | **0,5 / 1** | Hồ sơ mẫu ghi 1 dòng/lô: sổ 10 kg, đếm 9 kg, lệch -1 kg. Chưa có mẫu đủ rộng và xác nhận tại kho thật. |
| 6 | Đo thời gian truy xuất một lô | **0 / 1** | Có truy xuất được lô trong kịch bản mẫu, nhưng chưa đo thời gian từ lúc nhận mã đến khi tìm đủ hồ sơ và tồn. |
| 7 | Nhập lô, QC và cất hàng có dấu vết | **0,5 / 1** | Ca mẫu liên kết đơn mua, phiếu nhập, QC và chuyển vị trí; có kiểm tra tách tài khoản. Chưa có minh chứng ca thật được xác nhận. |
| 8 | Kiểm kê hai vòng đúng quy trình | **0,5 / 1** | Hồ sơ mẫu có hai vòng cùng phạm vi/mốc và kết quả xác minh; chưa có phiếu đếm ký xác nhận từ người tham gia thực địa. |
| 9 | Chênh lệch được xác minh trước khi điều chỉnh | **0,5 / 1** | Kịch bản mẫu ghi nhận sai thứ tự bị chặn và duyệt hợp lệ sinh phiếu điều chỉnh; thiếu giải trình/xác nhận thực địa và minh chứng ký ca. |
| 10 | Tồn cuối đối chiếu được với sổ kho | **0,5 / 1** | Tồn mẫu sau điều chỉnh khớp 9 kg và có kiểm thử đối chiếu ledger; chưa phải đối chiếu tồn của khu doanh nghiệp tại cùng mốc cắt. |
| | **Tổng điểm tạm theo bằng chứng hiện có** | **2,5 / 10** | 5 tiêu chí chưa có bằng chứng đạt; 5 tiêu chí có kết quả mẫu nhưng minh chứng chưa đủ cho nghiệm thu ca thật. |

**Cách hiểu điểm:** 2,5/10 là điểm của bộ hồ sơ hiện tại khi áp rubric nghiệm thu thí điểm một cách thận trọng. Đây không phải điểm chất lượng phần mềm hay điểm khóa luận. Năm điểm một phần phản ánh chức năng/kịch bản mẫu đã chạy nhưng còn thiếu bằng chứng thực địa; khi ca thật cung cấp đủ hồ sơ, các tiêu chí đó phải được chấm lại từ đầu theo rubric.

## 9. Ước lượng theo rubric chấm khóa luận tốt nghiệp

Rubric này khác rubric nghiệm thu ca thí điểm ở mục 8. Các điểm dưới đây là **ước lượng từ repo và tài liệu dự án**, không phải điểm hội đồng. Hiện repo không có bản báo cáo khóa luận hoàn chỉnh hoặc video/biên bản bảo vệ; tiêu chí 4 còn ghi rõ do giảng viên hướng dẫn đánh giá.

| STT | Tiêu chí | Trọng số | Điểm ước lượng | Trọng số quy đổi | Căn cứ / giới hạn |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | Ý tưởng và mức độ cần thiết của đề tài | 15% | **8,5 / 10** | **1,275** | Bài toán quản lý kho sản xuất có nhu cầu thực tế, phạm vi và tác nhân được xác định rõ. Chưa có triển khai thực tế đủ để khẳng định giá trị ứng dụng cao hoặc yếu tố mới vượt chuẩn 9–10. |
| 2 | Phân tích, phương pháp và giải pháp kỹ thuật | 20% | **8,5 / 10** | **1,700** | SRS, thiết kế, quy tắc nghiệp vụ, phân quyền, transaction, kiểm thử và truy vết khá đầy đủ. Chưa thấy trong repo một phần báo cáo học thuật so sánh phương án và biện minh đầy đủ từng lựa chọn kỹ thuật theo rubric mức 9–10. |
| 3 | Mức độ hoàn thành và chất lượng sản phẩm | 20% | **8,0 / 10** | **1,600** | Nhiều luồng nghiệp vụ đã triển khai; hồ sơ mới có diễn tập phục hồi đối chiếu tệp, SQLite, ledger, hash chain và checkpoint. Lần chạy lại tuần tự cho 199/199 test case pass, nhưng 2 suite fail ở hậu kiểm vì `server/data` thay đổi; chạy mặc định còn timeout/sai khác kỳ vọng. Build đạt nhưng bundle JS 2,64 MB. Ca thực địa chưa nghiệm thu và một số câu hỏi nghiệp vụ còn mở, nên chưa đủ căn cứ lên 9–10. |
| 4 | Quá trình thực hiện | 10% | **Chưa chấm** | — | Rubric ghi tiêu chí này chủ yếu do GVHD đánh giá; repo không đủ căn cứ về mức chủ động, độc lập và quản lý tiến độ cá nhân. |
| 5 | Báo cáo viết | 20% | **Chưa chấm** | — | Không có bản báo cáo khóa luận hoàn chỉnh để đánh giá cấu trúc, lập luận, trình bày và trích dẫn. Tài liệu kỹ thuật trong repo không thay thế báo cáo khóa luận. |
| 6 | Trình bày và phản biện | 15% | **Chưa chấm** | — | Cần dự buổi bảo vệ hoặc xem bản ghi để đánh giá cách trình bày, độ rõ ràng và trả lời phản biện. |
| | **Phần đã có căn cứ (tiêu chí 1–3)** | **55%** | | **4,575 / 5,5 điểm trọng số** | Điểm trung bình có trọng số trên riêng phần đã đánh giá: **8,32 / 10**. |

**Chưa kết luận tổng điểm khóa luận.** Không quy đổi 8,32/10 của ba tiêu chí thành điểm tổng vì 45% trọng số còn lại chưa được chấm. Điểm **2,5/10** ở mục 8 chỉ thuộc rubric nghiệm thu ca thí điểm, không dùng làm điểm khóa luận. Rubric trong ảnh cũng dành mức xuất sắc 9–10 cho khóa luận có chất lượng toàn diện và ít nhất một yếu tố vượt chuẩn (ứng dụng/triển khai thực tế, công bố khoa học có phản biện, hoặc tính mới/sáng tạo/đóng góp kỹ thuật nổi bật); bằng chứng hiện có chưa xác nhận điều kiện đó.
