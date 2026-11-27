# GĐ8 – Sơ đồ kho, POG và kiểm kê hai vòng

Phạm vi GĐ8 là chuẩn hóa mã vị trí, dựng sơ đồ theo mặt bằng thực tế và chạy một đợt kiểm kê hai vòng từ phân công đến đối chiếu sổ kho. Thí điểm tại một khu có kệ, ô sàn và hàng quản lý theo lô.

## Thứ tự thực hiện

| Bước | Phạm vi | Điều kiện chuyển bước |
| --- | --- | --- |
| Trước thí điểm | Sửa màn hình trắng Mua hàng, Bán hàng, Hóa đơn và bộ chọn mặt hàng giới hạn 200 mã. Kiểm tra quyền theo kho và chuẩn bị bản sao lưu có thể phục hồi. | Mở đủ ba phân hệ. Chọn được mã nằm ngoài trang đầu. Kiểm tra phục hồi trên bản sao. |
| 8A | Sơ đồ nền trên web, liên kết mã vị trí, nhãn chữ và bản in treo kho. | Thủ kho đi theo sơ đồ in và xác nhận vị trí trên sơ đồ khớp biển ngoài kho. |
| 8B | Chuẩn hóa POG và danh sách việc xếp hàng, bổ sung hàng, xử lý sai vị trí. | Thủ kho đối chiếu được ô quy định, ô đang có hàng và sức chứa còn lại. |
| 8C | Đợt kiểm kê hai vòng, phiếu đếm có chữ ký, đối chiếu và giao việc tìm hàng. | Hội đồng in được bảng sau hai vòng, truy được từng số đếm và ghi nhận kết quả tìm hàng. |
| 8D | Giải trình, biên bản, kiểm tra kế toán, phê duyệt giám đốc và ghi sổ. | Chạy trọn đợt mẫu, đối chiếu chứng từ điều chỉnh với sổ kho và báo cáo Tồn theo vị trí. |

## 8A – Sơ đồ nền và mã vị trí

- Màn hình sơ đồ thể hiện mặt bằng nhìn từ trên xuống, có tên khu, khối dãy kệ, mũi tên lối đi, cửa, lối thoát và chú giải. Tải ảnh PNG hoặc JPEG mặt bằng rồi đặt vùng khu, kệ và ô sàn trên web. Bấm vào kệ để mở mặt đứng các tầng và ô từ danh mục. Bản in treo kho thể hiện phiên bản và chú giải. Hỗ trợ PDF trực tiếp được xem xét sau thí điểm.
- Các khối tham chiếu đến bản ghi kho, khu, kệ hoặc ô hiện có. Di chuyển một khối trong bản nháp cập nhật tọa độ hiển thị. Điều chuyển hàng giữa hai vị trí thực hiện qua chứng từ chuyển vị trí. Có thể dùng sơ đồ để dẫn đường khi ảnh nền chưa có tỷ lệ. Kiểm tra sức chứa dùng kích thước đã xác nhận trong danh mục.
- Dùng cùng mã trên biển chữ, sơ đồ, phiếu kiểm đếm và báo cáo. Mẫu `HH-A-K03-T02-O04` biểu thị kho HH, khu A, kệ 03, tầng 02, ô 04. Mẫu `HH-A-S05` biểu thị ô sàn 05. Đối chiếu mã hiện hữu với biển thực tế trước khi chọn cách hiển thị cho khu thí điểm. Mã có lịch sử giao dịch được giữ nguyên trong hồ sơ.
- Lưu, xem trước và xác nhận theo phiên bản. Nếu phiên bản nền đã thay đổi trong lúc xem trước, yêu cầu tải lại bản hiện hành. Dùng quyền theo kho khi xem hoặc sửa sơ đồ. Excel tiếp tục phục vụ cập nhật hàng loạt.

## 8B – POG và việc cần xử lý

