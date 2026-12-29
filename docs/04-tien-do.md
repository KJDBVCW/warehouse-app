# Nhật ký tiến độ

## GĐ37 – Thống nhất trạng thái tồn kho, đồng bộ tài liệu rà soát, kiểm thử biến thể giao nhận & sản xuất nhựa, QC/COA, OSHA và bộ KPI (29/12/2026, Gemini, nhánh `gd36-tinh-gon-phan-he-kho`)

### Đã làm
- **Thống nhất 5 trạng thái tồn kho & đồng bộ BR05:** Cập nhật `docs/01-srs.md` (BR05 và mục 9), `server/src/modules/inventory/suggestions.js` (`GET /api/stock/available` trả thêm `summary: { physicalQty, unavailableQty, reservedQty, availableQty, inTransitQty }` và `reservedQty`/`availableQty` từng dòng), `server/src/modules/sales/service.js` và `client/src/modules/sales/SalesOrderModal.jsx` để tách rõ đơn bán hàng không tự giữ hàng và giữ hàng chủ động có hạn tại `Kho → Giữ hàng`.
- **Cập nhật tài liệu đánh giá & checklist rà soát (GĐ32–GĐ37):** Cập nhật `docs/review/danh-gia-ca-mau-nghiep-vu-kho.md` và `docs/review/checklist-ra-soat-nghiep-vu-kho.md` khớp với quy trình giao thiếu NCC đã chốt (chỉ còn 2 phương án: chờ giao bù hoặc lái xe mua trực tiếp + trình hóa đơn duyệt, bỏ nhắc đề nghị đóng thiếu/dung sai tự đóng PO), bổ sung định nghĩa 5 trạng thái tồn kho và chốt bộ **5 KPI điều hành kho thống nhất** (độ chính xác tồn theo ô/lô, tỷ lệ sai soạn, thời gian nhận–cất, tỷ lệ QC lỗi, OTIF) kèm nguồn dữ liệu và nguyên tắc chỉ công bố khi có dữ liệu tương ứng.
- **Hiển thị tiêu chí QC & liên kết bằng chứng/COA:** Cập nhật `client/src/modules/catalog/IncomingQualityTab.jsx` bổ sung cột **Tiêu chí áp dụng** và **Bằng chứng / COA** (tự nhận diện URL để mở trực tiếp); giữ nguyên nguyên tắc không tự đặt quy tắc lấy mẫu khi chưa có chuẩn chất lượng doanh nghiệp.
- **Cảnh báo cấu hình ngưỡng an toàn OSHA:** Cập nhật `client/src/modules/warehouse/WarehouseControlTab.jsx` giữ trống ngưỡng tải trọng tầng kệ, chiều cao xếp tối đa và lối xe nâng, kèm cảnh báo cấu hình rõ ràng theo khuyến nghị OSHA cho đến khi có hồ sơ kệ và khảo sát thực tế.
- **Kiểm thử tự động lặp lại cho biến thể giao nhận, điều chỉnh và sản xuất nhựa (`server/tests/gd37_variants_and_plastic_traceability.test.js`, 3 ca):**
  1. Kiểm chứng 5 trạng thái tồn kho thống nhất (lô đạt, lô chờ QC, giữ hàng chủ động, chuyển kho 2 bước đang vận chuyển) và nhận hàng nhiều đợt theo 1 đơn mua (`DMH`).
  2. Kiểm chứng hàng hỏng khóa lô (`damage-reports`), xe giao trễ (`issue`), khách nhận thiếu (22/30 kg) xử lý 2 hướng nhập trả (`sales_return`) & xuất bù (`reship_issue`), chặn vượt lượng thiếu (`422`) và chứng từ điều chỉnh liên kết chứng từ gốc (`adjustedDocumentId`).
  3. Kiểm chứng biến thể sản xuất nhựa trong phạm vi kho: trộn 2 lô NVL gốc + dùng lại nhựa nghiền tái chế (kho `recycling`) + cấp thêm/thay thế vật tư có lý do vượt định mức (`overBomReason`) + nhập thành phẩm nhiều đợt dở dang (lệnh giữ trạng thái `approved`) + truy xuất thu hồi 2 chiều từ cả 3 lô nguồn ra lô thành phẩm (`/api/lot-recall-impact`) + đóng lệnh và kiểm tra tổng hợp chênh lệch (`variance.summary`).

- **Diễn tập phục hồi bản triển khai xác minh toàn vẹn đầy đủ:**
  - Nâng cấp `server/src/core/completeBackup.js` (`rehearseCompleteBackup`) xác minh thêm chuỗi hash sổ kho (`verifyStockLedgerHashChain`) và đối chiếu khớp các checkpoint độc lập ngoài SQLite (`verifyAgainstCheckpoint`) bên cạnh `integrity_check`, khóa ngoại, checksum SHA-256 tệp đính kèm và đối chiếu `stock_balances` ↔ `stock_ledger`.
  - Bổ sung công cụ chạy diễn tập phục hồi độc lập `server/scripts/rehearse-restore.js` (không ảnh hưởng CSDL đang chạy) và đã diễn tập thành công trên gói `warehouse-full-20261202T190617-1188b64b` (khớp 6/6 tệp đính kèm, 12 dòng số dư, 24 dòng sổ kho, `hashChain.valid = true`, khớp checkpoint `CP-shift_end-20261229112553-438e51`).
  - Lập bộ hồ sơ bàn giao chốt thí điểm 5 phần tại `docs/yeu-cau/ho-so-chot-thi-diem-va-ban-giao.md` (chốt dữ liệu thật & phân quyền, kịch bản thu minh chứng UAT đầu–cuối, kết quả diễn tập phục hồi, bảng chốt 6 câu hỏi còn mở không tự đặt mặc định mới, ma trận RACI xử lý 6 nhóm ngoại lệ).

### Kiểm thử tự động
- `server/tests/gd37_variants_and_plastic_traceability.test.js` (4/4 ca đạt, gồm ca diễn tập phục hồi gói sao lưu đầy đủ có xác minh tệp đính kèm, số dư, sổ kho, hash chain và checkpoint độc lập).

## GĐ36 – Tinh gọn phân hệ theo đúng phạm vi Kho và Kế toán kho (29/12/2026, Gemini, nhánh `gd36-tinh-gon-phan-he-kho`)

### Đã làm
- Chốt lại phạm vi giao diện, route API và ma trận quyền theo hướng tập trung vào **Quản lý tập trung, Điều hành kho và phần giao thoa trực tiếp của Kế toán kho**:
  - **Giữ lại:** 10 phân hệ kho cốt lõi (`Tổng quan`, `Dữ liệu kho và đối tác`, `Số dư ban đầu` chỉ tồn kho `DK`, `Mua hàng` kèm hợp đồng/báo giá, `Bán hàng`, `Hóa đơn`, `Kho`, `Tổng hợp`, `Báo cáo` kèm báo cáo CCDC & Chi phí NVL theo lệnh SX, `Quản trị hệ thống`) và phân hệ **Công cụ dụng cụ** (`/tools`).
  - **Gỡ khỏi menu, route client, route server và ma trận quyền:** `Tiền mặt` (`/cash`), `Tiền gửi ngân hàng & Khế ước vay` (`/bank`), `Tài sản cố định` (`/assets`), `Thuế / Khai thuế XML` (`/tax`), `Giá thành` nhập tay (`/production-cost`), `Danh mục kế toán mở rộng` (`/directory`), tab `Báo cáo tài chính` trong Báo cáo và màn `Số dư kế toán/ngân hàng` trong Số dư ban đầu.
  - Giữ nguyên các file migration đã áp dụng để không ảnh hưởng lịch sử nâng cấp của cơ sở dữ liệu SQLite hiện có.
- Đồng bộ lại mục 1 và mục 3 của `docs/01-srs.md` cho khớp với phạm vi đã chốt.
- Bổ sung **Sổ sự kiện sổ kho bất biến (`stock_ledger_events`) & Hash Chain** (`053_stock_ledger_hash_chain.sql`, `054_immutable_ledger_events_and_checkpoints.sql`, `server/src/core/ledgerHashChain.js`): không xóa/sửa đè dòng đã ghi sổ và không niêm phong lại mất dấu vết; bỏ ghi sổ tạo dòng đảo (`UNPOST_REVERSAL`), tính giá lại tạo sự kiện điều chỉnh giá (`COST_ADJUST`), ghi đầy đủ người thao tác, thời điểm, lý do, trước/sau và hash chain cũ/mới vào `stock_ledger_events` và `audit_logs`.
- Bổ sung **Checkpoint độc lập ngoài SQLite** (`server/src/core/ledgerCheckpoints.js`): xuất mốc hash + Merkle Root cuối ca/ngày (`POST /api/audit-logs/ledger-checkpoints`) và tự động khi khóa kỳ (`lockPeriod`), lưu tệp JSON chỉ đọc ngoài SQLite; thêm màn hình đối chiếu checkpoint (từ danh sách hoặc tải lên tệp JSON) tại `Quản trị hệ thống → Nhật ký thao tác`.
- Nâng cấp kiểm thử lặp lại trên dữ liệu mẫu `server/tests/gd36_e2e_hash_chain.test.js` (3/3 ca đạt): luồng đầu cuối, bỏ ghi sổ & tính giá hợp lệ, checkpoint cuối ca & khóa kỳ, và 7 ca thử giả mạo/sửa sau checkpoint có ghi dấu thao tác thật trong `audit_logs`.
- Cập nhật hồ sơ đánh giá điều kiện phát hiện và giới hạn cơ chế tại `docs/review/kiem-thu-luong-kho-va-hash-chain.md`.

## Rà soát và hiệu chỉnh dữ liệu văn bản ca 03/12/2026 (Codex)

- Rà toàn bộ cột văn bản trong Local và đối chiếu nhật ký theo ngày Việt Nam. Phát hiện dấu `?` thay chữ trong một ca gồm DMH2026-00005, NK2026-00009, hồ sơ giao bù, hai ý kiến duyệt và tên tài khoản thử; các phiếu 01/12 và 30/11 không có mẫu lỗi này.
- Nguyên nhân: chuỗi gửi qua API trong ca tạo dữ liệu đã chứa dấu `?`; test tự động trong `gd5.test.js` dùng chuỗi UTF-8 trong tệp và không gặp lỗi.
- Hiệu chỉnh 6 trường dữ liệu hiện hành và tạo 14 bản hiệu chỉnh hiển thị cho lịch sử duyệt, nhật ký thao tác và ảnh chụp ghi sổ. Mỗi sửa đổi có nhật ký trước/sau; bản gốc trong nhật ký bất biến được giữ nguyên. Không đổi số lượng, giá, trạng thái hay bút toán.
- Tạo bản sao lưu đầy đủ trước khi hiệu chỉnh. Đã kiểm tra API đọc đơn, phiếu nhập, lịch sử duyệt, lịch sử ghi sổ và hồ sơ giao bù; nội dung hiện hiển thị tiếng Việt đúng.
- Chưa chạy bộ test hoặc build.

## Chặn văn bản có dấu hiệu mất ký tự trước khi lưu (03/12/2026, Codex)

- Thêm kiểm tra tập trung cho các trường văn bản nghiệp vụ trong request ghi API. Chặn dấu `?` nằm giữa chữ hoặc nhiều dấu `?` liên tiếp, trả lỗi chỉ rõ trường để người dùng nhập lại.
- Không tự thay thế hoặc đoán dấu tiếng Việt vì ký tự gốc đã mất thì không thể khôi phục chắc chắn.
- Dữ liệu cũ trong ca DMH2026-00005/NK2026-00009 vẫn giữ nguyên để bảo toàn chứng từ đã ghi sổ và nhật ký; lịch sử cho thấy ký tự `?` đã nằm sẵn trong nội dung lúc tạo. Phần văn bản cũ cần được hiệu chỉnh có lưu vết riêng, không thể xử lý như lỗi font giao diện.
- Chưa chạy test/build.

## Chuyển trạng thái chưa chốt vào vai trò từng cấp duyệt (03/12/2026, Codex)

- Điều chỉnh theo xác nhận: “Để trống – chưa chốt cấp duyệt” là lựa chọn trong vai trò cấp 1/cấp 2; cột Cấp áp dụng chỉ còn số cấp (1, 2 hoặc cả hai).
- Cho phép lưu vai trò `NULL` ở từng cấp; gửi duyệt vẫn bị chặn nếu cấp đang áp dụng chưa có vai trò.
- Migration 038 đổi các chế độ `unconfigured` hiện có thành hai cấp với vai trò rỗng, giữ nguyên trạng thái chưa chốt ở từng cấp.
- Chưa chạy test/build.

## Chỉnh thẻ phương án giao thiếu và hiển thị lý do (03/12/2026, Codex)

- Khóa chọn phương án khi đơn mua chưa duyệt hoặc chưa nhận một phần; điều kiện được kiểm tra cả lúc mở biểu mẫu.
- Bỏ nút “Chọn phương án”; bấm toàn thẻ để mở biểu mẫu, hover/focus dùng nền xanh lá nhạt. Thẻ không khả dụng hiển thị điều kiện cần đáp ứng.
- Lý do cũ chứa dấu `?` được thay bằng câu hiển thị dễ đọc ở giao diện; không sửa nội dung hay mã tham chiếu đã lưu.
- Chưa chạy test/build.

## Bổ sung cấu hình “Để trống – chưa chốt cấp duyệt” (03/12/2026, Codex)

### Đã làm
- Thêm chế độ chưa chốt cho mọi loại chứng từ có cấu hình duyệt; khi chọn sẽ xóa hai vai trò cấp duyệt và ghi nhật ký thay đổi.
- Chặn gửi duyệt với lỗi `APPROVAL_NOT_CONFIGURED` cho đến khi chọn cấp và vai trò. Các chứng từ đã gửi tiếp tục dùng chế độ được lưu tại lần gửi.
- Migration 037 mở rộng `approval_modes`, suy ra chế độ ban đầu từ vai trò cấu hình; loại chứng từ không có vai trò được chuyển thành chưa chốt. Seed đặt chế độ ban đầu phù hợp với vai trò mặc định.
- Cập nhật SRS, thiết kế dữ liệu và nội dung GĐ25.

### Chưa làm / giới hạn
- Chưa chạy kiểm thử tự động hoặc build trong lượt này.

### Cách kiểm tra thủ công
- Quản trị hệ thống → Cấu hình duyệt: mở từng loại chứng từ, chọn “Để trống – chưa chốt cấp duyệt”, lưu, tải lại và xác nhận hai vai trò trống.
- Tạo chứng từ thuộc loại chưa chốt và gửi duyệt; xác nhận hệ thống chặn gửi. Chọn cấp và vai trò hợp lệ rồi gửi lại.

## GĐ35 – Khởi tạo tồn đầu kỳ theo nguyên tắc cutover WMS (02/12/2026, Codex)

### Đã làm
- Phiếu DK được giới hạn thành một lần nạp đang hiệu lực cho mỗi kho; kiểm tra lại khi tạo, sửa, gửi duyệt và ghi sổ.
- Trước khi nạp, chặn nếu kho đã có phát sinh kho ghi sổ, chứng từ kho đang mở/chờ duyệt hoặc hàng đang vận chuyển đến.
- Dòng lô mới trên phiếu DK và mẫu Excel cho chọn Khả dụng, Chờ kiểm tra chất lượng hoặc Khóa. Trạng thái QC tạo hồ sơ chờ kiểm tra hiện có.
- Mỗi kho trong một lần nhập Excel phải dùng cùng ngày chốt tồn; dữ liệu nền kho/ô/mặt hàng/lô và số lượng/giá trị tiếp tục qua luồng hiện hữu.

### Giới hạn
- Tồn không theo lô chỉ khởi tạo ở trạng thái khả dụng; các trạng thái chờ QC/khóa hiện được biểu diễn qua trạng thái lô, không phải chiều tồn độc lập theo từng ô.
- Chưa xây riêng biên bản kiểm đếm/đối chiếu có chữ ký. Có thể đính kèm hồ sơ vào chứng từ DK và dùng cấp duyệt hiện có; xác nhận số liệu tại kho vẫn là bước nghiệm thu thực tế.
- Chưa chạy kiểm thử tự động hoặc nghiệm thu dữ liệu Local sau thay đổi.

Mỗi giai đoạn thêm một mục ở đầu file (mới nhất trên cùng). Người làm (Claude, Gemini hoặc người) ghi rõ tên.

Mẫu:

```
## GĐx – <tên> (<ngày>, <người làm>, nhánh <tên nhánh>)

### Đã làm
### Chưa làm / để giai đoạn sau
### Quyết định tự đưa ra – cần xác nhận
### Câu hỏi cho chủ dự án
### Cách kiểm tra thủ công
### Kiểm thử tự động (số ca, file)
```

---

## GĐ34 – Rà soát và bổ sung quy tắc nghiệp vụ kho 1–8 & chính sách bảo mật (02/12/2026, Gemini, nhánh `gd34-ra-soat-nghiep-vu-kho`)

### Đã làm
- Lập checklist đối chiếu 8 khâu nghiệp vụ kho tại `docs/review/checklist-ra-soat-nghiep-vu-kho.md`.
- Migration `034_business_rules_and_security_policy.sql` + `server/src/core/settings.js` + `GET/PUT /api/settings` (có ghi nhật ký cùng giao dịch).
- **Khâu 1 (PO):** Thêm `underdelivery_tolerance_pct` (mặc định 5%, có thể ghi đè theo mặt hàng), trả `shortagePct`, `withinUnderdeliveryTolerance`, `closeSuggestion`. Theo quy trình được chốt sau đó, không hiển thị hoặc tạo phương án đóng thiếu; chỉ có giao bù hoặc lái xe mua trực tiếp.
- **Khâu 2 (Lô/hạn dùng):** Thêm `GET /api/stock/lots/suggest-code` (`LOT-YYYYMMDD-XXXX`) và `GET /api/stock/lots/expiring` (mặc định 30 ngày hoặc `expiry_warning_days` theo mặt hàng).
- **Khâu 4–5 (Giao thiếu & Sản xuất):** Thêm `POST /api/ops/delivery-trips/:id/shortage-resolutions` tạo phiếu nháp `NK` (`sales_return`) / `XK` (`reship_issue`) liên kết từ dòng khách nhận thiếu và chặn vượt lượng thiếu; bổ sung `production_over_issue_tolerance_pct` (mặc định 5%) trong `checkOverBomForProductionIssue` và `summary` tỷ lệ hoàn thành/phế phẩm/vượt dung sai trong `getProductionOrderVariance`.
- **Khâu 7 (01-VT / 02-VT):** Tự điền `docQty` ("SL theo chứng từ") từ `DMH` / `DBH` / `LSX` liên kết; phiếu độc lập để trống; giữ trống TK Nợ/Có.
- **Khâu 8 (Bảo mật):** Chính sách mật khẩu ≥ 8 ký tự (chữ hoa + chữ thường + số), khóa tạm 15 phút sau 5 lần đăng nhập sai (`423 ACCOUNT_TEMP_LOCKED`), mở khóa khi admin reset mật khẩu, phiên đăng nhập 8 giờ; cập nhật `ChangePasswordModal.jsx`.

### Chưa làm / để giai đoạn sau
- Đối chiếu 3 chiều công nợ/hóa đơn phải trả (AP), hạch toán TK Nợ/Có, FIFO, giá thành sản xuất và cảm biến điều kiện bảo quản tự động (ghi rõ ngoài phạm vi nguyên mẫu).
- Các bước thực địa ngoài kho thật (khảo sát tải trọng kệ OSHA, đo thời gian ca thí điểm NVL, phân quyền nhân sự thật).

### Quyết định tự đưa ra – cần xác nhận
- Giữ tương thích ngược cho kiểm thử cũ `gd4.test.js`: khi xuất NVL vượt quá dung sai 5% nhưng đã nhập `overBomReason`, hệ thống đánh dấu cảnh báo mức cao (`severity: 'high'`, `exceedsTolerance: true`) thay vì chặn cứng tuyệt đối.

### Câu hỏi cho chủ dự án
- Không có (5 quy tắc Nhóm B đã được chủ dự án chốt trước khi triển khai).

### Cách kiểm tra thủ công
- Mở đơn mua đã nhận một phần để xác nhận màn hình chỉ có hai hướng xử lý thiếu; mở hộp thoại đổi mật khẩu thử mật khẩu yếu và thử đăng nhập sai 5 lần để xác minh các kiểm soát tương ứng.

### Kiểm thử tự động (số ca, file)
- Thêm 5 ca mới trong `server/tests/gd34_business_rules.test.js`, cập nhật mật khẩu mạnh trong `server/tests/auth.test.js`.
- Toàn bộ `21/21` file (`188/188` ca) đạt với `npm test -w server -- --no-file-parallelism`; `npm run build` đạt.

---

## GĐ33 – Theo dõi KPI QC và đóng hành động an toàn (02/12/2026, Codex)

### Đã làm
- Báo cáo kết quả QC theo nhà cung cấp/tháng, có số lô đạt, không đạt, chờ kiểm và tỷ lệ lô không đạt. Bộ lọc ngày và quyền kho được kiểm tra phía máy chủ.
- Checklist an toàn lưu người phụ trách, hạn xử lý và trạng thái khắc phục. Hành động có thể chuyển từ chờ sang đang xử lý rồi đóng bằng ghi chú kết quả; đóng được kiểm tra quyền, theo đúng kho và lưu nhật ký cùng giao dịch.
- Đổi nhãn dashboard thành tỷ lệ ô có hàng, nêu rõ đây là số ô có tồn trên tổng ô, không phải phần trăm tải trọng hoặc thể tích.

### Chưa làm / để giai đoạn sau
- Tỷ lệ QC hiện đếm lô đã kết luận, không tính theo khối lượng lấy mẫu và không thay thế tiêu chí lấy mẫu/COA do doanh nghiệp quy định.
- Chưa có dữ liệu định mức tải trọng từng tầng kệ, giới hạn xếp chồng và phân loại tương thích; cần khảo sát mặt bằng và tài liệu thiết bị thực tế trước khi cấu hình.
- Chưa tích hợp ERP/MES, cân, máy in hoặc cảm biến; cũng chưa nghiệm thu tại kho doanh nghiệp.

### Kiểm thử tự động
- `gd10_ops.test.js`: 5/5 ca đạt, có chặn sai quyền, bắt buộc kết quả khi đóng và nhật ký khắc phục.
- Bản build client đạt. Sau khi sửa các ca FEFO phụ thuộc ngày chạy và import DB trỏ sai trong phần cấu hình, toàn bộ server đạt 183/183 ca trên 20 tệp.

## GĐ32 – Xử lý nhà cung cấp giao thiếu (02/12/2026, Codex, nhánh gd31-close-short-delivery)

### Đã làm
- Theo quy trình được chủ dự án làm rõ ngày 02/12/2026, giữ hai hướng: chờ nhà cung cấp giao bù hoặc lái xe mua trực tiếp lượng thiếu và nộp hóa đơn cho vai trò được công ty phân quyền duyệt (thường là người mua hàng, không mặc định giám đốc).
- Hồ sơ mua trực tiếp lưu lái xe, số/ngày hóa đơn và tổng tiền đã trả. Người duyệt khác người lập; duyệt sẽ khóa lượng thiếu trên đơn gốc để tránh nhận trùng. Không tạo đơn mua mới; hàng chỉ tăng tồn qua phiếu nhập lý do Khác, khớp hóa đơn và liên kết vào hồ sơ.
- Giao bù chỉ hoàn tất khi phiếu nhập ghi sổ đủ lượng theo dõi. Mỗi bước có nhật ký thao tác.
- Thêm migration 032, API, bảng theo dõi trên chi tiết đơn mua và ca kiểm thử trong gd5.test.js. Migration 036 mở rộng loại hồ sơ và lưu người lái xe, hóa đơn và phiếu nhập, đồng thời giữ nguyên các dòng lịch sử cũ.
- Cập nhật hiển thị sau khi mở web: thẻ theo dõi nay xuất hiện trong chi tiết mọi đơn mua, kể cả đơn chưa duyệt hoặc đã đóng, để lịch sử xử lý luôn truy cập được. Nút tạo hồ sơ hiển thị nhưng chỉ mở khi đơn đã duyệt và đã ghi sổ nhận một phần; trạng thái chưa đủ điều kiện được giải thích ngay trên thẻ. Lịch sử không có thao tác xóa.
- Luôn hiển thị riêng hai lựa chọn trên thẻ đơn: chờ nhà cung cấp giao bù hoặc lái xe mua trực tiếp và trình hóa đơn; mỗi lựa chọn có giải thích ngắn và mở đúng biểu mẫu. Các lựa chọn vẫn bị khóa cho đến khi đơn được duyệt và đã ghi nhận nhận hàng một phần.
- Phiếu NK giao bù đợt tiếp theo gắn đúng đơn mua gốc; khi ghi sổ đủ lượng, hệ thống tự cập nhật đơn sang **Đã nhận đủ** và tự hoàn tất hồ sơ giao bù. Nếu bỏ ghi sổ làm lượng nhận giảm dưới mức cam kết, hệ thống mở lại hồ sơ và ghi nhật ký trong cùng giao dịch.

### Chưa làm / để giai đoạn sau
- Không quản lý thanh toán hoặc hoàn ứng; lái xe trả trực tiếp và nộp hóa đơn. Kho xác nhận hàng qua phiếu nhập, còn quyền duyệt được công ty gán trong ma trận quyền.
- Migration 036 đã được áp dụng trên cơ sở dữ liệu Local 5173; giao diện module được máy chủ phát hành thành công. Ca nghiệp vụ tự động chưa được chạy lại sau thay đổi.

### Quyết định đã thống nhất
- Duyệt mua trực tiếp khóa đúng lượng còn thiếu trên đơn nhà cung cấp; phiếu nhập lý do Khác được liên kết và đối chiếu mặt hàng, số lượng, số hóa đơn. Tổng tiền hóa đơn lưu riêng với giá trị nhập kho để xử lý khác biệt thuế. Giao bù tiếp tục nhập theo đơn gốc; không có nhánh đóng thiếu hoặc tạo đơn mua thay thế.

### Kiểm tra thủ công
- Mở chi tiết đơn mua ở các trạng thái Nháp/Chờ duyệt/Đã duyệt/Đã nhận/Đã đóng → xác nhận thẻ luôn có mặt, hai lựa chọn đúng quy trình và lịch sử cũ vẫn xem được. Với đơn đã duyệt, ghi sổ phiếu nhập thực nhận một phần → thử giao bù và mua trực tiếp → duyệt/từ chối hóa đơn → nhập hàng lý do Khác, gắn số hóa đơn → kiểm tra ngăn nhận trùng, tồn và lịch sử.

### Kiểm thử tự động
- Kết quả 183/183 ca ở trên là lần chạy trước khi quy trình được sửa lại ngày 02/12/2026. Ca kiểm thử GĐ32 đã được cập nhật cho hóa đơn mua trực tiếp và phiếu nhập Khác; cần chạy lại sau khi phần sửa hoàn tất.

## GĐ31 – Chuyển lô cách ly sang Kho hủy

- Chỉ cho phép phiếu chuyển từ Kho xử lý đến Kho hủy dùng lô đang cách ly trong phạm vi quy tắc hạn dùng hiện hành. Chọn phiếu nhập hoặc chuyển kho gốc đã ghi nhận đúng mã hàng, lô và Kho xử lý. Phiếu tiếp tục qua cấu hình duyệt hiện hành và người nhận phải có quyền tại Kho hủy. Ghi sổ và nhận hàng giữ cùng mã lô và trạng thái cách ly.
- Ca API trong `gd6b.test.js` kiểm tra chặn sai tuyến, thiếu hoặc sai phiếu gốc và người nhận ngoài quyền kho. Chuyển 6 kg, nhận 5 kg tạo đúng một biên bản thiếu 1 kg. Gửi lại yêu cầu nhận bị từ chối và tồn giữ nguyên. Có thể kiểm tra thủ công tại **Kho → Chuyển kho** bằng tài khoản lập, duyệt và nhận riêng.
- Mục cảnh báo hạn dùng áp dụng cho lô có ngày hết hạn. Báo cáo Tồn theo vị trí giữ ngưỡng mặc định 30 ngày. Vật tư không quản lý hạn dùng có thể để trống ngày này.
- Mẫu 01-VT và 02-VT giữ trống cột số lượng theo chứng từ. Khi lập và duyệt phiếu, đối chiếu lượng nhân viên ghi với đơn hoặc phiếu nguồn và lượng đếm thực tế. Sau ghi sổ, sửa sai qua quy trình điều chỉnh có truy vết. Phạm vi vẫn là quản lý kho.
- Với đơn giao thiếu và hai bên đồng ý dừng, phương án là lưu lý do và phần còn lại được chấp thuận không giao hoặc không nhận, giữ nguyên lượng đã ghi sổ và lượng thực nhận. Chờ chốt thẩm quyền và điều kiện kết thúc phần còn lại trước khi lập trình.
- GĐ25 đã triển khai cấu hình số cấp. Việc chuẩn bị đưa vào doanh nghiệp là áp dụng cấu hình và cấp quyền kho theo nhân sự thực tế. Hồ sơ Local 5173 dùng làm minh chứng kiểm thử hệ thống. Ca thực địa cần khu kho và người phụ trách thực tế.

## GĐ30 – Đồng nhất biểu mẫu chứng từ (Codex)

- Đổi tên menu và danh sách thành Hóa đơn. Tính năng đối chiếu và các liên kết chứng từ tiếp tục dùng trong phân hệ.
- Dùng cùng bố cục và tên phiếu kho khi mở từ Kho, Mua hàng hoặc Bán hàng. Đặt loại và số hóa đơn ở đầu biểu mẫu. Nút bánh răng mở chung các chức năng mẫu chuẩn, tùy chỉnh, thêm và quản lý mẫu.
- Bổ sung mẫu theo từng loại cho phiếu nhập, xuất, chuyển, lắp ráp/tháo dỡ, số dư đầu kỳ, hóa đơn, đơn mua, đơn bán, lệnh sản xuất và phiếu kiểm kê. Lệnh sản xuất và kiểm kê tùy chỉnh các cột nghiệp vụ có sẵn.
- Migration 031 giữ mẫu nhập kho đã lưu và thiết lập quyền xem mẫu theo loại chứng từ. Đã thử trên bản sao và sao lưu trước khi áp dụng. Kiểm tra 10 loại trên Chrome, build thành công và 176 ca máy chủ đạt.

## GĐ29 – Đầu phiếu kho và tra chứng từ nguồn (Codex)

- Đặt ô số chứng từ cạnh loại nghiệp vụ trong biểu mẫu dùng chung cho nhập, xuất, chuyển, lắp ráp/tháo dỡ và số dư. Dùng bộ tra nguồn sẵn có theo ngữ cảnh hoặc trường tham chiếu chứng từ ngoài.
- Phiếu đã ghi sổ hiển thị số nguồn đã lưu. Ô tham chiếu riêng giữ giá trị khi đổi vị trí hiển thị. Việc đổi nghiệp vụ có dòng lấy từ nguồn vẫn yêu cầu xác nhận.
- Dùng cùng biểu mẫu tại các tab chứng từ kho trong Mua hàng và Bán hàng.

## GĐ28 – Tab Quy trình kho (Codex)

- Đặt Quy trình đầu danh sách tab của phân hệ Kho. Đường dẫn phân hệ mở vào Quy trình, sau đó có thể chọn Điều hành ca ngay bên cạnh.

## GĐ27 – Vị trí nút Sửa vai trò (Codex)

- Chuyển nút Sửa vai trò về khung danh sách Vai trò. Chọn vai trò rồi mở ngăn sửa tên và mô tả. Ma trận quyền có nút Lưu quyền.

## GĐ26 – Hồ sơ kiểm thử kho và điều hướng (Codex)

- Lưu ca KT26-1201 trên Local 5173. Có phiếu chờ duyệt, ô POG, lô QC chờ kiểm, lượt giữ hàng và lịch kiểm kê. Đối chiếu truy xuất lô, nhu cầu mua và thẻ kho. [Mã chứng từ và số liệu](review/gd26-kiem-thu-du-lieu-kho.md).
- Giữ một màn hình Thẻ kho ở Báo cáo và chuyển liên kết cũ kèm bộ lọc. Đưa nút Kiểm kê luân phiên vào Kiểm kê và giữ liên kết cũ về mục lịch.
- Trang Chờ duyệt có chế độ theo dõi cho quản trị. Danh sách cá nhân vẫn lọc theo cấp, vai trò, kho và người lập. Kiểm thử chặn quyền xem toàn bộ đối với tài khoản thường.
- Đã sao lưu SQLite trước khi tạo hồ sơ. Quyền tạm và cấu hình duyệt đã được trả về thiết lập trước ca. Kiểm tra đủ màn hình trên Chrome, build thành công và 175 ca máy chủ đạt.

## GĐ25 – Cấu hình cấp duyệt theo loại chứng từ (Codex)

- Bổ sung ba chế độ duyệt theo loại chứng từ, dùng chung cho phiếu kho, kiểm kê thường, lệnh sản xuất và đơn mua/bán. Kiểm tra vai trò ở cấp áp dụng và ghi nhật ký cấu hình trong cùng giao dịch.
- Lưu chế độ theo mỗi lần gửi duyệt. Dữ liệu và phiếu đang duyệt trước nâng cấp tiếp tục theo hai cấp. Quy tắc tách người lập, người duyệt, kho được phân quyền và kỳ khóa tiếp tục áp dụng.
- Ghi sổ hoặc chuyển sang đã duyệt ở cấp cuối. Biên bản kiểm kê hai vòng vẫn theo luồng riêng. Kiểm thử cả ba lựa chọn, thay đổi cấu hình giữa các lần gửi, sai vai trò và không phát sinh ghi sổ trước cấp cuối.
- Kiểm tra migration 030 trên bản sao rồi sao lưu trước khi áp dụng lên Local 5173. Xác nhận giao diện hiện đủ ba lựa chọn và giữ nguyên cấu hình thực tế trong ca kiểm tra. Build và 175 ca kiểm thử máy chủ đạt.

## GĐ24 – Chỉnh sửa thông tin vai trò (Codex)

- Thêm Sửa vai trò vào màn Vai trò và quyền. Ngăn chỉnh sửa dùng mẫu cài đặt chung, hỗ trợ tên và mô tả theo cơ cấu doanh nghiệp. Mã vai trò là trường chỉ đọc. Ma trận quyền tiếp tục có thao tác lưu riêng.
- API yêu cầu quyền cập nhật vai trò, kiểm tra trùng tên và ghi nhật ký trước/sau trong cùng giao dịch. Kiểm thử giữ nguyên người dùng, liên kết cấp duyệt, quyền đã cấp và mã quyền quản trị.
- Kiểm tra migration 029 trên bản sao, sao lưu trước khi áp dụng lên Local 5173. Kiểm tra nút, ngăn chỉnh sửa 390 px và lưu thông tin hiện có trên Chrome. Chín vai trò Local vẫn giữ tên và quyền cho đến khi được người quản trị chỉnh sửa.

## GĐ23 – Tên đăng nhập theo họ tên không dấu (Codex)

