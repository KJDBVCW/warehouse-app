# SRS – Hệ thống quản lý tập trung và điều hành kho

Bản chốt ngày 24/11/2026. Nguồn gốc: các buổi làm rõ yêu cầu giữa chủ dự án và Claude.

## 1. Dự án và phạm vi

Ứng dụng web quản lý kho tập trung cho một doanh nghiệp sản xuất nhựa giả lập. Phân hệ Kho là trung tâm. **Không phải ERP hay phần mềm kế toán tổng thể.**

**Mục tiêu:** quản lý tập trung dữ liệu hàng hóa và kho; quản lý quy trình nhập, xuất, chuyển kho, kiểm kê; theo dõi số lượng và giá trị tồn theo lô và vị trí; báo cáo phục vụ điều hành kho.

**Trong phạm vi**
- Nghiệp vụ kho: nhập, xuất, chuyển kho 2 bước, kiểm kê, tính giá xuất kho, lệnh sản xuất (ở góc độ kho và tổng hợp chi phí NVL theo lệnh), lắp ráp/tháo dỡ.
- Danh mục: kho, khu, ô, vật tư hàng hóa, đơn vị tính và quy đổi, định mức nguyên vật liệu, lô, khách hàng, nhà cung cấp, mã QR.
- Mua hàng và bán hàng ở mức đơn mua/đơn bán, hợp đồng/báo giá liên kết và sinh chứng từ kho.
- Hóa đơn: chỉ ghi nhận thông tin, có VAT, đối chiếu với phiếu kho.
- Công cụ dụng cụ (CCDC) phục vụ quản lý dụng cụ, pallet, cân, xe đẩy và phân bổ tại kho/xưởng.
- Số dư đầu kỳ (tồn kho `DK`), Dashboard, báo cáo, phân quyền, nhật ký thao tác, duyệt theo cấu hình cấp duyệt.

**Ngoài phạm vi**
- Kế toán tổng hợp (tài khoản, bút toán, báo cáo tài chính).
- Quỹ tiền mặt, tiền gửi ngân hàng, khế ước đi vay, công nợ phải thu/phải trả.
- Tài sản cố định (khấu hao, đánh giá lại).
- Kê khai thuế điện tử (GTGT, TNCN, TNDN) và phát hành hóa đơn điện tử.
- Hoạch định sản xuất (MRP), tính giá thành sản phẩm đầy đủ.
- Chi nhánh (doanh nghiệp một pháp nhân).

**Công nghệ:** JavaScript, ReactJS, Vite / Node.js, Express.js / SQLite, better-sqlite3.

**Quy mô:** ~10 người dùng, 3–5 kho, ~500 mã hàng, 1–2 năm dữ liệu. Ưu tiên desktop, tablet xem được.

## 2. Tác nhân

9 tác nhân người dùng + 1 tác nhân tự động. **Không bổ sung vai trò nào khác.** Một người dùng có thể giữ nhiều vai trò.

| Tác nhân (mã vai trò) | Vai trò chính |
| --- | --- |
| Quản trị hệ thống (ADMIN) | Người dùng, phân quyền, cấu hình, sao lưu |
| Ban giám đốc / Quản lý điều hành (BOD) | Dashboard, báo cáo, duyệt chứng từ |
| Thủ kho (STOREKEEPER) | Lập và xác nhận phiếu, quản lý vị trí, kiểm kê; chỉ ở kho được phân công |
| Nhân viên kho (WH_STAFF) | Nhập liệu, soạn hàng, cất hàng, đếm kiểm kê |
| Kế toán kho (WH_ACCOUNTANT) | Kiểm tra đơn giá, tính giá xuất kho, đối chiếu hóa đơn, khóa sổ, số dư đầu kỳ |
| Nhân viên mua hàng (PURCHASER) | Đơn mua, theo dõi nhận hàng, hóa đơn mua |
| Nhân viên bán hàng (SALES) | Đơn bán, theo dõi giao hàng, hóa đơn bán |
| Bộ phận sản xuất (PRODUCTION) | Lệnh sản xuất, đề nghị lĩnh nguyên vật liệu, báo thành phẩm |
| Hội đồng kiểm kê (STOCKTAKE_BOARD) | Xác nhận kết quả kiểm kê |
| Hệ thống (tự động) | Sinh số chứng từ, tính tồn, cảnh báo, ghi nhật ký, tự ghi sổ sau duyệt cấp 2 |

