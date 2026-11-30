# Triển khai ca thí điểm kho nguyên vật liệu

## Phạm vi và kết quả cần giao

Chạy một ca tại một khu nguyên vật liệu, theo một lô hạt nhựa mới từ phiếu nhập mua, kiểm tra chất lượng (QC), cất hàng vào ô đến kiểm kê hai vòng và đối chiếu sổ kho. Chọn trước các ô thực tế cần đếm để mọi nhóm làm cùng phạm vi. Nếu phần xác minh hoặc phê duyệt kéo dài sang ca sau, lưu mốc bàn giao và thời điểm hoàn tất riêng.

Hồ sơ bàn giao gồm mã chứng từ liên kết, phiếu đếm hai vòng có chữ ký, bảng chênh lệch, đối chiếu tồn và sổ kho, thời gian đo, nhận xét có xác nhận của thủ kho. Nếu có chênh lệch thực chưa xử lý, ghi rõ trạng thái, người phụ trách và hạn xử lý. Khi mọi dòng khớp, ghi nhận chênh lệch bằng 0 và chốt hồ sơ.

## Chuẩn bị trên Windows

1. **Diễn tập.** Mở [bản chạy thí điểm mẫu](http://127.0.0.1:4199) trên máy Windows. Bản mẫu dùng thư mục dữ liệu riêng. Để mở lại từ thư mục `gd8-workspace` của máy này, chạy `node node_modules/.gd8-preview/serve-pilot-nvl.mjs`. Có thể mở [hồ sơ QC](http://127.0.0.1:4199/catalog/incoming-quality), [sơ đồ](http://127.0.0.1:4199/catalog/layout), [kiểm kê](http://127.0.0.1:4199/warehouse/stocktake) và [tồn theo vị trí](http://127.0.0.1:4199/reports?tab=by-location).
2. **Chốt khu thật và ca.** Ghi mã kho, khu, danh sách ô và sơ đồ hoặc ảnh mặt bằng. Đi một lượt với thủ kho để đối chiếu biển dán với mã trên hệ thống. Chọn vật tư theo lô, đơn vị cơ sở và quy đổi cân/bao/kiện nếu dùng. Chốt ô nhận hoặc chờ QC, ô cất, quy tắc POG và sức chứa.
3. **Chốt vai trò.** Chỉ định người lập/ghi sổ nhập, QC độc lập với người lập và người ghi sổ, thủ kho, nhóm đếm từng vòng, hội đồng, kế toán kiểm tra và người phê duyệt. Gán quyền chức năng và quyền kho theo vai trò. Thử đăng nhập, thao tác đúng quyền và xem dữ liệu từ tài khoản được phân công trước khi bắt đầu. Kiểm tra riêng quyền lập và duyệt phiếu chuyển vị trí vì quyền này độc lập với quyền lập phiếu nhập.
4. **Chuẩn bị dữ liệu được duyệt.** Dùng bản triển khai riêng trên Windows, trỏ `DB_PATH` và `UPLOAD_DIR` vào bộ dữ liệu được doanh nghiệp cho phép. Kiểm tra khôi phục cả CSDL và tệp từ gói sao lưu đầy đủ, rồi đối chiếu tồn đầu ca. Chốt trước ca sẽ chạy song song để đối chiếu hay được phép hạch toán chính thức. Khi chạy song song, hệ thống nghiệp vụ hiện hành là sổ đối chiếu và mỗi chứng từ chỉ ghi một lần trên sổ chính thức.
5. **Chốt mốc kiểm đếm.** Chụp tồn theo kho, ô, mã hàng và lô tại mốc cắt. Hoàn tất chuyển vị trí trước khi mở kiểm kê để hai vòng dùng cùng mốc tồn. Điều phối với thủ kho về phát sinh trong phạm vi đang kiểm và ghi rõ mọi ngoại lệ. Nếu cần tablet hoặc máy khác, thử truy cập trên đúng thiết bị và mạng được phép trước ca.

Bản diễn tập có kho mẫu `K-NVL`, khu `Z1`, lô `QC-A` đạt, `QC-B` không đạt và `QC-C` chờ QC. [Đơn mua mẫu DMH2026-00004](http://127.0.0.1:4199/purchasing?open=4) dùng để tra cứu hồ sơ. [Phiếu KK2026-00001](http://127.0.0.1:4199/warehouse/stocktake?open=1) đã lập nháp hai vòng cho khu mẫu. Chỉ chụp tồn khi bắt đầu diễn tập.

## Kịch bản chạy ca

| Bước | Người thực hiện | Thao tác và minh chứng |
| --- | --- | --- |
| 1. Nhập lô | Nhân viên nhập và người có quyền ghi sổ | Từ đơn mua đã duyệt, tạo phiếu nhập mua. Đối chiếu mã lô nhà cung cấp, mã lô nội bộ mới, số kg thực nhận và vị trí nhận. Ghi số đơn mua, phiếu nhập, mốc giờ và hồ sơ QC được tạo. |
| 2. Kiểm tra QC | Nhân viên QC | Đối chiếu lô đang chờ QC, kiểm theo tiêu chí doanh nghiệp, nhập mã biên bản hoặc chứng nhận chất lượng và lưu kết luận. Lô đạt mới tiếp tục cất vào ô sử dụng. Lô không đạt tiếp tục cách ly, ghi hướng xử lý và kết thúc nhánh ca đó. |
| 3. Cất hàng | Thủ kho và người được giao | Xác nhận ô đích theo sơ đồ, POG và sức chứa. Khi đưa hàng từ ô nhận sang ô đích, lập và ghi sổ chứng từ **Chuyển vị trí trong kho**. Đối chiếu kho, ô, mã hàng, lô và kg trên chứng từ với hàng thực tế. |
| 4. Kiểm kê hai vòng | Hai nhóm kiểm và hội đồng | Mở phiếu hai vòng theo phạm vi đã chốt. In hoặc dùng phiếu đếm mù, ghi mã ô, mã hàng, lô, số đếm, họ tên, kho làm việc và chữ ký. Hội đồng xác minh từng vòng. Ưu tiên nhóm khác cho vòng hai. Ghi riêng dòng chưa đếm và dòng đã đếm bằng 0. |
| 5. Xác minh và xử lý | Hội đồng, kế toán và người phê duyệt | Xuất bảng so sánh hai vòng. Giao kiểm lại từng dòng lệch, lưu kết quả tìm hàng và giải trình. Xác định sai vị trí, thiếu/thừa thực hoặc còn chờ. Với chênh lệch cần điều chỉnh, lập biên bản để kế toán kiểm tra và người có thẩm quyền duyệt trước khi ghi sổ. |
| 6. Đối chiếu và ký xác nhận | Thủ kho và người ghi nhận | Đối chiếu tồn theo ô/lô với thẻ kho và chứng từ tại cùng mốc. Chọn lô để đo lần truy xuất từ mã lô đến phiếu nhập, QC, vị trí và lượng tồn. Lưu mã hồ sơ và nhận xét của thủ kho. Các phát sinh chờ xử lý tiếp tục nằm trong danh sách ngoại lệ. |

## Mẫu ghi số liệu tại ca

**Phiếu ca** — Ngày/ca ___ · Kho/khu ___ · Ô kiểm ___ · Vật tư/lô ___ · Quy đổi về kg ___ · Mốc cắt tồn ___ · Số người và vai trò ___ · Sổ đối chiếu ___ · Người ghi ___

| Chỉ số | Quy trình cũ nếu có | Hệ thống | Phạm vi và bằng chứng |
| --- | --- | --- | --- |
| Số phút kiểm đếm vòng 1 và vòng 2 | ___ | ___ | Ghi giờ bắt đầu và kết thúc từng vòng, số người, số ô/lô. |
| Số phút đối chiếu | ___ | ___ | Từ khi nhận đủ dữ liệu đếm đến lúc có danh sách chênh lệch. Ghi riêng thời gian chờ xác minh hoặc duyệt. |
| Dòng lệch trên tổng đã kiểm | ___ / ___ | ___ / ___ | Một dòng theo kho, ô, mã hàng và lô. Ghi hai mốc trước và sau xác minh. Số ô khác nhau nếu thống kê thì báo riêng. |
| Kg thừa / kg thiếu / số dòng chờ giải trình | ___ | ___ | Dùng số xác nhận cuối trừ tồn sổ tại mốc cắt. Cộng riêng thừa và thiếu, giữ danh sách dòng đang chờ. |
| Số phút truy xuất một lô | ___ | ___ | Từ lúc nhận mã lô đến khi tìm đủ phiếu nhập, QC, ô và tồn. Dùng cùng danh mục bằng chứng ở hai cách. |

**Dòng đối chiếu** — Kho ___ · Ô ___ · Mã hàng ___ · Lô ___ · Tồn sổ ___ kg · Vòng 1 ___ kg · Vòng 2 ___ kg · Số xác minh cuối ___ kg · Lệch có dấu ___ kg · Nguyên nhân/trạng thái ___ · Mã biên bản/chứng từ ___

**Xác nhận ca** — Mã đơn mua ___ · Phiếu nhập ___ · Hồ sơ QC ___ · Phiếu chuyển vị trí ___ · Phiếu kiểm kê ___ · Báo cáo đối chiếu ___ · Ngoại lệ và hạn xử lý ___ · Nhận xét của thủ kho ___ · Người xác nhận/ngày ___

## Bảng đánh giá ca thí điểm

Thang 10 dùng để nghiệm thu ca và thu minh chứng cho khóa luận. Mỗi tiêu chí được **1 điểm** khi thực hiện đạt và có minh chứng, **0,5 điểm** khi đã thực hiện nhưng minh chứng còn thiếu, **0 điểm** khi chưa thực hiện hoặc có sai sót. Hội đồng chấm điểm khóa luận theo rubric của trường.

| Nhóm | Tiêu chí | Minh chứng cần ghi | Mã minh chứng thực tế | Điểm |
| --- | --- | --- | --- | ---: |
| Tính thực tế | 1. Phạm vi lấy từ công việc thật tại kho | Ngày/ca, mã kho–khu, mã các ô, mã vật tư và lô. Thủ kho xác nhận mã trên phần mềm khớp biển ngoài kho. | ___ | ___ / 1 |
| Tính thực tế | 2. Người trực tiếp làm kho sử dụng hệ thống | Vai trò, số người tham gia, thao tác họ tự thực hiện, thao tác cần hỗ trợ và vấn đề gặp trong ca. | ___ | ___ / 1 |
| Tính thực tế | 3. Kết quả có người phụ trách xác nhận | Thủ kho xác nhận số liệu, ghi thao tác thuận tiện, điểm còn vướng và ảnh hưởng đến ca. | ___ | ___ / 1 |
| Có số liệu báo cáo | 4. Đo thời gian kiểm kê và đối chiếu | Số phút vòng 1, vòng 2 và bước lập danh sách lệch. Ghi riêng thời gian chờ duyệt, số người và số ô/lô được kiểm. | ___ | ___ / 1 |
| Có số liệu báo cáo | 5. Đo chênh lệch tồn | Số dòng lệch trên tổng số dòng đã xác nhận, kg thừa, kg thiếu và số dòng còn chờ giải trình. Một dòng tính theo ô, mã hàng và lô trong kho đã chọn. | ___ | ___ / 1 |
| Có số liệu báo cáo | 6. Đo thời gian truy xuất một lô | Thời gian từ lúc nhận mã lô đến khi tìm đủ phiếu nhập, kết quả QC, ô cất và số tồn. Ghi mã hồ sơ tìm được. | ___ | ___ / 1 |
| Chuẩn nghiệp vụ | 7. Nhập lô, QC và cất hàng có dấu vết | Phiếu nhập, kết luận QC và chứng từ chuyển vị trí cùng tham chiếu đúng lô. Tài khoản QC tách khỏi người lập và người ghi sổ phiếu nhập. | ___ | ___ / 1 |
| Chuẩn nghiệp vụ | 8. Kiểm kê hai vòng đúng quy trình | Hai vòng dùng cùng mốc tồn và phạm vi. Có người đếm, phiếu ký, kết quả xác minh của hội đồng. Phân biệt chưa đếm với đã đếm bằng 0. | ___ | ___ / 1 |
| Chuẩn nghiệp vụ | 9. Chênh lệch được xác minh trước khi điều chỉnh | Dòng lệch có kết quả tìm hàng, giải trình và người xác nhận. Nếu cần điều chỉnh, có biên bản qua kế toán và người phê duyệt. Nếu khớp hết, lưu bảng đối chiếu với chênh lệch bằng 0. | ___ | ___ / 1 |
| Chuẩn nghiệp vụ | 10. Tồn cuối đối chiếu được với sổ kho | Tồn theo ô/lô khớp sổ tại cùng mốc. Nếu có điều chỉnh, lần theo được từ biên bản đến phiếu điều chỉnh và dòng sổ. | ___ | ___ / 1 |
| | **Tổng điểm nghiệm thu ca** | | | **___ / 10** |

## Đưa kết quả vào khóa luận

- Báo số tuyệt đối trước. Tỷ lệ dòng lệch bằng số dòng đã xác nhận lệch chia số dòng đã đếm và xác nhận. Báo số dòng chưa xác nhận riêng. Ô hoặc lô có nhiều dòng cần phân nhóm rõ để tránh đếm trùng khi đổi thước đo.
- Nếu có số quy trình cũ đo trên phạm vi, đầu việc và nhân lực tương đương, tính mức giảm thời gian bằng `(phút cũ − phút hệ thống) / phút cũ × 100%` khi thời gian cũ lớn hơn 0. Nếu hai cách dùng số người khác nhau, báo thêm phút-người hoặc mô tả chênh lệch nhân lực. Nếu chỉ có một ca chạy hệ thống, báo số phút thực tế và phạm vi quan sát.
- Dùng một chuỗi chứng từ xuyên suốt trong báo cáo và buổi bảo vệ. Dẫn chiếu bảng số liệu đã xác nhận. Ẩn thông tin doanh nghiệp, giá và dữ liệu cá nhân khi đưa ra ngoài nếu chưa được phép công bố. Tách số chạy trên dữ liệu mẫu khỏi số đo thực địa.

## Kết quả diễn tập kỹ thuật trên dữ liệu mẫu

Ngày 27/11/2026, chạy trên [bản riêng cổng 4200](http://127.0.0.1:4200) tại kho mẫu `K-NVL`, khu `Z1`. Phạm vi kiểm kê một ô cất và một lô. Bản cổng 4199 dành cho thao tác lại từ phiếu nháp.

| Bước | Hồ sơ và kết quả mẫu |
| --- | --- |
| Nhập mua và QC | [DMH2026-00006](http://127.0.0.1:4200/purchasing?open=6) → [NK2026-00009](http://127.0.0.1:4200/warehouse/receipts?open=13). Nhập 10 kg lô `TD-MWZ4LDHT`. Lô chuyển từ cách ly sang đạt sau khi tài khoản QC ghi kết luận. Quyền kết luận bị từ chối với tài khoản lập phiếu nhập. |
| Cất hàng | [CK2026-00001](http://127.0.0.1:4200/warehouse/transfers?open=14) chuyển 10 kg từ `TD-NHAN-MWZ4LDHT` sang `TD-CAT-MWZ4LDHT`. Tổng lượng lô trong kho khớp 10 kg sau chuyển. |
| Hai vòng và xử lý | [KK2026-00001](http://127.0.0.1:4200/warehouse/stocktake?open=1) ghi số đếm và xác minh của hai vòng đều 9 kg. Hội đồng xác nhận thiếu giả lập 1 kg. Phê duyệt trước bước kế toán bị chặn. Phê duyệt đúng thứ tự sinh một [XK2026-00005](http://127.0.0.1:4200/warehouse/issues?open=15), gửi lại yêu cầu duyệt vẫn trả cùng chứng từ. |
| Đối chiếu và phục hồi thử | Sổ kho theo lô ghi +10 kg nhập, 0 kg ròng do chuyển ô và −1 kg điều chỉnh. Tồn theo vị trí còn 9 kg tại ô cất. Xuất được PDF bảng đối chiếu và biên bản. Bản phục hồi thử giữ số tồn 9 kg và tệp đính kèm. |

Số đếm và kết luận QC được tạo để thử nghiệp vụ. Phiếu PDF đính kèm trong hai vòng là phiếu mẫu chưa có chữ ký thật. Ca này minh chứng cho quy trình, phân quyền và tính nhất quán dữ liệu. Các bảng số đo thực địa phía trên dùng khi có ca tại doanh nghiệp.

## Diễn tập mở rộng GĐ13 trên Windows — 30/11/2026

Phạm vi gồm mẫu phiếu nhập, màn điều hành ca và một chuyến giao thiếu của kho mẫu `K-NVL`. Dữ liệu trên cổng 4207 được sao chép sang SQLite riêng. Bản diễn tập dùng số lượng, khoản thu và người nhận mẫu. Biên bản `BBGN-GD13-01` là mã tham chiếu nhập thử.

| Bước và vai trò | Kết quả đã ghi nhận | Hồ sơ |
| --- | --- | --- |
| Bán hàng lập lịch thu 3.000, 4.000 và 3.000 USD, hai đợt đầu phải thu trước giao | Phiếu xuất 200 kg đã ghi sổ. Đơn bán hiển thị chưa xác nhận thực nhận. | [Đơn DBH2026-00002](http://127.0.0.1:4207/sales?open=2), [phiếu XK2026-00003](http://127.0.0.1:4207/warehouse/issues?open=5) |
| Kế toán ghi nhận 3.000 và 2.500 USD, điều phối thử cho xe đi | Thiếu 1.500 USD ở đợt hai. Thao tác rời kho bị chặn. Màn Điều hành ca hiện chuyến bị chặn. Phân công ca và hạn 30/11/2026 được lưu. | [Bảng Điều hành ca](http://127.0.0.1:4207/warehouse/shift-board), chuyến `CG2026-00001` |
| Kế toán xác nhận thêm 1.500 USD và điều phối ghi xe đã rời kho | Đơn bán chuyển sang “Đã rời kho”. Chuyến ra khỏi danh sách bị chặn. | [Chuyến CG2026-00001](http://127.0.0.1:4207/warehouse/delivery?open=1) |
| Điều phối ghi số khách nhận và tham chiếu bàn giao | Ghi 180/200 kg lô xuất, thiếu 20 kg, tức 10% lượng của dòng trên chuyến. Đơn bán hiển thị khách xác nhận nhận thiếu. | Mở rộng chuyến để xem người nhận, mã `BBGN-GD13-01` và lượng theo dòng |
| Kiểm tra hồi quy tồn kho | Ca tích hợp riêng nhập 10 kg, ghi sổ xuất 5 kg và chốt khách nhận 4 kg. Tồn tại ô vẫn là 5 kg sau xác nhận. Khi có hàng trả hoặc cần điều chỉnh, xử lý bằng chứng từ kho liên quan. | `server/tests/gd5.test.js` |

**Hướng dẫn thử mẫu phiếu nhập.** Mở [phiếu NK2026-00010](http://127.0.0.1:4207/warehouse/receipts?open=16). Chọn biểu tượng bánh răng, dùng **Mẫu chuẩn**, **Sửa mẫu hiện tại**, **Thêm mẫu mới**, **Quản lý mẫu** hoặc **Màn hình chi tiết**. Mẫu riêng có danh sách cột bổ sung và thuộc tài khoản tạo. **Alt+Shift+D** mở tab chi tiết phiếu nhập. Với phiếu đã ghi sổ và có quyền in, chọn **In mẫu chuẩn 01-VT**.

**Số đo kỹ thuật.** Một lượt tải API Điều hành ca cho kho mẫu mất 16 ms tính từ máy diễn tập. Đây là một quan sát tham khảo. Khi thử với người dùng tại kho, ghi thời gian từ lúc phát hiện việc đến khi mở đúng chứng từ, thời gian đối chiếu kiểm kê và thời gian truy xuất lô. Ghi riêng kết quả từng lần, phạm vi, thiết bị và người xác nhận.

### Bộ dữ liệu mở lại để viết báo cáo

Bản phục vụ báo cáo lưu SQLite, tệp đính kèm và kết quả JSON trong `server/data/rehearsal/`. Mở [bản diễn tập cổng 4208](http://127.0.0.1:4208), có thể khởi động lại bằng `npm run start:rehearsal` từ thư mục dự án. Chứng từ trên bản này được lưu và mở lại như chứng từ nhập tay. Bản làm việc ở cổng 5173 sử dụng cơ sở dữ liệu khác. Các kiểm thử tự động bằng SQLite trong bộ nhớ kết thúc cùng tiến trình kiểm thử.

| Mã ca | Chứng từ mở lại | Dữ liệu đối chiếu |
| --- | --- | --- |
| NK-HIENTHI-01 | [NK2026-00011](http://127.0.0.1:4208/warehouse/receipts?open=17) | Phiếu nhập nháp hai dòng 2 và 3 kg, cột “Mã ca kiểm thử” lưu trên cả hai dòng. |
| BBGN-GD13-01 | [CG2026-00001](http://127.0.0.1:4208/warehouse/delivery?open=1) và [DBH2026-00002](http://127.0.0.1:4208/sales?open=2) | Phiếu xuất 200 kg, khách nhận 180 kg, thiếu 20 kg. |

## Kiểm thử nghiệm thu toàn hệ thống — 30/11/2026

Chạy các quy trình có thay đổi tồn trên bản sao SQLite tại [cổng 4209](http://127.0.0.1:4209). Dữ liệu thử được lưu trong `server/data/rehearsal/uat-gd13/`. Các số dưới đây là kết quả kiểm thử nghiệp vụ với dữ liệu mẫu, trong đó quyền lập, xác minh và duyệt được cấp cho các tài khoản khác nhau.

| Luồng | Kết quả quan sát được | Minh chứng |
| --- | --- | --- |
| Mua, nhận, QC và cất hàng | Đơn mua `DMH2026-00007` sinh phiếu nhập 10 kg. Tài khoản nhập bị từ chối khi kết luận QC. Tài khoản QC mở lô đạt, sau đó chuyển 10 kg vào ô cất. | [Phiếu nhập NK2026-00011](http://127.0.0.1:4209/warehouse/receipts?open=17), `phieu-nhap-01-VT.pdf` |
| Kiểm kê hai vòng, chênh lệch và lưu hồ sơ | Hai vòng đều xác nhận 9 kg, lệch thiếu 1 kg. Duyệt trước bước kế toán bị chặn. Duyệt hợp lệ sinh một phiếu điều chỉnh, gửi lại yêu cầu trả cùng chứng từ. Tồn sau điều chỉnh khớp sổ ở 9 kg tại thời điểm kiểm kê. | [KK2026-00002](http://127.0.0.1:4209/warehouse/stocktake?open=2), `kiem-ke-kho.json`, `doi-chieu-mau.pdf`, `bien-ban-mau.pdf` |
| Sản xuất và truy xuất lô | Lệnh có hai cấp duyệt riêng. Lượt soạn sai lô bị từ chối. Cấp 3 kg từ lô `TD-MX3BLGYR` sau kiểm kê, nhập 12 hộp và truy ra lô thành phẩm `LSX2026-00001-01`. | [LSX2026-00001](http://127.0.0.1:4209/warehouse/production?open=1), [NK2026-00012](http://127.0.0.1:4209/warehouse/receipts?open=21), `san-xuat.json` |
| Soạn, điều hành ca và giao nhận | Chuyến bị chặn khi thiếu 1.500 USD. Khi đã ghi nhận đủ khoản bắt buộc, chuyến rời kho. Khách nhận 180/200 kg, ghi thiếu 20 kg. | [CG2026-00001](http://127.0.0.1:4209/warehouse/delivery?open=1), `giao-nhan.json` |
| Sao lưu và phục hồi | Phục hồi thử thành công. Bản kiểm tra giữ 25 dòng sổ kho, 10 dòng số dư tồn, 2 phiếu kiểm kê, 6 hồ sơ QC và 2 tệp đính kèm. | `phuc-hoi.json` |

- **Hồi quy máy chủ.** 168/168 ca trong 19 tệp, gồm phân quyền, mua, bán, hóa đơn, chuyển kho, sản xuất, lắp ráp, kiểm kê, tính giá và khóa sổ, báo cáo và phục hồi. Build giao diện đạt. Log tại `full-acceptance.log` và `full-acceptance-build.log`.
- **Chrome.** Mở 46 màn hình hoặc tab, thử mở chứng từ từ liên kết, đăng nhập lại khi hết phiên và thử lại khi dịch vụ xác thực gián đoạn. Log tại `uat-browser-all.log`.
- **Local 5173.** [Phiếu NK2026-00001](http://localhost:5173/warehouse/receipts?open=1) lưu hai dòng 2 và 3 kg và tệp `Ho-so-giao-nhan-CG2026-00001.xlsx`. Phiếu giữ trạng thái Nháp.

## Kiểm thử trực tiếp trên Local 5173 — 30/11/2026

Chạy qua hệ thống đang phục vụ cổng 5173, ở kho `DT-LOCAL` và kho thành phẩm `DT-TP-LOCAL`. Ghi sổ trực tiếp vào SQLite đang dùng, với dữ liệu kiểm thử. Tách quyền lập, duyệt, xác nhận và kết luận QC bằng các tài khoản cấp kho trong ca. Sau ca, khóa các tài khoản tạm, trả lại cấu hình quyền và duyệt, đối chiếu không phát sinh sổ ở kho khác. Kỳ sổ vẫn mở.

| Nội dung | Chứng từ và kết quả |
| --- | --- |
| Ghi sổ phiếu đang có | [NK2026-00001](http://localhost:5173/warehouse/receipts?open=1) đã ghi sổ 2 kg và 3 kg theo hai lô. |
| Bán, soạn và giao | [DBH2026-00001](http://localhost:5173/sales?open=1) → `XK2026-00001`. Lượt soạn sai lô bị từ chối. [CG2026-00001](http://localhost:5173/warehouse/delivery?open=1) bị chặn khi còn thiếu 15 USD. Sau khi đủ điều kiện, ghi nhận xuất 3 kg, khách nhận 2,5 kg và thiếu 0,5 kg. Mã bàn giao `BBGN-LOCAL-MX3BUV3K`. |
| Mua và kiểm kê | [DMH2026-00001](http://localhost:5173/purchasing?open=1) nhận 10 kg trên `NK2026-00002`. [KK2026-00001](http://localhost:5173/warehouse/stocktake?open=1) kiểm đếm hai vòng và xử lý thiếu 1 kg qua kế toán, giám đốc. Tồn tại thời điểm đối chiếu là 9 kg. |
| Sản xuất và truy xuất | [LSX2026-00001](http://localhost:5173/warehouse/production?open=1) cấp 3 kg, nhập 12 hộp trên `NK2026-00003`. Lô thành phẩm `LSX2026-00001-01` truy được về lô NVL `PP-LOCAL-MX3BUV3K`. |
| QC và chuyển vị trí | [NK2026-00004](http://localhost:5173/warehouse/receipts?open=7) nhập 4 kg. Tài khoản nhận hàng bị từ chối ghi kết luận, QC mở lô sau khi xác nhận đạt. [CK2026-00001](http://localhost:5173/warehouse/transfers?open=8) chuyển 1 kg từ ô B sang ô A. Lô NVL sau sản xuất và chuyển ô còn 6 kg, chia 1 kg ở A và 5 kg ở B. Báo cáo tồn theo vị trí khớp sổ. |
| Hóa đơn, mẫu in và sao lưu | Hồ sơ hóa đơn nội bộ `DT26/0000001` khớp `XK2026-00001`. Tải được mẫu 01-VT và lập gói sao lưu `warehouse-full-20261130T135457-0ee0bbde`. |

Đã đối chiếu 8 phiếu kho đã ghi sổ, 10 dòng sổ kho, 1 biên bản kiểm kê đã xử lý và 1 dòng xác nhận thực nhận. Tệp `Ho-so-Local-5173-CG2026-00001.xlsx` trong phiếu `NK2026-00001` ghi về chuyến chạy trên Local. Các tệp kết quả theo từng lượt và PDF 01-VT nằm trong thư mục `server/data/rehearsal/`.

Chrome đã mở 46 màn hình hoặc tab trực tiếp trên 5173. Đã xác nhận mở đơn mua từ liên kết, trở lại đúng trang sau khi đăng nhập lại và thử lại được khi dịch vụ xác thực gián đoạn. Log lưu trong `local-5173-browser.log`.

### Kiểm tra mở rộng từng màn hình trên Local 5173

Đã mở và thao tác trên **54/54 màn hình hoặc tab** trong danh sách kiểm tra. Lượt chính thực hiện thao tác trên 48 màn hình hoặc tab. Lượt bổ sung kiểm tra sáu điểm còn lại gồm điều hướng từ sơ đồ kho, mua, bán, xem chi tiết lần tính giá, mở bộ chọn năm kỳ sổ và chuyển vai trò đang xem quyền. Đã chạy thêm tạo và sửa đơn vị tính trên trình duyệt, trả hồ sơ từ lô NVL tới lô thành phẩm, và sửa, gửi duyệt, từ chối, hủy phiếu `NK2026-00005` bằng các tài khoản riêng. Xác nhận tài khoản ngoài kho bị chặn, phiếu hủy mở lại ở chế độ xem và không có dòng sổ.

| Nhóm kiểm tra | Kết quả bổ sung trực tiếp trên 5173 |
| --- | --- |
| Số dư đầu kỳ và lắp ráp | `DK2026-00001` ghi sổ số dư đầu kỳ 20 linh kiện. `LR2026-00001` lắp 3 bộ, `LR2026-00002` tháo 1 bộ, tồn 2 bộ, chặn lắp vượt tồn. |
| Trả hàng và chuyển kho | `NK2026-00006` nhận lại 0,5 kg từ phiếu xuất gốc, `XK2026-00004` trả nhà cung cấp 1 kg, `CK2026-00002` chuyển 1 kg qua hai bước. Tài khoản chỉ thuộc kho đi bị chặn xác nhận kho đến. |
| Công việc theo ca và chất lượng | Chặn người khác cập nhật việc đã giao và chặn gửi phiên bản cũ. Mở lịch kiểm kê lần nữa trả cùng phiếu, lịch đã dừng bị chặn. Kiểm tra nhiệt độ, PCCC, báo hỏng và xác nhận bàn giao ca bằng hai tài khoản. |
| Giữ hàng và đề nghị mua | Từ chối giữ vượt tồn, lập rồi giải phóng lượt giữ. Đề nghị mua sinh `DMH2026-00003` với 22 kg còn thiếu. |
| Tính giá và kỳ sổ | Tính giá tháng 11/2026 trên dữ liệu kiểm thử. Khóa kỳ chặn lập phiếu trong kỳ, mở khóa yêu cầu lý do. Đã mở lại kỳ và tính giá lại sau các chứng từ trả hàng và chuyển kho. |
| Báo cáo và phục hồi | Xuất và mở lại báo cáo NXT Excel/PDF. Gói phục hồi thử xác nhận 22 dòng sổ kho, 10 dòng số dư, 2 phiếu kiểm kê và 4 tệp tại thời điểm sao lưu. Tổng cộng 14 phiếu đã ghi sổ trên cơ sở dữ liệu kiểm thử. |

Đã sửa hai lỗi quan sát được trên Chrome: lỗi JavaScript khi người dùng bỏ trống trường bắt buộc, và hộp thoại chứng từ hiển thị biểu mẫu trống khi API trả lỗi từ liên kết trực tiếp. Lần chạy lại ghi nhận 0 lỗi JavaScript chưa bắt. Bộ hồi quy đạt **168/168 ca**. Log và danh sách từng ca lưu trong `server/data/rehearsal/a-z-*.json`. File báo cáo `NXT-Local-5173-A-Z.xlsx` và `NXT-Local-5173-A-Z.pdf` đã gắn vào [phiếu NK2026-00001](http://localhost:5173/warehouse/receipts?open=1).

Phạm vi là các thao tác theo danh sách ca trên hệ thống chạy cục bộ. Quét mã được thử bằng mã nhập tay và kiểm tra quyền kho. Máy quét, webcam tại kho, hiệu năng đồng thời với nhiều người dùng và các tổ hợp trường/phân quyền ngoài danh sách vẫn cần kiểm tra riêng.
