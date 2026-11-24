# Nhật ký tiến độ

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