## 3. Phân hệ

| # | Phân hệ | Chức năng chính |
| --- | --- | --- |
| 1 | Dashboard – Tổng quan | Tổng quan toàn doanh nghiệp: giá trị tồn, số mã hàng, chứng từ chờ duyệt, mã dưới tồn tối thiểu, lô sắp hết hạn, biểu đồ nhập-xuất-tồn |
| 2 | Hàng hóa và kho | Kho, khu, ô; vật tư, nhóm, đơn vị và quy đổi; định mức; khách hàng, nhà cung cấp; lô, vị trí, Putaway (POG), mã QR. **Danh mục chỉ quản lý ở đây.** |
| 3 | Mua hàng | Đơn mua, nhận hàng một phần/nhiều lần, trả hàng nhà cung cấp |
| 4 | Bán hàng | Đơn bán, cảnh báo tồn khả dụng, giao một phần/nhiều lần, hàng bán bị trả lại |
| 5 | Hóa đơn | Ghi nhận hóa đơn mua/bán (VAT), liên kết phiếu kho, đối chiếu |
| 6 | Kho (trung tâm) | Tab: Quy trình, Biểu đồ (chỉ cho kho, lọc theo kho), Nhập kho, Xuất kho, Chuyển kho, Lệnh sản xuất, Lắp ráp/tháo dỡ, Kiểm kê, Tính giá xuất kho. **Tiện ích và Tùy chọn: để trống.** |
| 7 | Số dư ban đầu | Tồn đầu kỳ theo kho, ô, mặt hàng, lô (SL + giá trị), nhập từ Excel, khóa khi đã có phát sinh |
| 8 | Tổng hợp | Tra cứu chứng từ, thẻ kho, khóa sổ / kết chuyển kỳ |
| 9 | Báo cáo | 01-VT, 02-VT, thẻ kho S12-DN, nhập-xuất-tồn, tồn theo vị trí, tuổi tồn, báo cáo CCDC, mua/bán, chi phí NVL theo lệnh SX; xuất Excel (.xlsx), PDF, in |
| 10 | Quản trị hệ thống | Người dùng, vai trò, phân quyền theo chức năng và theo kho, nhật ký, sao lưu/phục hồi |
| 11 | Công cụ dụng cụ | Theo dõi CCDC kho/xưởng (pallet, cân, xe đẩy...), điều chuyển, kiểm kê, phân bổ và ghi giảm |

**Nhập từ Excel:** danh mục vật tư, danh sách ô, số dư đầu kỳ (theo lô và ô), kết quả kiểm kê.

**Giao diện phân hệ Kho:** tab Quy trình là sơ đồ điều hướng 7 bước (giống MISA). Bấm icon mở form chứng từ tương ứng.

## 4. Lô, vị trí, Putaway, QR

Tồn kho theo dõi ở mức chi tiết nhất: **Kho + Ô + Mặt hàng + Lô**. Các mức tổng cộng từ mức này.

**Lô:** mã lô, mặt hàng, ngày SX, hạn dùng, nhà cung cấp hoặc lệnh sản xuất tạo ra lô. Trạng thái Khả dụng / Chờ kiểm tra / Hết hạn / Khóa (chuyển bằng tay). Mặt hàng quản lý lô thì mọi dòng nhập/xuất bắt buộc có lô. Xuất gợi ý **FEFO**; lô không có hạn dùng thì theo ngày nhập. **Lô hết hạn bị chặn xuất bán**, được xuất hủy hoặc sang kho phế liệu. Lô thành phẩm sinh tự động khi nhập từ lệnh sản xuất. Truy xuất: lô TP → lệnh SX → lô NVL đã xuất cho lệnh. **Giá không tính theo lô.**

**Vị trí Kho → Khu → Ô:** khu có loại (Nhận hàng / Lưu trữ / Chờ kiểm tra / Xuất hàng / Phế liệu). Ô có mã, loại, sức chứa (pallet hoặc kg), trạng thái, cờ trộn mặt hàng, cờ trộn lô. Vượt sức chứa: cảnh báo, không chặn. Chuyển vị trí trong cùng kho: phiếu chuyển nội bộ, không ảnh hưởng giá trị.