- Hiển thị cạnh nhau vị trí được gán theo POG và tồn thực tế tại vị trí. Cấu hình theo mặt hàng và kho gồm ô ưu tiên, ô dự phòng khi có, đơn vị đóng gói, mức tối thiểu và tối đa theo kiện, điều kiện bảo quản.
- Danh sách cho thủ kho gồm hàng chưa có vị trí, hàng đang ở sai ô, ô dưới mức tối thiểu và việc bổ sung. Mỗi việc hiển thị ô đích, lượng cần và các nguồn đủ điều kiện. Nếu nguồn chưa đủ, hiển thị số thiếu để thủ kho quyết định.
- Khi kiểm kê phát hiện hàng nằm sai POG, màn nhập đếm cho phép ghi vào đúng ô tìm thấy trong phạm vi kiểm kê. Quy tắc sức chứa, điều kiện bảo quản và POG vẫn được kiểm tra trên các chứng từ cất hàng hoặc dịch chuyển thực tế theo nghiệp vụ hiện hành.

## 8C – Hai vòng kiểm kê và tìm hàng

1. Hội đồng mở đợt, chọn phạm vi và thời điểm chốt, phân công nhóm theo kho, khu, kệ hoặc ô. Lưu số sổ sách làm mốc chung của hai vòng. Kiểm soát nhập, xuất và chuyển vị trí theo phạm vi đã mở kiểm kê. Dùng khóa phạm vi hiện hành và quy định điều phối theo khu thí điểm.
2. Nhân viên đếm vòng 1 theo sơ đồ và mã dán. Hội đồng kiểm đếm lại và ghi kết quả xác minh riêng. Phiếu ghi họ tên, kho làm việc, phạm vi được giao, thời gian và chữ ký. Cho phép thêm hàng ngoài danh sách và lưu phiếu đã ký theo nhóm.
3. Nhân viên đếm vòng 2 trên cùng phạm vi, dùng phiếu và chữ ký riêng. Ưu tiên nhóm khác nếu bố trí được. Hội đồng xác minh vòng 2. Cả hai vòng ẩn tồn sổ sách khi nhân viên đếm. Vòng 2 cũng ẩn kết quả vòng 1.
4. Hội đồng in bảng sau hai vòng, giao từng dòng lệch hoặc đếm không nhất quán cho người tìm và kiểm lại. Lưu người phụ trách, khu vực đã tìm, kết quả, thời điểm và bằng chứng. Kết quả chốt phải có người xác nhận và lý do khi khác số đếm ban đầu.

Một dòng đối chiếu được xác định theo kho, vị trí, mã hàng và lô. Quy đổi về đơn vị cơ sở trước khi so sánh. Trạng thái **chưa đếm** được lưu riêng với **đã đếm bằng 0**. Mỗi vòng và lượt xác minh có dấu vết riêng. Chụp tồn, nhập phiếu đếm, xác nhận vòng và giao tìm hàng chỉ cập nhật hồ sơ kiểm kê.

### Bảng in và hồ sơ

- **Phiếu đếm mỗi vòng** có mã đợt, mã phiếu, phạm vi, đường đi theo thứ tự mã vị trí, họ tên và kho làm việc của người đếm, chữ ký, mã hàng, lô, đơn vị và số đếm. Có dòng ghi nhận hàng phát hiện ngoài danh sách.
- **Bảng đối chiếu sau hai vòng** gồm kho, khu, kệ, tầng, ô, mã và tên hàng, lô, hạn dùng, đơn vị, tồn sổ sách, số đếm từng vòng, số hội đồng kiểm lại từng vòng, số cuối khi đã xác nhận, chênh lệch có dấu, đơn giá đối chiếu, giá trị sổ và giá trị chênh, trạng thái giá, kết quả tìm, nguyên nhân, đề xuất và người phụ trách. Tách danh sách ngoại lệ để giao tìm hàng. Chỉ vai trò được phân quyền mới xem và in phần giá trị.
- **Biên bản xử lý** liên kết đợt và từng dòng lệch, giải trình, bằng chứng, phương án kế toán kiểm tra, kết quả giám đốc phê duyệt, thời điểm, chứng từ liên quan và chữ ký theo mẫu nghiệp vụ.

