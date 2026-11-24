# Hướng dẫn cho trợ lý AI làm việc trên dự án này

File này dành cho Gemini (và các trợ lý AI khác – xem `AGENTS.md`, cùng nội dung). Đọc hết trước khi sửa code.

## 1. Dự án

Ứng dụng web **quản lý tập trung và điều hành kho** cho doanh nghiệp sản xuất nhựa (giả lập). Giao diện và tài liệu bằng **tiếng Việt**.

- Yêu cầu đã chốt: `docs/01-srs.md`
- Thiết kế (kiến trúc, dữ liệu, use case, màn hình, API): `docs/02-thiet-ke.md`
- Kế hoạch 8 giai đoạn và trạng thái: `docs/03-ke-hoach.md`
- Nhật ký tiến độ và quyết định từng giai đoạn: `docs/04-tien-do.md` (**bắt buộc cập nhật**, xem mục 6)
- Cách chạy: `README.md`

**Trạng thái:** đã xong GĐ0, GĐ1, GĐ2 (41 kiểm thử đạt). **Việc tiếp theo: GĐ3 – Lõi kho** (mục 5).

## 2. Nguyên tắc làm việc (bắt buộc)

1. **Điều gì chưa được chủ dự án nói thì không tự thêm.** Để trống và ghi vào `docs/04-tien-do.md` mục "Câu hỏi". Danh sách mục đang để trống: `docs/01-srs.md` mục 10.
2. **Ưu tiên của chủ dự án (25/11/2026): quản lý nghiệp vụ chặt, rủi ro thấp, phương pháp tối ưu nhất.** Khi có nhiều cách làm: chọn cách **chặn sai từ sớm** (kiểm tra cả khi lưu, gửi duyệt và ghi sổ), **không để dữ liệu sai đi vào sổ kho**, **tách quyền rõ** (người lập ≠ người duyệt, theo kho), **không xóa mất dấu vết**, và kiểm tra trong **một transaction**. Không đổi tính chặt để lấy tiện; nếu cách chặt gây kẹt vận hành thì ghi vào "Câu hỏi" thay vì tự nới.
   Khi buộc phải tự quyết một chi tiết để code chạy được, chọn phương án đơn giản, an toàn, và ghi vào `docs/04-tien-do.md` mục "Quyết định tự đưa ra – cần xác nhận".
3. **Truy vết được mọi sai sót (25/11/2026).** Mọi thay đổi dữ liệu nghiệp vụ phải trả lời được: *ai, lúc nào, từ máy nào, đổi gì (trước → sau), vì sao, thuộc lần sửa thứ mấy*. Nhật ký ghi **trong cùng transaction** với thay đổi (thay đổi thành công mà không có nhật ký = lỗi). Thao tác đảo ngược (từ chối, hủy, bỏ ghi sổ) **bắt buộc lý do**. Dữ liệu bị gỡ khỏi sổ phải được **lưu lại bản cũ** trước khi gỡ. Sửa sai sau khi đã khóa kỳ/đã có phát sinh làm bằng **chứng từ điều chỉnh liên kết với chứng từ gốc**, không sửa ngầm. Nhật ký chỉ được thêm, không có API/màn hình sửa hay xóa.
4. Chỉ làm **đúng giai đoạn được giao**. Không làm trước giai đoạn sau, không đổi phần đã xong nếu không cần cho giai đoạn hiện tại (nếu buộc phải đổi, ghi rõ lý do).
5. Không thêm thư viện ngoài danh sách trong `docs/03-ke-hoach.md` khi chưa hỏi.
6. Không đổi công nghệ: JavaScript (không TypeScript), React + Vite + Ant Design, Express, SQLite + better-sqlite3 (đồng bộ). ES modules (`"type": "module"`).
7. Không sửa migration đã có (`001_`–`003_`). Thay đổi schema = file migration mới `004_...sql`, `005_...sql`.
8. Mỗi giai đoạn phải có **kiểm thử tự động** cho quy tắc nghiệp vụ, và `npm test` phải đạt hết (kể cả kiểm thử cũ).

## 3. Quy ước code đã dùng – làm theo đúng