**Putaway (POG) – 1 bước:** chọn ô ngay trên phiếu nhập, hệ thống gợi ý, người dùng sửa được. Ưu tiên: (1) ô cố định theo POG; (2) ô đang chứa cùng mặt hàng cùng lô còn sức chứa; (3) ô trống thuộc khu gán cho nhóm hàng; (4) ô trống bất kỳ trong khu lưu trữ.

**QR:** nội dung chỉ là mã định danh ngắn (đã cài đặt: `LOC:<mã kho>/<mã ô>`, `ITM:<mã hàng>`, `LOT:<mã hàng>/<số lô>`, `DOC:<số chứng từ>`). In nhãn hàng loạt ra PDF. Máy quét USB là chính, camera tablet là phụ.

## 5. Quy trình nghiệp vụ

Sơ đồ Quy trình 7 bước: (1) Lệnh sản xuất, (2) Lắp ráp/tháo dỡ, (3) Xuất kho, (4) Nhập kho, (5) Chuyển kho, (6) Tính giá xuất kho, (7) Kiểm kê. Mọi chứng từ duyệt 2 cấp trước khi ghi sổ.

**5.1 Mua → Nhập:** đơn mua được duyệt → hàng về, lập phiếu nhập từ đơn mua (sửa số thực nhận, nhập lô, chọn ô theo gợi ý Putaway) → duyệt 2 cấp, tự ghi sổ, tồn tăng → ghi nhận hóa đơn mua, liên kết → đơn mua cập nhật "đã nhận đủ / nhận một phần".

**5.2 Bán → Xuất:** đơn bán (cảnh báo nếu tồn khả dụng không đủ) → duyệt → lập phiếu xuất từ đơn bán, chọn ô và lô theo FEFO, quét QR xác nhận → duyệt 2 cấp, tự ghi sổ, tồn giảm; đơn giá chốt sau khi tính giá → hóa đơn bán.

**5.3 Chuyển kho 2 bước:** lập phiếu (kho đi, kho đến, mặt hàng, lô, ô, SL) → duyệt 2 cấp, tự ghi sổ bước xuất đi, kho đi giảm, hàng ở trạng thái Đang vận chuyển (không thuộc kho nào) → thủ kho kho đến xác nhận nhận (quét QR phiếu), chọn ô, ghi số thực nhận, kho đến tăng → thiếu/thừa thì tạo biên bản chênh lệch chờ xử lý (xuất hao hụt hoặc trả về kho đi).

**5.4 Lệnh sản xuất:** lập lệnh (TP, SL; hệ thống tính NVL theo định mức) → duyệt 2 cấp → xuất NVL từ lệnh (nhiều lần, ghi lô; phế liệu nghiền lại xuất từ kho phế liệu làm NVL) → nhập thành phẩm (sinh lô tự động, **giá kế hoạch**) và nhập phế liệu vào kho phế liệu → NVL thừa nhập trả → đóng lệnh, báo cáo định mức so với thực tế.

**5.5 Lắp ráp/tháo dỡ:** lắp ráp (đóng bộ/combo): một chứng từ sinh đồng thời xuất thành phần + nhập thành phẩm bộ, giá trị bộ = tổng giá trị thành phần. Tháo dỡ (tách bộ khi bán lẻ): ngược lại.

**5.6 Kiểm kê:** lập phiếu (kho, phạm vi toàn kho/nhóm/khu/ô, thời điểm chốt; chụp tồn sổ sách theo ô và lô) → đếm, quét QR, nhập số thực tế (hoặc Excel) → tính chênh lệch SL và giá trị, ghi nguyên nhân, hướng xử lý → duyệt 2 cấp → sinh phiếu nhập (thừa) và xuất (thiếu).

**5.7 Cuối tháng:** ghi sổ toàn bộ chứng từ, kể cả điều chỉnh kiểm kê → tính giá xuất kho → kiểm tra nhập-xuất-tồn → khóa sổ.

## 6. Tính giá xuất kho

Giai đoạn 1 chỉ làm **bình quân gia quyền cuối kỳ**, có lựa chọn theo kho / không theo kho. Bình quân tức thời và FIFO để sau. Tham khảo màn hình MISA: https://helpact.misa.vn/kb/html_17060000/