- Chuẩn hóa tên đăng nhập khi tạo hoặc sửa tài khoản, gồm dấu tiếng Việt, Đ/đ và khoảng trắng. Họ tên vẫn lưu theo cách viết trong hồ sơ. Giữ khả năng đăng nhập bằng cách gõ có dấu và ưu tiên tài khoản khớp tên đã lưu trên dữ liệu cũ.
- Sao lưu, nạp lại API của Local 5173 và dùng API quản trị đổi tên ba tài khoản cá nhân đang hoạt động thành Nguyen Van An, Nguyen Van Anh và Nguyen Thuy Duong. Tài khoản admin mặc định và 45 tài khoản kiểm thử đã khóa giữ định danh hiện có.
- Đối chiếu mật khẩu, trạng thái, họ tên, vai trò và quyền kho sau khi đổi. Kiểm tra gợi ý tên và tìm người dùng trên Local 5173. Build thành công và 173 ca kiểm thử máy chủ đạt.

## GĐ22 – Sơ đồ tổng quan khuôn viên nhà máy (Codex)

- Thêm Định vị cạnh từng kho chưa định vị. Chỉ dẫn hiển thị đúng mã KHO cần điền vào vùng trống trong tệp Excel đang áp dụng. Kho chưa có tọa độ và kích thước đo được vẫn nằm trong danh sách chưa định vị.
- Bản đang áp dụng, bản minh họa và bản xem trước dùng cùng cách vẽ. Tệp Excel đọc và xuất lại văn phòng, khu nhận, khu xuất cùng cổng, đường, kho, xưởng và bãi. Bản xem trước nêu tên kho mất vị trí nếu bỏ kho đó khỏi tệp.
- Đổi tên 5 kho và 5 khu trên Local 5173 qua API danh mục có nhật ký. Dùng Kho <chức năng> NN, Khu <chức năng> NN và nhãn Ô <mã ô> trên sơ đồ. Đối chiếu giữ nguyên mã, các thuộc tính kho và khu, tọa độ và số liệu tổng quan. Khởi động lại API IPv4 sau khi sao lưu và đối chiếu số bản ghi kho vận.
- Kiểm thử GĐ6D xác nhận nhập, áp dụng và xuất lại đúng loại công trình qua Excel. Trên Local 5173 xác nhận ba nút Định vị và tệp Excel có hướng dẫn mới.
- Theo yêu cầu bổ sung, bản minh họa hiển thị ngay khi vào trang. Mục Đang áp dụng vẫn mở kho thực tế. Nút Chỉnh sửa sơ đồ hiện tại mở bản đang áp dụng cùng bảng tải xuống và tải lên Excel theo quyền cập nhật kho.
- Vẽ mặt bằng nhìn từ trên xuống, có ranh giới khuôn viên, hướng Bắc, thước tỷ lệ và chú giải. Cổng, đường, công trình và kho dùng tọa độ khai báo.
- Chọn tổng quan làm màn hình mặc định của tab Sơ đồ kho. Giữ lối mở theo mã kho qua liên kết và nút quay về tổng quan từ trong kho.
- Local 5173 có hai kho đã định vị và ba kho chưa định vị. Cổng và đường chưa được khai báo. Nút Xem sơ đồ minh họa dùng dữ liệu riêng.
- Đã kiểm tra bản đồ thật, bản minh họa, mở kho bằng bàn phím, mở kho chưa định vị, quay về tổng quan và cuộn ở 390 px. Build và 173 ca kiểm thử máy chủ đạt.

## GĐ21 – Sơ đồ mặt bằng kho nhìn từ trên xuống (Codex)

- Tab Sơ đồ kho mở thẳng mặt bằng một kho, có bộ chọn kho và đường vào Tổng quan khuôn viên hoặc Luồng kho & tác vụ.
- Vẽ theo dữ liệu mặt bằng đã khai báo gồm khu màu, kệ chia ngăn, ô sàn, trục lối đi, cửa nhập xuất và chú giải. Có thể mở mặt đứng kệ hoặc chi tiết ô từ sơ đồ.
- Kho chưa có kích thước và tọa độ đủ dùng hiển thị khu, kệ và ô theo danh mục. Bản minh họa có kích thước riêng, không tạo vị trí trong cơ sở dữ liệu.
- Đã kiểm tra trên Local 5173 bằng Chrome với kho thực tế hiện có. Xác nhận mở sơ đồ mặc định, chọn kho qua liên kết, mở ô, xem mẫu ở 390 px và chuyển sang luồng kho hoặc khuôn viên. Build và 173 ca kiểm thử máy chủ đạt.
- Dùng phản hồi mặt bằng mô phỏng trong trình duyệt để kiểm tra mở Planogram từ kệ bằng bàn phím.

## GĐ20 – Kiểm thử loại kho và xử lý hàng (Codex)

- Xác nhận giao diện Local 5173 có các lựa chọn loại kho đặc biệt. Cả năm kho hiện hành thuộc loại NVL, thành phẩm hoặc hàng hóa. BR11 dùng chức năng ngừng theo dõi và dùng lại.
- Bổ sung kiểm thử vòng đời kho trống, luồng chuyển hàng từ Kho xử lý về kho thường, chuyển sang Kho hủy và xuất hủy. Chạy thử các lỗi ngừng kho còn tồn hoặc còn chuyến, chuyển kho có kết quả QC “Không đạt” và tắc chuyển lô cách ly sang kho hủy.
- Chi tiết kết quả và các ca cần nghiệm thu nằm trong [hồ sơ kiểm thử kho](review/gd20-kiem-thu-kho.md).

## GĐ19 – Đăng nhập bằng họ tên (Codex)

- Tên đăng nhập có thể có dấu và khoảng trắng, giữ cách viết hoa khi hiển thị. Khóa tra cứu chuẩn hóa chữ hoa, chữ thường, dạng Unicode và khoảng trắng để dùng chung cho đăng nhập và phân công. Tên trùng theo khóa chuẩn bị chặn.
- Khi thêm người dùng, tên đăng nhập mặc định lấy theo họ tên. Quản trị có thể nhập tên riêng hoặc bấm Dùng họ tên làm tên đăng nhập khi sửa. Đổi tên qua chức năng quản trị lưu nhật ký theo ID tài khoản.
- Thử migration 028 trên bản sao SQLite và đối chiếu số lượng bản ghi. Kiểm thử API với tên tiếng Việt, nhiều khoảng trắng, chữ hoa/thường, mật khẩu cũ và trường hợp tên trùng.
- Đã sao lưu và áp dụng migration trên Local 5173, đổi ba tài khoản cá nhân có họ tên sẵn qua API quản trị. Tài khoản quản trị mặc định và 45 tài khoản kiểm thử đã khóa giữ định danh cũ. Đã đối chiếu mật khẩu, vai trò, trạng thái, quyền kho, nhật ký đổi tên và kiểm tra hiển thị trên Chrome. Build và 170 ca máy chủ đạt.

## GĐ18 – Đồng nhất giao diện thiết lập (Codex)

- Dùng chung ngăn trượt bên phải và thanh thao tác cho thiết lập tài khoản, bảo mật, đổi mật khẩu, ngôn ngữ và các ngăn mẫu phiếu nhập.
- Bảo mật có nhóm thông tin phiên đăng nhập, nhật ký và thao tác đăng xuất thiết bị khác có xác nhận. Biểu mẫu tài khoản hiển thị lỗi tại trường nếu API trả chi tiết trường. Đóng ngăn đổi mật khẩu xóa các giá trị đã nhập.
- Đã kiểm tra qua Chrome trên Local 5173 ở màn hình máy tính và chiều rộng 390 px. Đã thử mở các ngăn, xác thực email, hủy hộp xác nhận đăng xuất, mở lại ô mật khẩu và mở bảng Hàng tiền của mẫu phiếu nhập.

## GĐ17 – Chọn loại nhập và quản lý cột trên mẫu (Codex)

- Đưa bộ chọn loại nhập lên tiêu đề các phiếu NK dùng khung chung. Mua hàng yêu cầu đơn mua, nhóm nhập từ sản xuất yêu cầu lệnh sản xuất, hàng bán trả lại yêu cầu phiếu xuất gốc. Phiếu gắn nguồn khi mở từ nghiệp vụ hoặc từ chứng từ đã liên kết hiển thị loại nhập theo nguồn. Nhập thừa vẫn do nghiệp vụ kiểm kê lập.
- Mục Nhận từ kho hoặc chi nhánh khác mở tab Hàng đang vận chuyển của Chuyển kho. Người dùng giữ được bản nháp đang soạn ở tab hiện tại.
- Phiếu NK chỉnh cấu hình cột trong Cài đặt mẫu, mục Hàng tiền. Giá trị trong các cột đã lưu vẫn nhập hoặc xem được theo quyền sửa phiếu. Cột trực tiếp của loại phiếu khác dùng thao tác hiện hành.
- Đã kiểm tra trên Local 5173 các điểm vào Kho, Mua, Bán, phiếu đã ghi sổ, tab Chuyển kho và thao tác cột của phiếu xuất. Khi đổi loại nhập trên bản đang soạn có dòng lấy từ chứng từ gốc, hộp xác nhận yêu cầu đồng ý trước khi bỏ các dòng nguồn.

## GĐ16 – Chuẩn hóa biểu mẫu Excel và PDF (Codex)

- Phiếu kho đã ghi sổ tải được cả Excel và PDF theo 01-VT hoặc 02-VT. Hai bản dùng một nguồn dữ liệu và thứ tự cột, có nhóm Số lượng, các dòng tổng, tiền bằng chữ, chứng từ kèm theo và khối chữ ký. Bố cục tham chiếu Phụ lục I Thông tư 99/2025/TT-BTC. Các ô nghiệp vụ chưa có nguồn dữ liệu như tài khoản Nợ/Có hoặc số lượng yêu cầu vẫn để trống.
- Chuẩn hóa khổ giấy, chiều rộng, xuống dòng, định dạng số và ngày, tiêu đề lặp và vùng in cho các tệp Excel danh sách, thẻ kho, nhập xuất tồn, tồn theo vị trí, tuổi tồn, kiểm kê, POG, kiểm soát kho và giao nhận. Mẫu nhập ngược số đếm giữ cấu trúc cột.
- PDF phiếu kho, thẻ kho, nhập xuất tồn, POG và kiểm kê dùng bảng tự co theo lề, lặp tiêu đề khi sang trang và đánh số trang. Đối chiếu kiểm kê có bảng số đếm và bảng giá trị/xác minh. Bản POG xuất đủ dòng. Báo cáo tồn theo vị trí lặp đúng tiêu đề phần hàng đi đường.
- Kiểm tra hồi quy, mở hai tệp Excel để đối chiếu mã có số 0 đầu, đơn giá lẻ và vùng in. Kết xuất PDF với 72 dòng và trường văn bản dài, kiểm tra bằng trích xuất ký tự và xem ảnh trang đầu, trang cuối.
- Đạt 170 ca kiểm thử máy chủ và build. Trên Local 5173 đã tải và mở Excel/PDF của phiếu `NK2026-00001`, báo cáo nhập xuất tồn và Excel tra cứu chứng từ. SQLite đã sao lưu trước khi cập nhật, số bản ghi kiểm tra trước và sau trùng khớp.

## GĐ15 – Bảng tùy chỉnh mẫu phiếu nhập (Codex)

- Các màn phiếu nhập dùng chung ngăn tùy chỉnh cho sửa mẫu và thêm mẫu. Cấu hình tên hiển thị, độ rộng, thứ tự và ghim cột. Cột bổ sung có thể hiện, ẩn, đặt chỉ đọc hoặc chọn Văn bản, Số, Ngày. Phần Thông tin bổ sung lấy từ định nghĩa trường của chứng từ.
- Mẫu chuẩn khôi phục bảng nghiệp vụ. Quản lý mẫu có áp dụng, tạo bản sao và lưu trữ. Cấu hình chỉ thay đổi cách trình bày. Đổi tên hiển thị hoặc ẩn cột giữ nguyên dữ liệu đã nhập. Phím `Alt+Shift+D` mở chi tiết.
- Quyết định triển khai. Mẫu cá nhân mặc định, chỉ quản trị hệ thống được phát hành và quản lý mẫu dùng chung. Người có quyền xem phiếu nhập có thể áp dụng hoặc sao chép mẫu dùng chung. Tên mẫu và tên cột dùng định danh tách khỏi tên hiển thị.
- Kiểm tra bằng cách mở bánh răng ở phiếu nhập, chọn Sửa mẫu hiện tại, đổi tên một cột và ghim, thêm cột bổ sung, lưu, chọn Mẫu chuẩn, rồi mở Quản lý mẫu và áp dụng lại. Đã đạt 170 ca kiểm thử máy chủ, build thành công và thử migration 027 trên bản sao SQLite.
- Chrome trên bản sao xác nhận lưu, ghim, khôi phục mẫu chuẩn và áp dụng lại mẫu sau khi mở lại phiếu. Local 5173 đã lên migration 027 sau khi sao lưu SQLite. Đã mở bảng tùy chỉnh của `NK2026-00001` và xác nhận API mẫu tải thành công.

## GĐ14 – Gọn màn hình điều hành và tra cứu (30/11/2026, Codex)

- Giữ Tìm kiếm thông minh trên thanh đầu trang. Gộp tra cứu chứng từ vào phân hệ Tổng hợp, hỗ trợ nhiều loại chứng từ, đối tác, kho, trạng thái, thời gian và xuất Excel. Liên kết Tra cứu nhanh cũ dẫn về trang chung.
- Đưa biểu đồ kho về Dashboard theo quyền xem và phạm vi kho. Màn Điều hành ca tiếp nhận thêm việc xử lý hàng hư hỏng hoặc cách ly; lịch kiểm soát kho vẫn ở màn Kiểm soát và bàn giao.
- Rút gọn luồng Mua, Bán và Hóa đơn. Điểm vào từ Mua hoặc Bán mở danh sách đối chiếu đúng chiều. Giữ lịch thanh toán tùy chọn trên đơn bán. Sơ đồ kho mở Luồng kho theo mặc định, với các mặt bằng và Excel trong menu thiết lập.
- Kiểm tra thủ công bằng cách tìm số phiếu từ đầu trang, mở Tra cứu chứng từ, vào Dashboard bằng liên kết biểu đồ cũ, mở đối chiếu từ Mua và Bán, rồi kiểm tra liên kết hàng hư hỏng trên màn Điều hành ca.
- Đạt 169 ca kiểm thử máy chủ và bản build. Trên Local 5173 đã xác nhận tìm phiếu `NK2026-00001`, chuyển tra cứu có giữ từ khóa, chuyển hai liên kết biểu đồ, lọc hóa đơn mua và bán, mở menu mặt bằng và mở tab hàng hư hỏng theo kho. Đã sao lưu SQLite trước khi khởi động lại, số bản ghi kiểm tra trước và sau trùng khớp.

## GĐ13 – Mẫu phiếu nhập, thực nhận và điều hành ca (30/11/2026, Codex)