## 8D – Xử lý chênh lệch và ghi sổ

- Chênh lệch số lượng bằng số xác nhận cuối trừ tồn sổ tại thời điểm chốt. Giá trị chênh lệch dùng đơn giá đối chiếu có ghi rõ nguồn và trạng thái giá. Thiếu ghi âm, thừa ghi dương. Tồn thực đếm là số không âm. Dòng chưa xác nhận có trạng thái chờ xác minh.
- Khi tìm thấy hàng ở ô khác, ghép thiếu và thừa theo mã hàng, lô và đơn vị trên phạm vi đã xác minh. Nếu xác định được là sai vị trí, xử lý bằng chứng từ vị trí phù hợp và đối chiếu tổng tồn kho. Trường hợp thiếu, thừa thực hoặc chưa rõ nguyên nhân giữ giải trình riêng để xem xét. Số đếm ban đầu vẫn truy xuất được.
- Hội đồng lập hồ sơ và đề xuất. Kế toán kiểm tra số lượng, giá trị và phương án. Giám đốc phê duyệt theo quyền đã cấu hình. Khi duyệt đủ, dùng dịch vụ ghi sổ hiện hành để lập và ghi sổ chứng từ phù hợp. Lưu chứng từ, liên kết biên bản và nhật ký trong cùng giao dịch. Lặp yêu cầu xác nhận hoặc duyệt chỉ tạo một lần điều chỉnh. Áp dụng quy tắc kỳ khóa, tồn âm và quyền kho hiện hành.
- Phiếu kiểm kê GĐ7 đang xử lý tiếp tục theo luồng cũ. Chỉ đợt được mở theo quy trình mới mới áp dụng hai vòng. Dữ liệu lịch sử giữ nguyên khả năng tra cứu.

## Tiêu chí nghiệm thu thí điểm

- Mở sơ đồ khu trên máy tính và tablet, in thử và đi một lượt ngoài kho. Kho, khu, kệ, tầng và ô trên phiếu khớp biển thực tế. Quyền kho giới hạn đúng sơ đồ, phiếu và báo cáo cho từng tài khoản.
- Kiểm tra sửa sơ đồ từ hai phiên, yêu cầu xác nhận bản xem trước cũ bị chặn. Kiểm tra dịch chuyển khối trên sơ đồ không đổi mã vị trí và số liệu tồn.
- Chạy một đợt đủ hai vòng với mẫu có dòng khớp, đã đếm bằng 0, chưa đếm, hàng ngoài danh sách, sai vị trí cùng lô và thiếu thực. Xác nhận mỗi phiếu có người đếm, phạm vi và chữ ký. In PDF đối chiếu tiếng Việt, xuất Excel giữ đúng dấu và đơn vị. Kiểm tra vai trò đếm không thấy giá khi chưa được cấp quyền.
- Chụp số trước và sau hai vòng để xác nhận sổ kho chỉ phát sinh khi phương án hợp lệ được phê duyệt. Kiểm tra phê duyệt lại không sinh phiếu lần hai. Đối chiếu sổ kho, Tồn theo vị trí, báo cáo Nhập–Xuất–Tồn và chứng từ sau xử lý.
- Nâng cấp trên bản sao, kiểm thử hồi quy, chạy build và xác minh khôi phục trước khi đưa khu thí điểm vào vận hành.

## Thông tin chốt khi chọn khu thí điểm

- Kho, khu, tệp mặt bằng nhìn từ trên xuống, kích thước và danh sách mã đang dán. Đối chiếu bản in với vị trí thực tế trước khi dùng rộng.
- Danh sách nhóm kiểm đếm, người thuộc hội đồng, kế toán kiểm tra và giám đốc phê duyệt. Thống nhất mẫu phiếu ký, cách lưu bản đã ký và nguồn đơn giá đối chiếu.