- Màn hình: lần tính giá cuối; phạm vi tất cả / chọn vật tư; thời gian (chọn nhanh tháng hoặc từ ngày – đến ngày); kỳ tính giá = tháng (khoảng nhiều tháng chạy lần lượt, tháng trước làm tồn đầu tháng sau); theo kho / không theo kho (mặc định theo thiết lập mặt hàng); lựa chọn chi nhánh: **ẩn**.
- Công thức: `Đơn giá = (GT tồn đầu + GT nhập trong kỳ) / (SL tồn đầu + SL nhập trong kỳ)`.
- Theo kho: phiếu chuyển kho đến là nhập của kho đến, giá = giá xuất kho đi. Không theo kho: chuyển kho nội bộ loại khỏi cả nhập và xuất. Hàng bán trả lại lấy theo giá xuất, không tham gia bình quân.
- Chỉ chứng từ có ngày đến hết "Đến ngày" làm cơ sở; chỉ chứng từ trong khoảng ngày được cập nhật đơn giá.
- Chứng từ được cập nhật đơn giá: phiếu xuất (bán, sản xuất, khác, thiếu kiểm kê), cả hai bước chuyển kho, xuất thành phần lắp ráp (giá bộ = tổng thành phần), nhập hàng bán trả lại. Dòng có cờ "không cập nhật giá xuất" giữ đơn giá nhập tay.
- Giá nhập thành phẩm / phế liệu từ sản xuất: **không tính giá thành**; lấy **giá kế hoạch** trên mặt hàng, sửa tay được; phế liệu giá kế hoạch hoặc 0.
- Vận hành: tự sao lưu file SQLite trước khi chạy; khóa ghi sổ trong lúc chạy; chứng từ sửa sau lần tính giá thì kỳ chuyển "cần tính lại"; chuyển kho vòng (A→B, B→A cùng tháng) tính theo thứ tự phụ thuộc, gặp vòng thì lặp đến khi hội tụ; phiếu điều chỉnh kiểm kê phải ghi sổ trước khi tính giá; chỉ khóa sổ được kỳ đã tính giá và không ở trạng thái "cần tính lại".

## 7. Cấu hình cấp duyệt

Mỗi loại chứng từ được chọn một trong ba chế độ: chỉ cấp 1, chỉ cấp 2, hoặc cấp 1 và cấp 2. Vai trò của từng cấp được cấu hình độc lập; có thể để trống vai trò cấp 1 hoặc cấp 2 với trạng thái **“Để trống – chưa chốt cấp duyệt”**. Không thể gửi duyệt nếu thiếu vai trò ở cấp đang áp dụng. Không có ngưỡng giá trị. Cấp duyệt cuối hoàn tất phê duyệt và tự ghi sổ khi chứng từ có ghi sổ.

Vòng đời tùy chế độ: `Nháp → Chờ duyệt cấp 1 → Đã ghi sổ`, `Nháp → Chờ duyệt cấp 2 → Đã ghi sổ`, hoặc `Nháp → Chờ duyệt cấp 1 → Chờ duyệt cấp 2 → Đã ghi sổ`. Từ chối ở cấp nào cũng về Nháp (bắt buộc lý do); `Nháp → Hủy`; `Đã ghi sổ → Bỏ ghi sổ → Nháp` (phải gửi duyệt lại theo cấu hình lúc gửi mới). Tồn kho chỉ thay đổi ở trạng thái Đã ghi sổ.

| Chứng từ | Người lập | Duyệt cấp 1 | Duyệt cấp 2 |
| --- | --- | --- | --- |
| Phiếu nhập kho | Nhân viên kho | Thủ kho | Kế toán kho |
| Phiếu xuất kho | Nhân viên kho | Thủ kho | Kế toán kho |
| Chuyển kho (bước xuất đi) | Nhân viên kho đi | Thủ kho kho đi | Kế toán kho |
| Chuyển kho (bước nhận) | Thủ kho kho đến xác nhận | Không duyệt | Không duyệt |
| Lắp ráp / tháo dỡ | Nhân viên kho | Thủ kho | Kế toán kho |
| Lệnh sản xuất | Bộ phận sản xuất | *(để trống)* | *(để trống)* |
| Kiểm kê (xử lý chênh lệch) | Thủ kho | Hội đồng kiểm kê | Ban giám đốc |
| Đơn mua hàng | Nhân viên mua hàng | *(để trống)* | *(để trống)* |
| Đơn bán hàng | Nhân viên bán hàng | *(để trống)* | *(để trống)* |
| Số dư đầu kỳ | Kế toán kho | *(để trống)* | *(để trống)* |
| Tính giá, khóa sổ | Kế toán kho | Không duyệt | Không duyệt |