**Server (`server/src/`)**
- Mỗi module: `modules/<tên>/routes.js` (+ `schema.js` Zod, service/repository). Router gọi `router.use(requireAuth)`; mỗi route có `requirePermission('<MÃ>', '<hành động>')` (`middlewares/permission.js`). Route async bọc `asyncHandler`.
- Mã chức năng và hành động hợp lệ: `core/permissions/catalog.js`. Loại chứng từ có duyệt: `APPROVAL_DOC_TYPES` cùng file.
- Lỗi: ném `AppError` / `badRequest` / `notFound` / `conflict` / `ruleViolation(code, message, details)` từ `core/errors/index.js`. Lỗi quy tắc dùng **mã theo BR** (ví dụ `BR03_NEGATIVE_STOCK`). `details` = `[{ field, message }]` để giao diện báo đúng ô.
- Định dạng trả về: `{ data }`; danh sách `{ data, page, pageSize, total }` (`core/paging.js`).
- Nhật ký: `writeAudit({ userId, action, entity, entityId, before, after, ip })` (`core/audit.js`) cho mọi thao tác ghi.
- **Số lượng lưu số nguyên × 1000** (cột `*_milli`), đổi bằng `toMilli` / `fromMilli` (`core/qty.js`). API nhận/trả số thập phân. Tiền: số nguyên đồng.
- Ngày chứng từ `YYYY-MM-DD`. Kỳ khóa: `assertPeriodOpen(date)` (`core/periods.js`, BR08).
- Số chứng từ: `nextDocNumber(prefix, docDate)` (`core/numbering.js`) → `NK2026-00001`; gọi **bên trong transaction** lưu chứng từ.
- Quyền kho: `allowedWarehouseIds(user)` / `assertWarehouseAccess(user, warehouseId)` (`core/warehouseScope.js`). ADMIN mọi kho.
- Kiểm tra đã phát sinh: `core/usage.js` (`itemHasTransactions`, `binHasStock`, `binStockMap`) **đang tự nhận bảng `stock_ledger` / `stock_balances` khi có** – GĐ3 tạo hai bảng này với đúng tên cột `item_id`, `bin_id`, `qty_milli` để các quy tắc BR12, BR-V3 tự có hiệu lực.
- Transaction: `getDb().transaction(fn)()`.
- Danh mục: không xóa, chỉ `status` active/inactive (BR11). Chứng từ chưa ghi sổ: chuyển Hủy, không xóa cứng.

**Client (`client/src/`)**
- Phân hệ trong `modules/registry.jsx` (mỗi phân hệ có danh sách `functions` để ẩn/hiện theo quyền). Tab phân hệ Kho: `WAREHOUSE_TABS`.
- Kiểm tra quyền: `useCan()` (`auth/usePermission.js`) – `can(code, action)`.
- Gọi API: `apiFetch` (`api/client.js`), lỗi form: `toFormErrors(err)`. API danh mục: `api/catalog.js`.
- Dùng chung: `components/catalog.jsx` (`useSave`, `StatusTag`, `ImportModal`, `useUnits`, `useWarehouses`...).
- Ant Design 5, locale `vi_VN`, thông báo bằng `App.useApp()`.

**Kiểm thử:** `server/tests/*.test.js`, Vitest + supertest, DB `:memory:` (xem `tests/catalog.test.js` làm mẫu).

## 4. Kiến trúc lõi kho (bắt buộc giữ)

- Mọi phiếu làm thay đổi tồn dùng chung `inventory_documents` / `inventory_document_lines` (loại NK, XK, CK, LR, DK).
- **Một service ghi sổ duy nhất** (`server/src/core/posting/`) là nơi DUY NHẤT ghi `stock_ledger` và cập nhật `stock_balances`. Không module nào khác được ghi hai bảng này.
- Ghi sổ + cập nhật tồn + kiểm tra tồn (BR-D4, BR03) trong **cùng một transaction**.
- `stock_ledger` là nguồn sự thật; `stock_balances` dựng lại được từ sổ kho.
- Bỏ ghi sổ: **xóa** dòng sổ kho của chứng từ rồi trừ/cộng lại tồn (quyết định T2), chỉ khi kỳ chưa khóa; chứng từ về Nháp.
- Duyệt 2 cấp, duyệt xong cấp 2 **tự ghi sổ**; người duyệt theo vai trò trong `approval_configs` (role_id NULL = chưa cấu hình → không ai duyệt được, báo lỗi rõ ràng).

## 5. GĐ3 – Lõi kho (việc tiếp theo)

**Phạm vi**
1. Migration `004_inventory.sql`: `inventory_documents`, `inventory_document_lines`, `approval_histories`, `stock_ledger`, `stock_balances` (cột theo `docs/02-thiet-ke.md` Phần 1 mục 6–7; có cột `version`).
2. Máy trạng thái duyệt dùng chung (`core/approval/`): Nháp → Chờ duyệt cấp 1 → Chờ duyệt cấp 2 → Đã ghi sổ; từ chối về Nháp (bắt buộc lý do); Hủy; Bỏ ghi sổ → Nháp. Áp dụng BR-D1…BR-D7. Ghi `approval_histories`.
3. Service ghi sổ (`core/posting/`) cho NK, XK, DK (CK, LR để GĐ4 nhưng thiết kế phải mở rộng được).
4. Phiếu nhập (MH16), phiếu xuất (MH17): API `/api/inventory-documents?type=NK|XK` + `submit/approve/reject/cancel/unpost`; form theo mẫu ở `docs/02-thiet-ke.md` Phần 2 mục 2. Lý do nhập/xuất: chỉ các lý do **không cần chứng từ nguồn của GĐ sau** (khác, và các lý do còn lại cho phép lập không có nguồn) – nếu không chắc, ghi câu hỏi.
5. Lô trên phiếu nhập: chọn lô có sẵn hoặc tạo lô mới trên dòng (BR-L1). Xuất: chặn lô hết hạn / khóa khi lý do là bán hàng (BR-L2).
6. Gợi ý Putaway 4 bước (`GET /api/suggestions/putaway`) và FEFO (`GET /api/suggestions/picking`); tồn khả dụng `GET /api/stock/available`.
7. Quy đổi đơn vị (BR02), xuất âm bị chặn (BR03), tồn theo ô + lô khớp tồn kho (BR04), mọi dòng có ô (BR-V1), vượt sức chứa cảnh báo không chặn (BR-V2), không lập/duyệt/ghi sổ trong kỳ khóa (BR08), quyền kho (BR17).
8. Số dư đầu kỳ (MH26, loại DK): nhập tay và Excel (mẫu `opening-balance` – thêm vào `modules/catalog/imports.js` hoặc module riêng), duyệt theo `approval_configs` (đang để trống → cần cấu hình mới duyệt được).
9. Thẻ kho (MH28, `GET /api/reports/stock-card`) – chỉ số lượng ở GĐ3; giá trị đầy đủ sau khi có tính giá (GĐ6).
10. Danh sách chờ duyệt của tôi (MH25, `GET /api/approvals/pending`).
11. Ô quét QR: `DOC:<số chứng từ>` mở được phiếu.
12. Đơn giá xuất ở GĐ3 là **giá tạm** (chưa tính giá); ghi rõ cách lấy giá tạm vào `docs/04-tien-do.md`.