- Thêm menu bánh răng trên màn dùng chung của phiếu nhập. Mẫu chuẩn giữ các trường nghiệp vụ. Mẫu riêng lưu danh sách cột bổ sung theo tài khoản, có phiên bản, có thể sửa hoặc lưu trữ. Khi áp dụng vào nháp, thêm cột theo tên và giữ các giá trị cột đã có. `Alt+Shift+D` mở màn chi tiết. Mẫu PDF 01-VT dùng nghiệp vụ in hiện có.
- Tách tiến độ ghi sổ xuất, rời kho và khách thực nhận trong bán hàng. Chốt từng dòng theo số đã nhận và tham chiếu theo phiếu xuất, kiểm điều kiện thanh toán và thứ tự rời kho. Chặn sửa lần chốt và bỏ ghi sổ đối với phiếu đã đi theo chuyến.
- Màn Điều hành ca gom QC, chờ cất, chờ soạn, chuyến bị chặn, lệch kiểm kê và việc đã giao. Lọc theo kho, ca và loại việc. Phân công từ màn này cần quyền giao việc, quyền kho và tài khoản nhận có quyền xem nghiệp vụ nguồn. Phân công Điều hành ca lưu riêng, bước soạn hoặc QC vẫn xác nhận tại nghiệp vụ nguồn.
- Chứng từ giao cũ tiếp tục xem theo lịch sử. Trạng thái thực nhận trên đơn bán chỉ lấy từ số thực nhận đã ghi. Nguồn việc thiếu người hoặc hạn hiển thị để người có quyền xử lý.
- Đã thử nâng cấp bản sao SQLite qua migration `025` và `026`. Build đạt, 168 ca kiểm thử máy chủ đạt. Trên Chrome, đã mở menu phiếu nhập, lưu mẫu riêng, mở màn điều hành ca và đối chiếu số thực nhận ở chuyến và đơn bán. Kịch bản, chứng từ mẫu và giới hạn số đo có trong [hồ sơ diễn tập kho nguyên vật liệu](yeu-cau/thi-diem-kho-nvl.md#diễn-tập-mở-rộng-gđ13-trên-windows--30112026).
- Đã sao lưu SQLite và cập nhật bản Windows tại `http://127.0.0.1:3001`. Vite cổng 5173 trỏ API đến địa chỉ IPv4 này để tránh gọi nhầm backend chạy trên IPv6. Đã đăng nhập và kiểm tra hai API mẫu phiếu, điều hành ca qua cả hai cổng.
- Lưu bản diễn tập phục vụ báo cáo tại `server/data/rehearsal/`. Đã kiểm tra toàn vẹn SQLite và mở lại trên Chrome ở cổng 4208. Phiếu mẫu `NK2026-00011` lưu hai dòng và mã ca `NK-HIENTHI-01`; chuyến `CG2026-00001` giữ số thực nhận 180/200 kg.
- Kiểm thử nghiệm thu toàn hệ thống ngày 30/11/2026. Đạt 168 ca hồi quy và mở 46 màn hình hoặc tab Chrome. Bản SQLite cổng 4209 lưu ca mua–QC–kiểm kê, sản xuất–truy xuất, giao thiếu và phục hồi thử. [Hồ sơ kiểm thử và số liệu](yeu-cau/thi-diem-kho-nvl.md#kiểm-thử-nghiệm-thu-toàn-hệ-thống--30112026).
- Chạy theo yêu cầu trực tiếp trên Local 5173, ghi sổ 8 phiếu trong hai kho kiểm thử, lưu giao thiếu, kiểm kê, sản xuất, QC và đối chiếu hóa đơn. Cấu hình quyền và duyệt được trả lại sau ca, xác nhận không ghi sổ ngoài hai kho. [Mã chứng từ và số liệu Local 5173](yeu-cau/thi-diem-kho-nvl.md#kiểm-thử-trực-tiếp-trên-local-5173--30112026).
- Mở rộng kiểm tra trên Local 5173 tới 54 màn hình hoặc tab và các nghiệp vụ số dư đầu kỳ, lắp ráp, trả hàng, chuyển kho hai bước, giao việc, tính giá, khóa và mở lại kỳ. Sửa lỗi xác thực trường nhập và trạng thái không tải được chứng từ. Đã lưu log theo từng ca và đính kèm báo cáo NXT trên Local.
- Quản trị có thể đổi tên đăng nhập trong màn Người dùng. Tên nhận chữ tiếng Việt có dấu và được chuẩn hóa khi lưu, đăng nhập hoặc phân công. Lịch sử đổi tên lưu theo mã người dùng. Tài khoản quản trị mặc định giữ tên `admin`.

## GĐ12 – Soạn hàng và điều kiện bàn giao (29/11/2026, Codex)

- Mở rộng quy trình phiếu xuất có nguồn từ lệnh sản xuất hoặc đơn bán. Thủ kho giao việc kiểm soạn, nhân viên kiểm từng dòng, người khác xác nhận người nhận. Đối chiếu ô, hàng, lô, số lượng và tồn khả dụng. Lưu lịch sử lượt quét đạt và sai. Khi thay đổi nội dung vật tư hoặc vị trí, phiếu cần kiểm soạn lại trước khi được duyệt ghi sổ.
- Bổ sung lịch thanh toán nhiều đợt theo hợp đồng trên đơn bán. Giữ mỗi khoản thu và số tiền còn thiếu theo đợt. Chặn xuất phát hoặc xác nhận bàn giao khi còn thiếu đợt bắt buộc. Ngoại lệ chỉ do giám đốc duyệt và lưu lý do.
- Phương án triển khai theo từng đơn hoặc lệnh để chứng từ cũ tiếp tục vận hành. Kế toán kho xác nhận khoản thu để kiểm điều kiện giao. Đợt thu sau bàn giao vẫn theo dõi được trên đơn.
- Đạt 167 ca kiểm thử máy chủ và build giao diện. Ca tích hợp trong `server/tests/gd5.test.js` dùng hợp đồng mẫu USD 30%–40%–30%, thu một phần, nhập sai mã hàng, sai lô, duyệt ngoại lệ và cấp nguyên liệu sản xuất.
- Kiểm tra nâng cấp migration `024` trên bản sao SQLite. Đã sao lưu và triển khai trên máy Windows ở cổng 3001.

## Tích hợp GĐ11 và các cập nhật giao diện, tra cứu (29/11/2026, Codex)

- Ghép gợi ý nhập và cột tùy chỉnh trong bảng vật tư với thanh điều hướng mới, hồ sơ tài khoản, tìm kiếm thông minh và các màn hình vận hành mới. Tiếp nhận các ví dụ nhập bổ sung ở biểu mẫu kho, vật tư, định mức, đối tác, tài khoản và doanh nghiệp.
- Giữ màn tổng quan kho, biểu đồ theo tháng và tra cứu có xuất Excel. Thêm chế độ theo dõi vận hành, biểu đồ vận hành và tra cứu nhanh để sử dụng các bộ lọc và thống kê bổ sung.
- Kiểm tra nâng cấp SQLite từ hai nhánh và mở lại phiếu nhập mẫu hai dòng có cột “Màu thực nhận”. Các giá trị “Đỏ” và “Xanh” vẫn khớp từng dòng sau nâng cấp.

## GĐ11 – Gợi ý nhập và trường chứng từ tùy chỉnh (29/11/2026, Codex)

- Bổ sung **Thêm cột** cạnh **Thêm dòng** trong bảng vật tư của phiếu kho, đơn mua, đơn bán và hóa đơn. Đặt tên, đổi tên, xóa và nhập giá trị theo từng dòng trên phiếu đang sửa. Cột và nội dung lưu cùng phiếu, hiện lại ở phần chi tiết, có nhật ký và giữ quy tắc khóa/sửa gốc của phiếu.
- Đã thử trên Chrome với phiếu nhập hai dòng. Thêm cột “Màu hạt”, điền “Đỏ” và “Xanh”, đổi tên “Màu thực nhận”, lưu và mở lại khớp cả hai dòng.
- Bổ sung gợi ý trong 273 ô nhập và điều khiển trên các phân hệ, gồm đăng nhập, danh mục, chứng từ, kiểm kê, báo cáo và quản trị. Gợi ý có sẵn trên các ô chuyên biệt tiếp tục được dùng.
- Quản trị viên tạo trường văn bản, số hoặc ngày cho từng loại chứng từ, đặt gợi ý riêng và ngừng hoặc dùng lại trường. Dữ liệu cấp phiếu lưu cùng giao dịch cập nhật chứng từ và ghi nhật ký. Biên bản chênh lệch tự sinh có nút lưu thông tin bổ sung theo quyền và tình trạng xử lý.
- Trường ở đầu phiếu đang dùng hiện trên danh sách, có thể ẩn hoặc sắp xếp bằng cấu hình cột hiện có và xuất cùng Excel. Giá trị của trường đã ngừng vẫn xem được trên chứng từ cũ.
- Kiểm tra trên Chrome tạo cột ở đơn mua, nhập giá trị theo gợi ý, lưu, mở lại và thấy cùng giá trị trên danh sách. Kiểm thử tự động bao gồm quyền cấu hình và đọc, lọc theo loại phiếu, xuất Excel, ngừng trường và hủy giao dịch khi nhập ngày sai.

## Tích hợp các nhánh GĐ6D–GĐ10 (28/11/2026, Codex)

- Ghép Dashboard, sơ đồ nền, POG, kiểm kê hai vòng, QC, vận hành và sao lưu với QR Webcam/tệp ảnh, tuổi tồn, kiểm soát kho, bàn giao ca và giao nhận. Giữ hai router vận hành theo nhóm chức năng và giữ lịch sử của các nhánh.
- Đồng bộ lockfile theo các phụ thuộc QR. Giữ nguyên tên đầy đủ của hai bộ migration `016` và `017` vì SQLite quản lý theo tên tệp và hai bộ thay đổi các đối tượng khác nhau. Kiểm tra nâng cấp từ cả hai lịch sử migration, chạy lại không áp dụng trùng và kiểm tra khóa ngoại đạt. Sao chép bản ca mẫu trước khi chạy thử ứng dụng mới trên cổng 4201.
- Dùng tìm kiếm mặt hàng theo máy chủ cho sơ đồ và phiếu hàng hư hỏng. POG lấy đủ các trang theo giới hạn API. Lô có phiếu hàng hư hỏng đang giữ chỉ mở sau khi xử lý phiếu. Báo hư hỏng theo lô kiểm tra tồn tại đúng kho và ô khai báo.

## Chốt bảng nghiệm thu ca thí điểm (27/11/2026, Codex)

- Dùng [bảng đánh giá 10 tiêu chí](yeu-cau/thi-diem-kho-nvl.md#bảng-đánh-giá-ca-thí-điểm) gồm tính thực tế, số liệu báo cáo và chuẩn nghiệp vụ. Mỗi dòng có chỗ ghi mã minh chứng và điểm. Chờ kết quả ca thật để điền.

## Diễn tập trọn ca kho nguyên vật liệu trên dữ liệu mẫu (27/11/2026, Codex)

- Chạy và lưu hồ sơ hoàn chỉnh trên [bản Windows cổng 4200](http://127.0.0.1:4200), kho mẫu `K-NVL` khu `Z1`. Lô `TD-MWZ4LDHT` đi qua đơn mua, nhập 10 kg, QC đạt, chuyển 10 kg vào ô cất, đếm và xác minh hai vòng được 9 kg. Biên bản qua kế toán và giám đốc sinh một phiếu xuất thiếu 1 kg. Tồn 9 kg khớp sổ và báo cáo theo vị trí.
- Xác minh tài khoản lập phiếu nhập bị từ chối khi ghi kết luận QC. Duyệt trước kế toán bị từ chối và lượt duyệt lại trả cùng phiếu xuất. Xuất được PDF bảng so sánh và biên bản. Phục hồi thử gói sao lưu giữ tồn 9 kg và tệp đính kèm.
- Bổ sung mục kiểm tra quyền lập và duyệt chuyển vị trí trước ca. [Kịch bản và hồ sơ diễn tập](yeu-cau/thi-diem-kho-nvl.md) ghi riêng dữ liệu mẫu, số đếm giả lập và phiếu chưa có chữ ký thật.

## Chuẩn bị ca thí điểm kho nguyên vật liệu (27/11/2026, Codex)

- Cập nhật ưu tiên trong `GEMINI.md` và lập [kịch bản triển khai, mẫu đo và xác nhận ca](yeu-cau/thi-diem-kho-nvl.md). Phạm vi một khu, một lô, từ nhập mua và QC đến đối chiếu sổ sau kiểm kê hai vòng.
- [Bản diễn tập Windows cổng 4199](http://127.0.0.1:4199) dùng bản sao CSDL và tệp riêng. Chrome mở được 41 màn hình hoặc tab. Xác nhận có ba trạng thái QC ở kho mẫu `K-NVL` và lập được phiếu kiểm kê hai vòng nháp `KK2026-00001` cho khu `Z1`.
- Chờ doanh nghiệp chốt khu, ca và người phụ trách để chạy thực địa. Các ô số đo dành cho ca thật đang để trống.

## Rà soát ổn định sau GĐ10 (27/11/2026, Codex)

- Đăng nhập từ liên kết chứng từ quay lại đúng màn hình và mở đúng chứng từ. Yêu cầu dữ liệu, nhập tệp và tải tệp cùng xử lý khi phiên hết hạn. Khi dịch vụ xác thực tạm gián đoạn, người dùng có thể thử kết nối lại trên màn hình hiện tại.
- API và nhập Excel tồn đầu kỳ kiểm tra ngày theo lịch, gồm ngày nhuận. Dữ liệu sai được báo ở trường nhập tương ứng trước khi xử lý nghiệp vụ.
- Bản sao SQLite chỉ xuất hiện trong danh sách sau khi đã ghi xong. Phục hồi kiểm tra toàn vẹn, phiên bản và khóa ngoại trên bản tạm trước khi thay. Bản trước khi phục hồi được giữ để quay lại khi cần.
- Build đạt và 152 ca kiểm thử tự động đạt. Chrome mở được 41 màn hình hoặc tab bằng tài khoản quản trị trên dữ liệu mẫu, gồm Dashboard, Sơ đồ kho, POG, mua và bán hàng, kiểm kê, báo cáo và quản trị. Kiểm tra thêm mở đơn mua sau khi đăng nhập, đăng nhập lại khi phiên hết hạn và thử kết nối lại sau khi dịch vụ xác thực gián đoạn.
- [Bản mẫu Windows](http://127.0.0.1:4198) chạy trên bản sao riêng của cơ sở dữ liệu và tệp mẫu. Nghiệm thu tại kho, tablet thật và tải đồng thời vẫn cần thực hiện trên điều kiện sử dụng của doanh nghiệp.

## GĐ10 – Chuẩn bị vận hành và phục hồi dữ liệu (27/11/2026, Codex)

- Màn **Quản trị hệ thống → Sao lưu và doanh nghiệp** có **Sao lưu đầy đủ và phục hồi thử**. Gói chứa `warehouse.sqlite`, thư mục `uploads` khi có tệp và `manifest.json` có mã SHA-256. Bao gồm tài liệu chứng từ, tệp từng gỡ mềm trong lịch sử, tệp nhập Excel, ảnh vật tư, sơ đồ và dữ liệu đã ký trong SQLite. Một tham chiếu thiếu tệp làm dừng việc tạo gói.
- Phục hồi thử tạo thư mục mới, kiểm tra mã tệp, toàn vẹn SQLite, khóa ngoại và khớp tồn theo kho, ô, mặt hàng, lô với sổ kho. Màn quản trị hiển thị lần phục hồi thử thành công gần nhất và các số đếm. Bản SQLite riêng vẫn phục vụ chức năng sao lưu cơ sở dữ liệu hiện có.
- Hai bộ dữ liệu mẫu đã phục hồi đạt. Bộ có QC khớp 14 dòng sổ, 6 dòng tồn, 3 hồ sơ QC, 1 việc kho và 1 lịch. Tệp PDF của đơn `DMH2026-00004` tải được từ cả nguồn và bản phục hồi, giống nhau từng byte. Bộ thứ hai giữ 2 phiếu kiểm kê, 2 lượt giữ và 1 đơn mua từ đề nghị NVL. Build đạt, 149/149 ca kiểm thử đạt.
- [Màn sao lưu trên bản mẫu Windows](http://127.0.0.1:4196/admin/system). [Đơn mua trên ứng dụng đọc bản phục hồi](http://127.0.0.1:4197/purchasing?open=4). Có thể khởi động lại hai bản mẫu từ thư mục dự án bằng `node node_modules/.gd8-preview/serve-gd10-recovery.mjs --source` và `node node_modules/.gd8-preview/serve-gd10-recovery.mjs --restored`.
- Việc tạo gói thực hiện đồng bộ trên tiến trình đang ghi. Khi dùng dữ liệu lớn, chọn thời điểm ít giao dịch và đo thời gian tạo, phục hồi trong thí điểm. Bản lưu dự phòng ngoài máy và nghiệm thu tại kho thật cần thực hiện theo điều kiện của doanh nghiệp.

## GĐ9 – Chuyển đổi số vận hành kho (27/11/2026, Codex)

### Đã làm

- Kiểm tra chất lượng đầu vào cho vật tư bật quản lý lô và bật QC khi nhập mua. Ghi sổ phiếu nhập tự lập hồ sơ QC liên kết phiếu gốc và đưa lô mới vào cách ly. Lô đạt được mở cho sử dụng, lô không đạt tiếp tục cách ly. Lưu tiêu chí, kết quả, tham chiếu bằng chứng, người kiểm và thời điểm.
- Danh sách QC có bộ lọc và giới hạn theo kho. Quyền xem và ghi kết quả cấp riêng. Người lập và người ghi sổ phiếu nhập không thể ghi kết quả QC của phiếu đó. Kết luận đã lưu được giữ lại trong hồ sơ và nhật ký.
- **Giao việc theo ca.** Thủ kho giao cho tài khoản đang hoạt động và có quyền trên kho. Việc lưu ca, hạn, hướng dẫn và nguồn chứng từ hoặc việc bổ sung POG. Nhân viên bắt đầu, xác nhận hoàn tất hoặc báo ngoại lệ. Việc giao trùng cùng nguồn đang mở bị chặn. Cập nhật và hủy có kiểm tra phiên bản, kết quả và nhật ký.
- **Kiểm kê luân phiên.** Đặt ngày đầu tiên và số ngày giữa hai đợt theo khu. Khi đến hạn, người có quyền lập phiếu nháp hai vòng từ lịch. Bước chụp tồn, phân công và ghi sổ dùng quy trình GĐ8. Lịch tránh tạo phiếu trùng, giữ lịch sử phiếu hủy và tính kỳ kế từ ngày hạch toán của phiếu đã ghi sổ.

### Quyết định áp dụng cho bản đầu

- Bật QC cho từng vật tư. Mã lô nội bộ mới được dùng cho từng đợt nhập cần QC, để đợt nhận sau đi qua kiểm tra riêng. Lô QC đã tồn tại không được dùng lại khi nhập mua. Phiếu nhập có hồ sơ QC xử lý sai bằng chứng từ điều chỉnh hoặc trả nhà cung cấp. Kết quả lần này áp dụng cho toàn lô.
- Tham chiếu bằng chứng lưu số biên bản hoặc chứng nhận. Tiêu chí kiểm nhập theo nghiệp vụ của doanh nghiệp.
- Giao việc quản lý tiến độ thực địa; các phiếu nguồn vẫn đi qua quy trình ghi sổ tương ứng. Một nguồn có tối đa một việc đang mở. Lịch luân phiên áp dụng theo khu, mỗi khu có một lịch hoạt động. Khi dừng lịch, phiếu đã lập tiếp tục được xử lý qua luồng kiểm kê.

### Kiểm thử và bản thử trên Windows

- 143/143 ca kiểm thử đạt và build thành công. Kiểm thử từ đơn mua đến ghi sổ nhập, chặn xuất khi lô đang chờ kiểm hoặc không đạt, ghi sổ xuất sau kết luận đạt, chặn đổi trạng thái bằng danh mục, chặn nhập lại mã lô và phân quyền QC theo kho. Nâng bản sao từ migration `018` lên `019` giữ dữ liệu sổ kho, số dư, hồ sơ kiểm kê và lô.
- [Mở Kiểm tra chất lượng](http://127.0.0.1:4193/catalog/incoming-quality) trên bản thử địa chỉ cục bộ. Tài khoản mẫu `qc_g9` có quyền kiểm tra tại kho NVL. Lô `QC-A` đã đạt, `QC-B` không đạt, `QC-C` đang chờ để thực hành. Đã mở màn và biểu mẫu trên Chrome, kiểm tra cả ba trạng thái bằng API.
- Bản thử GĐ9 cổng 4194 có [Việc kho](http://127.0.0.1:4194/warehouse/tasks) với việc cất lô `QC-A` và [Lịch kiểm kê](http://127.0.0.1:4194/warehouse/cycle-count) cho khu `Z1` kho NVL, chu kỳ mẫu 14 ngày. Tài khoản `keeper_g5` đóng vai thủ kho và `staff_g5` nhận việc. Dữ liệu tách riêng từ bản sao GĐ9 QC. Khởi động lại từ thư mục GĐ9 bằng `node node_modules/.gd8-preview/serve-gd9-operations.mjs`.
- Build thành công và 145/145 ca kiểm thử đạt. Chrome xác nhận thủ kho mở hai màn và nhân viên thấy việc được giao. Kiểm thử API kiểm tra phân quyền, chặn giao trùng, lưu ngoại lệ, lập lại phiếu khi phiếu lịch bị hủy và tính kỳ sau khi phiếu ghi sổ. Nâng bản sao từ migration `019` lên `020` giữ số dòng sổ kho và qua kiểm tra toàn vẹn.

### Truy xuất, giữ hàng và đề nghị mua NVL

- **Phạm vi thu hồi lô.** Tìm theo mã hàng và số lô. Truy theo phát sinh lô NVL đã xuất cho lệnh sản xuất và lô thành phẩm đã nhập của lệnh, kể cả chuỗi qua nhiều lệnh. Hiển thị tồn từng ô, phiếu giao, khách nhận, số đã trả và số còn ngoài kho trong phạm vi được cấp quyền. Thành phẩm cùng lệnh là phạm vi cần xác minh khi doanh nghiệp chưa ghi dữ liệu theo mẻ. Đây là màn xác định phạm vi ảnh hưởng.
- **Giữ hàng.** Người được cấp quyền chọn kho, ô và lô còn khả dụng, số lượng đơn vị chính, đơn bán hoặc lệnh sản xuất đã duyệt và ngày hết hạn. Giới hạn theo tồn và nhu cầu còn lại. Xuất đúng nhu cầu và đúng vị trí làm giảm số giữ. Nhả giữ theo hạn, trạng thái nhu cầu hoặc thao tác có lý do. Kiểm tra phần tồn đã giữ tại lưu, gửi duyệt và ghi sổ. Trường hợp cần điều chỉnh tồn vật lý có xung đột phải xử lý lượt giữ liên quan trước.
- **Đề nghị mua NVL.** Tổng hợp nhu cầu còn lại từ LSX đã duyệt theo kho và ngày hạch toán của lệnh trong kỳ được chọn. Trừ tồn hiện có đủ điều kiện sử dụng và phần mua đã duyệt có đích về kho, ngày dự kiến nằm trong kỳ. Lập lại số thiếu tại lúc tạo đơn mua nháp. Đơn tạo từ kế hoạch lưu liên kết kho và phải nhập về kho đó. Đơn mua chưa có thông tin phân bổ kho không được tính là nguồn về kho.
- Quyết định bản đầu là người có quyền chủ động lập lượt giữ. Đơn bán và LSX áp dụng cùng một nguyên tắc tồn đã giữ trước dành cho nhu cầu hợp lệ. Cần nghiệm thu với dữ liệu mẻ, ưu tiên giao hàng và ngày cần NVL thực tế trước khi dùng chính thức.
- Bản thử cục bộ cổng 4195 có ba màn [Phạm vi thu hồi lô](http://127.0.0.1:4195/warehouse/recall), [Giữ hàng](http://127.0.0.1:4195/warehouse/reservations) và [Đề nghị mua NVL](http://127.0.0.1:4195/warehouse/material-needs). Tra `PP-TRACE / LO-MAU` để thấy lô thành phẩm `TP-MAU`, 3 đơn vị đã giao, 1 trả lại và 2 còn ngoài kho. Chọn kho `HH` để thấy 3 đơn vị đang giữ cho `DBH-MAU` và đề nghị mua thêm 8 đơn vị `PP-GD9`. Khởi động lại từ thư mục dự án bằng `node node_modules/.gd8-preview/serve-gd9-decisions.mjs`.
- Đã mở ba màn trong Chrome và kiểm thử API. Build đạt, 148/148 ca kiểm thử đạt. Nâng bản sao từ `020` lên `021` giữ nguyên sổ, tồn, lô, kiểm kê, việc kho, lịch kiểm kê và hồ sơ QC, đồng thời qua kiểm tra toàn vẹn SQLite.

## GĐ8 – Sơ đồ kho, POG và kiểm kê hai vòng (27/11/2026, Codex, nhánh `gd8-so-do-pog-kiem-ke`)

- Đã lập [yêu cầu, thứ tự triển khai và tiêu chí nghiệm thu](yeu-cau/gd8-so-do-pog-kiem-ke.md). GĐ8 dựa trên bản GĐ7 đang chạy cục bộ. Hạng mục đầu tiên là xử lý lỗi giao diện và bộ chọn mặt hàng tìm được khi rà soát GĐ7.
- Đề xuất thí điểm ở một khu. Dùng PNG hoặc JPEG mặt bằng làm nền, gắn mã vị trí hiện hữu trên web, tách kết quả từng vòng đếm khỏi phê duyệt xử lý chênh lệch. Cần chốt kho, khu, mặt bằng thực tế và danh sách người tham gia trước khi kiểm thử tại kho.
- Đã sửa cấu hình bảng Mua hàng, Bán hàng và Hóa đơn. Dùng bộ chọn mặt hàng tìm và phân trang trên máy chủ ở các form và báo cáo liên quan. Cây kho có kiểm tra phạm vi kho.
- Có **Hàng hóa và kho → Sơ đồ kho → chọn kho → Sơ đồ nền**. Tải PNG hoặc JPEG tối đa 4 MB, gắn vùng với mã hiện hữu, đặt cửa, lối thoát và mũi tên, xem trước rồi xác nhận có lý do. Migration `016` lưu ảnh và phiên bản riêng, chặn xác nhận khi bản nền đã đổi. Bản in lấy phiên bản đã xác nhận. Bản nháp tồn tại trong cửa sổ đang chỉnh. Thao tác sơ đồ chỉ cập nhật vị trí hiển thị.
- POG hiển thị các ô nguồn đủ điều kiện, lượng đề xuất theo từng ô và lượng còn thiếu. Khi thêm hàng phát hiện trong kiểm kê, chọn ô thực tế thuộc phạm vi thay vì dùng bộ lọc dành cho cất hàng POG.
- Chạy `npm test -w server -- --maxWorkers=3 --minWorkers=1`, đạt 140/140. Build đạt. Đã dùng Chrome với dữ liệu mẫu 500 mã để mở ba phân hệ đã sửa, chọn mã ngoài trang đầu, tải ảnh, gắn khu, xác nhận phiên bản, mở báo cáo khu và kiểm tra cửa sổ in ở khổ tablet 768 × 1.024. Sao lưu và phục hồi SQLite trên bản sao giữ được ảnh nền, phiên bản sơ đồ, số dư và sổ kho.
- **GĐ8C.** Migration `017` lưu riêng bốn lượt gồm đếm và hội đồng xác minh của mỗi vòng. Có phân công, phiếu PDF đếm mù, tệp phiếu đã ký, bảng đối chiếu PDF/Excel, giao tìm hàng và xác nhận số cuối. Phiếu đã chụp tồn dùng mốc chung. Dòng chưa đếm khác với đã đếm bằng 0. Phân quyền kho áp dụng cho phiếu, hồ sơ và tệp.
- Mỗi phiếu thử có một nhóm mỗi vòng với một tài khoản nhập số đếm. Chữ ký lưu kèm bản quét PDF/PNG/JPEG. Phiếu cũ tiếp tục dùng luồng cũ. Bảng đối chiếu chỉ hiện giá cho người được quyền **Tính giá xuất kho → Xem**. Hồ sơ hai vòng dùng đường nhập riêng và chặn gửi ghi sổ từ luồng kiểm kê cũ.
- `npm test` đạt 141/141 và build đạt. Trên bản sao dữ liệu mẫu, migration `017` giữ nguyên sổ kho, tồn, chi tiết kiểm kê cũ và phiên bản sơ đồ. Chrome chạy trọn phiếu `KK2026-00011` với hai tài khoản đếm, một tài khoản hội đồng, phiếu PDF đếm mù, hai bản ký mẫu, xuất Excel, giao tìm hàng và xác nhận số cuối. Vòng 1 chạy ở khổ tablet mô phỏng 768 × 1.024. Kiểm thử API xác nhận hai vòng và xử lý tìm hàng chưa tạo dòng sổ kho.
- **GĐ8D.** Migration `018` lưu các bản biên bản sử dụng số cuối đã xác nhận. Hội đồng có thể ghép ô thiếu với ô thừa cùng mã, lô để lập chuyển vị trí. Kế toán kho kiểm tra, giám đốc duyệt rồi hệ thống mới ghi sổ. Từ chối giữ phiên bản và lý do. Cùng một người không được xử lý hai cấp, kể cả khi có cả hai vai trò. ADMIN xem biên bản và lịch sử theo quyền hệ thống.
- Khi duyệt, kiểm tra lại kỳ, tồn tại ngày chốt và quy tắc ghi sổ. Chứng từ, liên kết, số kiểm kê xác nhận và nhật ký lưu trong cùng giao dịch. Có PDF biên bản và mã chứng từ liên kết. Hai vai trò duyệt cần quyền xem và duyệt Kiểm kê, xem Tính giá xuất kho và được cấp kho tương ứng.
- Kiểm thử GĐ8D đối chiếu Tồn theo vị trí và Nhập–Xuất–Tồn sau khi ghi cả chuyển vị trí, nhập thừa và xuất thiếu. Kiểm tra từ chối và lập lại biên bản, hai người duyệt riêng, kỳ khóa, ô đích bị khóa, hoàn tác và gửi duyệt lặp. Trên Chrome, phiếu mẫu `KK2026-00011` chạy qua hội đồng, kế toán và giám đốc trên tablet mô phỏng, sinh `XK2026-00031` và tải được PDF. Thử nâng từ `017` lên `018` trên bản sao, đối chiếu sổ kho, tồn và hồ sơ hai vòng trước và sau nâng cấp.
- Build thành công. Bộ kiểm thử hồi quy đạt 142/142 với hai worker và thời gian chờ mở rộng sau khi một lượt chạy đồng thời với build chạm ngưỡng thời gian ở các ca cũ.
- **Hoàn thiện danh sách việc POG.** Tab **Việc cần xử lý** gom hàng sai ô, ô dưới mức tối thiểu và hàng chờ xếp. Hàng sai ô được đưa lên trước, ô cần bổ sung sắp theo mức thiếu so với tối thiểu, hàng chờ xếp sắp theo số ngày chờ. Chi tiết hiển thị vị trí thực tế, POG đích, sức chứa và nguồn theo lô. Việc bổ sung cho phép mở nháp chuyển vị trí có số lượng giới hạn theo sức chứa còn lại. Phiếu nháp dùng chung quy trình lưu, duyệt và ghi sổ hiện hành.
- **Bản thử tổng hợp GĐ8.** Trên kho mẫu `HH-TD`, mã `POG-TD-01` hiển thị đủ ba nhóm việc. Kiểm tra Chrome máy tính và tablet giả lập thấy hai nguồn gợi ý 4 và 3 đơn vị, còn thiếu 3 đơn vị. Mở nháp điền 7 đơn vị mà chưa phát sinh chứng từ hoặc dòng sổ. Xem được ô `TD-A-03` qua sơ đồ mẫu, kiểm tra biên bản `KK2026-00011` đã ghi sổ và tải PDF. Phục hồi SQLite trên bản sao đối chiếu khớp 12 bảng nghiệp vụ, gồm tồn, sổ kho, ảnh sơ đồ, số đếm, tệp phiếu đã ký và biên bản.
- Build và 142/142 ca kiểm thử đạt. Bản thử tổng hợp tại `http://127.0.0.1:4189/catalog/pog-ops`. Tìm `POG-TD-01` để xem các luồng mẫu.
- Chủ dự án chọn tiếp tục với dữ liệu mẫu. Nghiệm thu thực địa sẽ đối chiếu sơ đồ với tem và đường đi tại khu kho được chọn, kiểm đếm có chữ ký và xử lý chênh lệch theo vai trò đã cấu hình.

### Nghiệm thu trọn đợt trên khu A mẫu, kho HH-TD

Ngày 27/11/2026, chạy phiếu `KK2026-00012` trên bản sao độc lập của dữ liệu mẫu. Kiểm tra ảnh sơ đồ phiên bản 1 và các mã ô `TD-A-01`, `TD-A-02`, `TD-A-03`. Hai nhóm khác nhau tải phiếu đếm mù và nộp hai PDF có nội dung chữ ký mô phỏng. Hội đồng xác minh sau từng vòng, giao tìm hàng và chốt số cuối. Kế toán xem được đơn giá và giá trị, tài khoản đếm và tài khoản hội đồng trong kịch bản không được cấp quyền xem giá.

| Ô | Mã hàng | Tồn sổ | Số xác nhận | Chênh lệch |
| --- | --- | ---: | ---: | ---: |
| TD-A-01 | POG-TD-01 | 4 | 0 | −4 |
| TD-A-02 | POG-TD-01 | 3 | 3 | 0 |
| TD-A-03 | POG-TD-01 | 0 | 2 | +2 |
| TD-A-02 | POG-TD-02 | 0 | 1 | +1 |

- Hệ thống chặn lập biên bản khi chưa xác nhận số cuối. Kế toán kiểm tra trước, giám đốc duyệt sau. Sau khi duyệt, hệ thống sinh `CK2026-00011` chuyển 2 đơn vị sai vị trí, `NK2026-00062` nhập 1 đơn vị thừa và `XK2026-00032` xuất 2 đơn vị thiếu. Trước phê duyệt cuối, sổ kho không phát sinh. Gửi duyệt lại giữ nguyên bộ chứng từ.
- Tồn cuối từ 7 xuống 6 đơn vị, giá trị tạm 7.200 đồng; báo cáo Tồn theo vị trí và Nhập–Xuất–Tồn khớp sổ. Phiếu chuyển có chênh lệch ròng bằng 0 cả về lượng và giá trị. Việc POG của `POG-TD-01` từ hai ô sai và một ô cần bổ sung còn một ô sai tại `TD-A-02`. Kiểm tra tải lại hai phiếu có chữ ký mô phỏng, Excel đối chiếu, PDF biên bản và toàn vẹn SQLite.
- [Mở hồ sơ đã ghi sổ tại cổng thử 4190](http://127.0.0.1:4190/warehouse/stocktake?open=14) bằng tài khoản demo hiện có. Cổng 4189 vẫn dùng dữ liệu thực hành ban đầu. Build đạt; 142/142 ca hồi quy đạt.
- Phạm vi đợt mẫu gồm một khu, ba ô và hai mã hàng không quản lý lô. Khi có khu thật, cần xác nhận vị trí kệ, tầng và ô sàn, đối chiếu nhãn chữ tại chỗ, dùng hàng có lô nếu khu có quản lý lô, kiểm tra trên thiết bị thực tế và hoàn tất bộ phiếu ký thật.

### Kiểm thử bổ sung hàng theo lô, kệ và ô sàn

- Trên cơ sở dữ liệu kiểm thử độc lập, sơ đồ khu A gắn kệ `K03` và ô sàn `HH-A-S05`. Phiếu đếm mù PDF nay ghi rõ tầng, ví dụ `A / K03 / T2 / HH-A-K03-T02-O04`. Nhãn chữ kệ và ô vẫn in được trong kho được cấp quyền. Yêu cầu in có vị trí thuộc kho ngoài quyền bị từ chối, kể cả khi gửi chung với vị trí được cấp quyền.
- Kiểm thử hai nhóm đếm, hội đồng xác minh và kế toán, giám đốc xử lý chênh lệch. Chuyển 3 đơn vị lô `LO-A` từ kệ sang ô sàn và xuất điều chỉnh 2 đơn vị thiếu cùng lô. Lô `LO-B` dù cùng mã hàng vẫn bị chặn ghép với `LO-A`; 2 đơn vị thừa của lô này được nhập riêng, cùng 1 đơn vị của mã hàng khác.
- Tồn cuối theo sổ là 11 đơn vị, trong đó 2 đơn vị `LO-B` tra được tại đúng ô sàn. Kiểm thử ghi sổ đúng một lần và đối chiếu báo cáo khớp sổ. Ca kiểm thử tại `server/tests/gd8Minutes.test.js`. Build đạt, 142/142 ca kiểm thử đạt. Nghiệm thu thực địa chờ chọn khu kho.
- Đã mở bản thử trên Windows tại cổng 4191, dùng SQLite riêng. [Phiếu KK2026-00001](http://127.0.0.1:4191/warehouse/stocktake?open=1) đã ghi sổ với ba chứng từ liên kết. [Sơ đồ khu A](http://127.0.0.1:4191/catalog/layout?warehouseId=1) mở qua nút **Sơ đồ nền**. [Tồn theo vị trí](http://127.0.0.1:4191/reports?tab=by-location) có thể lọc `LO-B` để thấy 2 đơn vị tại `HH-A-S05`. Tài khoản thử `demo-kho-lo` xem hồ sơ, PDF biên bản và Excel. Tài khoản `hoi-dong` xem được cả hai bản đếm có xác nhận mô phỏng.
- Kiểm tra trên Chrome đã mở được phiếu, ảnh sơ đồ, báo cáo có lô và màn chi tiết ở khổ tablet mô phỏng 768 × 1.024. Kiểm tra tải hai bản đếm PDF, PDF biên bản và Excel đối chiếu bằng tài khoản tương ứng.
- Khởi động lại bản thử từ thư mục GĐ8 bằng `node node_modules/.gd8-preview/serve-lot-pilot.mjs` với bộ dữ liệu mẫu cục bộ hiện có. Bản thử dùng địa chỉ máy Windows đang chạy dự án.

### Bài thực hành GĐ8 từ phân công đến ghi sổ

[Mở phiếu KK2026-00002 tại cổng 4192](http://127.0.0.1:4192/warehouse/stocktake?open=2). Bản thực hành dùng SQLite và phiên đăng nhập riêng. Phiếu đã chụp tồn kho HH, khu A, đang chờ phân công vòng 1. Có bốn dòng đếm và chưa phát sinh dòng sổ cho phiếu.

1. Đăng nhập `hoi-dong`, chọn **Phân công vòng đếm**. Giao vòng 1 cho `nhom-dem`, vòng 2 cho `nhom-dem-hai`, nhập họ tên nhóm và kho làm việc.
2. Mỗi nhóm dùng tài khoản đã phân công, vào lại phiếu, tải **In phiếu đếm mù (PDF)**, nhập số đếm và tải bản xác nhận mô phỏng lên. Sau mỗi vòng, `hoi-dong` xác minh lượt vừa đếm. Có thể dùng cùng bộ số thực hành dưới đây cho cả bốn lượt.
3. Sau lượt xác minh thứ hai, `hoi-dong` giao tìm ba dòng lệch cho `nhom-dem`. Nhóm ghi kết quả và số đã kiểm lại, hội đồng xác nhận số cuối rồi lập biên bản.
4. Ghép 1 đơn vị `HH1 / LO-A` từ ô kệ thiếu sang ô sàn thừa. Giải trình còn thiếu 2 đơn vị `LO-A` và thừa 1 đơn vị `LO-B`. `ke-toan` kiểm tra trước, `giam-doc` phê duyệt sau.

| Vị trí | Mã hàng | Lô | Số đếm thực hành |
| --- | --- | --- | ---: |
| HH-A-K03-T02-O04 | HH1 | LO-A | 2 |
| HH-A-S05 | HH1 | LO-A | 4 |
| HH-A-S05 | HH1 | LO-B | 3 |
| HH-A-S05 | HH2 |  | 1 |

Đích kiểm tra là 3 chứng từ chuyển 1, nhập thừa 1 và xuất thiếu 2, tồn cuối 10 đơn vị. Đã chạy trọn kịch bản trên bản sao kiểm thử và mở biểu mẫu phân công trên Chrome. Cổng 4192 còn ở bước chuẩn bị để người dùng tự làm. Cổng 4191 giữ hồ sơ mẫu đã ghi sổ để tra cứu. Khởi động lại cổng 4192 bằng `node node_modules/.gd8-preview/serve-lot-training.mjs --serve` từ thư mục GĐ8.

### Nhập số đếm trên tablet

- Ở khổ hẹp dưới 992 px, mỗi dòng đếm hiển thị mã hàng, vị trí, lô và hạn dùng ngay phía trên ô nhập. Ô nhập mở bàn phím số, dùng nhãn gồm cả mã lô khi có. Màn rộng dùng bảng. Số đang nhập giữ được khi chuyển khổ màn hình hoặc đổi trang. Dòng hàng phát hiện mới mở ở đúng trang chứa dòng vừa thêm.
- Đã thử trên Chrome mô phỏng 768 × 1.024 và màn rộng 1.366 × 900 với bản sao độc lập của phiếu `KK2026-00002`. Trong cùng ô sàn, nhập `LO-A = 0`, `LO-B = 3`, để trống hai dòng khác, đổi khổ màn hình rồi tải tệp xác nhận mẫu và lưu. Lượt đếm chỉ ghi hai dòng đúng lô và chuyển bước hội đồng xác minh. Build đạt, 142/142 ca kiểm thử đạt. Cổng 4192 đã phục vụ giao diện mới.

## GĐ7 – Dashboard, Biểu đồ kho, Tra cứu chứng từ và dữ liệu mẫu (26/11/2026, Codex, nhánh `gd7-dashboard-tra-cuu`)

**Sửa ngày chốt (27/11/2026).** Các chỉ số còn tồn, dưới tồn tối thiểu và lô sắp hết hạn tính từ sổ kho đến cùng ngày chốt với giá trị NXT. Ca hồi quy lập và ghi sổ phiếu nhập ngày tương lai, xác nhận chỉ số giữ nguyên trước ngày hạch toán và cập nhật đúng từ ngày đó.

**Nghiệm thu kỹ thuật (27/11/2026).** Kỳ mẫu 10/2026 chạy trọn từ số dư đầu kỳ đến tính giá, khóa sổ. Giá trị nhập, xuất và tồn cuối khớp báo cáo NXT ở tổng quan và bốn kho. Bổ sung tìm theo mã hàng trong Tra cứu chứng từ và hiển thị ngày chốt của tháng đang chọn trên Dashboard tổng quan. Chrome giả lập chạm đạt hai khổ tablet. Đã thử sao lưu và khôi phục trên cơ sở dữ liệu mẫu. `npm test` đạt 138/138 và `npm run build` đạt. Còn kiểm tra tablet thật trước khi dùng qua mạng nội bộ. Xem [biên bản nghiệm thu GĐ7](review/gd7-lan1.md).

**Triển khai cục bộ trên Windows (27/11/2026).** Bản `f67d960` cài độc lập trong `gd7-local/f67d960`, chạy tại `http://127.0.0.1:3001`. Dùng SQLite, tệp đính kèm và cấu hình phiên của hệ thống hiện tại. Cơ sở dữ liệu đã ở migration `015`, đủ các migration của bản cài. Bản sao trước triển khai ở `gd7-local/rollback/warehouse-before-gd7.sqlite` qua kiểm tra toàn vẹn và khóa ngoại. Trang đăng nhập, Dashboard, Tra cứu và `/api/health` đều tải được. API Dashboard và Tra cứu chặn yêu cầu chưa đăng nhập. Khi cần khởi động lại, từ thư mục gốc chạy `node gd7-local/start-gd7.mjs`.

### Kiểm tra tích hợp GĐ6D (27/11/2026)

- Nhánh `gd7-tich-hop-gd6d` kết hợp bản đồng bộ lockfile GĐ6D và bản sửa ngày chốt GĐ7. Giữ bài kiểm thử nhãn vị trí chữ của GĐ6D. `npm ci` đã cài mới trên nhánh tích hợp, `npm test` đạt 137/137 và `npm run build` đạt.
- Lượt chạy cuối với `npm test -w server -- --maxWorkers=3 --minWorkers=1` đạt 137/137. Trước đó một lượt chạy song song khi máy đang tải cao chạm ngưỡng 5 giây ở ca tính giá GĐ6, ca này đạt ở lần chạy lại.
- Thử nâng cấp `014` → `015` trên bản sao của dữ liệu demo. Nội dung 12 bảng được đối chiếu, gồm 668 dòng sổ kho, giữ nguyên. SQLite kiểm tra toàn vẹn và khóa ngoại đạt. Tồn theo vị trí, Nhập – Xuất – Tồn và Dashboard khớp ngày chốt ở cả bốn kho.
- Kiểm tra qua HTTP ở bản xem thử gồm các đường dẫn giao diện, quyền kho, tra cứu theo phạm vi, chặn xuất khi thiếu quyền, đọc Excel và mở PDF.
- Kiểm tra bằng Chromium giả lập thao tác chạm ở 768 × 1.024 px và 1.024 × 768 px. Cả hai khổ đều đạt các luồng điều hướng, chọn tháng và kho trên biểu đồ, tìm và lọc 24 hóa đơn mẫu, tải Excel, cuộn ngang trong bảng, mở và đóng hóa đơn, và xem báo cáo Tồn theo vị trí có đối chiếu khớp NXT. Danh sách loại chứng từ được mở rộng để đọc tên dài và có thể tìm theo tên loại. Nhánh tích hợp chờ nghiệm thu.
- Đo trực tiếp hàm Dashboard với 500 mã, 24 kỳ đã khóa và 836 dòng sổ, mỗi chế độ 30 lượt sau làm nóng. p95 tổng quan 102,3 ms, p95 theo kho 136,5 ms. Giữ cách tổng hợp hiện tại. Số dư bao bì của bộ sinh mẫu được tính theo số tháng để chạy đủ 24 kỳ, cấu hình mẫu 12 kỳ vẫn có 35 đơn vị bao bì đầu kỳ.

### Đã làm

- Dashboard (MH02) hiển thị ngày chốt và biểu đồ giá trị nhập, xuất, tồn cuối từng tháng từ báo cáo NXT, có nhãn giá tạm. Tab Kho → Biểu đồ (MH15) dùng cùng biểu đồ cho từng kho được phân quyền, kèm giá trị tồn, số mã còn tồn, số chứng từ chờ duyệt, số mã dưới tồn tối thiểu và số lô sắp hết hạn. Theo yêu cầu ngày 27/11/2026, chuyển trang Dashboard sang bố cục tập trung vào biểu đồ bằng cách bỏ hàng thẻ chỉ số phía trên.
- Tổng hợp → Tra cứu chứng từ (MH27) dùng `GET /api/documents/search` để tìm theo số chứng từ, mã hàng hoặc diễn giải và lọc theo loại, kho, trạng thái, ngày hạch toán. Kết quả phân trang, mở đúng form, có xuất Excel khi có quyền. API kiểm tra đồng thời quyền Tra cứu, quyền xem loại chứng từ và quyền kho.
- `npm run seed:demo` sinh riêng `server/data/demo.sqlite` qua các API nghiệp vụ. Có 10 người dùng thuộc đủ 9 vai trò, 4 kho, 12 khu, 96 ô, 500 mã hàng, định mức, tồn đầu và 12 tháng giao dịch. Có nhập mua nhiều lần, trả nhà cung cấp, sản xuất, chuyển kho và xử lý chênh lệch, lắp ráp, bán và nhận trả hàng, hóa đơn, kiểm kê, tính giá và khóa sổ. Kỳ đang mở có phiếu chờ duyệt.
- Kiểm thử tự động `server/tests/gd7.test.js` chạy một tháng từ số dư đầu kỳ đến khóa sổ, đối chiếu số lượng tồn từng kho/ô/mã/lô với sổ kho, so biểu đồ với báo cáo NXT, kiểm tra biên bản, phân trang, xuất Excel và quyền kho.
- Ca cũ nhập Excel và kết xuất 31 nhãn QR bị treo khi chuyển PDF qua socket nội bộ trên Windows. Ca này vẫn nhập dữ liệu qua API, rồi kiểm tra 31 nhãn và 2 trang trên PDF do cùng hàm kết xuất của API tạo. Ca kiểm quyền in vẫn đi qua HTTP.
- Ca GĐ6C tìm phiếu ngoài trang đầu kiểm tra số chứng từ mới hơn trực tiếp trong bộ dữ liệu thử trước khi gọi API tìm kiếm. Việc này giữ cả hai kiểm tra nghiệp vụ và tránh lỗi socket ngắt khi tải 100 phiếu chỉ để kiểm chứng vị trí của dữ liệu mẫu.
- Ca Excel 5.001 dòng kiểm tra tệp do cùng hàm xuất đang dùng ở API tạo ra, tránh phụ thuộc socket nội bộ khi chuyển tệp lớn trong bộ test. Ca API xuất Excel và kiểm quyền thông thường vẫn chạy qua HTTP.
- Xác minh ngày 27/11/2026, `npm test` đạt 129/129 và `npm run build` thành công. SQLite của dữ liệu mẫu qua kiểm tra toàn vẹn, khóa ngoại và đối chiếu toàn bộ tồn theo kho, ô, mã, lô với sổ kho.

### Quyết định tự đưa ra – cần xác nhận

- Dùng giá trị tiền đồng cho biểu đồ; các mã có đơn vị cơ sở khác nhau được tính riêng trong báo cáo NXT. Biểu đồ có 12 tháng kết thúc ở tháng được chọn. Chỉ số trên đầu hiển thị theo ngày hiện tại tại Việt Nam.
- Lô sắp hết hạn là lô còn tồn và hết hạn trong 30 ngày tính cả hôm nay. Với người dùng chỉ có quyền trên một số kho, cảnh báo dưới mức tối thiểu xét mã có số liệu tồn ở phạm vi đó hoặc được gán kho mặc định trong phạm vi đó. Chỉ số chờ duyệt đếm chứng từ người dùng có quyền xem.
- Khi chọn một kho trong Tra cứu, kết quả gồm chứng từ có kho trực tiếp hoặc có kho đích tương ứng. Đơn mua, đơn bán và hóa đơn có thể tra cứu trong chế độ Tất cả kho theo quyền riêng của từng phân hệ.
- GĐ7 làm trong checkout riêng từ `main` tại `f21b9f2`. Workspace đang làm GĐ6D được giữ nguyên. Cần kiểm tra lại cửa sổ tra cứu và bố cục sau khi tích hợp GĐ6D.

### Cách kiểm tra thủ công

1. Khởi động với `DB_PATH=data/demo.sqlite`. Vào Dashboard, chọn một tháng đã khóa và đối chiếu ba số trên biểu đồ với báo cáo NXT cùng tháng. Chọn một kho tại Kho → Biểu đồ để xác nhận thay đổi phạm vi.
2. Vào Tổng hợp → Tra cứu chứng từ, tìm `DEMO/`, lọc loại Hóa đơn và mở một kết quả. Tải Excel và đối chiếu số dòng theo bộ lọc. Với `demo-staffgoods`, kiểm tra danh sách chỉ chứa chứng từ của kho hàng hóa hoặc chuyển đến kho này.
3. Ở độ rộng 768 px và 1.024 px, kiểm tra thanh điều hướng, chọn kho/tháng, bấm một cột biểu đồ, cuộn bảng kết quả, mở chứng từ và xem báo cáo Tồn theo vị trí. Các bước này đã chạy đạt trong Chromium giả lập thao tác chạm.
## GĐ10 – Quét mã QR qua Webcam laptop và tệp ảnh QR (27/11/2026, Gemini, nhánh `gd10-quet-qr-webcam-anh`)

### Đã làm
- **Migration mới `016_gd10_qr_webcam_image.sql`** (giữ nguyên `001_`–`015_`):
  - Tái sử dụng bảng `qr_scan_logs` (đã giữ lại từ GĐ6D) và bổ sung cột `source` (`webcam` | `image` | `usb` | `manual`, mặc định `'manual'`) cùng các chỉ mục tra cứu theo người quét và nguồn quét; giữ nguyên dữ liệu lịch sử cũ.
- **API giải mã, sinh ảnh/tem QR khổ lớn & nhật ký (`server/src/modules/qr/schema.js`, `service.js`, `routes.js`):**
  - `GET /api/qr/resolve/:code`: giải mã đủ 5 định dạng ngắn gọn tối ưu cho Webcam laptop (`LOC:<kho>/<ô>`, `RCK:<kho>/<kệ>`, `ITM:<mã hàng>`, `LOT:<mã hàng>/<lô>`, `DOC:<số chứng từ>` hỗ trợ `NK/XK/CK/LR/DK/DMH/DBH/LSX/KK`) và mã trần không prefix; kiểm tra chặt quyền chức năng & quyền kho (`BR17` – trả `403`, không rò rỉ dữ liệu ngoài quyền); lọc tồn kho trả về theo phạm vi kho được cấp; ghi đầy đủ mọi lượt quét (`confirmed`, `warning`, `error`) vào `qr_scan_logs` kèm `source` và `ip`.
  - `POST /api/qr/generate-png`: sinh ảnh PNG QR sắc nét (420×420 px, mức sửa lỗi `M`/`Q`) cho đối tượng trong phạm vi quyền để tải về kiểm thử trực tiếp trên máy tính; ghi nhật ký `QR_GENERATE` trong `audit_logs`.
  - `POST /api/qr/generate-sheet`: sinh tờ PDF A4 (2 × 3 tem/trang, mỗi hình QR kích thước **6 × 6 cm** > 5 × 5 cm tối thiểu) font DejaVu tiếng Việt giúp Webcam laptop dễ lấy nét.
  - `GET /api/qr/logs` & `GET /api/qr/targets`: tra cứu lịch sử quét (ADMIN/`SYS_AUDIT:view` xem tất cả, tài khoản thường chỉ xem lượt quét của chính mình) và danh sách đối tượng trong phạm vi quyền để tạo nhanh ảnh QR mẫu.
- **Giao diện quét QR 2 chế độ & tạo ảnh QR mẫu trên máy tính/laptop:**
  - `client/src/components/QrScannerModal.jsx`: dùng chung toàn ứng dụng với **Chế độ 1 (Chính) – Quét bằng Webcam laptop** (chọn thiết bị camera, tự tắt và giải phóng luồng camera sạch ngay khi quét xong / chuyển tab / đóng hộp thoại), **Chế độ 2 (Dự phòng) – Quét từ tệp ảnh QR** (`.png`, `.jpg`, `.jpeg`, `.webp` giải mã thật bằng `Html5Qrcode.scanFile`), và ô nhập chung hỗ trợ **máy quét QR USB cầm tay** hoặc nhập tay.
  - `client/src/modules/catalog/QrToolsTab.jsx` (**Hàng hóa và kho → Quét & Tạo mã QR**): mở nhanh hộp thoại quét, xem trước & tải ảnh PNG mẫu, in tờ PDF tem QR 6×6 cm và xem bảng lịch sử quét `qr_scan_logs` theo nguồn/kết quả.
  - Gắn nút **Quét QR** trên thanh đầu trang (`MainLayout.jsx`), nút **Quét QR điền dòng** khi lập/sửa phiếu kho (`InventoryDocModal.jsx`), nút **Quét QR chọn ô nhận** trong hộp thoại Nhận chuyển kho (`CK receive`), và nút **Quét QR đếm nhanh** trong Kiểm kê (`StocktakeModal.jsx` – quét `LOC:` lọc ô đang đếm, quét `ITM:`/`LOT:` nhảy thẳng tới ô nhập SL thực tế hoặc mở sẵn thêm dòng phát hiện ngoài sổ). Không nới lỏng bất kỳ kiểm tra POG (`BR-PG1`, `BR-PG2`), bảo quản (`BR-ST1`), lô hết hạn (`BR-L2`) hay duyệt 2 cấp nào.
  - **Nhóm 2 – QR mở nhanh chứng từ giấy (`DOC:`):** mẫu PDF **01-VT** và **02-VT** (`server/src/modules/reports/export.js`) nhúng mã QR `DOC:<số phiếu>` ở góc trên trái để quét mở thẳng chứng từ trên phần mềm.
  - **Thiết kế lại Sơ đồ kho trực quan (`WarehouseOpsFlowView.jsx`, `WarehouseLayoutTab.jsx`):** chế độ mặc định **Luồng kho & Tác vụ** (4 thẻ KPI, 3 làn `Đầu vào → Lưu trữ Kệ Tầng×Ngăn → Đầu ra/Cảnh báo`, 4 chế độ tác vụ WMS: *Tổng quan / Putaway / FEFO / Soát rủi ro*, bảng Chi tiết Ô & thao tác Nhập/Xuất/Chuyển/Tải QR trực tiếp bên phải) và nối thẳng từ Quét QR (`?warehouseId=...&binId=...`) tự cuộn & mở đúng ô; giữ nguyên chế độ **Mặt bằng tỷ lệ (Excel)**.
  - **Chuẩn hóa giao diện Quy hoạch vị trí (POG) (`PogOpsTab.jsx`), QR (`QrToolsTab.jsx`) & Phiếu kho (`InventoryDocModal.jsx`):** gỡ nút "Thêm dòng" bị trùng, đổi nhãn mức sửa lỗi QR dễ hiểu (*M – Quét nhanh 15%*, *Q – Dán kệ bền 25%*), chuẩn hóa Trung tâm POG 4 bước có Ma trận Hàng ↔ Ô + modal gán POG tự tính gợi ý sức chứa + nút 1 bấm lập phiếu chuyển bổ sung / xử lý sai ô.
  - **Mở rộng vận hành kho thực tế (Gói 1 + Gói 2 – Migration `017_gd10_ops_aging_safety_delivery_handover.sql`, `server/src/modules/operations/`, `server/src/modules/reports/stockAging.js`):**
    - **Tuần 5 – Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển (`Báo cáo → Tuổi tồn & Chậm luân chuyển`, `/api/reports/stock-aging`):** dựng từ `stock_ledger` theo FIFO (`firstInDate`) & FEFO (`expDate`), phân nhóm `0–30 / 31–60 / 61–90 / >90` ngày, nhận diện hàng chậm luân chuyển theo ngưỡng ngày chưa xuất, đề xuất ưu tiên xuất và xuất Excel (`REPORT_AGING_EXPORT`).
    - **Tuần 6 – Điều phối vận chuyển & Giao nhận hàng (`Kho → Giao nhận hàng`, `/api/ops/delivery-trips`):** tạo chuyến giao hàng (`CG2026-00001`) gom nhiều phiếu `XK` đã ghi sổ (chặn phiếu nháp `BR-DL1`, sai kho `BR-DL2`, xếp trùng `BR-DL3`), cập nhật tiến độ (`planned → loading → in_transit → delivered | issue` bắt buộc mô tả phát sinh), báo cáo kết quả giao nhận theo chuyến JSON/Excel (`OPS_DELIVERY_EXPORT`).
    - **Tuần 7 – Kiểm soát chất lượng kho & An toàn (`Kho → Kiểm soát & Bàn giao`, `/api/ops/env-checks`, `/safety-checks`, `/damage-reports`, `/control-summary`):** sổ đo nhiệt độ & độ ẩm theo khu tự cảnh báo vượt ngưỡng thiết kế; checklist an toàn kho & PCCC (4 tiêu chí, bắt buộc ghi nhận phát hiện khi không đạt); phiếu báo cáo hàng hư hỏng (`HH2026-00001`) hỗ trợ tự cách ly lô (`quarantine`), mở nhanh chuyển sang Kho xử lý/Kho hủy, và xuất Báo cáo kiểm soát kho Excel.
    - **Tuần 8 – Bàn giao ca kho vận (`/api/ops/handovers`):** lập phiếu bàn giao (`BG2026-00001`) tự động chụp ảnh tồn việc cuối ca (phiếu chờ duyệt, CK đang vận chuyển, việc POG mở, hàng lỗi, cảnh báo nhiệt độ, chuyến giao đang chạy), chặn người giao tự xác nhận (`BR-HG1_NO_SELF_CONFIRM`) và lưu vết đầy đủ.
- **Thư viện:** bổ sung lại `html5-qrcode` (client) và `qrcode` (server) theo phê duyệt của chủ dự án và cập nhật [03-ke-hoach.md](03-ke-hoach.md).

### Chưa làm / để giai đoạn sau
- Không tách bản mobile riêng (theo quyết định chốt chỉ chạy & kiểm thử trên máy tính/laptop); không đụng tới nhánh `gd6d-excel-ton-vi-tri`, `main` hay thư mục thí điểm `gd8-workspace`.

### Quyết định tự đưa ra – cần xác nhận
- Tái sử dụng hệ thống quyền hiện có (quyền `view` của từng đối tượng + quyền kho `BR17` cho giải mã và tải ảnh/tem QR) thay vì tạo lại mã chức năng `CAT_QR`.
- Tờ in tem PDF khổ lớn chọn bố cục **2 × 3 tem/trang A4 (hình QR 6 × 6 cm)** để webcam laptop thông thường lấy nét tốt nhất.

### Câu hỏi cho chủ dự án
- Không có câu hỏi mới; cần kiểm thử thực tế với Webcam laptop tại máy người dùng để xác nhận tốc độ lấy nét với tem 6 × 6 cm.

### Cách kiểm tra thủ công
1. Chạy ứng dụng (`npm run dev` hoặc `npm start`) tại `http://localhost:5173` / `http://localhost:3001`, vào **Hàng hóa và kho → Quét & Tạo mã QR**.
2. Chọn 1 Ô vị trí / Mặt hàng / Lô / Chứng từ → bấm **Tải ảnh PNG mẫu** (hoặc **In tờ PDF khổ lớn 6×6 cm**).
3. Bấm nút **Quét QR** trên thanh đầu trang → thử **Tab "Quét từ tệp ảnh QR"** kéo thả file `.png` vừa tải để thấy giải mã thật và mở đúng đối tượng; thử **Tab "Quét bằng Webcam"** đưa tờ in QR vào khung hình và xác nhận đèn camera tự tắt ngay sau khi nhận mã hoặc bấm Đóng.
4. Mở **Kho → Nhập kho → Thêm mới**, bấm **Quét QR điền dòng** quét `ITM:` / `LOC:` → kiểm tra ô không thuộc POG vẫn bị chặn `BR-PG2` khi lưu.
5. Kiểm tra bảng **Lịch sử quét mã QR** hiển thị đúng nguồn (`Webcam` / `Tệp ảnh` / `Máy quét USB` / `Nhập tay`), thời điểm và kết quả; thử bằng tài khoản giới hạn kho để xác nhận mã kho khác bị chặn `403`.

### Kiểm thử tự động
- **143/143 ca đạt** (12/12 file test: `server/tests/gd10.test.js` gồm 5 bộ ca kiểm thử giải mã đủ 5 loại `LOC/RCK/ITM/LOT/DOC` & mã trần + ghi `qr_scan_logs` đủ 4 nguồn, chặn chặt quyền kho `403`, sinh ảnh PNG & PDF 6×6 cm, 01-VT có QR `DOC:`, không nới lỏng `BR-PG2`, nâng cấp `015_` → `016_`; `server/tests/gd10_ops.test.js` gồm 5 bộ ca mới kiểm thử Tuổi tồn kho & Hàng chậm luân chuyển, Nhiệt độ/Độ ẩm & Checklist PCCC & Hàng hư hỏng tự cách ly lô, Bàn giao ca chặn tự xác nhận `BR-HG1`, Điều phối chuyến giao hàng & báo cáo Excel, và nâng cấp `016_` → `017_`; cùng 133 ca GĐ0–GĐ6D). `npm run build` đạt; `server/data/` giữ nguyên không bị thay đổi.

---

## GĐ6D – Vẽ sơ đồ kho chỉ bằng Excel, bỏ QR hoàn toàn và báo cáo "Tồn theo vị trí" (27/11/2026, Gemini, nhánh `gd6d-excel-ton-vi-tri`)

**Đồng bộ lockfile (27/11/2026, Codex).** Sinh lại `package-lock.json` từ manifest GĐ6D, loại `qrcode`, `html5-qrcode` và các gói kéo theo chỉ phục vụ hai thư viện này. Các phiên bản còn dùng được giữ nguyên.

**Nghiệm thu kỹ thuật (27/11/2026, Codex).** Đạt trên nhánh `gd6d-lockfile-review` tại `7d8232d`. Toàn bộ 133 ca kiểm thử và build production đều đạt. Xem [biên bản nghiệm thu GĐ6D](review/gd6d-lan1.md).

### Đã làm
- **Migration mới `015_gd6d_factory_excel_imports.sql`** (giữ nguyên `001_`–`014_`, **không xóa bảng `qr_scan_logs`** để giữ dữ liệu lịch sử):
  - Tạo bảng `factory_excel_imports` lưu mọi tệp Excel mặt bằng khuôn viên nhà máy đã tải lên (kể cả tệp `rejected`), dữ liệu xem trước, người tải, người xác nhận và thời điểm áp dụng.
  - Tự động chuyển quyền `CAT_QR:print` cũ (nếu có) sang `CAT_WAREHOUSE:print` khi nâng cấp CSDL để người dùng vẫn in được nhãn vị trí chữ to sau khi bỏ mã chức năng `CAT_QR`.
- **Phần 1 – Sơ đồ kho chỉ bằng Excel, phần mềm chỉ để xem (kèm 2 điểm nhỏ của GĐ6B):**
  - **Mặt bằng khuôn viên nhà máy bằng Excel (1 m/ô) (`server/src/modules/layout/factoryExcel.js`, `WarehouseLayoutTab.jsx`):**
    - Gỡ bỏ hoàn toàn giao diện kéo thả / chỉnh kích thước trên màn hình sơ đồ và gỡ endpoint `PUT /api/layout/factory`.
    - Bổ sung quy trình Excel giống hệt Phần C của mặt bằng kho: tải tệp mẫu 2 sheet (`Hướng dẫn`, `Khuôn viên` lưới 1 m/ô với ô gộp `KHO:<mã kho>`, `CONG:<tên>` nằm sát biên, `DUONG <bề rộng m>`, `XUONG:<tên>`, `BAI:<tên>`, `KHAC:<tên>`), tải lên đối chiếu lỗi theo `Sheet!Cell`, từ chối toàn bộ tệp nếu có mã kho không tồn tại trong danh mục hoặc chồng lấn, lưu tệp gốc kể cả khi bị từ chối và cho tải lại trong lịch sử, xem trước so sánh hiện tại/mới rồi bấm **Xác nhận** áp dụng trong 1 transaction, chặn xác nhận lại lần 2 (`409 ALREADY_APPLIED`), ghi nhật ký trước/sau (`FACTORY_EXCEL_PREVIEW`, `FACTORY_EXCEL_REJECTED`, `FACTORY_EXCEL_APPLY`).
  - **Khóa tọa độ & kích thước khu/kệ/ô trong danh mục (`catalog/warehouses.js`, `catalog/schema.js`, `WarehousesTab.jsx`):**
    - Form sửa Khu và Ô trong **Hàng hóa và kho → Kho, khu, ô** hiển thị tọa độ/kích thước ở chế độ chỉ đọc kèm ghi chú đổi bằng tệp Excel sơ đồ kho; server chặn mọi yêu cầu `PUT /zones/:id`, `PUT /racks/:id`, `PUT /bins/:id` cố thay đổi tọa độ/kích thước bằng mã lỗi `BR-LY5_GEOMETRY_EXCEL_ONLY`, vẫn cho phép sửa tên, điều kiện bảo quản, ngừng theo dõi và các trường phi hình học khác.
  - **Sửa 2 điểm nhỏ tồn đọng của GĐ6B (`docs/review/gd6b-lan2.md` §4):**
    1. Bỏ nhãn cổng vẽ cứng ở giữa cạnh trên mặt bằng nhà máy; chỉ vẽ đúng các cổng theo `wall` và `offsetCm` (từ Excel khuôn viên).
    2. Mặt đứng kệ (Planogram) khi rộng hơn khung nhìn hiển thị dải mờ báo hiệu còn ngăn bên phải, nút cuộn nhanh **"Còn ngăn bên phải →"** và nút bật/tắt **"Thu gọn vừa khung"**.
- **Phần 2 – Bỏ QR hoàn toàn & thay bằng ô chọn vị trí lọc theo POG và sức chứa:**
  - **Gỡ sạch QR trên toàn ứng dụng:** xóa toàn bộ giao diện quét QR (ô quét thanh trên, nút Camera, `QrCameraModal.jsx`, `QrGuideTab.jsx`, thanh quét trên các form NK/XK/CK/ĐBH/KK, cột/trường mã QR và nút "In nhãn QR"), xóa hoàn toàn `server/src/modules/qrOps/`, `server/src/modules/catalog/qr.js`, các route `/api/scan*`, `/api/labels/qr`, `/api/qr-ops/*`, hình QR trên mẫu PDF/Excel 01-VT, 02-VT, danh sách kiểm kê; gỡ thư viện `html5-qrcode` khỏi `client/package.json` và `qrcode` khỏi `server/package.json`; bỏ mã chức năng `CAT_QR` và thêm quyền `print` vào `CAT_WAREHOUSE`. Quét toàn bộ `server/src` và `client/src` (ngoài migrations cũ) còn 0 tham chiếu QR/camera.
  - **Giữ lại in nhãn vị trí chữ to không có QR (`POST /api/labels/locations`, `server/src/modules/catalog/labels.js`):** in PDF chữ lớn rõ mã ô/kệ, tên kho, khu, tầng/ngăn để dán lên kệ và ô.
  - **Ô chọn vị trí lọc theo POG & sức chứa (`GET /api/bins/for-item`, `client/src/components/PogBinSelect.jsx`):** gắn vào mọi màn hình chọn vị trí (`NK`, `XK`, `CK`, chuyển vị trí, nhận chuyển kho, `LR`, `DK`, dòng thêm hàng khi kiểm kê). Khi chọn mặt hàng chỉ hiển thị đúng các ô POG của mặt hàng trong kho, xếp ô còn chỗ lên đầu kèm nhãn dạng `"A-01-03-02 · còn 4/12 kiện"`, ô đầy bị làm mờ và không cho chọn; server vẫn kiểm tra cứng `BR-PG2` và `BR-PG1` khi lưu, gửi duyệt, ghi sổ và nhận chuyển kho.
- **Phần 3 – Báo cáo "Tồn theo vị trí":**
  - **Một báo cáo duy nhất trong phân hệ Báo cáo (`ReportsPage.jsx` → tab "Tồn theo vị trí", `StockByLocationTab.jsx`, `server/src/modules/reports/stockByLocation.js`, `stockByLocationExport.js`):**
    - Nút lối tắt **"Danh sách hàng"** đặt ở cả 5 cấp trên Sơ đồ kho (Khuôn viên nhà máy, Kho, Khu, Kệ, Ô) mở thẳng `/reports?tab=by-location&...` đã điền sẵn bộ lọc tương ứng; tự ẩn nếu người dùng không có quyền `REPORT:view`.
    - Tính số liệu hoàn toàn từ `stock_ledger` của chứng từ `posted` với `posting_date <= asOfDate` (mặc định hôm nay, hỗ trợ chọn ngày quá khứ).
    - Tách riêng nhóm **"Chưa xếp vào ô lưu trữ"** cho hàng đang ở khu nhận hoặc khu không có kệ; hiển thị riêng bảng **Hàng đang vận chuyển (đi đường)** từ `in_transit_ledger` kèm số phiếu chuyển kho và kho đi → kho đến.
    - **Đối chiếu từng kho với Báo cáo Nhập – Xuất – Tồn (NXT) cùng ngày chốt:** hiển thị dòng đối chiếu cuối mỗi kho; nếu phát hiện lệch dù 0,001 thì tô đỏ, chỉ rõ số chênh lệch và **chặn xuất Excel/PDF** (`422 BR-RPT1_RECONCILIATION_MISMATCH`).
    - Đủ bộ lọc (nhiều kho, khu, kệ, ô, nhóm hàng, mặt hàng, số lô, ngày chốt, chỉ hàng sai POG, chỉ hàng hết hạn / sắp hết hạn) và đủ 13 cột (Kho, Khu, Kệ, Ô, Mã hàng, Tên hàng, Quy cách / số kiện, Số lô, Hạn dùng, Số lượng, ĐVT, Trạng thái, Ghi chú). Dòng cộng nhóm theo Kho / Khu / Kệ và tổng cuối báo cáo tách **riêng từng ĐVT**, không cộng lẫn các đơn vị khác nhau.
    - Bấm vào bất kỳ dòng hàng nào (hoặc dòng hàng đi đường) mở danh sách các chứng từ đã ghi sổ tạo nên tồn tại vị trí đó (`GET /api/reports/stock-by-location/sources`), bấm số chứng từ mở trực tiếp qua `ReferenceModalHost` (tôn trọng quyền xem).
    - Xuất Excel (`.xlsx`, số liệu là số thật, tiêu đề nêu rõ bộ lọc và ngày chốt) và PDF khổ A4 ngang font DejaVu tiếng Việt (chân trang ghi người in, thời điểm in, trang `i / N`), ghi nhật ký `REPORT_LOCATION_EXPORT`, dùng quyền `REPORT` sẵn có (không sinh mã quyền mới).

### Chưa làm / để giai đoạn sau
- GĐ7 (Dashboard, tab Biểu đồ kho, tra cứu chứng từ, dữ liệu giả lập đầy đủ, kiểm thử tổng thể, kiểm tra tablet).

### Quyết định tự đưa ra – cần xác nhận
- **Ngưỡng cảnh báo "sắp hết hạn" trên báo cáo Tồn theo vị trí:** tạm mặc định `30 ngày` tính từ ngày chốt (`expiringWithinDays = 30`, có thể truyền tham số query) vì `docs/01-srs.md` mục 10 chưa chốt ngưỡng cảnh báo hạn dùng.
- **Quyền in nhãn vị trí chữ to sau khi bỏ `CAT_QR`:** bỏ mã chức năng `CAT_QR` khỏi danh mục quyền và bổ sung hành động `'print'` vào `CAT_WAREHOUSE` (kèm câu lệnh SQL trong `015_` tự động chuyển quyền `CAT_QR:print` hiện có sang `CAT_WAREHOUSE:print`) để giao diện phân quyền không còn nhắc đến QR.
- **Mã lỗi quy tắc mới GĐ6D:** dùng `BR-LY5_GEOMETRY_EXCEL_ONLY` khi sửa tọa độ/kích thước khu/kệ/ô qua API danh mục và `BR-RPT1_RECONCILIATION_MISMATCH` khi đối chiếu báo cáo Tồn theo vị trí với NXT bị lệch.

### Câu hỏi cho chủ dự án
1. Xác nhận ngưỡng **"sắp hết hạn"** trên báo cáo Tồn theo vị trí (hiện tạm đặt **30 ngày**).
2. Xác nhận việc gộp quyền in nhãn vị trí chữ to vào `CAT_WAREHOUSE:print` sau khi gỡ hoàn toàn `CAT_QR`.

### Cách kiểm tra thủ công
1. Vào **Hàng hóa và kho → Sơ đồ kho**: kiểm tra không còn nút kéo thả mặt bằng; tải tệp mẫu Excel khuôn viên (1 m/ô) → tải lên bản có mã kho sai để xác nhận báo lỗi `Sheet!Cell`, lưu lịch sử và tải lại được tệp gốc → tải lên bản đúng, xem trước rồi bấm **Xác nhận**, kiểm tra cổng vẽ đúng vị trí trên biên (không có cổng cứng cạnh trên); mở 1 kệ dài kiểm tra thanh cuộn ngang có dấu hiệu *"Còn ngăn bên phải →"* và nút *"Thu gọn vừa khung"*.
2. Vào **Hàng hóa và kho → Kho, khu, ô**: sửa 1 khu và 1 ô, xác nhận các ô tọa độ/kích thước bị khóa chỉ đọc nhưng vẫn đổi tên / điều kiện bảo quản được; bấm nút **In nhãn vị trí** kiểm tra PDF chữ to không có QR.
3. Kiểm tra toàn ứng dụng không còn thanh quét QR, nút Camera, tab Hướng dẫn QR hay QR trên phiếu in 01-VT / 02-VT / kiểm kê; mở form **Phiếu nhập kho / Xuất kho / Chuyển kho**, chọn mặt hàng đã khai báo POG để kiểm tra ô chọn vị trí chỉ hiện ô POG, xếp ô còn chỗ lên trên (`"A-01-03-02 · còn X/Y kiện"`) và làm mờ ô đầy.
4. Bấm nút **"Danh sách hàng"** từ các cấp Khuôn viên / Kho / Khu / Kệ / Ô trên Sơ đồ kho → mở thẳng **Báo cáo → Tồn theo vị trí** với bộ lọc tương ứng; đổi ngày chốt về ngày quá khứ kiểm tra số liệu khớp 100% với **Báo cáo Nhập – Xuất – Tồn** cùng ngày; kiểm tra nhóm *"Chưa xếp vào ô lưu trữ"*, bảng **Hàng đi đường**, cộng tách theo ĐVT, bấm vào 1 dòng để mở phiếu nguồn, xuất Excel và PDF khổ ngang A4.

### Kiểm thử tự động
- **133/133 ca đạt** (10/10 file test: `server/tests/gd6d.test.js` gồm 7 bộ ca mới kiểm thử đầy đủ cả 7 tiêu chí hoàn thành GĐ6D – Excel khuôn viên 1 m/ô & chặn xác nhận lần 2 & bỏ `PUT /layout/factory`, khóa hình học `BR-LY5` trên khu/kệ/ô, bỏ sạch route/thư viện QR & giữ `qr_scan_logs` & in nhãn chữ to, `/api/bins/for-item` lọc POG & sức chứa + chặn `BR-PG2`, báo cáo Tồn theo vị trí khớp NXT ở quá khứ & hiện tại + nhóm Chưa xếp vào ô lưu trữ + không cộng lẫn ĐVT + hàng đi đường + xem nguồn + xuất Excel/PDF + nhật ký, chặn xuất `BR-RPT1` khi lệch đối chiếu, và nâng cấp CSDL từ `014_` qua `015_`; cùng 126 ca GĐ0–GĐ6C). `npm run build` đạt; `server/data/` giữ nguyên không bị thay đổi.

---

## GĐ6C – Chuẩn hóa khung danh sách chứng từ Master–Detail, tham chiếu 2 chiều, một chứng từ nhiều góc nhìn và nâng cấp form (26/11/2026, Gemini, nhánh `gd6c-danh-sach-tham-chieu`)

**Kiểm tra lần 1 (Codex, 26/11/2026): CHƯA ĐẠT.** Bản `1f5a083` cần sửa tham chiếu hóa đơn thay thế, giới hạn xuất Excel, điều kiện menu Xem và tìm chứng từ nguồn. Build đạt, 123/123 ca đạt khi chạy một worker. Xem [kết quả kiểm tra lần 1](review/gd6c-lan1.md).

### Sửa sau kiểm tra lần 1 (Codex, 26/11/2026)

- H1. Gộp tham chiếu theo loại và ID nội bộ trước khi ẩn ID theo quyền. Hóa đơn đã hủy và hóa đơn thay thế cùng số hiển thị riêng.
- H2. Xuất toàn bộ kết quả theo bộ lọc và thứ tự danh sách. Đã đọc lại tệp Excel 5.001 dòng và tệp chỉ chọn dòng thứ 5.001, xác nhận số dòng và tổng tiền.
- H3. Menu Xem và form dùng chung điều kiện hiện Đính kèm và Bỏ ghi sổ. Mục Đính kèm mở phiếu tại phần tệp. Bỏ ghi sổ được ẩn với phiếu sinh từ kiểm kê, xử lý chênh lệch và phiếu chuyển kho đã nhận hoặc đang có chênh lệch.
- H4. Ô nguồn tìm trên server. Các phiếu trả hàng lọc loại và lý do trước khi phân trang. Đã xác nhận API tìm được phiếu nhập mua nằm ngoài 100 dòng đầu.
- `npm test` đạt **126/126** ca, gồm 12 ca GĐ6C. Chạy một worker cũng đạt. `npm run build` đạt. Kiểm tra snapshot trong bộ test xác nhận `server/data` giữ nguyên.
- Còn kiểm tra trực tiếp trên trình duyệt sau khi yêu cầu mở Edge hết thời gian phê duyệt: mở Đính kèm từ menu của phiếu nháp, so quyền giữa người lập và người xem, kiểm tra menu phiếu sinh từ kiểm kê, rồi tìm theo số phiếu nguồn nằm ngoài 100 kết quả ban đầu.

### Đã làm
- **Migration mới `014_gd6c_list_column_configs.sql`** (giữ nguyên `001_`–`013_`):
  - Bảng `list_column_configs` lưu cấu hình hiển thị và thứ tự cột danh sách chứng từ dùng chung toàn công ty; chỉ **ADMIN** được cập nhật (`PUT /api/list-column-configs/:screenKey`, ghi nhật ký `LIST_COLUMN_CONFIG_UPDATE` trong transaction; người dùng khác nhận `403` khi sửa nhưng đọc được qua `GET`).
- **Phần A – Khung danh sách Master–Detail dùng chung (`client/src/components/DocumentListShell.jsx`, `SplitActionButton.jsx`, `documentList.css`) áp dụng cho toàn bộ 11 màn hình chứng từ:**
  - Áp dụng thống nhất cho: **Nhập kho (`NK`)**, **Xuất kho (`XK`)**, **Chuyển kho (`CK`)**, **Lắp ráp/tháo dỡ (`LR`)**, **Số dư đầu kỳ (`DK`)**, **Lệnh sản xuất (`LSX`)**, **Kiểm kê (`KK`)**, **Đơn mua hàng (`DMH`)**, **Đơn bán hàng (`DBH`)**, **Hóa đơn (`HD`)**, **Biên bản chênh lệch (`BBCL`)** (cùng 4 màn hình góc nhìn Mua/Bán ở Phần C).
  - **Thanh công cụ chuẩn MISA:** nút mũi tên gập góc `⤶` đầu thanh (thu/mở bảng Chi tiết); `Thực hiện hàng loạt ⌄` (**chỉ** *In hàng loạt 01-VT/02-VT* qua `POST /api/documents/batch-print` và *Xuất Excel các dòng đã chọn* qua `POST /api/documents/export-excel`, **không** duyệt/ghi sổ hàng loạt); `Lọc ⌄` (mặc định **"Đầu năm tới hiện tại"**, cùng Tháng này, Tháng trước, Quý này, Toàn thời gian, Tùy chọn; lọc theo Trạng thái, Kho, Đối tác, Người lập qua `GET /api/documents/creators` và bộ lọc riêng từng loại); nhãn kỳ đang lọc; ô tìm kiếm mở rộng tìm cả **mã/tên mặt hàng trong dòng chi tiết**; Làm mới; Xuất Excel toàn danh sách; `⚙` cài đặt cột dùng chung; nút tách đôi `Thêm | ⌄` chọn nhanh lý do/loại phiếu.
  - **Bảng trên (Master) & Bảng dưới ("Chi tiết"):** chọn nhiều bằng checkbox, sắp xếp theo cột từ server (`sortBy`/`sortDir`), dòng **Tổng** cộng toàn bộ bản ghi đã lọc (`filteredTotalAmount`, không chỉ trang hiện tại), cột **Tham chiếu**, cột **Chức năng** dùng nút tách đôi **Kiểu 2** (`Xem | ⌄` viền xanh dương, đường kẻ dọc mảnh, mũi tên nét mảnh, menu lọc theo trạng thái và quyền, hành động nguy hiểm Hủy/Bỏ ghi sổ đặt cuối có gạch ngăn & chữ đỏ). Giữa 2 bảng có thanh kéo thay đổi chiều cao và nút tròn nhỏ mũi tên nét mảnh ở giữa (**Kiểu A**) để thu/mở bảng Chi tiết. Toàn bộ mũi tên xổ/thu gọn dùng nét mảnh thống nhất (không dùng tam giác đặc).
  - **Phân trang:** `"Tổng số: N bản ghi"`, chọn `20 / 50 / 100 bản ghi trên 1 trang`, nút `Trước` – số trang – `Sau`.
  - **Phiếu xuất kho (A7):** cột `Người nhận / Khách hàng`, bảng chi tiết hiển thị thêm cột `Hạn dùng (HSD)`, menu dòng có `In phiếu xuất kho 02-VT`.
- **Phần B – Tham chiếu chứng từ 2 chiều (`server/src/modules/documents/references.js`, `routes.js`, `client/src/components/ReferenceLinks.jsx`, `ReferenceModalHost.jsx`):**
  - API `GET /api/documents/:type/:id/references` hỗ trợ đủ 11 loại và đầy đủ các cặp 2 chiều trong Bảng B: `DMH ↔ NK mua ↔ HD mua ↔ XK trả NCC`, `DBH ↔ XK bán ↔ HD bán ↔ NK hàng bán trả lại`, `LSX ↔ phiếu kho SX`, `CK ↔ BBCL ↔ phiếu xử lý`, `KK ↔ NK thừa / XK thiếu`, và phiếu điều chỉnh `TV5 ↔ phiếu gốc`.
  - **Lọc theo quyền & quyền kho (`BR17`):** người không có quyền xem chứng từ đích vẫn thấy số chứng từ dạng chữ xám mờ kèm tooltip *"Bạn không có quyền xem chứng từ này"* (`canOpen: false`, `id: null`, không rò rỉ dữ liệu chi tiết); gọi trực tiếp `/references` trên chứng từ ngoài quyền trả `403`.
  - Bấm mã tham chiếu mở modal chứng từ đích **xếp chồng lên trên** qua `ReferenceModalHostProvider`; đóng quay về đúng modal trước đó.
- **Phần C – Một chứng từ, nhiều góc nhìn (`PurchasingPage.jsx`, `SalesPage.jsx`, `InventoryDocTab.jsx`, `InventoryDocModal.jsx`):**
  - **Mua hàng:** 3 tab *Đơn mua hàng*, *Nhập mua* (`NK purchase`), *Trả lại hàng mua* (`XK supplier_return`).
  - **Bán hàng:** 3 tab *Đơn bán hàng*, *Xuất bán* (`XK sales`), *Hàng bán trả lại* (`NK sales_return`).
  - **Cùng 1 bản ghi duy nhất**, không nhân đôi dữ liệu; tab Nhập mua hiển thị thêm cột số hóa đơn đã liên kết, Giá trị nhập kho; mở phiếu từ Mua hàng hiển thị tiêu đề *"Chứng từ mua hàng"* kèm khối thông tin NCC (mã, tên, địa chỉ danh mục), nhân viên mua hàng (người lập DMH), số hóa đơn và *"Tổng tiền hàng"* góc phải.
  - **Phân quyền kép (C4):** cả giao diện và API (`viewContext=purchasing|sales`) yêu cầu đồng thời quyền phân hệ (`PURCHASE_ORDER:view` / `SALES_ORDER:view`) **và** quyền kho (`INV_RECEIPT:view` / `INV_ISSUE:view`); thiếu 1 trong 2 → ẩn tab và server trả `403`.
- **Phần D – Nâng cấp form chứng từ:**
  - `InventoryDocModal`: dòng `"Kèm theo [n] chứng từ gốc"` đặt cạnh `"Tham chiếu <link bấm mở>"`, phía dưới bảng hàng có `"Tổng số: N bản ghi"`, phân trang khi nhiều dòng (`> 20`), nút **Thêm dòng** và **Xóa hết dòng** (chỉ khi sửa, có xác nhận). Không hiển thị TK Nợ/Có hay cột Dài×Rộng×Cao.
  - Gắn dòng **Tham chiếu** (`<DocumentReferencesBar>`) cho toàn bộ 6 modal: `InventoryDocModal`, `PurchaseOrderModal`, `SalesOrderModal`, `InvoiceModal`, `ProductionOrderModal`, `StocktakeModal`.

### Chưa làm / để giai đoạn sau
- **2 điểm nhỏ còn lại của GĐ6B:** không đụng trong GĐ6C (chuyển sang GĐ6D theo `GEMINI.md`).
- **Không thêm nghiệp vụ mới** (theo đúng phạm vi GĐ6C): không thêm công nợ, thanh toán, chiết khấu, chi phí mua hàng, tài khoản kế toán Nợ/Có, AI-add, hợp đồng mua, giảm giá hàng mua.
- GĐ6D (vẽ sơ đồ chỉ bằng Excel, bỏ QR, báo cáo Tồn theo vị trí) và GĐ7 (Dashboard, biểu đồ kho, tra cứu chứng từ, dữ liệu giả lập).

### Quyết định tự đưa ra – cần xác nhận
- Nút mũi tên gập góc `⤶` ở đầu thanh công cụ danh sách (mục A1) hiện dùng để **bật/tắt (ẩn/hiện) bảng "Chi tiết" phía dưới** (cùng trạng thái với nút tròn giữa thanh chia đôi).
- Bổ sung API chỉ đọc `GET /api/documents/creators` trả `{ id, fullName, username }` cho người dùng đã đăng nhập để nạp danh sách "Người lập" trong popover Lọc (vì `/api/users` yêu cầu `SYS_USER:view`).
- `GET /api/transfer-discrepancies` giữ nguyên định dạng trả mảng khi không truyền `page`/`pageSize` (tương thích ngược kiểm thử GĐ4) và trả định dạng phân trang chuẩn khi có `page`/`pageSize`.

### Câu hỏi cho chủ dự án
1. Xác nhận công dụng nút mũi tên gập góc `⤶` ở đầu thanh công cụ danh sách (hiện đang gán bật/tắt bảng "Chi tiết" bên dưới) — nếu chủ dự án muốn chức năng khác (ví dụ quay về màn hình trước / bỏ chọn tất cả) sẽ điều chỉnh lại.

### Cách kiểm tra thủ công
1. Vào lần lượt 11 màn hình danh sách (Kho → Nhập kho / Xuất kho / Chuyển kho / Biên bản chênh lệch / Lắp ráp / Lệnh SX / Kiểm kê; Số dư ban đầu; Mua hàng; Bán hàng; Hóa đơn): kiểm tra thanh công cụ chuẩn, bộ lọc mặc định *"Đầu năm tới hiện tại"*, tìm theo mã mặt hàng trong dòng, kéo thanh chia đôi & bấm nút tròn thu/mở bảng Chi tiết, dòng Tổng trên cả 2 bảng, nút tách đôi `Xem | ⌄` và `Thêm | ⌄`, phân trang `20/50/100`.
2. Đăng nhập bằng `admin` → bấm `⚙` ẩn/đổi thứ tự cột → Lưu; đăng nhập bằng tài khoản khác → thấy đúng cấu hình cột đã lưu và không sửa được.
3. Tạo chuỗi `DMH → NK mua → HD mua` → mở bất kỳ chứng từ nào trong chuỗi, bấm vào mã ở dòng/cột **Tham chiếu** → modal chứng từ đích mở xếp chồng lên trên; kiểm tra bằng tài khoản chỉ có `PURCHASE_ORDER:view` thấy mã NK/HD mờ + tooltip không có quyền.
4. Vào **Mua hàng** và **Bán hàng** kiểm tra 3 tab (Đơn / Nhập mua hoặc Xuất bán / Trả hàng), mở phiếu NK từ Nhập mua thấy đúng cùng 1 chứng từ với Kho → Nhập kho và tiêu đề *"Chứng từ mua hàng"*; thử bằng tài khoản thiếu 1 trong 2 quyền để xác nhận tab tự ẩn.

### Kiểm thử tự động
- **123/123 ca đạt** (9/9 file test: `server/tests/gd6c.test.js` 9 ca mới kiểm thử đầy đủ tham chiếu 2 chiều đủ các cặp Bảng B, lọc quyền/kho `canOpen: false`, tìm theo mã hàng, `filteredTotalAmount` xuyên trang, cấu hình cột chỉ ADMIN + audit, in hàng loạt PDF + xuất Excel có kiểm tra quyền, phân quyền kép C4 cho Mua/Bán và xác nhận không nhân đôi bản ghi; cùng 114 ca GĐ0–GĐ6B). `npm run build` đạt; `server/data/` giữ nguyên không bị đụng chạm.

---

## GĐ6B – Sơ đồ kho (POG layout), QR vận hành, vẽ Excel 50cm/ô, loại kho, điều kiện bảo quản và POG có chức năng thật (25/11/2026, Gemini, nhánh `gd6b-so-do-kho`)

**Kiểm tra lần 2 (Claude, 25/11/2026): ĐẠT – đã merge `main`.** Xem `docs/review/gd6b-lan2.md`; 2 điểm nhỏ còn lại làm cùng GĐ6C.

### Cập nhật theo quyết định chủ dự án & sửa H1–H6 + điểm nhỏ theo `docs/review/gd6b-lan1.md` (lần 1 → gửi kiểm tra lần 2)
- **Migration mới `013_gd6b_lan2_pog_factory_cleanup.sql`** (giữ nguyên `001_`–`012_`):
  - Xóa hoàn toàn các bảng cảm biến (`sensor_devices`, `sensor_readings`, `manual_reading_tasks`, `sensor_signal_events`) và Microsoft 365 (`ms365_user_tokens`, `warehouse_excel_links`).
  - Dựng lại bảng `warehouse_excel_imports` lưu mọi lần tải tệp Excel (kể cả `rejected`), bổ sung loại kho `new_items` (`Kho hàng mới`) và vị trí nhà máy (`site_x_cm`, `site_y_cm`, `site_length_cm`, `site_width_cm`, `site_rotation`) trên `warehouses`, bổ sung khuôn viên nhà máy trên `company_info` (`site_length_cm`, `site_width_cm`, `site_layout_json`), chiều cao từng tầng (`level_heights_json`) trên `racks`, quy cách đóng gói (G1) trên `items`, `max_packs`/`min_packs` (G2) trên `item_bin_assignments` và bảng `replenishment_tasks` (G5).
- **H1 – Bỏ hoàn toàn cảm biến:** gỡ sạch `server/src/modules/sensors/`, `client/src/modules/catalog/SensorsTab.jsx`, route `/api/sensor-*`, cảnh báo cảm biến trên sơ đồ kho và kiểm thử cảm biến. Giữ nguyên Phần E (điều kiện bảo quản `BR-ST1`, nhiệt độ/độ ẩm thiết kế của khu).
- **H2 – Bỏ Microsoft 365 / Excel Online, thay bằng Phần C mới & A4 mới:**
  - Gỡ sạch `server/src/modules/excelOnline/`, OAuth, Graph, biến `MS365_*` trong `server/src/config/index.js` và `server/.env.example`.
  - **Phần C mới (`server/src/modules/layout/excelLayout.js`):** tệp mẫu 5 sheet (`Hướng dẫn` kèm link MISA AMIS, `Mặt bằng` lưới 50 cm/ô với ô gộp `KHU:`/`KE:`/`SAN:`/`LOIDI`/`CUA:`, `Kệ`, `Ô sàn`, `POG`); tải lên đọc ô gộp, đối chiếu 2 chiều `Mặt bằng ↔ Kệ`, báo lỗi chính xác theo `Sheet!Cell`, lưu mọi tệp đã tải (kể cả bị từ chối) và cho tải lại tệp cũ; xem trước so sánh mặt bằng hiện tại/mới + bảng thay đổi rồi bấm **Xác nhận** áp dụng nguyên tử trong 1 transaction (ô trống bị bỏ → `inactive`, ô đang có tồn/phát sinh bị bỏ → chặn `BR-LY2_BIN_IN_USE`).
  - **A4 mới (`POST /api/layout/generate/preview`, `/generate/excel`):** gỡ `/generate/commit`; tự sinh chỉ tính số kệ/ô, xem trước và **xuất ra tệp Excel đúng mẫu Phần C**, tuyệt đối không ghi thẳng vào CSDL.
- **H3 – Kệ trên mặt bằng tô màu đúng mức đầy:** kệ tô màu theo mức đầy (`0%` trống, `< 40%` còn trống, `40–79%` đang dùng, `≥ 80%` gần đầy); mọi trạng thái đặc biệt (lô hết hạn, sai ĐK, khóa, chờ kiểm tra, cần bổ sung) hiển thị bằng biểu tượng góc + viền cảnh báo riêng, không ghi đè màu mức đầy; cập nhật bảng chú giải tương ứng.
- **H4 & G1 – Mặt đứng kệ Planogram theo dạng kiện & số kiện thực tế:** vẽ đúng dạng kiện (`bag`, `box`, `roll`, `tube`, `bottle`, `drum`, `pallet`, `other`) và số khối theo số kiện thực có (`Math.ceil(SL / SL mỗi kiện)`, tối đa 24 khối + nhãn `× số kiện`), ô trống còn lại trong sức chứa POG vẽ nét đứt; mặt hàng không có đơn vị đóng gói vẽ 1 khối độ rộng theo `%` sức chứa ô.
- **H5 – Sơ đồ tổng quan khuôn viên nhà máy (A2 mới):** khai báo kích thước khuôn viên (`company_info` + trực tiếp trên màn hình sơ đồ), cổng, đường nội bộ, công trình không chứa hàng (xưởng, bãi xe/container, khu nhận/xuất tạm ngoài trời); mỗi kho đặt vị trí `(x, y)` và xoay `0° / 90°` trên khuôn viên đúng tỷ lệ, có hướng Bắc + thước tỷ lệ + biểu tượng cảnh báo; khay **"Chưa xếp vị trí"** cho kho chưa đặt; chế độ chỉnh sửa kéo thả / đổi kích thước bước 1m / Lưu có xác nhận / Hủy (`CAT_WAREHOUSE:update`), chặn vượt khuôn viên (`BR-LY1`) và chồng lấn kho/đường/công trình (`BR-LY3`), ghi nhật ký `FACTORY_LAYOUT_UPDATE`.
- **H6 – Làm trọn bộ Phần G (POG có chức năng thật) (`server/src/core/pog.js`, `server/src/modules/layout/pogReports.js`, `client/src/modules/catalog/PogOpsTab.jsx`):**
  - **G1:** Quy cách đóng gói chính trên form vật tư và Excel nhập danh mục vật tư; chặn gán POG cho mặt hàng chưa có quy cách (`BR-PG0_PACKAGING_REQUIRED`).
  - **G2:** Công thức gợi ý `⌊R ô / R kiện⌋ × ⌊S ô / S kiện⌋ × min(⌊C ô / C kiện⌋, số lớp)` thử cả 2 hướng xoay ngang, lấy số lớn hơn; sửa tối đa tay không vượt gợi ý (`BR-PG1_MAX_PACKS_EXCEEDED_SUGGESTED`); chỉnh trực tiếp trên ô hoặc qua sheet `POG` của Excel sơ đồ.
  - **G3:** Chặn cứng vượt sức chứa theo kiện (`BR-PG1_BIN_CAPACITY_EXCEEDED`) và cất ngoài POG (`BR-PG2_NOT_IN_POG`, kèm gợi ý ô POG còn chỗ hoặc Kho hàng mới) tại lưu, gửi duyệt, ghi sổ, nhận chuyển kho, chuyển vị trí; phạm vi áp đúng khu lưu trữ của kho NVL/TP/HH (ngoại lệ khu nhận, khu xuất, ô sàn, Kho xử lý/hủy/tái chế/Kho hàng mới); tồn cũ sai POG vẫn xuất được bình thường.
  - **G4:** Loại kho mới **Kho hàng mới** (`new_items`) – chỉ ra bằng chuyển kho sang kho có POG còn sức chứa (`BR-WH3_NEW_ITEMS_TRANSFER_ONLY`); kèm danh sách **"Hàng chờ xếp POG"** hiển thị số ngày nằm chờ.
  - **G5:** Tự động sinh 1 việc bổ sung hàng (không trùng) khi ghi sổ làm tồn ô POG `< min_packs` kèm gợi ý ô nguồn theo FEFO; tự động đóng khi bổ sung (qua B6/nhập) đạt `≥ min_packs`; hủy việc bắt buộc lý do (`BR-D2`), có nhật ký đầy đủ và tab **Bổ sung & Tuân thủ POG**.
  - **G6:** Báo cáo tuân thủ POG (hàng sai ô POG, ô POG trống, ô dưới mức tối thiểu, tỷ lệ lấp đầy kiện theo kho/khu/kệ, hàng nằm Kho hàng mới + số ngày) hỗ trợ JSON, xuất Excel (.xlsx) và PDF.
  - **G7:** Gợi ý soạn hàng ghi rõ `số kiện + số lẻ`; kiểm kê hỗ trợ nhập số đếm theo kiện quy đổi và cảnh báo khi số kiện đếm vượt sức chứa ô (`STOCKTAKE_OVER_BIN_CAPACITY`).
- **3 điểm nhỏ đã sửa:**
  1. `server/src/db/migrate.js`: chuyển `PRAGMA foreign_key_check` vào **bên trong** transaction để nếu vi phạm khóa ngoại thì rollback sạch toàn bộ migration.
  2. `server/src/core/storageConditions.js`: NK thẳng vào kho hủy báo mã đúng chiều vào `BR-WH2_DISPOSAL_IN_TRANSFER_ONLY`.
  3. `client/src/modules/catalog/WarehouseLayoutTab.jsx`: chừa lề trong (`INSET = 2px`) và kẹp kích thước khi làm tròn tỷ lệ trên mặt bằng kho để kệ sát mép không bao giờ đè viền kho.
- **Quyết định tự đưa ra (cần xác nhận):**
  - Ràng buộc cứng G3 (`BR-PG1`, `BR-PG2`) và G1 (`BR-PG0`) tự động kích hoạt trên các kho/ô đã có cấu hình bố cục POG vật lý (có kệ `rack_id`, hoặc ô có kích thước R×S×C, hoặc kho có kích thước dài/rộng, hoặc POG khai báo `max_packs`), giữ tương thích 100% với dữ liệu/kiểm thử kho danh mục đơn giản trước GĐ6B.
- **Kiểm thử tự động sau cập nhật lần 2:** **114/114 ca đạt** (8/8 file test: `gd6b.test.js`: 11 ca bao phủ trọn bộ H1–H6, nâng cấp CSDL từ `011_` qua `012_`+`013_`, A2/H5, A4 mới, Phần C mới 50cm/ô + `BR-LY2`, Phần G1–G7, H3, H4, điểm nhỏ 1–2, A5, B1–B7; cùng 103 ca GĐ0–GĐ6). `npm run build` đạt; không đụng `server/data`.

### Đã làm (lần 1 – giữ tham chiếu lịch sử)
- **Migration mới `012_gd6b_layout_qr_storage_sensors.sql`** (không sửa `001_`–`011_`; hỗ trợ kiểm tra `PRAGMA foreign_key_check` an toàn sau khi dựng lại bảng `warehouses` trong `server/src/db/migrate.js`):
  - Mở rộng bảng `warehouses` với đủ 6 loại kho mới (`raw`, `finished`, `goods`, `processing`, `recycling`, `disposal`, vẫn tương thích ngược dữ liệu cũ `scrap`), thêm kích thước dài/rộng/chiều cao (mét), màu phân biệt, danh sách điều kiện bảo quản (`storage_conditions`), giới hạn nhiệt độ/độ ẩm (`temp_min`, `temp_max`, `humidity_min`, `humidity_max`), vị trí cửa (`doors_json`) và lối đi (`aisles_json`).
  - Mở rộng `zones` (tọa độ `x_m`, `y_m`, `width_m`, `length_m`, màu phân biệt, điều kiện bảo quản riêng nếu khác kho) và `bins` (liên kết `rack_id`, `tier_index`, `slot_index`, kích thước rộng/sâu/cao, tọa độ ô đặt sàn `x_m`/`y_m`, chiều rộng/dài).
  - Bổ sung bảng `racks` (kệ nhiều tầng gắn với kho & khu, tọa độ `x_m`/`y_m`, chiều rộng/dài, xoay 0°/90°, số tầng, số ô/tầng, kích thước ô mặc định).
  - Mở rộng `items` (`storage_conditions`, `temp_min`, `temp_max`, `humidity_min`, `humidity_max`, `default_warehouse_id` đã có), `inventory_documents` (`inspection_result` cho kết quả kiểm định Kho xử lý), `inventory_document_lines` (`scanned_confirmed`, `scanned_at`, `scanned_by` cho B3), `stocktake_lines` (`is_unexpected` cho hàng ngoài sổ khi kiểm kê B4).
  - Bổ sung các bảng: `qr_scan_logs`, `ms365_user_tokens`, `warehouse_excel_links`, `warehouse_excel_imports`, `sensor_devices`, `sensor_readings`, `manual_reading_tasks`, `sensor_signal_events`.
- **Phần A – Sơ đồ kho (POG layout) trực quan 4 cấp (`server/src/modules/layout/`, `server/src/core/layoutGeometry.js`, `client/src/modules/catalog/WarehouseLayoutTab.jsx`):**
  - **Kiểm tra hình học bắt buộc phía server:** khu nằm trong kho, kệ nằm trong khu, không chồng lấn (`BR-LY1_OUT_OF_BOUNDS`, `BR-LY3_OVERLAP`), không thu nhỏ kho/khu làm lòi khu/kệ/ô ra ngoài (`BR-LY4_SHRINK_VIOLATION`), ô đã phát sinh không sửa cấu trúc/kệ (`BR-LY2_BIN_IN_USE`), có thể bổ sung kệ/ô và chỉnh kích thước tự do trên mặt bằng.
  - **4 cấp hiển thị thống nhất bảng màu** (kho theo loại kho, khu theo màu cấu hình, mức đầy ô: Trống / Đang dùng / Gần đầy ≥ 80% / Đầy 100% / Hết hạn / Sai điều kiện / Khóa):
    - Cấp 1: Tổng quan các kho (theo đúng quyền kho `BR17`), gồm số khu/kệ/ô, tỷ lệ đầy, trạng thái nhiệt độ/độ ẩm hiện tại, cảnh báo.
    - Cấp 2: Mặt bằng kho theo tỷ lệ mét thật (SVG) hiển thị cửa, lối đi, khu (tô màu + nhãn), kệ & ô đặt sàn, **bộ lọc nhanh** (Trống, Đang dùng, Hết hạn, Sai điều kiện, Khóa, theo Mặt hàng/Lô) và chế độ dựng/sửa vị trí kéo–chỉnh.
    - Cấp 3: Mặt cắt đứng kệ (Planogram) theo từng tầng × khoang hiển thị mã ô, mặt hàng, số lượng, hạn dùng, sức chứa, cảnh báo, nút in nhãn QR kệ (`RCK:`) và toàn bộ ô trên kệ.
    - Cấp 4: Panel chi tiết ô (tồn thực tế theo mặt hàng/lô, đối chiếu POG, tình trạng sức chứa & điều kiện bảo quản, nút lập nhanh phiếu nhập/xuất/chuyển vị trí từ ô, khóa/mở khóa ô, in nhãn QR ô).
  - **A4 – Sinh hàng loạt Kệ/Ô chuẩn POG (`POST /api/layout/warehouses/:id/generate`):** cho phép xem trước (preview) rồi sinh hàng loạt theo dãy kệ × số tầng × số khoang/tầng kèm quy tắc đặt mã tự động, gán POG hàng loạt (có kiểm tra `BR-ST1`), thực thi nguyên tử trong 1 transaction và ghi nhật ký.
  - **A5 – Danh sách in kiểm kê theo đường đi (`GET /api/layout/warehouses/:id/stocktake-sheet`):** sắp xếp theo Khu → Kệ → Tầng → Ô; **mặc định đếm mù** (ẩn SL sổ sách); chỉ người có quyền duyệt kiểm kê (`INV_STOCKTAKE:approve`) mới được bật in kèm SL sổ sách (`403` nếu không đủ quyền); xuất PDF (font DejaVu + QR từng ô) và Excel (.xlsx) tương thích nạp ngược vào màn hình kiểm kê; xuất trực tiếp từ phiếu kiểm kê hoặc từ màn hình Sơ đồ kho.
- **Phần B – QR vận hành 7 kịch bản (B1–B7) (`server/src/modules/qrOps/`, `server/src/modules/catalog/qr.js`, `server/src/modules/reports/export.js`, `client/src/components/QrCameraModal.jsx`, `client/src/modules/catalog/QrGuideTab.jsx`):**
  - Mở rộng giải mã QR hỗ trợ thêm `RCK:<mã kho>/<mã kệ>` và ép chặt quyền kho (`BR17`) cho mọi loại mã; thêm in nhãn QR kệ (`POST /api/qr/labels` hỗ trợ `type = 'rack'`).
  - Bổ sung in mã QR `DOC:<số chứng từ>` trực tiếp lên góc trên mẫu in PDF **01-VT** và **02-VT** (`server/src/modules/reports/export.js`).
  - Hỗ trợ cả **máy quét USB/Bluetooth** và **camera trình duyệt / tablet** (`html5-qrcode` trong `QrCameraModal.jsx`) tại ô quét đầu trang, trên phiếu kho, kiểm kê và màn hình chuyển vị trí nhanh.
  - Đủ 7 kịch bản vận hành + nhật ký quét (`qr_scan_logs`, lưu trong transaction, chỉ thêm):
    - **B1 (Nhập kho):** quét `ITM:` / `LOT:` / `LOC:` điền dòng nhập, gọi gợi ý Putaway, cảnh báo nếu sai POG hoặc sai điều kiện bảo quản (`BR-ST1`).
    - **B2 (Nhận chuyển kho):** quét `DOC:<số phiếu CK>` mở thẳng phiếu đang vận chuyển; quét đối chiếu từng dòng để nhận hàng.
    - **B3 (Xuất kho / soạn hàng):** quét `LOC:` + `LOT:`/`ITM:` đối chiếu đúng dòng phiếu xuất, đánh dấu xác nhận (`scanned_confirmed`, hiện `x/y dòng đã quét`), cảnh báo sai lô/ô/hết hạn.
    - **B4 (Kiểm kê):** quét `LOC:` → quét `LOT:`/`ITM:` → nhập số đếm; nếu quét gặp mặt hàng/lô không có trong sổ sách tại ô đó thì tự ghi dòng **hàng ngoài sổ** (`is_unexpected = 1`, SL sổ = 0) đúng phạm vi kiểm kê.
    - **B5 (Tra cứu nhanh):** quét ở thanh đầu trang cho `LOC:`, `RCK:`, `ITM:`, `LOT:`, `DOC:` mở thẳng panel/màn hình tương ứng (kèm nút truy xuất nguồn gốc cho `LOT:`).
    - **B6 (Chuyển vị trí nhanh trong kho):** quét ô nguồn → chọn/quét lô/mặt hàng & SL → quét ô đích → lập phiếu chuyển vị trí (`CK relocate`, đi qua quy trình duyệt 2 cấp chuẩn, không tự ghi sổ tắt).
    - **B7 (In & dán nhãn chuẩn):** hướng dẫn quy chuẩn gắn nhãn + nút in nhanh nhãn ô/kệ/mặt hàng/lô trong tab **Hướng dẫn QR & B6** (`QrGuideTab.jsx`).
- **Phần C – Soạn sơ đồ trên Excel Online Microsoft 365 & chế độ dự phòng ngoại tuyến (`server/src/modules/excelOnline/`, tích hợp trong `WarehouseLayoutTab.jsx`):**
  - Đọc cấu hình từ `.env` (`MS365_TENANT_ID`, `MS365_CLIENT_ID`, `MS365_CLIENT_SECRET`, `MS365_REDIRECT_URI`, `MS365_DRIVE_ID`, `MS365_FOLDER_PATH`), mã hóa OAuth token bằng **AES-256-GCM** trước khi lưu DB (`ms365_user_tokens`), tuyệt đối không ghi secret/token vào mã nguồn hay nhật ký.
  - Chu trình đầy đủ: tạo/mở workbook 5 sheet chuẩn (`1_Kho`, `2_Khu`, `3_Ke`, `4_O`, `5_POG`) trên SharePoint/OneDrive qua Microsoft Graph API (`POST /api/layout/warehouses/:id/excel-online/open`), đồng bộ đọc về để xem trước diff & lỗi theo dòng/cột (`sync-preview`), áp dụng nguyên tử trong 1 transaction (`apply`) có chặn thu nhỏ/chồng lấn/ô đang dùng/sai điều kiện bảo quản và lưu lịch sử `warehouse_excel_imports`.
  - **Chế độ dự phòng ngoại tuyến không phụ thuộc Microsoft 365:** tải xuống workbook 5 sheet `.xlsx` (`export-xlsx`), nạp file `.xlsx` kiểm tra 2 bước (`import-preview` → `import-apply`), chạy trơn tru ngay cả khi chưa cấu hình `MS365_*`.
- **Phần D – Phân loại kho mới (Kho xử lý, Kho hủy, Kho tái chế, bỏ Khu cách ly) (`server/src/core/storageConditions.js`, `catalog/warehouses.js`, `inventory/service.js`, `core/posting/index.js`):**
  - Hỗ trợ đủ 6 loại kho: **Kho nguyên vật liệu** (`raw`), **Kho thành phẩm** (`finished`), **Kho hàng hóa** (`goods`), **Kho xử lý** (`processing`), **Kho tái chế** (`recycling`, thay thế tên cũ "Kho phế liệu"), **Kho hủy** (`disposal`).
  - **D1 (Kho xử lý):** lưu kết quả kiểm định (`inspection_result`); hàng từ Kho xử lý chỉ được ra theo 4 hướng hợp lệ: (1) chuyển về kho tốt đạt yêu cầu, (2) chuyển sang Kho tái chế, (3) chuyển sang Kho hủy, (4) xuất trả nhà cung cấp (`supplier_return`). Mọi phiếu xuất bán / xuất sản xuất / xuất khác trực tiếp từ Kho xử lý bị chặn (`BR-WH1_PROCESSING_OUT_NOT_ALLOWED`).
  - **D2 (Kho hủy):** chỉ cho phép xuất kho với lý do xuất hủy (`disposal`) kèm diễn giải/biên bản bắt buộc; chặn mọi phiếu xuất bán/sản xuất/chuyển kho đi (`BR-WH2_DISPOSAL_OUT_ONLY`).
  - **D3 (Kho tái chế & Khu cách ly):** chặn tạo mới khu loại `quarantine` (`BR-WH3_QUARANTINE_ZONE_DEPRECATED`); khu cách ly cũ (nếu có từ dữ liệu trước) chỉ giữ ở chế độ đọc/điều chuyển ra, không cho nhập mới.
  - **D4 (Đổi loại kho):** chỉ cho phép đổi loại kho khi kho trống tồn (`stock_balances` = 0) và không còn chứng từ mở/đang vận chuyển (`BR-WH4_WAREHOUSE_TYPE_LOCKED`).
- **Phần E – Điều kiện bảo quản (`server/src/core/storageConditions.js`, kiểm tra tại `catalog/items.js`, `catalog/warehouses.js`, `inventory/service.js`, `inventory/suggestions.js`, `core/posting/index.js`):**
  - Danh mục chuẩn điều kiện bảo quản (khô ráo, mát/lạnh, tránh nắng trực tiếp, dễ cháy/hóa chất, chống tĩnh điện, dễ vỡ...) kèm dải nhiệt độ (°C) và độ ẩm (%) yêu cầu trên mặt hàng và đáp ứng trên kho/khu (khu ghi đè kho nếu khai báo riêng).
  - Kiểm tra **chặn cứng** (`BR-ST1_STORAGE_CONDITION`) khi lưu, gửi duyệt và ghi sổ phiếu nhập/chuyển kho đến/số dư đầu kỳ/gán POG nếu ô/khu/kho không đáp ứng điều kiện bảo quản hoặc dải nhiệt độ/độ ẩm của mặt hàng; gợi ý Putaway tự động loại bỏ ô không đáp ứng điều kiện bảo quản.
  - Hàng đã nằm sẵn trong kho trước khi siết điều kiện bảo quản vẫn được phát hiện và đánh dấu cảnh báo **"Sai điều kiện"** trên sơ đồ kho (bộ lọc `wrongConditionOnly`).
- **Phần F – Cảm biến nhiệt độ / độ ẩm & cơ chế ghi tay dự phòng (`server/src/modules/sensors/`, `client/src/modules/catalog/SensorsTab.jsx`):**
  - Quản lý thiết bị cảm biến gắn với kho hoặc khu (`CRUD /api/sensors`), cấp/xoay khóa API riêng (`X-Sensor-Key`, lưu băm SHA-256, chỉ hiển thị khóa gốc một lần khi tạo/xoay).
  - Endpoint nhận dữ liệu tự động `POST /api/sensor-readings` (xác thực qua `X-Sensor-Key`, không cần cookie đăng nhập, mounted độc lập trước `requireAuth`) và endpoint nhập tay dự phòng `POST /api/sensors/:id/manual-reading` (ghi rõ `source = 'manual'`, người đo, ghi chú).
  - Tự động phát hiện **mất tín hiệu** (quá `offline_threshold_minutes` không có bản ghi mới) và **vượt ngưỡng** nhiệt độ/độ ẩm so với dải của kho/khu (`sensor_signal_events`); khi cảm biến mất tín hiệu hoặc đang bảo trì, sinh tác vụ **ghi tay định kỳ** (`manual_reading_tasks`) và hiển thị cảnh báo trên Sơ đồ kho và tab **Cảm biến & Bảo quản**.

### Chưa làm / để giai đoạn sau
- GĐ6C (chuẩn hóa danh sách, phân trang, tìm kiếm, cột tham chiếu chứng từ – `docs/yeu-cau/gd6c-danh-sach-va-tham-chieu.md`).
- GĐ7 (Dashboard tổng quan, tab Biểu đồ kho, tra cứu chứng từ tổng hợp, bộ dữ liệu giả lập đầy đủ, kiểm thử tổng thể và kiểm tra tablet).
- Kết nối phần cứng cảm biến qua giao thức riêng (MQTT/Modbus) và cấu hình Azure AD thật (hệ thống đã sẵn HTTP ingest + OAuth Microsoft Graph, chỉ cần điền `.env` khi triển khai).

### Quyết định tự đưa ra – cần xác nhận
- **B6 (Chuyển vị trí nhanh bằng QR):** tạo phiếu chuyển kho nội bộ (`CK relocate`) ở trạng thái Nháp và đi qua đúng luồng duyệt 2 cấp chuẩn (không tự ghi sổ tắt), bảo đảm nguyên tắc không ghi sổ ngoài quy trình kiểm soát.
- **Thứ tự kiểm tra khi thu nhỏ kích thước kho (`updateWarehouse`):** kiểm tra chứa đủ khu/kệ/ô đặt sàn (`BR-LY4_SHRINK_VIOLATION`) trước khi kiểm tra cửa/lối đi (`BR-LY1_OUT_OF_BOUNDS`) để báo đúng nguyên nhân nếu người dùng thu nhỏ kho đụng khu/kệ hiện có.
- **Lịch tạo ca ghi tay khi mất tín hiệu cảm biến:** tạm dùng khung giờ làm việc mặc định `08:00–17:00` (mỗi 2 giờ) khi sinh `manual_reading_tasks` tự động (chờ chủ dự án chốt khung giờ làm việc ở mục Câu hỏi).
- **Ký hiệu màu bảng màu sơ đồ kho:** dùng bộ màu Ant Design tương phản rõ theo từng loại kho (6 màu) và 7 trạng thái ô (Trống, Đang dùng, Gần đầy ≥ 80%, Đầy 100%, Hết hạn, Sai điều kiện, Khóa) để đồng nhất giữa Cấp 1–4.

### Câu hỏi cho chủ dự án
1. **Giờ làm việc cho tác vụ ghi tay dự phòng (Phần F):** Hiện hệ thống chưa có cấu hình giờ làm việc doanh nghiệp. Chủ dự án chốt khung giờ làm việc (ví dụ 07:30–16:30 hay 08:00–17:00, có làm thứ 7 / ca đêm không) để hệ thống sinh đúng ca ghi tay 2 giờ/lần khi cảm biến mất tín hiệu?
2. **Ngưỡng cảnh báo "lô sắp hết hạn" trên sơ đồ kho (Phần A3):** Theo SRS mục 10, ngưỡng số ngày sắp hết hạn chưa được chốt nên hiện sơ đồ chỉ tô lô **đã hết hạn**. Chủ dự án muốn chốt ngưỡng bao nhiêu ngày (chung toàn hệ thống hay theo nhóm vật tư)?
3. **Mức độ bắt buộc quét QR xác nhận soạn hàng ở B3 (Phiếu xuất kho):** Hiện tại hệ thống cho phép quét QR ô/lô để xác nhận từng dòng (`x/y dòng đã quét`) nhưng không chặn gửi duyệt nếu chưa quét đủ 100% để tránh kẹt khi hỏng máy quét. Chủ dự án xác nhận giữ tùy chọn như hiện tại hay muốn bắt buộc quét đủ 100% dòng trước khi gửi duyệt phiếu xuất?
4. **Thông tin triển khai thật Microsoft 365 (Phần C), cảm biến thật (Phần F) & khổ tem nhãn QR kệ (`RCK:`):**
   - Chủ dự án cần cung cấp thông tin ứng dụng Azure AD / Entra ID (`MS365_TENANT_ID`, `MS365_CLIENT_ID`, `MS365_CLIENT_SECRET`, `MS365_REDIRECT_URI`, `MS365_DRIVE_ID`, `MS365_FOLDER_PATH`) để cấu hình vào `server/.env` khi chạy Excel Online thật.
   - Thiết bị cảm biến nhiệt độ/độ ẩm dự kiến dùng hãng/giao thức gì (nếu đẩy HTTP JSON kèm `X-Sensor-Key` vào `POST /api/sensor-readings` là chạy ngay được)?
   - Khổ tem in nhãn QR kệ (`RCK:`) có giữ chung mẫu A4 (3 × 8 tem) như nhãn ô/mặt hàng/lô hay cần khổ tem lớn riêng để dán đầu dãy kệ?

### Cách kiểm tra thủ công
1. Chạy `npm run dev`, đăng nhập `admin`, vào **Hàng hóa và kho**:
   - Tab **Kho, khu, ô**: tạo thử Kho xử lý (`processing`), Kho hủy (`disposal`), Kho tái chế (`recycling`), khai báo kích thước dài × rộng (m), điều kiện bảo quản & dải nhiệt độ/độ ẩm; thử đổi loại kho đang có tồn → bị chặn `BR-WH4_WAREHOUSE_TYPE_LOCKED`.
   - Tab **Sơ đồ kho**: xem Cấp 1 (tổng quan các kho kèm tỷ lệ đầy và nhiệt độ/độ ẩm) → bấm vào một kho xem Cấp 2 (mặt bằng theo tỷ lệ mét thật, lọc Trống/Hết hạn/Sai điều kiện/Khóa) → bấm **Sinh hàng loạt Kệ/Ô (POG)** để xem trước & tạo dãy kệ → bấm vào kệ xem Cấp 3 (Planogram mặt cắt đứng từng tầng) → bấm vào ô xem Cấp 4 (chi tiết tồn, sức chứa, POG, in QR ô/kệ).
   - Bấm **Excel Online / File .xlsx** trên Sơ đồ kho: thử tải workbook 5 sheet `.xlsx`, sửa thêm kệ/ô rồi nạp lại qua bước Xem trước & Áp dụng (hoặc kết nối Microsoft 365 nếu đã điền `MS365_*` trong `server/.env`).
   - Bấm **In danh sách kiểm kê theo đường đi**: kiểm tra mặc định đếm mù (ẩn SL sổ), xuất PDF có QR từng ô và Excel nạp ngược được vào phiếu kiểm kê.
2. **QR vận hành (B1–B7):**
   - Vào **Hàng hóa và kho → Hướng dẫn QR & B6**: xem hướng dẫn 7 kịch bản, thử quét bằng camera (`QrCameraModal`) hoặc gõ mã `LOC:`, `RCK:`, `ITM:`, `LOT:`, `DOC:` trên thanh đầu trang; thử lập phiếu chuyển vị trí nhanh B6.
   - Mở phiếu Nhập / Xuất / Kiểm kê / Nhận chuyển kho: dùng thanh quét QR tích hợp (hoặc nút camera) để đối chiếu dòng soạn hàng B3 (`x/y dòng đã quét`) và ghi hàng ngoài sổ B4.
   - In **01-VT** hoặc **02-VT** từ phiếu đã ghi sổ → kiểm tra mã QR `DOC:<số phiếu>` hiển thị ở góc trên phiếu in.
3. **Điều kiện bảo quản (Phần E) & Cảm biến (Phần F):**
   - Khai báo vật tư yêu cầu `dry` + nhiệt độ ≤ 25°C → thử nhập vào kho không đáp ứng → bị chặn `BR-ST1_STORAGE_CONDITION`.
   - Vào **Hàng hóa và kho → Cảm biến & Bảo quản**: tạo cảm biến cho kho/khu (lưu `X-Sensor-Key` hiện một lần), thử gửi dữ liệu vượt ngưỡng hoặc bấm **Ghi tay dự phòng** khi mất tín hiệu, kiểm tra cảnh báo hiển thị ngay trên Sơ đồ kho.

### Kiểm thử tự động
**112/112 ca đạt** across 8 file kiểm thử (`server/tests/gd6b.test.js`: 9 ca bao phủ trọn bộ Phần A1–A5 hình học & sinh POG & in kiểm kê đếm mù/quyền duyệt, Phần B1–B7 QR vận hành + `RCK:` + QR trên 01-VT/02-VT + `qr_scan_logs`, Phần C Excel Online qua mock Microsoft Graph + mã hóa token AES-256-GCM + chế độ dự phòng `.xlsx` 5 sheet, Phần D1–D4 Kho xử lý/Kho hủy/Kho tái chế/chặn tạo khu cách ly/khóa đổi loại kho, Phần E điều kiện bảo quản `BR-ST1` + Putaway + lọc `wrongConditionOnly`, Phần F cảm biến `X-Sensor-Key` + vượt ngưỡng + mất tín hiệu + tác vụ ghi tay dự phòng + cách ly hoàn toàn `server/data`; cùng 103 ca GĐ0–GĐ6: `auth`: 7, `admin`: 19, `catalog`: 15, `inventory`: 27, `gd4`: 10, `gd5`: 13, `gd6`: 12). `npm run build` đạt; không đụng `server/data`.

---

## GĐ6 – Tính giá bình quân cuối kỳ, khóa sổ, báo cáo 01-VT, 02-VT, S12-DN, NXT (25/11/2026, Gemini, nhánh `gd6-tinh-gia`)

### Sửa K1, K2 và điểm nhỏ theo `docs/review/gd6-lan1.md` (lần 1 → gửi kiểm tra lần 2)
- **K1 (Loại chuyển kho nội bộ khỏi `period_item_costs` không theo kho và báo cáo NXT toàn công ty):**
  - Trong `server/src/modules/costing/service.js`: với mặt hàng không theo kho (`!byWarehouse`), loại các dòng chuyển kho nội bộ (`ck_ship_out`, `ck_receive_in`, `ck_shortage_return_in`, `ck_relocate_*`) khỏi tổng hợp cột nhập/xuất của `period_item_costs` (và tồn đầu / làm tròn tồn cuối = 0), chỉ cộng hao hụt vận chuyển (`in_transit_ledger` `entry_type = 'loss'`) vào cột xuất.
  - Trong `server/src/modules/reports/service.js` (`getInventorySummary`): khi báo cáo **toàn công ty (không lọc kho, không tách theo kho)**, loại các chứng từ chuyển kho nội bộ (`d.doc_type = 'CK'`) khỏi cột nhập/xuất và cộng thêm `in_transit_ledger` `entry_type = 'loss'` vào cột xuất; khi báo cáo **lọc theo một kho** (hoặc tách theo kho), vẫn hiển thị đầy đủ CK đi/đến giữa các kho (chỉ loại chuyển vị trí `relocate` nội bộ trong cùng kho).
  - Kiểm thử tự động đối chiếu đúng bộ số tháng 08/2026: nhập **170 / 1.890.000**, xuất **100 / 1.111.765**, tồn cuối **70 / 778.235**; lọc kho K1 hiện CK đi 30, lọc kho K2 hiện CK đến 30.
- **K2 (BR14 nhất quán phương pháp theo kho / không theo kho khi chạy tính giá trong cùng năm tài chính):**
  - Trong `server/src/modules/costing/service.js` (`runCosting`): trước khi sao lưu và mở transaction, kiểm tra `period_item_costs` của từng năm tài chính trong khoảng chạy; phương pháp của lần tính đầu tiên trong năm quyết định cho cả năm đối với từng mặt hàng — nếu lựa chọn `byWarehouseMode` khi chạy khác phương pháp đã dùng trong năm thì chặn ngay với `422 BR14_COSTING_METHOD_LOCKED` và không ghi gì vào DB. Màn hình `CostingTab` giữ mặc định `item_default` (theo thiết lập từng mặt hàng).
- **Điểm nhỏ (01-VT / 02-VT không chồng chữ khối chữ ký) & sửa nhỏ `ReportsPage`:**
  - Trong `server/src/modules/reports/export.js`: tách hàm `computeVoucherSignatureLayout` đo động chiều cao tiêu đề và dòng phụ nhiều dòng (`"Kế toán trưởng"` / `"(Hoặc bộ phận có nhu cầu nhập/xuất)"`), tự kiểm tra sang trang và đặt dòng `"(Ký, họ tên)"` cách dưới tiêu đề cao nhất tối thiểu 4pt (không còn chồng dòng).
  - Sửa lời gọi danh sách nhóm vật tư trong `client/src/modules/reports/ReportsPage.jsx` (`catalogApi.groups`).
- **Kiểm thử tự động sau sửa lần 2:** **103/103 ca đạt** (`gd6.test.js`: 12 ca gồm 3 ca mới kiểm chứng K1 đúng bộ số tháng 08/2026, K2 chặn `BR14_COSTING_METHOD_LOCKED` và bố cục chữ ký 01-VT/02-VT; cùng 91 ca GĐ0–GĐ5); `npm run build` đạt; không đụng `server/data`.

### Đã làm
- **Migration mới `011_gd6_costing_and_periods.sql`** (không sửa `001_`–`010_`): tạo bảng `costing_runs` (lưu lịch sử mỗi lần chạy tính giá, phạm vi, file sao lưu, cảnh báo, trạng thái) và `period_item_costs` (tồn đầu, nhập, xuất, tồn cuối SL & GT và đơn giá bình quân theo kỳ tháng × mặt hàng × kho/toàn công ty để kết chuyển sang kỳ sau).
- **Lõi ghi sổ & khóa đồng thời (`server/src/core/posting/index.js`):**
  - Bổ sung cơ chế khóa ghi sổ trong lúc đang tính giá (`isCostingInProgress` / `setCostingInProgress` / `assertNoCostingInProgress`): mọi thao tác ghi sổ, bỏ ghi sổ, nhận chuyển kho hoặc chạy tính giá song song trong lúc đang tính bị chặn với lỗi `BR-C3_COSTING_IN_PROGRESS`.
  - Bổ sung `applyCostingLedgerUpdates` là nơi duy nhất cập nhật `unit_cost`, `value_in`, `value_out` trên `stock_ledger`, `in_transit_ledger` và đồng bộ đơn giá/thành tiền trên `inventory_document_lines`.
  - Cập nhật `markPeriodNeedsRecost` để khi có chứng từ ghi sổ/bỏ ghi sổ ở kỳ tháng `M`, mọi kỳ mở từ `M` trở đi đang ở trạng thái `costed` chuyển sang `needs_recost` (vì tồn đầu các kỳ sau phụ thuộc kỳ `M`).
- **BR14 (`server/src/modules/catalog/items.js`):** chặn thay đổi thiết lập "tính giá theo kho" (`costing_by_warehouse`) khi mặt hàng đã có phát sinh trong `stock_ledger` thuộc năm tài chính hiện tại (`BR14_COSTING_METHOD_LOCKED`).
- **Tính giá bình quân gia quyền cuối kỳ (`server/src/modules/costing/`, MH22 tab "Tính giá xuất kho" tại `client/src/modules/warehouse/CostingTab.jsx`):**
  - API: `POST /api/costing-runs` (`COSTING:run`), `GET /api/costing-runs`, `GET /api/costing-runs/last`, `GET /api/costing-runs/:id` (`COSTING:view`).
  - Phạm vi tất cả hoặc chọn vật tư; chọn nhanh theo tháng hoặc khoảng `Từ ngày – Đến ngày`; chạy **lần lượt từng tháng** với tồn cuối tháng trước kết chuyển sang tồn đầu tháng sau (`period_item_costs`); chế độ theo kho / không theo kho mặc định theo thiết lập từng mặt hàng; ẩn mục chi nhánh theo SRS.
  - Công thức bình quân cuối kỳ `(GT tồn đầu + GT nhập) / (SL tồn đầu + SL nhập)`; khi SL mẫu = 0 lấy đơn giá kỳ trước gần nhất → giá kế hoạch → `0`.
  - Theo kho: phiếu CK đến là dòng nhập của kho đến với đơn giá = giá xuất kho đi; không theo kho: CK nội bộ loại khỏi bình quân nhập và xuất (nhưng vẫn cập nhật giá trị xuất/nhập bằng đơn giá bình quân toàn công ty). **Sổ vận chuyển riêng (`in_transit_ledger`)** cập nhật đồng bộ theo đúng đơn giá xuất kho đi.
  - Hàng bán bị trả lại (`NK sales_return`): lấy đúng giá xuất đã tính của dòng phiếu xuất gốc, **không tham gia** vào công thức bình quân.
  - Cập nhật đơn giá cho toàn bộ danh sách theo SRS mục 6 (XK bán/sản xuất/khác/thiếu kiểm kê/hao hụt chuyển kho, cả 2 bước CK, thành phần LR → giá bộ = tổng giá trị thành phần, NK hàng bán trả lại); giữ nguyên giá tay với dòng `keep_manual_cost = 1`; giữ giá kế hoạch với NK thành phẩm/phế liệu sản xuất.
  - Giải phụ thuộc theo thứ tự topo (Kahn) kết hợp **lặp điểm cố định đến khi hội tụ** cho chu trình (CK vòng A → B → A, LR nhiều cấp): chênh lệch tổng < 1 đồng, tối đa 100 vòng; không hội tụ báo lỗi `BR-C4_COSTING_NOT_CONVERGED` và rollback không ghi gì.
  - **Làm tròn số nguyên đồng:** khi tồn cuối kỳ SL = 0, mọi phần lệch làm tròn được dồn vào dòng xuất cập nhật cuối cùng trong kỳ của phạm vi đó để bảo đảm `GT tồn cuối = 0` và `GT tồn đầu + GT nhập = GT xuất + GT tồn cuối` khớp từng đồng.
  - Chỉ chứng từ có `posting_date <= Đến ngày` làm cơ sở tính giá; chỉ chứng từ có `posting_date` trong khoảng `[Từ ngày, Đến ngày]` thuộc phạm vi vật tư đã chọn được cập nhật đơn giá.
  - An toàn vận hành: **tự động sao lưu SQLite (`core/backup.js`, nhãn `truoc-tinh-gia`) trước khi chạy**, khóa ghi sổ (`BR-C3`), toàn bộ quá trình ghi dữ liệu nằm trong **một transaction** (lỗi giữa chừng rollback sạch), ghi `costing_runs` và nhật ký `COSTING_RUN`; chặn khi kỳ đã khóa (`BR08_PERIOD_LOCKED`) hoặc có phiếu kiểm kê chưa hoàn tất trong khoảng (`BR-C1_STOCKTAKE_PENDING`); **cảnh báo và liệt kê** các chứng từ nháp/chờ duyệt khác trong khoảng mà không chặn.
  - Bật nút **Tính giá xuất kho** trên **Trang Quy trình** (`ProcessTab.jsx`) khi người dùng có quyền `COSTING:run`.
- **Khóa sổ / Mở khóa kỳ (`server/src/core/periods.js`, `server/src/modules/periods/routes.js`, MH29 `client/src/modules/general/GeneralPage.jsx`):**
  - `POST /api/periods/:id/lock` (`PERIOD_LOCK:run`): chỉ khóa kỳ đã tính giá (`costing_status = 'costed'`, không `needs_recost` / `not_costed` → `BR-P1_PERIOD_NOT_COSTED`), **khóa theo thứ tự** — không được khóa tháng M khi còn tháng trước đó có phát sinh trong sổ kho chưa khóa (`BR-P2_PREVIOUS_PERIOD_NOT_LOCKED`).
  - `POST /api/periods/:id/unlock` (`PERIOD_LOCK:run`): chỉ mở khóa **kỳ đã khóa gần nhất** (`BR-P3_ONLY_LATEST_LOCKED_CAN_UNLOCK`), bắt buộc nhập lý do (`BR-D2_REASON_REQUIRED`). Không duyệt 2 cấp theo ma trận. Ghi nhật ký `PERIOD_LOCK` / `PERIOD_UNLOCK` trong cùng transaction.
- **Báo cáo & Mẫu in (`server/src/modules/reports/`, MH30 `client/src/modules/reports/ReportsPage.jsx`, mở rộng `StockCardTab.jsx` & `InventoryDocModal.jsx`):**
  - **01-VT Phiếu nhập kho & 02-VT Phiếu xuất kho** (`GET /api/documents/:id/print?form=01-VT|02-VT`, quyền `REPORT:print` + quyền kho): xuất PDF font DejaVu Sans tiếng Việt đầy đủ từ phiếu đã ghi sổ (01-VT cho `NK`, `DK`, `LR` phần nhập; 02-VT cho `XK`, `CK`, `LR` phần xuất); gồm thông tin doanh nghiệp, số/ngày, người giao/nhận, theo chứng từ số/ngày, kho, bảng dòng hàng, tổng tiền, **số tiền bằng chữ tiếng Việt** (`vietnameseMoney.js`), số chứng từ gốc kèm theo, ô chữ ký. Cột "SL theo chứng từ" và ô TK Nợ/Có để trống (ghi mục Câu hỏi). Tích hợp nút **In 01-VT / In 02-VT** trực tiếp trên phiếu đã ghi sổ và trong phân hệ Báo cáo.
  - **S12-DN Thẻ kho** (`GET /api/reports/stock-card?format=json|xlsx|pdf`): mở rộng bổ sung đơn giá, thành tiền nhập/xuất, giá trị tồn đầu/nhập/xuất/cuối; hỗ trợ xuất Excel (.xlsx) và PDF; giữ quyền `INV_STOCK_CARD:view` hoặc `REPORT:view/export/print` và kiểm tra quyền kho.
  - **Báo cáo Nhập – Xuất – Tồn** (`GET /api/reports/inventory-summary?format=json|xlsx|pdf`): lọc theo kỳ/khoảng ngày, kho (tự giới hạn theo quyền kho), nhóm vật tư (đệ quy), mặt hàng, tùy chọn gộp theo kho; tổng SL & GT khớp 100% `stock_balances` và `stock_ledger`; hỗ trợ xuất Excel và PDF.
  - Khi bất kỳ kỳ nào trong khoảng báo cáo chưa tính giá hoặc đang `needs_recost`, cả S12-DN và Nhập – Xuất – Tồn hiển thị rõ cảnh báo **"Giá tạm – kỳ chưa tính giá"** (trên màn hình, Excel và PDF).

### Chưa làm / để giai đoạn sau
- Không làm ở GĐ6 (ngoài phạm vi): bình quân tức thời, FIFO, tính giá thành sản xuất, báo cáo ngoài 4 mẫu (01-VT, 02-VT, S12-DN, NXT), định khoản kế toán.
- Dashboard tổng quan, tab Biểu đồ kho, tra cứu chứng từ tổng hợp, bộ dữ liệu giả lập đầy đủ 12 tháng, kiểm thử tổng thể & kiểm tra tablet (GĐ7).

### Quyết định tự đưa ra – cần xác nhận
- **Khóa sổ theo thứ tự (`BR-P2_PREVIOUS_PERIOD_NOT_LOCKED`):** cho phép khóa thẳng tháng đầu tiên có phát sinh (ví dụ doanh nghiệp bắt đầu dùng phần mềm từ tháng 05/2026 không cần khóa các tháng 01–04 trống phát sinh), nhưng nếu một tháng trước đó có bất kỳ dòng nào trong `stock_ledger` mà chưa khóa thì bắt buộc khóa tháng đó trước.
- **Chạy tính giá theo khoảng ngày không đủ trọn tháng (partial month) hoặc chọn một phần vật tư (`scope = 'selected'`):** vẫn cập nhật đơn giá cho đúng các chứng từ trong khoảng & vật tư đã chọn và ghi nhật ký `costing_runs`, nhưng **không** đổi trạng thái kỳ sang `costed` (chỉ khi chạy `scope = 'all'` phủ trọn tháng từ ngày 01 đến cuối tháng mới đánh dấu `costed` để đủ điều kiện khóa sổ).
- **Kỳ `needs_recost` lan truyền về các kỳ sau:** khi ghi sổ/bỏ ghi sổ chứng từ ở tháng `M`, toàn bộ các kỳ mở `>= M` đang `costed` đều chuyển `needs_recost` vì tồn đầu kỳ sau phụ thuộc tồn cuối kỳ `M`.
- **Phân bổ giá trị thành phần khi tháo dỡ (`LR disassembly`):** tổng giá trị các dòng thành phần nhập lại bằng đúng giá trị bộ xuất ra, phân bổ theo tỷ trọng `SL × giá kế hoạch` (nếu thiếu giá kế hoạch thì phân bổ theo SL) và dồn phần lệch làm tròn vào dòng cuối để bảo toàn giá trị tuyệt đối.

### Câu hỏi cho chủ dự án
- Trên mẫu **01-VT (Phiếu nhập kho)** và **02-VT (Phiếu xuất kho)**, cột **"Số lượng theo chứng từ"** và ô **Tài khoản Nợ / Có** hiện đang để trống do chưa có trường dữ liệu tương ứng trong chứng từ kho (và hệ thống không làm phân hệ kế toán). Chủ dự án xác nhận giữ trống để điền tay sau khi in hay có muốn bổ sung trường "SL theo chứng từ" khi lập phiếu nhập/xuất ở giai đoạn sau không?
- Khi chạy tính giá cho một mặt hàng có nhiều lần chuyển kho giữa các kho khác nhau trong cùng kỳ, người dùng có cần màn hình xem chi tiết bảng kết quả `period_item_costs` theo từng kho/mặt hàng ngay sau khi chạy xong (ngoài báo cáo NXT và Thẻ kho S12-DN) không? (Hiện đã hiển thị tóm tắt trong bảng lịch sử `CostingTab` và chi tiết đầy đủ trên NXT / S12-DN.)

### Cách kiểm tra thủ công
1. Chạy `npm run dev`, đăng nhập `admin`, kiểm tra quyền `COSTING` (view, run), `PERIOD_LOCK` (view, run), `REPORT` (view, print, export) đã gán cho Kế toán kho (`WH_ACCOUNTANT`) / Quản trị.
2. **Tính giá xuất kho:** vào **Kho → Quy trình** → bấm ô **Tính giá xuất kho** (hoặc tab **Kho → Tính giá xuất kho**). Chọn kỳ tháng có phiếu nhập, xuất, chuyển kho, lắp ráp, hàng bán trả lại → bấm **Thực hiện tính giá**. Kiểm tra thanh kết quả hiển thị tên file sao lưu tự động, cảnh báo phiếu nháp/chờ duyệt (nếu có) và lịch sử chạy.
3. **Kiểm tra BR14:** vào **Hàng hóa và kho → Vật tư**, mở một mặt hàng đã phát sinh trong năm hiện tại, thử đổi tùy chọn **Tính giá theo kho** → hệ thống chặn với `BR14_COSTING_METHOD_LOCKED`.
4. **Khóa sổ / Mở khóa:** vào **Tổng hợp → Kỳ và khóa sổ**. Thử khóa kỳ chưa tính giá → bị chặn; sau khi tính giá thử khóa tháng sau trước tháng trước có phát sinh → bị chặn; khóa đúng thứ tự → thành công; thử sửa/ghi sổ phiếu trong kỳ đã khóa → bị chặn `BR08`. Bấm **Mở khóa** kỳ khóa gần nhất, nhập lý do → mở khóa thành công và lưu trong Nhật ký thao tác.
5. **Báo cáo 01-VT, 02-VT, S12-DN, NXT:**
   - Mở một phiếu NK đã ghi sổ → bấm **In 01-VT**; mở phiếu XK / CK / LR đã ghi sổ → bấm **In 02-VT** → kiểm tra PDF tiếng Việt (font DejaVu), số tiền bằng chữ, cột SL theo CT & TK Nợ/Có để trống.
   - Vào **Báo cáo → Nhập – Xuất – Tồn** và **S12-DN Thẻ kho** (hoặc **Tổng hợp → Thẻ kho**): xem kỳ chưa tính giá thấy dòng **"Giá tạm – kỳ chưa tính giá"**; xem kỳ đã tính giá thấy số liệu khớp sổ kho; thử nút **Xuất Excel** (.xlsx) và **Xuất PDF**.

### Kiểm thử tự động
**100/100 ca đạt** (`server/tests/gd6.test.js`: 9 ca — gồm bảng tính tay đối chiếu đủ 7 kịch bản theo kho, không theo kho, CK vòng A→B→A, hàng bán trả lại, lắp ráp + giữ giá tay, làm tròn tồn cuối SL=0 → GT=0, nhiều tháng liên tiếp & sổ vận chuyển; an toàn vận hành backup + BR-C3 + BR-C4 + rollback + BR-C1 + BR08; BR14; `needs_recost` + khóa theo thứ tự + mở khóa gần nhất; in PDF 01-VT/02-VT + phân quyền kho; S12-DN & NXT JSON/Excel/PDF khớp `stock_balances` + `rebuildStockBalances()` + cách ly `server/data`; cùng 91 ca GĐ0–GĐ5: `auth`: 7, `admin`: 19, `catalog`: 15, `inventory`: 27, `gd4`: 10, `gd5`: 13). `npm run build` đạt; không đụng `server/data`.

---

## GĐ5 – Đơn mua, đơn bán, sinh phiếu kho từ đơn, hóa đơn và đối chiếu (25/11/2026, Gemini, nhánh `gd5-mua-ban`)

### Sửa H1 và điểm nhỏ theo `docs/review/gd5-lan1.md` (lần 1 → gửi kiểm tra lần 2)
- **H1 (Mỗi phiếu kho chỉ liên kết với một hóa đơn chưa hủy):** trong `linkInvoiceDocuments` (`server/src/modules/invoices/service.js`), kiểm tra ngay trong transaction rằng từng `document_id` chưa gắn với bất kỳ hóa đơn khác đang hiệu lực (`status <> 'cancelled'`); nếu đã gắn thì chặn với lỗi `BR-HD3_DOCUMENT_ALREADY_INVOICED` và nêu rõ ký hiệu/số hóa đơn đang giữ phiếu. Khi hóa đơn đang giữ bị hủy, phiếu kho tự động được giải phóng để liên kết với hóa đơn khác. Danh sách gợi ý `GET /api/invoices/:id/linkable-documents` cũng lọc bỏ các phiếu đang gắn với hóa đơn hiệu lực khác.
- **Điểm nhỏ (Mã lỗi nguồn dòng/mặt hàng trên NK mua & XK bán):**
  - Bắt buộc gắn dòng nguồn `sourceLineId` hợp lệ (khớp mặt hàng) trên `NK purchase` ← `DMH` và `XK sales` ← `DBH`, đồng thời kiểm tra mặt hàng có trong đơn trước khi kiểm tra SL còn lại (`BR09`) ở cả `inventory/service.js` (lưu/gửi duyệt) và `core/posting/index.js` (ghi sổ, bao gồm cả phiếu trả hàng `supplier_return`/`sales_return`).
  - Mặt hàng không có trong đơn hoặc thiếu/sai `sourceLineId` báo đúng `INVALID_SOURCE_ITEM`, không còn báo nhầm `BR09_EXCEED_SOURCE_REMAINING`.
- **Kiểm thử tự động sau sửa lần 2:** **91/91 ca đạt** (`gd5.test.js`: 13 ca có test riêng cho H1 + điểm nhỏ, `inventory.test.js`: 27, `gd4.test.js`: 10, `catalog`: 15, `admin`: 19, `auth`: 7); `npm run build` đạt; không đụng `server/data`.

### Đã làm
- **Migration mới `010_gd5_purchasing_sales_invoices.sql`** (không sửa `001_`–`009_`): tạo các bảng `purchase_orders`, `purchase_order_lines`, `sales_orders`, `sales_order_lines`, `invoices` (kèm unique partial index `uq_invoices_active_key` chống trùng `(direction, partner_id, LOWER(serial_no), LOWER(invoice_no))` với hóa đơn còn hiệu lực), `invoice_lines`, `invoice_document_links`, và bảng đính kèm dùng chung `entity_attachments` (áp dụng đủ L1–L4).
- **Đính kèm dùng chung (`server/src/core/attachments.js`):** hỗ trợ `purchase_orders`, `sales_orders`, `invoices` với đầy đủ L1 (cách ly thư mục test), L2 (kiểm tra magic bytes `BR-F1_FILE_CONTENT_MISMATCH`), L3 (quyền theo trạng thái: nháp/chờ duyệt chỉ người lập, đã duyệt chỉ thêm không gỡ), L4 (gỡ mềm bắt buộc lý do, lưu vết trong Lịch sử chứng từ) và kiểm tra kỳ khóa (BR08) cho hóa đơn.
- **Đơn mua hàng (`DMH`, MH11 – `server/src/modules/purchasing/`, `client/src/modules/purchasing/`):**
  - Đầy đủ thông tin: ngày chứng từ, ngày hạch toán (`postingDate >= docDate` BR-D8), ngày giao dự kiến, nhà cung cấp, dòng hàng (mặt hàng, ĐVT + quy đổi, SL đặt, đơn giá, VAT %), tự tính tiền hàng / tiền thuế / tổng.
  - Duyệt 2 cấp qua `approval_configs` (**người duyệt mặc định vẫn để trống** → báo `APPROVAL_NOT_CONFIGURED` đến khi cấu hình); đơn đã duyệt không sửa được (`BR07_POSTED_IMMUTABLE`); áp dụng đủ mọi quy tắc GĐ3–GĐ4 (chỉ người lập sửa/gửi/hủy `BR-D7`, ADMIN không duyệt `BR-D6`, người lập/từng sửa không duyệt `BR-D1`, bắt buộc `version`, lý do bắt buộc khi hủy/từ chối `BR-D2`, khóa kỳ `BR08`, nhật ký trong transaction, đính kèm, Lịch sử chứng từ chỉ đọc, giải mã QR `DOC:DMH...`, hiển thị trong Danh sách chờ duyệt).
  - Nút **"Lập phiếu nhập kho"** trực tiếp từ đơn mua đã duyệt gợi ý các dòng còn lại (`GET /api/purchase-orders/:id/remaining`).
- **Nhập kho từ đơn mua & Trả hàng nhà cung cấp (`server/src/modules/inventory/`, `server/src/core/posting/`):**
  - Từ GĐ5: `NK purchase`, `XK sales`, `XK supplier_return`, `NK sales_return` **bắt buộc** gắn chứng từ gốc tương ứng (`BR-MB1_SOURCE_REQUIRED`); mua/bán không qua đơn dùng lý do `other` (bắt buộc diễn giải).
  - Nhập từ `DMH` (`sourceType = 'DMH'`): cùng nhà cung cấp (`BR-MB2_PARTNER_MISMATCH`), kiểm tra SL nhận ≤ SL còn lại (`BR09_EXCEED_SOURCE_REMAINING`, tính cả phiếu nháp/chờ duyệt khác của cùng đơn, kiểm tra lại trong transaction lúc ghi sổ).
  - Trạng thái nhận của đơn mua (**Chưa nhận / Nhận một phần / Đã nhận đủ**) và `received_base_qty_milli` trên từng dòng tự động đồng bộ từ các phiếu `NK` **đã ghi sổ** trong cùng transaction khi ghi sổ / bỏ ghi sổ.
  - Trả hàng nhà cung cấp (`XK supplier_return`, `sourceType = 'NK'`): bắt buộc gắn phiếu `NK purchase` đã ghi sổ, cùng nhà cung cấp, cùng kho (`INVALID_SOURCE_WAREHOUSE`), đúng mặt hàng + lô (`INVALID_SOURCE_ITEM`), SL trả ≤ đã nhận − đã trả (`BR09_EXCEED_SOURCE_REMAINING`); chặn bỏ ghi sổ phiếu nhập gốc khi đã có phiếu trả hàng (`BR-MB3_HAS_RETURN_DOCS`). Hỗ trợ endpoint `GET /api/inventory-documents/:id/returnable` và nút **"Trả hàng NCC"** trên phiếu nhập đã ghi sổ.
- **Đơn bán hàng (`DBH`, MH12 – `server/src/modules/sales/`, `client/src/modules/sales/`):**
  - Đầy đủ thông tin khách hàng, ngày giao dự kiến, dòng hàng (đơn giá bán, VAT %), duyệt 2 cấp (người duyệt để trống), toàn bộ quy tắc kiểm soát như đơn mua, QR `DOC:DBH...`, xuất hiện trong Danh sách chờ duyệt.
  - **Cảnh báo tồn khả dụng không đủ (BR05 – `BR05_INSUFFICIENT_AVAILABLE_STOCK`)** khi tạo/sửa/xem đơn bán nhưng vẫn cho lưu và không giữ hàng.
  - Nút **"Lập phiếu xuất kho"** gợi ý các dòng còn lại (`GET /api/sales-orders/:id/remaining`).
- **Xuất bán từ đơn bán & Hàng bán bị trả lại:**
  - Xuất từ `DBH` (`sourceType = 'DBH'`): cùng khách hàng (`BR-MB2`), SL giao ≤ SL còn lại (`BR09`, tính cả nháp/chờ duyệt), gợi ý ô + lô theo FEFO, chặn vượt tồn (`BR03_NEGATIVE_STOCK`); trạng thái giao (**Chưa giao / Giao một phần / Đã giao đủ**) tự đồng bộ khi ghi sổ / bỏ ghi sổ. Trên giao diện `InventoryDocModal` có thanh **quét QR ô / lô để đối chiếu xuất bán (tùy chọn)**.
  - Hàng bán bị trả lại (`NK sales_return`, `sourceType = 'XK'`): bắt buộc gắn phiếu `XK sales` đã ghi sổ, cùng khách hàng, đúng mặt hàng + lô, SL trả ≤ đã xuất − đã trả (`BR09`), **đơn giá tự khóa = giá xuất của dòng phiếu xuất gốc** (bỏ qua giá nhập tay trên client, ô đơn giá chỉ đọc trên UI). Hỗ trợ nút **"Hàng bán bị trả lại"** trên phiếu xuất bán đã ghi sổ.
- **Hóa đơn & Đối chiếu (MH13 – `server/src/modules/invoices/`, `client/src/modules/invoices/`):**
  - Chiều mua vào / bán ra, ký hiệu, số hóa đơn, ngày hóa đơn, ngày hạch toán, đối tác, dòng hàng (mặt hàng, ĐVT, SL, đơn giá, thuế suất %), **tiền hàng / tiền thuế / tổng tự tính phía server** (không nhận tổng nhập tay), trạng thái thanh toán chỉ để tham khảo.
  - Không duyệt; chặn trùng `(chiều + đối tác + ký hiệu + số)` ở hóa đơn hiệu lực (`BR-HD2_DUPLICATE_INVOICE`); chỉ Hủy (bắt buộc lý do `BR-D2`), không xóa cứng; kỳ khóa chặn tạo / sửa / liên kết / hủy / đính kèm (`BR08_PERIOD_LOCKED`); áp dụng `version`, chỉ người lập sửa/hủy (`BR-D7`), nhật ký trong transaction, đính kèm và Lịch sử hóa đơn.
  - Liên kết (`PUT /api/invoices/:id/documents`): chỉ phiếu **đã ghi sổ** (`BR-HD3`), **cùng đối tác** (`BR-HD4`), **đúng chiều** (`purchase` ↔ `NK purchase` / `XK supplier_return`; `sales` ↔ `XK sales` / `NK sales_return`, lỗi `BR-HD5`); chặn bỏ ghi sổ phiếu kho đang liên kết với hóa đơn còn hiệu lực (`BR-HD1_LINKED_TO_INVOICE`).
  - Đối chiếu theo từng mặt hàng (trả hàng tính âm): hiển thị **Khớp / Lệch / Chưa liên kết**; tab & API **Chưa đối chiếu** (`GET /api/invoices/unmatched`) liệt kê phiếu kho đã ghi sổ chưa gắn hóa đơn và hóa đơn chưa đối chiếu khớp.

### Chưa làm / để giai đoạn sau
- Công nợ, thanh toán, tài khoản kế toán, hóa đơn điện tử (ngoài phạm vi dự án).
- Đóng đơn mua / đơn bán còn thiếu (để trống, ghi mục Câu hỏi).
- Tính giá xuất kho bình quân cuối kỳ, khóa sổ, báo cáo 01-VT / 02-VT / S12-DN / NXT (GĐ6).
- Dashboard, biểu đồ kho, tra cứu chứng từ tổng hợp, dữ liệu giả lập đầy đủ (GĐ7).

### Quyết định tự đưa ra – cần xác nhận
- **Chặn bỏ ghi sổ phiếu kho đã liên kết hóa đơn hiệu lực (`BR-HD1_LINKED_TO_INVOICE`) và phiếu nhập/xuất đã có phiếu trả hàng (`BR-MB3_HAS_RETURN_DOCS`):** để bảo đảm nhất quán dữ liệu thương mại và tránh đối chiếu lệch ngầm, phải gỡ liên kết trên hóa đơn (hoặc hủy hóa đơn) và bỏ ghi sổ/hủy phiếu trả hàng trước khi bỏ ghi sổ phiếu gốc.
- **Chặn đổi chiều hoặc đối tác trên hóa đơn đang có liên kết phiếu kho (`BR-HD6_LINKED_HEADER_LOCKED`):** yêu cầu gỡ liên kết phiếu kho trước khi sửa chiều/đối tác của hóa đơn để tránh giữ liên kết sai chiều/đối tác.
- **Xác định giá trả lại (`sales_return`) khi phiếu xuất bán gốc có nhiều dòng cùng mặt hàng + lô:** lấy bình quân gia quyền giá vốn theo ĐVT chính từ các dòng khớp `(item_id, lot_id)` của phiếu xuất gốc (đơn giá quy đổi theo ĐVT của dòng trả lại).

### Câu hỏi cho chủ dự án
- Khi đơn mua / đơn bán chỉ giao nhận được một phần và hai bên thống nhất không giao tiếp phần còn lại, có cần bổ sung nút **"Đóng đơn còn thiếu"** (tương tự Đóng lệnh sản xuất) ở giai đoạn sau không?
- Hiện tại theo hướng quản lý chặt (H1), mỗi phiếu kho chỉ được liên kết với tối đa **một** hóa đơn chưa hủy (`BR-HD3_DOCUMENT_ALREADY_INVOICED`). Thực tế nếu có trường hợp một lần nhận/giao hàng tách xuất nhiều hóa đơn thì chủ dự án muốn giữ nguyên nguyên tắc 1 phiếu – 1 hóa đơn (tách phiếu kho tương ứng) hay cho phép liên kết nhiều hóa đơn?

### Cách kiểm tra thủ công
1. Chạy `npm run dev`, đăng nhập `admin`. Gán quyền `PURCHASE_ORDER`, `SALES_ORDER`, `INVOICE` cho các vai trò tương ứng (`PURCHASER`, `SALES`, `WH_ACCOUNTANT`, `STOREKEEPER`, `BOD`). Kiểm tra ở **Quản trị → Cấu hình duyệt** thấy người duyệt Đơn mua hàng và Đơn bán hàng đang để trống.
2. **Đơn mua & nhập 2 lần:** đăng nhập `PURCHASER` → vào **Mua hàng** → lập Đơn mua hàng (ví dụ 40 bao = 1000 kg) → Gửi duyệt → thử duyệt sẽ thấy báo chưa cấu hình người duyệt → cấu hình duyệt 2 cấp cho `PURCHASE_ORDER` → duyệt đủ 2 cấp → kiểm tra đơn đã duyệt không sửa được.
3. Từ đơn mua đã duyệt bấm **Lập phiếu nhập kho**: nhận đợt 1 (16 bao = 400 kg), thử lập đồng thời phiếu nháp đợt 2 là 25 bao (sẽ bị chặn `BR09`) → duyệt ghi sổ đợt 1 → đơn mua chuyển **Nhận một phần** → lập & ghi sổ đợt 2 (24 bao) → đơn mua chuyển **Đã nhận đủ** → thử bỏ ghi sổ phiếu đợt 2 → đơn mua quay về **Nhận một phần**.
4. **Trả hàng NCC:** mở phiếu nhập mua đã ghi sổ → bấm **Trả hàng NCC** → trả 100 kg đúng lô → duyệt ghi sổ. Thử lập phiếu `NK` lý do Mua hàng không chọn đơn mua sẽ bị chặn `BR-MB1`.
5. **Đơn bán, FEFO & trả lại:** lập Đơn bán vượt tồn khả dụng → thấy cảnh báo vàng BR05 nhưng vẫn lưu được → cấu hình duyệt 2 cấp cho `SALES_ORDER` và duyệt → bấm **Lập phiếu xuất kho**, bấm bóng đèn gợi ý **FEFO**, thử nhập mã `LOC:...` / `LOT:...` vào ô **Quét QR đối chiếu xuất bán** → giao 2 lần (**Giao một phần** → **Đã giao đủ**) → từ phiếu xuất đã ghi sổ bấm **Hàng bán bị trả lại** → thấy ô Đơn giá tự khóa theo giá xuất gốc.
6. **Hóa đơn & Đối chiếu:** vào **Hóa đơn** → tạo hóa đơn mua vào / bán ra (tổng tiền tự tính; thử nhập trùng ký hiệu + số sẽ bị chặn) → mở tab **Liên kết & Đối chiếu** chọn các phiếu nhập/xuất và phiếu trả hàng đã ghi sổ → kiểm tra trả hàng được tính âm và trạng thái **Khớp / Lệch** → kiểm tra tab **Chưa đối chiếu** → thử hủy hóa đơn bắt buộc lý do.

### Kiểm thử tự động
**90/90 ca đạt** (`server/tests/auth.test.js`: 7, `admin.test.js`: 19, `catalog.test.js`: 15, `inventory.test.js`: 27, `gd4.test.js`: 10, `gd5.test.js`: 12). `npm run build` đạt; kiểm thử không đụng `server/data`.

---

## GĐ4 – Chuyển kho, lắp ráp, lệnh sản xuất, kiểm kê, trang Quy trình (25/11/2026, Gemini, nhánh `gd4-kho-mo-rong`)

### Sửa G1–G6 theo `docs/review/gd4-lan1.md` (lần 1 → gửi kiểm tra lần 2)
- **Migration mới `009_gd4_review_fixes.sql`** (không sửa `001_`–`008_`): tạo bảng sổ vận chuyển riêng `in_transit_ledger` và bảng lưu trữ `in_transit_ledger_archives`; mở rộng ràng buộc `transfer_discrepancies` hỗ trợ trạng thái `in_progress` và 2 phương án xử lý thừa `supplement_transfer`, `return_surplus_physical`.
- **G1 (Khóa phiếu thừa/thiếu kiểm kê & phiếu xử lý chênh lệch đã ghi sổ):** phiếu có `source_type = 'KK'` bị chặn bỏ ghi sổ, sửa và hủy riêng lẻ (`BR-K2_STOCKTAKE_DOC_LOCKED`); phiếu có `source_type = 'TRANSFER_DISCREPANCY'` đã ghi sổ bị chặn bỏ ghi sổ riêng lẻ (`BR-CK2_DISCREPANCY_DOC_LOCKED`). Muốn điều chỉnh thì lập phiếu kiểm kê mới hoặc chứng từ điều chỉnh (TV5).
- **G2 (Nhận thừa khi chuyển kho không tạo tồn ảo):** khi nhận hàng chuyển kho (`receiveTransferDocument`), số lượng ghi sổ kho đến bị giới hạn **tối đa bằng SL xuất đi** (`Math.min(received, shipped)`); phần thừa chưa vào sổ, chỉ ghi vào biên bản chênh lệch ở trạng thái Chờ xử lý. Biên bản thừa có 2 hướng xử lý:
  - `(a) supplement_transfer`: xác nhận kho đi xuất thiếu sổ → sinh phiếu `CK` bổ sung (kho đi → kho đến), kiểm tra tồn kho đi (BR03) và duyệt 2 cấp bình thường; khi ghi sổ xuất kho đi + nhập kho đến phần thừa trong cùng transaction.
  - `(b) return_surplus_physical`: trả lại hàng thừa cho kho đi ngoài sổ (hàng chưa từng vào sổ kho đến) → không sinh phiếu kho, không ghi sổ kho, đóng biên bản kèm lý do bắt buộc.
  - Tổng tồn công ty (tồn vật lý + đang vận chuyển) không thay đổi sau mọi bước chuyển kho.
- **G3 (Vòng đời biên bản chênh lệch & kiểm tra quyền kho sinh phiếu):** biên bản chênh lệch đi đủ 3 trạng thái **Chờ xử lý (`pending`) → Đang xử lý (`in_progress`, khi sinh phiếu nháp) → Đã xử lý (`resolved`, chỉ khi phiếu xử lý đã duyệt cấp 2 & ghi sổ)**. Hủy phiếu xử lý đang nháp tự động đưa biên bản về `pending` (trong cùng transaction + ghi nhật ký). Người bấm xử lý bắt buộc có quyền `create` của loại phiếu sinh ra và quyền kho trên đúng `warehouse_id` của phiếu sinh ra (BR17); thiếu trả 403, không sinh gì.
- **G4 (Sổ vận chuyển riêng `in_transit_ledger`, không ghi dòng ảo vào thẻ kho):**
  - Cách làm: dùng bảng sổ vận chuyển riêng `in_transit_ledger` (do duy nhất `server/src/core/posting/` ghi, kèm `in_transit_ledger_archives` khi bỏ ghi sổ phiếu đang vận chuyển).
  - Bước xuất đi CK 2 bước: xuất `stock_ledger` tại kho đi + nhập `in_transit_ledger` (`entry_type = 'ship'`).
  - Bước nhận CK: xuất `in_transit_ledger` (`entry_type = 'receive'`) + nhập `stock_ledger` tại kho đến (tối đa SL xuất).
  - Phiếu `XK` hao hụt chuyển kho (`transfer_loss`): **chỉ ghi xuất `in_transit_ledger` (`entry_type = 'loss'`)**, không ghi bất kỳ dòng nhập/xuất ảo nào vào `stock_ledger` hay thẻ kho kho đi (không làm lệch giá bình quân GĐ6).
  - Phiếu `CK` ngược trả hàng thiếu đang vận chuyển (`return_transfer`): xuất `in_transit_ledger` (`entry_type = 'return'`) + nhập `stock_ledger` tại kho đi.
  - Tra cứu hàng đang vận chuyển (`GET /api/stock/in-transit`) tính trực tiếp từ `SUM(qty_in_milli - qty_out_milli)` trên `in_transit_ledger`; `rebuildStockBalances()` dựng lại tồn kho thật khớp 100%.
- **G5 (Bắt buộc gắn LSX cho các lý do sản xuất):** từ GĐ4, lập/sửa/gửi duyệt phiếu `NK` lý do `production_finished`, `production_scrap`, `material_return` và `XK` lý do `production_material` bắt buộc có `sourceType = 'LSX'` và `sourceId` là lệnh sản xuất đã duyệt, chưa đóng (`BR-SX2_PRODUCTION_ORDER_REQUIRED`). Giao diện `InventoryDocModal` hiển thị ô chọn Lệnh sản xuất bắt buộc khi chọn các lý do này.
- **G6 (Chặn trùng phạm vi giữa 2 phiếu kiểm kê đang mở):** khi chụp tồn (`POST /api/stocktakes/:id/snapshot`), kiểm tra giao phạm vi (`warehouse`, `zone`, `bin`, `item_group` đệ quy) với mọi phiếu kiểm kê khác đang ở trạng thái `counting` / `pending_l1` / `pending_l2` trong cùng kho; nếu giao nhau báo `BR-K3_STOCKTAKE_OVERLAP`. Hai ô rời nhau trong cùng kho vẫn chụp tồn song song được.
- **Kiểm thử tự động sau sửa lần 2:** **78/78 ca đạt** (`gd4.test.js`: 10 ca phủ đủ G1–G6, `inventory.test.js`: 27 ca cập nhật phần test B1/B4 gắn LSX theo G5, `auth`: 7, `admin`: 19, `catalog`: 15); `npm run build` đạt; không đụng `server/data`.

### Đã làm
- **Migration mới `008_gd4_warehouse_extended.sql`** (không sửa `001_`–`007_`): bổ sung `inventory_documents.received_date`, `inventory_document_lines.over_bom_reason` và tạo 5 bảng mới `transfer_discrepancies`, `production_orders`, `production_order_materials`, `stocktakes`, `stocktake_lines`.
- **Mở rộng lõi duyệt & ghi sổ (`server/src/core/approval/`, `server/src/core/posting/`):**
  - Máy duyệt 2 cấp hỗ trợ thêm `production_orders` (`approved`, kiểm tra quyền trên cả kho NVL và kho TP) và `stocktakes` (`draft → counting → pending_l1 → pending_l2 → posted`, từ chối về `counting`), áp dụng đầy đủ toàn bộ quy tắc GĐ3 (A2 bắt buộc `version`, B2 ADMIN không duyệt, B3 người lập/từng sửa không duyệt, TV1 audit trong transaction, TV2 bắt buộc lý do).
  - Service ghi sổ duy nhất `core/posting/` mở rộng cho `CK` (1 bước chuyển vị trí + 2 bước giữa hai kho + bước nhận `postTransferReceiveEntries` giữ giá xuất kho đi BR15 + CK ngược trả thiếu / XK `transfer_loss`), `LR` (lắp ráp & tháo dỡ trong 1 transaction, giá bộ = tổng giá trị thành phần), tự sinh lô `<số LSX>-<2 chữ số thứ tự>` khi ghi sổ `NK` thành phẩm từ LSX, đồng bộ NVL xuất/trả trên LSX, khóa ghi sổ/bỏ ghi sổ/nhận chuyển kho khi đang kiểm kê (`BR-K1_STOCKTAKE_IN_PROGRESS`), chặn bỏ ghi sổ phiếu CK đã nhận (`BR-CK1_ALREADY_RECEIVED`) và phiếu thuộc LSX đã đóng (`BR16_PRODUCTION_ORDER_CLOSED`).
- **Chuyển kho (`CK`, MH18):**
  - Chuyển giữa 2 kho (`transfer`, chặn cùng kho `BR10_SAME_WAREHOUSE`) và chuyển vị trí trong cùng kho (`relocate`, chặn cùng ô `BR10_SAME_BIN`).
  - Bước nhận (`POST /api/inventory-documents/:id/receive`): chỉ Thủ kho có quyền kho đến (không phải ADMIN, không phải người lập), ngày nhận ≥ ngày xuất (`BR-D8_RECEIVE_BEFORE_SHIP`), mở thẳng bằng quét `DOC:<số phiếu>`.
  - Thiếu/thừa tự sinh biên bản chênh lệch (`transfer_discrepancies`); xử lý (`POST /api/transfer-discrepancies/:id/resolve`, Thủ kho hoặc Kế toán kho) sinh phiếu `XK` lý do `transfer_loss` hoặc `CK` ngược qua duyệt 2 cấp bình thường; chặn lập tay `transfer_loss` (`BR-R1_SYSTEM_REASON_ONLY`).
  - Tra cứu hàng đang vận chuyển (`GET /api/stock/in-transit`) dựng lại trực tiếp từ sổ kho; `rebuildStockBalances()` khớp 100%.
  - Giao diện `TransfersTab.jsx` gồm 3 tab con: Phiếu chuyển kho, Hàng đang vận chuyển, Biên bản chênh lệch.
- **Lắp ráp / tháo dỡ (`LR`, MH20):**
  - Hỗ trợ vai trò dòng `component` / `finished`, gợi ý thành phần từ định mức loại `assembly` (`GET /api/suggestions/assembly-bom`), chặn thiếu thành phần (`BR03_NEGATIVE_STOCK`, không ghi gì vào sổ kho), hỗ trợ tạo lô mới và Putaway/FEFO theo chiều nhập/xuất của từng dòng.
- **Lệnh sản xuất (`LSX`, MH19) & Truy xuất lô:**
  - Module `server/src/modules/production/`: lập theo định mức hiệu lực, tự tính NVL, duyệt 2 cấp theo `approval_configs` (vẫn để trống mặc định → báo `APPROVAL_NOT_CONFIGURED` đến khi cấu hình).
  - Liên kết chứng từ gốc thật (`sourceType: 'LSX'`, từ chối mọi giá trị không hợp lệ giữ nguyên B5-a): xuất NVL (`production_material`, cho phép xuất phế liệu nghiền lại từ kho phế liệu), nhập TP (`production_finished`, tự sinh lô `<số LSX>-01`, giá kế hoạch B1), nhập phế liệu (`production_scrap` vào kho phế liệu), trả NVL thừa (`material_return`).
  - Xuất NVL vượt định mức: cảnh báo `BR-SX1_OVER_BOM` và bắt buộc nhập `overBomReason` (`BR-SX1_OVER_BOM_REASON_REQUIRED`), hiển thị trong báo cáo định mức – thực tế (`GET /api/production-orders/:id/variance`).
  - Đóng lệnh (`POST /api/production-orders/:id/close`): chặn nếu còn phiếu nháp/chờ duyệt (`BR16_OPEN_DOCS_EXIST`), sau khi đóng chặn lập thêm phiếu (`BR16_PRODUCTION_ORDER_CLOSED`).
  - Truy xuất nguồn gốc lô (`GET /api/lots/:id/trace` & hộp thoại trong `LotsTab.jsx`, mở trực tiếp từ danh sách lô hoặc quét `LOT:`): truy ngược lô TP → LSX → các lô NVL đã xuất, đồng thời truy xuôi lô NVL → LSX → lô TP.
- **Kiểm kê (`KK`, MH21):**
  - Module `server/src/modules/stocktake/`: lập phiếu (kho, phạm vi toàn kho / nhóm hàng / khu / ô, thời điểm chốt), chụp tồn (`POST /api/stocktakes/:id/snapshot`), nhập số đếm (`PUT /api/stocktakes/:id/counts` bằng tay / quét QR hoặc Import Excel mẫu `stocktake-counts` có lưu `import_runs` TV6).
  - Bắt buộc nguyên nhân và hướng xử lý cho dòng chênh lệch (`BR-K2_DIFF_REASON_REQUIRED`).
  - Duyệt 2 cấp (`STOCKTAKE_BOARD` → `BOD`): duyệt cấp 2 xong trong cùng transaction tự sinh & tự ghi sổ `NK` (`stocktake_surplus`) và `XK` (`stocktake_shortage`) đúng ngày chốt; chặn chọn tay 2 lý do này (`BR-R1_SYSTEM_REASON_ONLY`).
- **Trang Quy trình (MH14) & Mở rộng chung:**
  - `ProcessTab.jsx`: sơ đồ 7 bước như mẫu MISA; bước 6 Tính giá xuất kho hiện "Sẽ có ở GĐ6" (không bấm được); các bước khác mở trực tiếp form lập mới dùng chung; bước thiếu quyền `create` bị làm mờ.
  - Mở rộng Danh sách chờ duyệt (`GET /api/approvals/pending` & `ApprovalsPage.jsx`), quét QR `DOC:` (`CK`, `LR`, `LSX`, `KK`), Lịch sử chỉ đọc (TV7–TV8), đính kèm và Thẻ kho cho toàn bộ chứng từ mới.

### Chưa làm / để giai đoạn sau
- Đơn mua, đơn bán, hóa đơn và đối chiếu (GĐ5).
- Tính giá xuất kho bình quân cuối kỳ, khóa sổ, báo cáo 01-VT / 02-VT / S12-DN / NXT (GĐ6).
- Dashboard, biểu đồ kho, tra cứu chứng từ tổng hợp, dữ liệu mẫu `demo.sqlite` (GĐ7).
- Cài đặt ẩn/hiện trường theo lý do phiếu (để sau theo chốt 25/11/2026).

### Quyết định tự đưa ra – cần xác nhận
- **Sổ vận chuyển riêng (`in_transit_ledger`, G4):** chọn tách bảng `in_transit_ledger` (+ `in_transit_ledger_archives` khi bỏ ghi sổ) do duy nhất `core/posting/` ghi thay vì tạo kho ảo trong bảng `warehouses`, giúp tránh mọi rủi ro kho ảo lọt vào danh mục/báo cáo/phân quyền kho, đồng thời thẻ kho và tính giá bình quân (GĐ6) hoàn toàn sạch không có dòng ảo, hàng đang vận chuyển vẫn truy vấn và đối chiếu trực tiếp từ sổ.
- **Mã biên bản chênh lệch:** dùng định dạng `BBCL-<số phiếu CK>-<2 chữ số dòng>` để không sửa danh sách tiền tố chứng từ `DOC_PREFIXES` của GĐ1.
- **Tỷ lệ phân bổ giá trị khi tháo dỡ (LR `disassembly`):** khi tháo dỡ 1 bộ thành nhiều thành phần, tổng giá trị nhập các thành phần = đúng giá trị xuất của bộ, phân bổ theo trọng số `SL × giá kế hoạch` (hoặc theo `SL` nếu chưa có giá kế hoạch) và dồn phần làm tròn về dòng cuối.

### Câu hỏi cho chủ dự án
- Với phiếu `XK` xuất hao hụt chuyển kho (`transfer_loss`) và `CK` ngược trả hàng thiếu từ biên bản chênh lệch: hiện tại người lập là Thủ kho hoặc Kế toán kho bấm "Xử lý" và phiếu sinh ra vẫn đi qua duyệt 2 cấp (Thủ kho → Kế toán kho). Trường hợp kho đi và kho đến chỉ có 1 Thủ kho mỗi kho, cần người xử lý khác vai trò/kho với người duyệt cấp 1 — chủ dự án xác nhận giữ nguyên nguyên tắc tách quyền chặt (BR-D1) này hay có yêu cầu khác?

### Cách kiểm tra thủ công
1. Chạy `npm run dev`. Đăng nhập `admin`, cấu hình quyền cho `WH_STAFF`, `STOREKEEPER`, `WH_ACCOUNTANT`, `PRODUCTION`, `STOCKTAKE_BOARD`, `BOD` và cấu hình duyệt 2 cấp cho `PRODUCTION_ORDER` (ví dụ `PRODUCTION` → `BOD`).
2. Vào **Kho → Quy trình**: kiểm tra sơ đồ 7 bước; bước 6 "Tính giá xuất kho" hiện nhãn "Sẽ có ở GĐ6" và không bấm được; thử đăng nhập tài khoản không có quyền `create` một loại phiếu sẽ thấy ô đó mờ đi.
3. **Chuyển kho:** lập phiếu CK giữa 2 kho → duyệt 2 cấp → kiểm tra tab **Hàng đang vận chuyển** thấy đúng SL → đăng nhập Thủ kho kho đến, quét `DOC:<số CK>` → bấm **Nhận hàng tại kho đến** (thử nhận đủ và thử nhận thiếu) → vào tab **Biên bản chênh lệch** bấm **Xử lý** (hao hụt hoặc trả về kho đi) → duyệt 2 cấp phiếu sinh ra → kiểm tra tồn và hàng đang vận chuyển về 0. Thử chuyển vị trí nội bộ 1 bước trong cùng kho.
4. **Lắp ráp / tháo dỡ:** vào **Kho → Lắp ráp, tháo dỡ** → chọn thành phẩm bộ và bấm **Điền thành phần** từ định mức lắp ráp → duyệt 2 cấp → kiểm tra thành phần giảm, bộ tăng; làm tương tự chiều Tháo dỡ.
5. **Lệnh sản xuất & truy xuất lô:** lập LSX theo định mức hiệu lực → duyệt 2 cấp → từ màn hình LSX bấm **Xuất NVL** (thử xuất vượt định mức để kiểm tra cảnh báo và bắt buộc lý do vượt), **Nhập thành phẩm** (để trống lô để hệ thống tự sinh `<số LSX>-01`), **Nhập phế liệu**, **Trả NVL thừa** → duyệt hết các phiếu → bấm **Đóng lệnh SX** → xem tab **Định mức – Thực tế** → sang **Hàng hóa và kho → Lô hàng** bấm **Truy xuất** trên lô `<số LSX>-01` để thấy LSX và các lô hạt nhựa đã xuất.
6. **Kiểm kê:** đăng nhập Thủ kho → **Kho → Kiểm kê** → lập phiếu chọn phạm vi & thời điểm chốt → bấm **Chụp tồn sổ sách** → thử duyệt ghi sổ một phiếu kho chạm ô trong phạm vi với ngày HT ≤ ngày chốt (bị chặn `BR-K1`) → nhập số đếm bằng tay hoặc bấm **Nhập Excel số đếm** (tải file mẫu `stocktake-counts`) → nhập nguyên nhân & hướng xử lý cho dòng lệch → gửi duyệt → Hội đồng kiểm kê duyệt cấp 1 → BGĐ duyệt cấp 2 → mở 2 phiếu NK thừa / XK thiếu tự sinh đã ghi sổ.

### Kiểm thử tự động
76 ca đạt (`server/tests/auth.test.js`: 7, `admin.test.js`: 19, `catalog.test.js`: 15, `inventory.test.js`: 27, `gd4.test.js`: 8). `npm run build` đạt.

---

## GĐ6D – Vẽ sơ đồ chỉ bằng Excel, bỏ QR, báo cáo "Tồn theo vị trí" – chờ làm (26/11/2026)

Chủ dự án yêu cầu. **Làm sau GĐ6C, trước GĐ7.** Yêu cầu chi tiết: `docs/yeu-cau/gd6d-ve-excel-bo-qr-ton-theo-vi-tri.md`.

## GĐ6C – Danh sách chính – chi tiết và tham chiếu chứng từ – chờ làm (25/11/2026)

Chủ dự án yêu cầu theo mẫu MISA. **Làm sau GĐ6B, trước GĐ7.** Yêu cầu chi tiết: `docs/yeu-cau/gd6c-danh-sach-va-tham-chieu.md`.

## GĐ6 – Chuẩn bị (25/11/2026, Claude)

GĐ5 đạt kiểm tra lần 2, đã merge `main`. Trang Quy trình đổi sang sơ đồ dạng trục, giao diện tối giản (chủ dự án chọn). Phạm vi GĐ6: `GEMINI.md` mục 5.

### Quyết định của Claude khi soạn GĐ6 – chủ dự án xác nhận sau
1. Kỳ có SL tồn đầu + nhập = 0: đơn giá lấy tháng trước → giá kế hoạch → 0.
2. Hội tụ chuyển kho vòng: dừng khi chênh lệch < 1 đồng, tối đa 100 vòng.
3. Làm tròn: tồn cuối SL 0 thì GT 0, lệch dồn vào dòng xuất cuối kỳ.
4. Phiếu nháp/chờ duyệt trong kỳ: chỉ cảnh báo; kiểm kê chưa xong: chặn tính giá.
5. Khóa sổ theo thứ tự tháng; mở khóa chỉ kỳ khóa gần nhất, bắt buộc lý do.
6. 01-VT/02-VT: cột "SL theo chứng từ" và TK Nợ/Có để trống.

## GĐ5 – Chuẩn bị (25/11/2026, Claude)

GĐ4 đạt kiểm tra lần 2, đã merge `main`. Phạm vi GĐ5: `GEMINI.md` mục 5.

### Quyết định của Claude khi soạn GĐ5 – chủ dự án xác nhận sau
1. Từ GĐ5, nhập mua / xuất bán / trả NCC / hàng bán trả lại bắt buộc gắn chứng từ nguồn; mua bán không qua đơn dùng lý do "khác".
2. Trả hàng NCC gắn phiếu nhập mua gốc; hàng bán trả lại gắn phiếu xuất bán gốc, giá = giá xuất gốc.
3. Hóa đơn không duyệt (ma trận không có), tổng tiền tự tính, chỉ liên kết phiếu đã ghi sổ cùng đối tác.
4. Chưa làm "đóng đơn còn thiếu" (chưa có yêu cầu).
5. Người duyệt đơn mua, đơn bán vẫn để trống.

## GĐ4 – Chuẩn bị (25/11/2026, Claude)

Phạm vi và điều kiện hoàn thành: `GEMINI.md` mục 5. Chủ dự án yêu cầu làm tiếp hết các giai đoạn, phần dữ liệu mẫu để thử và cài đặt trường để sửa sau.

### Quyết định của Claude khi soạn GĐ4 – chủ dự án xác nhận sau
Theo nguyên tắc quản lý chặt, rủi ro thấp, truy vết được:
1. Mã lô thành phẩm sinh tự động: `<số LSX>-<2 chữ số thứ tự>` (ví dụ `LSX2026-00001-01`).
2. Xuất NVL vượt định mức (dung sai đang để trống): không chặn, cảnh báo + bắt buộc lý do vượt.
3. Kiểm kê: phiếu thừa/thiếu tự sinh và tự ghi sổ khi BGĐ duyệt cấp 2 (đã duyệt 2 cấp ở phiếu kiểm kê), ngày hạch toán = thời điểm chốt.
4. Trong lúc kiểm kê chưa hoàn tất: chặn ghi sổ phiếu chạm ô trong phạm vi với ngày hạch toán ≤ thời điểm chốt.
5. Lý do mới: xuất `transfer_loss` (hao hụt chuyển kho), nhập `stocktake_surplus`, xuất `stocktake_shortage` (chỉ hệ thống sinh).
6. Phiếu chuyển kho đã nhận không bỏ ghi sổ được; sửa bằng chứng từ điều chỉnh / chuyển ngược.
7. Người duyệt Lệnh sản xuất vẫn để trống – phải cấu hình trước khi dùng.

### Việc để sau (chủ dự án chốt 25/11/2026)
- Dữ liệu mẫu để thử nhanh (file dữ liệu riêng `demo.sqlite`).
- Cài đặt ẩn/hiện trường theo lý do phiếu (xem mục GĐ3).

## GĐ3 – Lõi kho (25/11/2026, Gemini, nhánh `gd3-loi-kho`)

### Sửa L1–L4 theo `docs/review/gd3-lan3.md` (lần 3 → gửi kiểm tra lần 4)
- **L1 (Cách ly thư mục upload khi test):** khi `DB_PATH=:memory:` (hoặc chạy Vitest), `uploadDir` / `uploadRootDir()` tự động dùng thư mục tạm riêng trong `os.tmpdir()` theo tiến trình, tuyệt đối không đụng vào `server/data/uploads`. Test chỉ dọn thư mục tạm của chính nó (có test xác nhận).
- **L2 (Chữ ký đầu tệp đính kèm):** kiểm tra magic bytes cho `.pdf` (`%PDF`), `.png` (`89 50 4E 47`), `.jpg`/`.jpeg` (`FF D8 FF`), `.xlsx`/`.docx` (`50 4B 03 04`); không khớp báo `BR-F1_FILE_CONTENT_MISMATCH`.
- **L3 (Phân quyền thêm/gỡ tệp theo trạng thái phiếu):** phiếu nháp / chờ duyệt chỉ người lập được thêm/gỡ tệp (`BR-D7_NOT_CREATOR`); phiếu đã ghi sổ chỉ người có quyền kho + quyền `update` hoặc `approve` của loại phiếu được thêm (không được gỡ); phiếu đã hủy không cho thêm/gỡ.
- **L4 (Gỡ tệp giữ nguyên file trên đĩa để truy vết):** thêm migration `007_attachment_soft_remove.sql` (`removed_at`, `removed_by`, `remove_reason`); gỡ tệp trên phiếu nháp/chờ duyệt bắt buộc nhập lý do (`BR-D2_REASON_REQUIRED`), chỉ đánh dấu đã gỡ (ẩn khỏi danh sách hiện hành, giữ tệp trên đĩa), hiển thị mục **"Tệp đính kèm đã gỡ"** trong Lịch sử chứng từ và người có quyền xem vẫn tải lại được.

### Bổ sung theo `docs/review/gd3-b8-truong-du-lieu.md` (B8, B5-a, A3-a, TV1–TV8 → gửi kiểm tra lần 3)
- **Migration mới `006_doc_fields_and_traceability.sql`:** thêm `posting_date`, `contact_partner_id`, `contact_name`, `attached_doc_count`, `external_doc_no`, `external_doc_date`, `posting_count`, `adjusted_document_id`, `import_run_id` trên `inventory_documents` và các bảng `import_runs`, `document_attachments`, `stock_ledger_archives`, `document_posting_snapshots`.
- **B8 – Trường dữ liệu phiếu nhập/xuất:**
  - Tách **Ngày chứng từ (`doc_date`)** và **Ngày hạch toán (`posting_date`)** (mặc định bằng ngày chứng từ, chặn `posting_date < doc_date` với `BR-D8_POSTING_BEFORE_DOC_DATE`). Sổ kho, thẻ kho, khóa kỳ (BR08), giá tạm, BR03 lũy kế và kiểm tra HSD lô (BR-L2) đều tính theo ngày hạch toán; số chứng từ sinh theo năm ngày chứng từ và không nhận `docNo` sửa tay từ client.
  - Bổ sung Mã + Tên người giao hàng (NK/DK) / người nhận hàng (XK), Diễn giải (đổi nhãn từ Ghi chú), Kèm theo … chứng từ gốc, Theo chứng từ số / ngày, Tổng tiền hiển thị lớn góc phải.
  - Đính kèm tệp trên đĩa server (`config.uploadDir/documents`), tối đa 5MB, chỉ nhận `.pdf`, `.jpg`/`.jpeg`, `.png`, `.xlsx`, `.docx`; kiểm tra quyền kho khi tải về; phiếu đã ghi sổ chỉ được thêm, không được xóa (`BR07_POSTED_ATTACHMENT_IMMUTABLE`).
- **B5-a & A3-a:** API từ chối (400) nếu gửi `sourceType`/`sourceId` ở GĐ3; kiểm tra lệch NSX/HSD lô (`BR-L1_LOT_MISMATCH`) ngay khi lưu, khi gửi duyệt, khi nhập Excel và khi ghi sổ.
- **TV1–TV8 (Truy vết sai sót):**
  - **TV1:** đưa `writeAudit` vào bên trong transaction cho tạo, sửa (đủ đầu phiếu + toàn bộ dòng trước/sau), nhập Excel, đính kèm và các thao tác duyệt.
  - **TV2:** bắt buộc lý do (`BR-D2_REASON_REQUIRED`) cho cả từ chối, hủy và bỏ ghi sổ, lưu ở lịch sử duyệt và nhật ký.
  - **TV3:** trước khi xóa dòng `stock_ledger` khi bỏ ghi sổ, chép nguyên sang `stock_ledger_archives` (kèm người, thời điểm, lý do, lần ghi sổ).
  - **TV4:** tăng `posting_count` mỗi lần ghi sổ và lưu ảnh chụp đầu phiếu + dòng vào `document_posting_snapshots`.
  - **TV5:** thêm trường **"Điều chỉnh cho chứng từ"** (`adjustedDocumentId`) trỏ tới phiếu đã ghi sổ cùng kho; phiếu gốc hiển thị danh sách phiếu điều chỉnh liên kết.
  - **TV6:** lưu tệp Excel gốc lên đĩa (`config.uploadDir/imports`) + bản ghi `import_runs` liên kết với các phiếu `DK` sinh ra, hỗ trợ tải lại file gốc (có kiểm tra quyền kho).
  - **TV7:** API `GET /api/inventory-documents/:id/history` và tab **"Lịch sử chứng từ"** trong phiếu hiển thị dòng thời gian (xem trước–sau), các lần ghi sổ và các dòng sổ kho đã gỡ.
  - **TV8:** không có API/màn hình sửa hay xóa nhật ký, lịch sử duyệt, bảng lưu trữ sổ kho (có test xác nhận 404).

### Sửa theo `docs/review/gd3-lan1.md` (lần 1 → gửi kiểm tra lần 2)
- **A1 (Xuất lùi ngày & bỏ ghi sổ làm âm thẻ kho):** kiểm tra tồn lũy kế không âm trên `stock_ledger` tại mọi ngày từ `doc_date` trở về sau (nhập trước, xuất sau trong cùng ngày) cho từng khóa `(kho, ô, mặt hàng, lô)` khi lưu/gửi duyệt/ghi sổ phiếu xuất và khi bỏ ghi sổ phiếu nhập/đầu kỳ; lỗi `BR03_NEGATIVE_STOCK` nêu rõ ngày bị âm. Thẻ kho cũng sắp xếp nhập trước, xuất sau trong cùng ngày.
- **A2 (Bắt buộc `version`):** bắt buộc truyền `version` trên `submit`, `approve`, `reject`, `cancel`, `unpost` (thiếu → 400, sai → 409 `VERSION_CONFLICT`). Client gửi `version` ở mọi thao tác.
- **A3 (Không tạo lô lúc nháp):** thêm migration `005_pending_lot_and_editors.sql` lưu `new_lot_no`, `new_lot_mfg_date`, `new_lot_exp_date` trên dòng phiếu; chỉ tạo bản ghi `lots` khi ghi sổ (kể cả nhập Excel số dư đầu kỳ). Nếu khi ghi sổ đã có lô cùng số với cùng mặt hàng mà NSX/HSD khác → báo `BR-L1_LOT_MISMATCH`.
- **B1 (Đơn giá nhập & đầu kỳ):** bắt buộc đơn giá > 0 (`BR-C1_UNIT_COST_REQUIRED`) cho `NK` (`purchase`, `sales_return`, `material_return`, `other`) và `DK` (cả tay và Excel); `NK` (`production_finished`, `production_scrap`) để trống thì tự lấy giá kế hoạch, thiếu giá kế hoạch thì chặn (`BR-C2_PLANNED_COST_MISSING`), kiểm tra cả khi lưu và khi ghi sổ.
- **B2 (ADMIN không duyệt):** chặn mọi tài khoản có vai trò `ADMIN` duyệt chứng từ kể cả khi được gán thêm vai trò duyệt (`BR-D6_ADMIN_CANNOT_APPROVE`), danh sách chờ duyệt của ADMIN luôn rỗng; ADMIN vẫn xem được.
- **B3 (Chỉ người lập sửa & người từng sửa không duyệt):** chỉ người lập mới được sửa / gửi duyệt / hủy phiếu nháp (`BR-D7_NOT_CREATOR`); lưu vết bảng `document_editors` (và kiểm tra cả `audit_logs`) để chặn mọi người từng lập/sửa duyệt ở cả 2 cấp (`BR-D1_SELF_APPROVAL`).
- **B4 (Lô cách ly `quarantine`):** chặn mọi phiếu xuất dùng lô `quarantine`, `locked` (`BR-L2_LOT_NOT_AVAILABLE`) hoặc `expired` (`BR-L2_LOT_EXPIRED`), chỉ trừ `supplier_return` và `disposal`, kiểm tra khi lưu, gửi duyệt và ghi sổ; gợi ý FEFO cũng loại các lô này.
- **B5 (Ghi chú khi không có chứng từ gốc):** bắt buộc nhập `note` khi chứng từ không có `sourceId` (lỗi 400 tại trường `note`).
- **B6 (Khóa số dư đầu kỳ):** khi kho đã có bất kỳ phiếu `NK`/`XK` nào đã ghi sổ, chặn lập mới, sửa, gửi duyệt, bỏ ghi sổ `DK` và nhập Excel `opening-balance` vào kho đó (`BR-OB1_WAREHOUSE_HAS_TRANSACTIONS`).
- **B7 (Chặn cứng xuất vượt tồn):** xuất vượt tồn chặn cứng cả khi lưu, gửi duyệt và ghi sổ (`BR03_NEGATIVE_STOCK`); giữ quyền `cancel/approve/unpost` cho `OPENING_BALANCE` và cảnh báo sức chứa kg/pallet.
- **C (Tài liệu):** cập nhật `docs/01-srs.md` với toàn bộ quy tắc B1–B7 và mã lỗi mới.

### Đã làm
- Migration `004_inventory.sql`: tạo 5 bảng `inventory_documents` (có `version`), `inventory_document_lines`, `approval_histories`, `stock_ledger`, `stock_balances` (chỉ mục duy nhất xử lý được `lot_id IS NULL`).
- Máy trạng thái duyệt 2 cấp dùng chung (`server/src/core/approval/`): `Nháp → Chờ duyệt cấp 1 → Chờ duyệt cấp 2 → Đã ghi sổ`, từ chối về Nháp (bắt buộc lý do), Hủy từ Nháp, Bỏ ghi sổ → Nháp; kiểm tra `version` (409 khi lệch), lưu `approval_histories` và nhật ký; áp dụng đầy đủ BR-D1…BR-D7.
- Service ghi sổ duy nhất (`server/src/core/posting/`): ghi `stock_ledger` và cập nhật `stock_balances` trong cùng transaction cho `NK`, `XK`, `DK` (có khung mở rộng sẵn cho `CK`, `LR` ở GĐ4); kiểm tra lại tồn và lô lúc ghi sổ (BR-D4, BR03, BR-L1, BR-L2); bỏ ghi sổ xóa dòng sổ kho và hoàn lại tồn (quyết định T2, chặn nếu làm âm tồn); kèm hàm `rebuildStockBalances()` dựng lại tồn từ sổ kho.
- API và giao diện Phiếu nhập kho (MH16, `NK`), Phiếu xuất kho (MH17, `XK`), Số dư đầu kỳ (MH26, `DK`): form 4 vùng, quét QR thêm nhanh trên dòng, chọn lô có sẵn hoặc tạo lô mới ngay trên dòng phiếu nhập/đầu kỳ, quy đổi đơn vị (BR02), cảnh báo vượt sức chứa không chặn (BR-V2), kiểm tra quyền theo kho (BR17) và kỳ khóa (BR08).
- Gợi ý Putaway 4 bước (`GET /api/suggestions/putaway`), gợi ý xuất FEFO (`GET /api/suggestions/picking`), tra cứu tồn khả dụng (`GET /api/stock/available`), danh sách lô chọn nhanh (`GET /api/stock/lots`).
- Nhập Excel 2 bước cho Số dư đầu kỳ (`opening-balance` trong `modules/catalog/imports.js`), gom theo `(Ngày chứng từ, Kho)` tạo phiếu `DK` ở trạng thái Nháp; duyệt theo `approval_configs`.
- Danh sách chờ duyệt của tôi (MH25, `GET /api/approvals/pending`, nút "Chờ duyệt" có số đếm trên thanh đầu trang).
- Thẻ kho (MH28, `GET /api/reports/stock-card`, tab Thẻ kho ở phân hệ Tổng hợp – hiển thị số lượng theo ĐVT chính).
- Ô quét QR toàn cục hỗ trợ `DOC:<số chứng từ>` (và số phiếu không tiền tố) mở thẳng đúng phiếu `NK`/`XK`/`DK`.
- Hiệu lực liên kết GĐ2: ô đang có tồn hiện trạng thái "Đang dùng" và bị chặn khóa/ngừng theo dõi (BR-V3); mặt hàng đã phát sinh trên sổ kho bị chặn đổi ĐVT chính và cách quản lý lô (BR12).
- Bổ sung quyền `cancel`, `approve`, `unpost` cho mã chức năng `OPENING_BALANCE` trong `server/src/core/permissions/catalog.js` để vai trò không phải ADMIN có thể hủy, duyệt, bỏ ghi sổ phiếu số dư đầu kỳ (vì GĐ1 mới khai báo `view, create, update, import, export`).

### Chưa làm / để giai đoạn sau
- Chuyển kho 2 bước (`CK`), lắp ráp / tháo dỡ (`LR`), lệnh sản xuất, kiểm kê, trang Quy trình (GĐ4).
- Liên kết chứng từ nguồn (đơn mua, đơn bán, lệnh SX, kiểm kê) và lý do thừa/thiếu kiểm kê tự sinh (GĐ4–GĐ5).
- Tính giá xuất kho bình quân cuối kỳ, cột đơn giá/thành tiền trên Thẻ kho, in 01-VT / 02-VT, xuất Excel/PDF báo cáo, khóa sổ kỳ (GĐ6).

### Quyết định tự đưa ra – cần xác nhận
- **Đơn giá xuất tạm ở GĐ3** (trước khi có tính giá ở GĐ6): nếu dòng xuất tích "Giữ giá tay" (`keepManualCost`) hoặc nhập đơn giá > 0 thì dùng giá đó; nếu để 0 (mặc định), khi ghi sổ hệ thống tự lấy giá tạm theo thứ tự: (1) bình quân lũy kế `SUM(value_in - value_out) / SUM(qty_in - qty_out)` trên `stock_ledger` đến hết ngày chứng từ (theo kho nếu mặt hàng bật `costing_by_warehouse`, ngược lại toàn công ty); (2) nếu chưa có giá trị tồn trên sổ kho thì lấy `planned_cost` trên mặt hàng; (3) mặc định `0`.
- **Đơn giá theo đơn vị nhập trên dòng phiếu**: `unit_cost` trên `inventory_document_lines` tính theo đơn vị nhập của dòng (`Thành tiền = SL nhập × Đơn giá`, làm tròn về đồng), còn trên `stock_ledger` luôn quy đổi về đơn vị tính chính (`unit_cost = value / baseQty`).
- **Quyền duyệt theo `approval_configs`**: ngay cả tài khoản `ADMIN` cũng phải có vai trò được cấu hình trong `approval_configs` mới duyệt được cấp đó, và không thể duyệt nếu `role_id` đang để trống (`APPROVAL_NOT_CONFIGURED`).
- **Số dư đầu kỳ nhập Excel**: các dòng cùng `(Ngày chứng từ, Kho)` được gom vào một phiếu `DK` trạng thái Nháp; nếu số lô chưa tồn tại cho mặt hàng thì hệ thống tự tạo lô mới ở trạng thái `available`, nếu đã tồn tại thì dùng lại lô đó.
- **Lập Nháp phiếu xuất khi tồn chưa đủ**: áp dụng BR05 (chỉ cảnh báo tồn khả dụng khi lưu Nháp) và kiểm tra chặn cứng `BR03_NEGATIVE_STOCK` tại thời điểm duyệt cấp 2 ghi sổ (BR-D4).
- **Quy đổi sức chứa ô (BR-V2)**: chỉ so sánh sức chứa theo `kg` hoặc `pallet` khi mặt hàng có ĐVT chính hoặc ĐVT quy đổi mang mã `KG` hoặc `PALLET`/`PLT`; mặt hàng không có quy đổi tương ứng thì bỏ qua cảnh báo sức chứa.
- **Lý do lập tay ở GĐ3**: cho phép lập `NK` (mua hàng, TP sản xuất, phế liệu SX, hàng bán trả lại, NVL thừa trả về, khác) và `XK` (bán hàng, NVL cho SX, trả NCC, hủy/thanh lý, khác) không cần chứng từ nguồn; bắt buộc chọn đối tác phù hợp với các lý do mua hàng, trả NCC (NCC) và bán hàng, hàng bán trả lại (Khách hàng).

### Câu hỏi cho chủ dự án
*(Các câu hỏi đợt 1 đã được chốt và áp dụng trong `docs/review/gd3-lan1.md`.)*

### Cách kiểm tra thủ công
1. Chạy `npm run dev`, đăng nhập `admin`. Tạo kho `K-NVL` (khu lưu trữ, vài ô có sức chứa theo `kg`), đơn vị `KG` và `BAO`, mặt hàng `PP-01` (quản lý lô, ĐVT chính `KG`, quy đổi `1 BAO = 25 KG`, gán POG), nhà cung cấp, khách hàng.
2. Tạo 3 tài khoản (ví dụ `nv1` vai trò `WH_STAFF`, `tk1` vai trò `STOREKEEPER`, `kt1` vai trò `WH_ACCOUNTANT`), cấp quyền tương ứng trên `INV_RECEIPT`, `INV_ISSUE`, `OPENING_BALANCE`, `STOCK_CARD` và gán kho `K-NVL` cho cả 3.
3. Đăng nhập `nv1` → **Kho → Nhập kho**: lập phiếu nhập mua `PP-01`, chọn ĐVT `BAO`, bật "Tạo lô mới", bấm biểu tượng bóng đèn xem gợi ý Putaway, lưu Nháp (nếu vượt sức chứa sẽ thấy cảnh báo màu vàng) → bấm **Gửi duyệt**.
4. Đăng nhập `tk1` → bấm nút **Chờ duyệt** trên thanh đầu trang → mở phiếu → bấm **Duyệt cấp 1**. Thử quét `DOC:<số phiếu>` vào ô QR trên đầu trang để mở trực tiếp phiếu.
5. Đăng nhập `kt1` → **Chờ duyệt** → bấm **Duyệt cấp 2 & Ghi sổ**. Kiểm tra ở **Hàng hóa và kho → Kho, khu, ô**: ô vừa nhập hiện "Đang dùng" và không khóa được (BR-V3); mặt hàng `PP-01` không đổi được ĐVT chính (BR12).
6. Đăng nhập `nv1` → **Kho → Xuất kho**: chọn bán hàng, bấm gợi ý FEFO, gửi duyệt → `tk1` duyệt cấp 1 → `kt1` duyệt cấp 2. Mở **Tổng hợp → Thẻ kho** xem tồn đầu, nhập, xuất, tồn cuối.
7. Thử lập phiếu xuất vượt tồn (bị chặn ở cấp 2 với danh sách dòng thiếu), xuất bán lô hết hạn (bị chặn BR-L2), từ chối không nhập lý do (bị chặn BR-D2), bỏ ghi sổ (tồn quay lại như cũ).
8. Vào **Số dư ban đầu** → **Nhập từ Excel** → tải file mẫu, điền dữ liệu, kiểm tra & nhập → gửi duyệt → thấy báo chưa cấu hình duyệt → vào **Quản trị → Cấu hình duyệt** chọn vai trò cho Số dư đầu kỳ rồi duyệt 2 cấp.

### Kiểm thử tự động
68 ca đạt (`server/tests/auth.test.js`: 7, `admin.test.js`: 19, `catalog.test.js`: 15, `inventory.test.js`: 27).

### Việc chờ làm sau khi GĐ3 đạt
- **Cài đặt trường theo lý do phiếu** (mức 1, người dùng đã chốt 25/11/2026): ẩn/hiện, sắp xếp, độ rộng cột của phiếu nhập/xuất, cấu hình **chung cả công ty theo từng lý do phiếu**, chỉ ADMIN chỉnh. Trường bắt buộc không ẩn được; màn hình xem/duyệt luôn hiện mọi trường có dữ liệu; phiếu in và Excel vẫn đủ theo 01-VT/02-VT.
- **Không làm:** người dùng tự tạo trường mới (mức 2) – để trống ở phân hệ Tùy chọn; khi cần trường cụ thể thì thêm thành trường cố định.

## GĐ2 – Danh mục (25/11/2026, Claude, `main` commit fcfe4e6)

### Đã làm
Kho–khu–ô, nhóm vật tư (cây), vật tư (quy đổi đơn vị, POG, ảnh), đơn vị, định mức (BR13), đối tác, lô (trạng thái, đánh dấu quá hạn), ngừng theo dõi / dùng lại (BR11), giải mã QR `/api/scan`, in nhãn QR PDF, nhập Excel 2 bước cho vật tư và ô, gán kho cho người dùng.

### Chưa làm / để giai đoạn sau
Truy xuất nguồn gốc lô (GĐ4). Ô "đang dùng" và chặn khóa ô có tồn (tự có hiệu lực khi GĐ3 tạo `stock_balances`).

### Quyết định tự đưa ra – cần xác nhận
- Khổ tem nhãn QR tạm A4 3 × 8 (70 × 37 mm).
- Nhập Excel chỉ thêm mới, mã đã có báo lỗi.
- Nội dung QR kèm mã kho / mã hàng: `LOC:<kho>/<ô>`, `LOT:<hàng>/<lô>`.
- Danh sách tra cứu (kho, đơn vị, vật tư, đối tác) chỉ cần đăng nhập; thêm/sửa/nhập/in kiểm tra quyền.

### Kiểm thử tự động
41 ca (`server/tests/auth.test.js`, `admin.test.js`, `catalog.test.js`).

## GĐ1 – Quản trị (25/11/2026, Claude, commit 9c6ac5e)

Người dùng, vai trò, ma trận quyền (ADMIN toàn quyền, vai trò khác để trống), cấu hình duyệt (mặc định theo SRS, LSX/đơn mua/đơn bán/số dư đầu kỳ để trống), nhật ký, sao lưu/phục hồi, thông tin doanh nghiệp, kỳ tháng, số chứng từ `NK2026-00001`.

Quyết định tự đưa ra: số dư đầu kỳ có trong cấu hình duyệt (người duyệt để trống); định dạng số chứng từ `NK2026-00001`.

## GĐ0 – Khung dự án (24/11/2026, Claude, commit 8f33ca0)

Khung client/server, SQLite + migration, đăng nhập JWT cookie, 9 vai trò, menu 10 phân hệ, ô quét QR. Dùng `bcryptjs` thay `bcrypt` để không cần build trên Windows; `better-sqlite3` 12.x để có bản dựng sẵn cho Node 24.


## UTF-8 test coverage (03/12/2026)

- Added server/tests/utf8_business_data.test.js with correctly encoded Vietnamese data through warehouse, zone, bin, unit, item, receipt, purchase order, and sales order create/read workflows.
- Added a guard case confirming damaged text is rejected before persistence.
- The four new cases pass against an in-memory database; no Local records were created or changed.
- This validates representative UTF-8 transport; existing module suites continue to cover their business workflows.

## Mở rộng phân hệ theo danh sách 13 mục (03/12/2026)

- Menu nghiệp vụ theo thứ tự Tổng quan, Danh mục, Số dư ban đầu, Tiền mặt, Tiền gửi (ngân hàng), Mua hàng, Bán hàng, Kho, Công cụ dụng cụ, Tài sản cố định, Thuế, Giá thành và Tổng hợp. Quản trị hệ thống nằm sau dãy nghiệp vụ. Đường dẫn Hóa đơn và Báo cáo vẫn dùng được từ Thuế và Tổng hợp.
- Tiền mặt và Tiền gửi có quỹ/tài khoản, số dư đầu kỳ, thu chi và đối chiếu. Hồ sơ nháp cần người có quyền xác nhận khác người lập. Xác nhận kiểm kê hoặc sao kê lưu số dư theo sổ để đối chiếu, không tự điều chỉnh số dư. Phiếu tiền là sổ theo dõi nội bộ và chưa đồng bộ với các đợt thanh toán đơn bán.
- Công cụ dụng cụ và Tài sản cố định có ghi tăng, điều chuyển, kiểm kê, ghi giảm và lịch sử từng mã. Giá trị ban đầu phục vụ tra cứu. Phân bổ CCDC, khấu hao và bút toán sổ cái cần cơ chế kế toán riêng.
- Thuế tổng hợp thuế trên hóa đơn còn hiệu lực theo ngày hóa đơn và chiều giao dịch. Đây là bảng kê nội bộ. Giá thành tập hợp số liệu xuất vật liệu, trả vật liệu và nhập thành phẩm đã ghi sổ theo lệnh sản xuất. Chưa tập hợp nhân công, chi phí chung và dở dang.
- Migration `040_operational_registers.sql` thêm bảng riêng cho các sổ theo dõi. Quản trị có quyền vào các trang mới. Các vai trò khác nhận quyền qua ma trận quyền.
- Cách kiểm tra thủ công: mở từng mục theo thứ tự trên. Tạo số dư quỹ nháp, xác nhận bằng người khác, ghi các khoản thu chi và lập kiểm kê. Đối chiếu chênh lệch với số dư thực tế. Ghi tăng một công cụ, điều chuyển, kiểm kê và mở lịch sử bằng mã hồ sơ. Đối chiếu bảng kê Thuế với Hóa đơn và chi phí NVL với phiếu xuất/nhập liên kết lệnh sản xuất.

### Hóa đơn và sổ chi tiết trên từng phân hệ

- Mua hàng có tab Nhận hóa đơn mua vào. Bán hàng có tab Hóa đơn bán ra và Thu tiền theo đơn bán. Hai danh sách hóa đơn dùng chung chứng từ và giữ đúng chiều khi lọc lại hoặc xuất Excel.
- Icon lập chứng từ trên sơ đồ Mua hàng, Bán hàng, Kho, Tiền mặt, Tiền gửi, CCDC và TSCĐ mở biểu mẫu tương ứng ngay tại trang Quy trình. Biểu mẫu hóa đơn khóa chiều mua hoặc bán. Điều chuyển, kiểm kê và ghi giảm cho chọn hồ sơ đang sử dụng trong biểu mẫu. Sổ và báo cáo mở màn hình tra cứu.
- Sổ chi tiết Mua hàng và Bán hàng hiện từng phát sinh nhập, xuất và trả lại đã ghi sổ. Lọc theo thời gian, đối tác, quyền kho và quyền xem loại chứng từ. Có thể mở lại phiếu nguồn. Giá trị hiển thị là giá trị trên sổ kho.
- Kho mở được sổ chi tiết vật tư dùng cùng nguồn Thẻ kho. Sổ chi tiết thu chi hiển thị số dư sau mỗi phát sinh đã xác nhận. CCDC và TSCĐ giữ lịch sử theo từng mã hồ sơ.
- Các mục theo ảnh còn thiếu: báo giá, hồ sơ hợp đồng mua/bán, giảm giá, công nợ chi tiết và thu/chi trực tiếp theo từng hóa đơn, dự báo dòng tiền và khế ước vay, phân bổ CCDC, khấu hao và đánh giá lại TSCĐ, lập tờ khai thuế, giá thành đầy đủ và báo cáo tài chính. Các phát sinh kho và thu tiền theo đơn không thay thế các nghiệp vụ này.

### Bổ sung hồ sơ thương mại và dự báo dòng tiền

- Trang Quy trình của Mua hàng và Bán hàng mở trực tiếp biểu mẫu hợp đồng và giảm giá. Bán hàng có thêm biểu mẫu báo giá với khách hàng, mặt hàng, đơn giá, số lượng, thuế suất và thời hạn hiệu lực. Các hồ sơ có sổ riêng, trạng thái và nhật ký.
- Người có quyền duyệt và khác người lập xác nhận hồ sơ. Báo giá còn hiệu lực chuyển một lần thành đơn bán nháp, giữ liên kết nguồn. Hợp đồng đã xác nhận có thể gắn các đơn đã duyệt cùng đối tác và trong thời hạn.
- Hồ sơ giảm giá mua và bán cần hóa đơn còn hiệu lực cùng chiều. Tổng mức đã được xác nhận không vượt số tiền hóa đơn. Sổ lưu đề nghị và lý do. Nghiệp vụ điều chỉnh hóa đơn và hạch toán giá trị vẫn cần xử lý ở hệ thống kế toán.
- Tiền mặt và Tiền gửi có dự báo theo quỹ/tài khoản và ngày. Số dư dự kiến lấy số dư đã xác nhận trước khoảng thời gian, các khoản đã xác nhận và phiếu thu chi nháp trong kỳ. Công thức giả định phiếu nháp được xác nhận đúng ngày ghi trên phiếu.
- Còn thiếu thanh toán và công nợ theo từng hóa đơn, kế toán doanh thu, khế ước vay, phân bổ CCDC, khấu hao/đánh giá lại TSCĐ, tờ khai thuế, giá thành đầy đủ và báo cáo tài chính.

### Phân hệ Báo cáo và báo cáo tài chính nội bộ

- Báo cáo là mục riêng ngay dưới Tổng hợp. Các báo cáo kho và đường dẫn cũ tiếp tục hoạt động. Tab Báo cáo tài chính dùng quyền xem, lập và xuất riêng.
- Mỗi bộ gồm tình hình tài chính đầu/cuối kỳ, kết quả kinh doanh và lưu chuyển tiền tệ trực tiếp. Người lập chọn ngày đầu/cuối kỳ, khai số hiệu nguồn và nhập số liệu bằng VND từ bộ sổ đã đối chiếu. Hệ thống tự cộng các chỉ tiêu tổng hợp, kiểm tra cân đối và đối chiếu tiền cuối kỳ trước khi lưu.
- Mỗi lần lập lưu một phiên bản có người lập, thời điểm và nguồn số liệu. Bộ báo cáo có bản Excel ba trang tính và bản in A4 có thể lưu PDF từ trình duyệt.
- Phạm vi là báo cáo nội bộ. Dữ liệu đầu vào được cung cấp từ bên ngoài vì đồ án chưa có sổ cái. Bộ này chưa có thuyết minh, lưu chuyển gián tiếp, số so sánh cho kết quả kinh doanh và lưu chuyển tiền tệ hoặc biểu mẫu nộp theo chế độ kế toán.

### Trang nhập số dư ban đầu theo nhóm nghiệp vụ

- Trang chính có 10 ô theo mẫu chủ dự án. Tồn kho mở phiếu DK và nhập Excel hiện có, đồng thời giữ đường dẫn trực tiếp đến chứng từ. Ngân hàng mở sổ đã lọc riêng số dư đầu kỳ.
- Tám nhóm kế toán còn lại có biểu mẫu nhập, danh sách lọc theo ngày và xem chi tiết. Hệ thống kiểm tra trùng mã trong cùng nhóm và ngày đầu kỳ, kiểm tra giá trị còn lại và ghi nhật ký khi lập hoặc hủy. Hủy bắt buộc lý do.
- Các hồ sơ kế toán mở đầu phục vụ đối chiếu. Chúng không sinh bút toán sổ cái, không tự cập nhật báo cáo tài chính và không ghi nhận trùng vào sổ tài sản đang vận hành.

### Rà soát phân hệ theo ảnh giao diện nghiệp vụ

| Phân hệ | Đã bố trí hoặc bổ sung | Chênh lệch nghiệp vụ với ảnh |
| --- | --- | --- |
| Tổng quan | Dashboard chỉ số và điều hành kho | Chưa tổng hợp chỉ số tài chính toàn doanh nghiệp |
| Danh mục | Nhóm vật tư, đối tác và cấu trúc kho. Các địa chỉ cũ của sơ đồ, POG, QC, lô và QR chuyển sang Kho | Chưa có hệ thống tài khoản kế toán, danh mục phòng ban và nhân viên nghiệp vụ |
| Số dư ban đầu | Mười nhóm, giữ phiếu tồn và số dư ngân hàng | Hồ sơ mở đầu kế toán chưa sinh bút toán |
| Tiền mặt | Quy trình thu, chi, kiểm kê quỹ; tab Kiểm kê; dự báo; bảng kê số dư từng ngày, nhật ký thu/chi và sổ chi tiết từ chứng từ xác nhận | Chưa có nghiệp vụ ngoại tệ và sổ kế toán chính thức |
| Tiền gửi | Thu, chi tiền; đối chiếu theo số dư sao kê; dự báo; khế ước đi vay gắn báo có/báo nợ đã xác nhận, theo dõi gốc và lãi/phí; báo cáo ngân hàng | Chưa có khế ước cho vay, lịch trả theo kỳ và nhập dữ liệu sao kê tự động |
| Mua hàng | Hợp đồng, đơn mua, nhập mua, trả hàng, nhận hóa đơn, giảm giá và sổ từ phiếu kho | Còn thanh toán theo hóa đơn, công nợ phải trả và bút toán giảm giá |
| Bán hàng | Báo giá chuyển đơn, hợp đồng, xuất và trả hàng, hóa đơn, thu tiền theo đơn, giảm giá và sổ từ phiếu kho | Còn ghi nhận doanh thu, công nợ phải thu, thu tiền theo hóa đơn và lãi lỗ theo đơn |
| Kho | Quy trình nhập, xuất, chuyển, sản xuất, lắp ráp và kiểm kê; bổ sung các màn hình vận hành chuyển từ Danh mục | Chưa đối chiếu số với sổ cái |
| CCDC | Ghi tăng, điều chuyển, kiểm kê, ghi giảm, hồ sơ số dư và báo cáo theo bộ phận | Chưa có phân bổ định kỳ và đối chiếu sổ cái |
| TSCĐ | Ghi tăng, điều chuyển, kiểm kê, ghi giảm, hồ sơ số dư và báo cáo theo bộ phận | Chưa có khấu hao, đánh giá lại và xử lý tài sản thuê |
| Thuế | Bảng kê hóa đơn GTGT theo kỳ | Chưa lập hoặc đối chiếu tờ khai |
| Giá thành | Sơ đồ thao tác và đối chiếu NVL theo lệnh sản xuất | Chưa tập hợp nhân công, chi phí chung, dở dang hoặc phân bổ giá thành |
| Tổng hợp và Báo cáo | Quy trình tra cứu, khóa kỳ, báo cáo kho và báo cáo tài chính nội bộ | Chưa có nhật ký chung, sổ cái, kết chuyển lãi lỗ và báo cáo tài chính theo chế độ kế toán |

- Thanh phân hệ cuộn độc lập với vùng nội dung. Logo và thanh tìm kiếm trên cùng giữ vị trí khi cuộn.
- Tổng hợp có Quy trình, Tra cứu chứng từ và Kỳ và khóa sổ. Các báo cáo mở từ phân hệ Báo cáo riêng. Địa chỉ Báo cáo cũ trong Tổng hợp tự chuyển đến Báo cáo.
- Danh mục mới là trang tra cứu chung có tìm theo tên và nhóm, chỉ hiển thị những mục người dùng có quyền xem. Trang cũ đổi tên thành Dữ liệu kho và đối tác và tiếp tục dùng đường dẫn cũ.
- Khôi phục giao diện tab của Dữ liệu kho và đối tác, ưu tiên mở Sơ đồ kho khi có quyền. Các đường dẫn tạm dưới Kho của Sơ đồ, POG, QR, Lô và Kiểm tra chất lượng chuyển về đường dẫn tab cũ, giữ tham số của kho và ô.
- Tiền mặt hiển thị Quy trình, Thu, chi tiền và Báo cáo. Danh sách báo cáo ở cột bên phải sơ đồ cũng dùng trong tab Báo cáo. Kiểm kê mở từ sơ đồ hoặc Thu, chi tiền. Dự báo dòng tiền nằm trong danh sách báo cáo.
- Tiền gửi dùng cùng bố cục ba tab. Đối chiếu ngân hàng mở từ sơ đồ hoặc Thu, chi tiền. Dự báo và tổng hợp khế ước đi vay nằm trong Báo cáo. Các địa chỉ tab cũ vẫn mở đúng chức năng.
- CCDC có sơ đồ sáu nghiệp vụ mở biểu mẫu trực tiếp, cột báo cáo và tab riêng cho Sổ theo dõi, Quản lý và Chi phí trả trước. Kế hoạch phân bổ dùng số tháng do người dùng chọn. Mỗi kỳ phân bổ một lần theo thứ tự, chia giá trị còn lại cho số kỳ còn lại và cộng phần làm tròn vào các kỳ sau. Điều chỉnh, lập kế hoạch và ghi phân bổ lưu nhật ký. Báo cáo chi phí theo dõi nội bộ; dữ liệu chưa được chuyển vào sổ cái hoặc đồng bộ với các hồ sơ chi phí đầu kỳ.
- TSCĐ có sơ đồ mở bảy biểu mẫu, các tab nghiệp vụ và cột báo cáo. Sổ tài sản hiện hình thức sở hữu, nguyên giá, khấu hao lũy kế và giá trị còn lại, với thẻ lịch sử từng tài sản. Kế hoạch theo dõi khấu hao đường thẳng theo tháng, có giá trị thu hồi và khấu hao đã có. Đánh giá lại lưu giá trị do người dùng cung cấp, chứng từ và kế hoạch kế tiếp; chuyển quyền sở hữu giữ số hợp đồng thuê và lịch sử. Báo cáo năm lấy các kỳ đã ghi. Các nghiệp vụ chưa ghi bút toán, chưa đối chiếu sổ cái và chưa nhập tự động dữ liệu TSCĐ đầu kỳ.
- Tiền mặt và Tiền gửi mở biểu mẫu từ sơ đồ khi có quyền lập, kể cả trước khi khai báo quỹ hoặc tài khoản. Có thể tạo và chọn tài khoản ngay trong biểu mẫu. Tab Báo cáo mặc định mở danh sách loại báo cáo; các mục bên phải sơ đồ vẫn mở thẳng báo cáo tương ứng.
- Rà soát lại thao tác trên sơ đồ. CCDC và TSCĐ mở biểu mẫu nghiệp vụ trực tiếp, đồng thời có thể lập kế hoạch phân bổ hoặc khấu hao ngay từ biểu mẫu đang mở. Giá thành mở mẫu lệnh sản xuất, xuất nguyên vật liệu, nhập thành phẩm và tính giá xuất kho. Tổng hợp mở ngăn thao tác kỳ và khóa sổ. Các mục tra cứu và báo cáo giữ đường dẫn xem số liệu.
- Bổ sung đủ 29 đầu mục theo ảnh đối chiếu tại Danh mục, cùng các lối tắt đã có. Khách hàng và nhà cung cấp dùng chung dữ liệu đối tác với bộ lọc vai trò riêng. Vật tư, Kho, Nhóm vật tư, Đơn vị tính và Tài khoản ngân hàng mở đúng danh sách hiện có.
- Hai mươi hai đầu mục mới có danh sách, biểu mẫu thêm/sửa và chuyển trạng thái có lý do. Quyền được cấu hình ở Quản trị hệ thống. Mỗi thay đổi ghi cùng lúc với nhật ký có dữ liệu trước, sau và phiên bản. Kiểm tra thủ công bằng cách vào Danh mục, mở Nhân viên, thêm một bản ghi, kiểm tra tên có dấu và thử ngừng theo dõi rồi dùng lại.
- Quyết định triển khai hiện tại. Danh mục mới lưu thông tin tham chiếu do doanh nghiệp khai báo. Các biểu thuế để trống ban đầu. Liên kết tự động với sổ cái, kê khai thuế, bảng lương hoặc chứng từ kho cần xác định quy tắc riêng.
- Sửa lối vào Số dư tài khoản ngân hàng. Mở trực tiếp danh sách số dư đầu kỳ trong Số dư ban đầu, dùng lại hồ sơ ngân hàng hiện có, chọn tài khoản và lập hồ sơ theo quyền. Đường dẫn cũ từ Tiền gửi chuyển về màn hình này.
- Tập trung báo cáo Tiền mặt, Tiền gửi, CCDC, TSCĐ, Thuế, sổ chi tiết mua bán và chi phí nguyên vật liệu theo lệnh tại phân hệ Báo cáo. Các lối tắt Quy trình và đường dẫn tab báo cáo cũ mở đúng nhóm hoặc mẫu tại Báo cáo. Giữ hồ sơ nghiệp vụ, sổ vận hành và quyền dữ liệu hiện có. Quản lý khế ước ở Thu, chi tiền và bảng tổng hợp khế ước ở Báo cáo.
- Thêm màn hình Khai thuế với hồ sơ nháp GTGT và TNCN theo tháng/quý, quyết toán TNCN và TNDN theo năm. Kỳ được tính từ tháng/quý/năm do người dùng chọn. Chặn trùng kỳ và chồng lấn trong cùng mẫu, kiểm soát quyền, lưu lịch sử thêm/sửa/hủy và lý do hủy. Tờ khai dùng số tổng hợp nhập tay để đối chiếu nội bộ, chưa có biểu mẫu nộp eTax. Bỏ lối vào Hóa đơn khỏi Thuế, giữ chức năng hóa đơn ở Mua hàng/Bán hàng và bảng kê tại Báo cáo.
- Thu gọn Giá thành còn Tính giá thành thành phẩm và Kết chuyển chi phí. Giá thành bình quân tính từ các khoản đã đối chiếu của một thành phẩm trong cùng kỳ hoặc lệnh, bằng dở dang đầu kỳ cộng phát sinh trừ dở dang cuối kỳ rồi chia sản lượng hoàn thành. Kết chuyển hiển thị số liệu xem trước theo kết quả vừa tính. Hai tab chưa lưu kỳ tính, ghi bút toán hoặc cập nhật giá sổ kho. Báo cáo nguyên vật liệu theo lệnh vẫn mở tại Báo cáo, Tính giá xuất kho mở tại Kho.
- Rà soát hồ sơ theo nhóm và ghi các điểm đã đủ hoặc còn chờ vào [bảng rà soát biểu mẫu nghiệp vụ](review/ra-soat-bieu-mau-nghiep-vu.md). Bổ sung khai báo tài khoản ngân hàng, quỹ và hệ thống tài khoản tham chiếu. Hồ sơ ngân hàng cũ có thể bổ sung theo quyền và có nhật ký. Phiếu thu/chi và báo có/báo nợ được bổ sung đối tượng, địa chỉ, số chứng từ gốc và phần xem chi tiết có số tiền bằng chữ.
- Bỏ cột Báo cáo khỏi Quy trình Tiền mặt, Tiền gửi, CCDC và TSCĐ. Bỏ các lối tắt sổ chi tiết, tồn theo vị trí, tuổi tồn và NXT khỏi Quy trình Mua hàng/Bán hàng. Báo cáo mở tại phân hệ Báo cáo và các địa chỉ cũ tiếp tục chuyển hướng.
- Bỏ nút chuyển sang ảnh bị trùng trong tab Webcam. Quét ảnh bằng tab Quét từ tệp ảnh QR.
- Thay nhập tay các chỉ tiêu thuế rút gọn bằng lưu XML gốc được kết xuất từ HTKK hoặc tải từ cổng Thuế điện tử. Phạm vi gồm 01/GTGT, 05/KK-TNCN, 05/QTT-TNCN và 03/TNDN theo nhóm kỳ đã có. Hệ thống đối chiếu mã mẫu, loại kỳ, mốc ngày, mã số thuế đã khai báo, lần khai và lưu nguyên byte cùng SHA-256. Hồ sơ cũ tra cứu riêng, giữ nguyên dữ liệu. Hệ thống lưu hồ sơ, chưa xác thực chữ ký, kiểm tra đầy đủ phụ lục theo trường hợp hay nộp thay. Xác định phiên bản mẫu tại HTKK theo kỳ và lộ trình của cơ quan thuế, theo Điều 99–100 và tài liệu đính chính. [Thông tư 89/2026/TT-BTC và đính chính](https://vanban.chinhphu.vn/?docid=218974&pageid=27160)
- Ghi dữ liệu mẫu UTF-8 qua API Local 5173 với mã `MAU261203` cho các phân hệ mới. Đã xác minh số dư, chênh lệch, khế ước, phân bổ, khấu hao, hóa đơn và hồ sơ thuế, báo cáo tài chính, trạng thái tài khoản xác nhận. Mã chứng từ, kỳ xem báo cáo và thông số ca Giá thành ở [hồ sơ mẫu](review/du-lieu-mau-phan-he-bo-sung.md).
- Thêm **Lập tờ khai** ngay tại Thuế. Nhập theo nhóm chỉ tiêu của 01/GTGT tháng/quý, 05/KK-TNCN quý, 05/QTT-TNCN và 03/TNDN năm. Bản nháp lưu dữ liệu đã nhập và số tổng hợp do máy chủ tính, có phiên bản sửa, lý do hủy và Excel đối chiếu. Bản nháp và XML gốc có thể cùng tồn tại cho một kỳ. Phụ lục đang ở mức ghi chú đối chiếu. Tệp XML nộp thuế và các phụ lục chính thức vẫn lập trên HTKK.