Người duyệt theo vai trò, cấu hình được tại Quản trị → Cấu hình duyệt (`approval_configs` lưu vai trò từng cấp; `approval_modes` lưu chế độ). Vai trò để trống được lưu là `NULL`; nếu đó là cấp đang áp dụng, hệ thống chặn gửi duyệt bằng lỗi `APPROVAL_NOT_CONFIGURED`.

| Mã | Quy tắc duyệt |
| --- | --- |
| BR-D1 | Người lập **và bất kỳ ai từng sửa phiếu** không duyệt chứng từ đó ở cả hai cấp (`BR-D1_SELF_APPROVAL`). Một người không duyệt cả hai cấp của cùng chứng từ (`BR-D1_SAME_APPROVER`) |
| BR-D2 | Từ chối duyệt, hủy chứng từ và bỏ ghi sổ đều bắt buộc ghi lý do (`BR-D2_REASON_REQUIRED`), lưu ở lịch sử duyệt và nhật ký |
| BR-D3 | Sửa chứng từ đang chờ duyệt thì về Nháp, mất các lượt duyệt đã có |
| BR-D4 | Khi tự ghi sổ ở cấp 2, kiểm tra lại tồn (lũy kế từ ngày hạch toán trở về sau) và lô. Không đủ thì chặn và báo dòng thiếu |
| BR-D5 | Người duyệt chỉ duyệt chứng từ thuộc kho được phân quyền |
| BR-D6 | Lưu lịch sử duyệt: ai, lúc nào, cấp mấy, kết quả, ý kiến. Tài khoản có vai trò `ADMIN` không được duyệt bất kỳ cấp nào, kể cả khi được gán thêm vai trò duyệt (`BR-D6_ADMIN_CANNOT_APPROVE`) |
| BR-D7 | Không duyệt hay ghi sổ chứng từ có ngày hạch toán trong kỳ đã khóa (`BR08_PERIOD_LOCKED`). Chỉ người lập mới được sửa, gửi duyệt hoặc hủy phiếu nháp (`BR-D7_NOT_CREATOR`) |
| BR-D8 | Phiếu kho tách **Ngày chứng từ (`doc_date`)** và **Ngày hạch toán (`posting_date`)** (mặc định bằng ngày chứng từ); ràng buộc `posting_date >= doc_date` (`BR-D8_POSTING_BEFORE_DOC_DATE`). Sổ kho, thẻ kho, khóa kỳ, giá tạm, kiểm tra tồn lũy kế và HSD lô tính theo ngày hạch toán; số chứng từ tự sinh theo năm của ngày chứng từ và không cho sửa tay |

## 8. Quy tắc nghiệp vụ