**Điều kiện hoàn thành (Claude sẽ kiểm tra theo danh sách này)**
- [ ] Lập phiếu nhập có lô → gửi duyệt → cấp 1 (Thủ kho) → cấp 2 (Kế toán kho) → tự ghi sổ → tồn tăng đúng theo kho/ô/lô.
- [ ] Phiếu xuất qua đủ 2 cấp → tồn giảm; thẻ kho hiện đúng tồn đầu, nhập, xuất, tồn cuối.
- [ ] Xuất vượt tồn bị chặn (`BR03_NEGATIVE_STOCK`), kiểm tra lại tại thời điểm ghi sổ.
- [ ] Xuất bán lô hết hạn bị chặn (`BR-L2_...`).
- [ ] Người lập không tự duyệt được; một người không duyệt cả 2 cấp; từ chối bắt buộc lý do, về Nháp.
- [ ] Sửa phiếu đang chờ duyệt → về Nháp, mất lượt duyệt; `version` lệch → 409.
- [ ] Bỏ ghi sổ → tồn trở lại đúng như trước; không làm được trong kỳ khóa.
- [ ] Người không được phân kho không lập / duyệt được phiếu của kho đó.
- [ ] Ô "đang dùng" hiện đúng ở màn hình Kho–Khu–Ô; ô có tồn không khóa được (BR-V3); mặt hàng đã phát sinh không đổi đơn vị chính (BR12).
- [ ] Số dư đầu kỳ nhập từ Excel ghi sổ đúng.
- [ ] `npm test` đạt toàn bộ, có kiểm thử mới cho các mục trên.

## 6. Quy trình bàn giao mỗi giai đoạn (để Claude kiểm tra)

1. Làm trên **nhánh riêng**: `git checkout -b gd3-loi-kho` (GĐ4: `gd4-...`). Không commit thẳng vào `main`.
2. Commit nhỏ, thông điệp tiếng Việt rõ ràng.
3. Cuối giai đoạn cập nhật `docs/04-tien-do.md`: đã làm gì, chưa làm gì, quyết định tự đưa ra, câu hỏi, cách kiểm tra thủ công.
4. Cập nhật `README.md` (mục "Phạm vi GĐx") và `docs/03-ke-hoach.md` (cột Trạng thái).
5. Chạy `npm test` và `npm run build`, cả hai phải đạt.
6. `git push -u origin gd3-loi-kho`. Chủ dự án nhờ Claude review nhánh này so với `main` trước khi merge.
7. **Đánh dấu hoàn thành:** chỉ khi đã làm xong **toàn bộ** việc được giao và bước 5 đạt, commit cuối cùng có thông điệp chứa `[SAN-SANG-KIEM-TRA]` rồi push. Claude theo dõi nhánh tự động và chỉ kiểm tra khi thấy dấu này – **không** dùng dấu này cho commit làm dở.

### Lệnh cấm (bắt buộc, kể cả khi chạy chế độ tự đồng ý `--yolo`)
- Không push lên `main`; chỉ push lên nhánh của giai đoạn đang làm. Không merge vào `main`.
- Không `git push --force`, không `git reset --hard` / `git rebase` trên commit đã push, không xóa nhánh.
- Không chạy lệnh xóa/sửa/di chuyển bất cứ gì **ngoài thư mục dự án**; không cài phần mềm toàn hệ thống (`npm install -g`, trình cài đặt…).
- Không sửa hay xóa file `.env`, dữ liệu thật trong `server/data/`, thư mục sao lưu.
- Gặp lỗi không tự xử lý được: dừng, ghi vào `docs/04-tien-do.md` mục "Câu hỏi", commit + push (không gắn dấu hoàn thành).