| Mã | Quy tắc |
| --- | --- |
| BR01 | Tồn kho chỉ thay đổi khi chứng từ ở trạng thái Đã ghi sổ; ghi sổ và cập nhật tồn trong cùng transaction |
| BR02 | Tồn tính theo đơn vị tính chính; SL theo đơn vị phụ quy đổi tự động |
| BR03 | Không cho xuất âm kho (`BR03_NEGATIVE_STOCK`): chặn cứng cả khi lưu, gửi duyệt, ghi sổ phiếu xuất và khi bỏ ghi sổ phiếu nhập/đầu kỳ nếu tồn lũy kế bị âm tại bất kỳ ngày nào từ ngày chứng từ trở về sau (trong cùng ngày: nhập trước, xuất sau) |
| BR04 | Tồn theo ô và theo lô cộng lại phải bằng tồn của kho |
| BR05 | **Định nghĩa 5 trạng thái tồn thống nhất:** (1) *Tồn thực tế* (`stock_balances`), (2) *Tồn cách ly/chờ QC/khóa/hết hạn* (`quarantine`/`locked`/`expired`), (3) *Tồn đã giữ* (giữ chủ động có thời hạn tại màn **Giữ hàng – `STOCK_RESERVATION`** cho `DBH`/`LSX` đã duyệt), (4) *Tồn khả dụng* = Tồn thực tế − Tồn cách ly/khóa/hết hạn − Tồn đã giữ, (5) *Hàng đang vận chuyển* (`in_transit_ledger`, tách khỏi tồn kho hai đầu). Đơn bán (`DBH`) không tự động giữ hàng khi lập đơn (chỉ cảnh báo nếu vượt tồn khả dụng); phiếu xuất kho chặn cứng vượt tồn thực tế (BR03) và chặn xuất vào phần tồn đã giữ cho nhu cầu khác (`STOCK_RESERVED`) |
| BR06 | Số chứng từ tự sinh, duy nhất, có tiền tố theo loại (NK, XK, CK, LSX, LR, KK, DK, DMH, DBH) |
| BR07 | Không sửa hoặc xóa chứng từ đã ghi sổ. Phải bỏ ghi trước, có ghi nhật ký và lưu bản cũ dòng sổ kho sang bảng lưu trữ (`stock_ledger_archives`). Đính kèm trên phiếu đã ghi sổ chỉ được thêm, không được xóa (`BR07_POSTED_ATTACHMENT_IMMUTABLE`). Mọi thao tác sửa/gửi duyệt/duyệt/từ chối/hủy/bỏ ghi sổ đều bắt buộc gửi kèm `version` |
| BR08 | Không lập, sửa, duyệt hay ghi sổ chứng từ có ngày hạch toán trong kỳ đã khóa (`BR08_PERIOD_LOCKED`) |
| BR09 | Phiếu sinh từ chứng từ nguồn không vượt SL còn lại của chứng từ nguồn. Khi phiếu kho không có chứng từ gốc thì bắt buộc nhập **Diễn giải** (`note`); ở GĐ3 API không nhận `sourceType`/`sourceId`. Phiếu nhập/xuất có thể liên kết **"Điều chỉnh cho chứng từ"** tới một phiếu đã ghi sổ cùng kho để sửa sai khi không thể bỏ ghi sổ |
| BR10 | Chuyển kho: kho đi khác kho đến (trừ chuyển vị trí trong cùng kho) |
| BR11 | Mã danh mục duy nhất. Danh mục đã phát sinh chỉ được ngừng theo dõi, không xóa |
| BR12 | Không đổi đơn vị tính chính của mặt hàng đã có phát sinh |
| BR13 | Mỗi thành phẩm có tối đa một định mức đang hiệu lực (theo loại) |
| BR14 | Phương pháp tính giá áp dụng nhất quán trong năm tài chính |
| BR15 | Giá chuyển kho và giá xuất lắp ráp bằng giá vốn |
| BR16 | Lệnh sản xuất đã đóng thì không lập thêm phiếu cho lệnh đó |
| BR17 | Người dùng chỉ thao tác trên các kho được phân quyền (ADMIN mọi kho), kể cả tải tệp đính kèm và tệp Excel gốc |
| BR18 | Ghi nhật ký **trong cùng transaction** (đủ đầu phiếu và dòng trước/sau): đăng nhập, tạo, sửa, xóa, duyệt, từ chối, ghi sổ (tăng lần ghi sổ + lưu ảnh chụp), bỏ ghi (lưu bản cũ sổ kho), tính giá, khóa sổ, phân quyền, đính kèm, nhập Excel (lưu tệp gốc). Không có API/màn hình sửa hay xóa nhật ký, lịch sử duyệt, bảng lưu trữ sổ kho |
| BR-C1 | Phiếu nhập lý do `purchase`, `sales_return`, `material_return`, `other` và Số dư đầu kỳ (`DK`) bắt buộc đơn giá > 0 ở mọi dòng (`BR-C1_UNIT_COST_REQUIRED`) |
| BR-C2 | Phiếu nhập lý do `production_finished`, `production_scrap` để trống đơn giá thì lấy giá kế hoạch; mặt hàng chưa có giá kế hoạch thì chặn (`BR-C2_PLANNED_COST_MISSING`), không ghi giá 0 |
| BR-F1 | Tệp đính kèm phải kiểm tra chữ ký đầu tệp theo loại (`%PDF`, `89 50 4E 47`, `FF D8 FF`, `50 4B 03 04`), sai bị chặn (`BR-F1_FILE_CONTENT_MISMATCH`). Phiếu nháp/chờ duyệt chỉ người lập thêm/gỡ tệp (`BR-D7_NOT_CREATOR`); gỡ tệp bắt buộc lý do (`BR-D2_REASON_REQUIRED`), chỉ đánh dấu đã gỡ và giữ tệp trên đĩa để truy vết trong Lịch sử chứng từ. Phiếu đã ghi sổ chỉ người có quyền kho + quyền `update`/`approve` được thêm tệp, không được gỡ (`BR07_POSTED_ATTACHMENT_IMMUTABLE`) |
| BR-L1 | Mặt hàng quản lý theo lô thì mọi dòng nhập và xuất bắt buộc có lô. Lô mới chỉ tạo khi ghi sổ (không tạo lúc nháp); nếu đã có lô cùng số nhưng khác NSX/HSD thì chặn (`BR-L1_LOT_MISMATCH`) |
| BR-L2 | Mọi phiếu xuất dùng lô hết hạn (`BR-L2_LOT_EXPIRED`), đang cách ly (`quarantine`) hoặc bị khóa (`locked`, mã `BR-L2_LOT_NOT_AVAILABLE`) đều bị chặn, chỉ trừ lý do `supplier_return` và `disposal` |
| BR-OB1 | Khi kho đã có bất kỳ phiếu NK/XK nào đã ghi sổ thì khóa toàn bộ thao tác Số dư đầu kỳ (lập mới, sửa, gửi duyệt, bỏ ghi sổ, nhập Excel) trên kho đó (`BR-OB1_WAREHOUSE_HAS_TRANSACTIONS`); điều chỉnh sau đó dùng phiếu NK/XK lý do `other` |
| BR-V1 | Mọi dòng nhập, xuất, chuyển đều phải gắn ô |
| BR-V2 | Vượt sức chứa ô (theo kg/pallet khi mặt hàng có quy đổi tương ứng) thì cảnh báo, không chặn |
| BR-V3 | Ô đang có tồn thì không khóa, không ngừng theo dõi được |

## 9. Nhật ký quyết định đã chốt

| Vấn đề | Quyết định |
| --- | --- |
| Kế toán kho cơ bản | Để sau |
| Phương pháp tính giá | Bình quân cuối kỳ, theo kho / không theo kho |
| Chi nhánh | Ẩn |
| Giá thành phẩm từ sản xuất | Không tính giá thành; dùng giá kế hoạch, sửa tay được |
| Vị trí | Kho → Khu → Ô; sức chứa theo pallet hoặc kg |
| Putaway | POG là bản đồ vị trí cố định; làm 1 bước |
| Lô / hạn dùng | Có; lô hết hạn bị chặn xuất bán |
| Xuất âm | Không cho phép |
| Chuyển kho | 2 bước; nhận thiếu/thừa tạo biên bản chênh lệch |
| Kỳ | Tháng; năm tài chính = năm dương lịch |
| Giữ hàng | Đơn bán không tự động giữ hàng; hỗ trợ giữ hàng chủ động có thời hạn theo kho/ô/lô tại màn Giữ hàng (`STOCK_RESERVATION`) |
| Phế liệu | Kho phế liệu riêng; phế liệu nghiền lại được xuất làm NVL |
| Lắp ráp/tháo dỡ | Đóng bộ / combo, tách bộ khi bán lẻ |
| Hóa đơn | Chỉ ghi nhận thông tin, có VAT |
| Công nợ | Không quản lý |
| Mẫu biểu | 01-VT, 02-VT, S12-DN, nhập-xuất-tồn |
| Xuất báo cáo | Excel (.xlsx), PDF, in |
| Duyệt | 2 cấp, không ngưỡng; duyệt xong cấp 2 tự ghi sổ |
| Tác nhân | 9 vai trò; không bổ sung |
| Tiện ích, Tùy chọn | Để trống |
| **Nguyên tắc chung** | **Điều gì chưa nói thì không tự động thêm. Để trống, bổ sung khi có yêu cầu.** |

## 10. Mục để trống – bổ sung khi có yêu cầu

- Tiện ích và Tùy chọn (phân hệ Kho).
- Kế toán kho cơ bản.
- Bình quân tức thời và FIFO.
- Người duyệt cấp 1, 2 của Lệnh sản xuất, Đơn mua, Đơn bán, Số dư đầu kỳ.
- Báo cáo ngoài 01-VT, 02-VT, S12-DN, nhập-xuất-tồn.
- Quy tắc đặt mã vật tư và mã lô khi nhập mua.
- Số ngày cảnh báo lô sắp hết hạn.
- Dung sai khi xuất NVL vượt định mức.
- Khổ tem nhãn QR (tạm dùng A4 3 × 8).
- Chính sách mật khẩu và phiên đăng nhập.
