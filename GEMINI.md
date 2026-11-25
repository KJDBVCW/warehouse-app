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

## 5. GĐ5 – Đơn mua, đơn bán, sinh phiếu kho từ đơn, hóa đơn và đối chiếu (việc tiếp theo)

Nhánh: `gd5-mua-ban`. GĐ3, GĐ4 đã xong trên `main` – đọc `docs/review/gd3-lan*.md`, `gd4-lan*.md`. **Mọi quy tắc đã chốt áp dụng cho đơn mua, đơn bán, hóa đơn** (hai ngày, version, chỉ người lập sửa/gửi/hủy, người từng sửa không duyệt, ADMIN không duyệt, lý do khi hủy/từ chối, khóa kỳ, quyền, nhật ký trong transaction, đính kèm, Lịch sử chứng từ, không xóa cứng).

Tài liệu: `docs/01-srs.md` mục 5.1, 5.2, phân hệ 3–5, ma trận duyệt; `docs/02-thiet-ke.md` Phần 1 mục 5, API mục GĐ5, màn hình MH11–MH13. Quyền: `PURCHASE_ORDER`, `SALES_ORDER`, `INVOICE` (đã có trong danh mục quyền).

**Phạm vi**
1. **Đơn mua (DMH, MH11)** – `purchase_orders`, `purchase_order_lines`: nhà cung cấp, ngày giao dự kiến, dòng (mặt hàng, ĐVT, SL đặt, đơn giá, thuế suất VAT). Duyệt 2 cấp theo `approval_configs` – **người duyệt đang để trống, không tự điền** (`APPROVAL_NOT_CONFIGURED`). Đơn đã duyệt không sửa được.
2. **Nhập từ đơn mua** (5.1): từ đơn đã duyệt lập phiếu NK lý do `purchase` (gắn `sourceType='DMH'`), gợi ý các dòng còn lại; sửa SL thực nhận, nhập lô, chọn ô theo Putaway; cùng nhà cung cấp với đơn. **SL nhận không vượt SL còn lại** (BR09, lỗi `BR09_EXCEED_SOURCE_REMAINING`), tính cả phiếu nháp/chờ duyệt khác của cùng đơn. Trạng thái nhận của đơn (**Chưa nhận / Nhận một phần / Đã nhận đủ**) tính theo các phiếu **đã ghi sổ**, tự cập nhật khi ghi sổ / bỏ ghi sổ.
3. **Trả hàng nhà cung cấp**: XK lý do `supplier_return` phải gắn **phiếu nhập mua đã ghi sổ** (cùng nhà cung cấp, cùng kho, đúng mặt hàng + lô); SL trả ≤ SL đã nhận của phiếu đó − đã trả.
4. **Đơn bán (DBH, MH12)** – `sales_orders`, `sales_order_lines`: khách hàng, ngày giao dự kiến, dòng (đơn giá bán, VAT). **Cảnh báo** khi tồn khả dụng không đủ, không giữ hàng (BR05). Duyệt 2 cấp như đơn mua (người duyệt để trống).
5. **Xuất từ đơn bán** (5.2): XK lý do `sales` gắn `sourceType='DBH'`, cùng khách hàng; gợi ý ô + lô theo FEFO; trên giao diện có bước quét QR ô/lô để đối chiếu (không bắt buộc). SL giao ≤ SL còn lại (BR09). Trạng thái giao (**Chưa giao / Giao một phần / Đã giao đủ**) như mục 2. Giá vốn vẫn là giá tạm (chốt ở GĐ6).
6. **Hàng bán bị trả lại**: NK lý do `sales_return` phải gắn **phiếu xuất bán đã ghi sổ** (cùng khách hàng, đúng mặt hàng + lô); SL ≤ đã xuất − đã trả; **đơn giá = giá xuất của dòng phiếu xuất gốc** (không nhập tay).
7. **Từ GĐ5**: NK `purchase`, XK `sales`, XK `supplier_return`, NK `sales_return` **bắt buộc** gắn chứng từ nguồn tương ứng ở trên (lỗi `BR-MB1_SOURCE_REQUIRED`). Phiếu đã ghi sổ trước GĐ5 giữ nguyên. Mua/bán không qua đơn thì dùng lý do `other` (bắt buộc diễn giải).
8. **Hóa đơn (MH13)** – `invoices`, `invoice_lines`, `invoice_document_links`: chiều mua/bán, ký hiệu, số, ngày, đối tác, dòng (mặt hàng, SL, đơn giá, thuế suất, tiền thuế), tiền hàng, tiền thuế, tổng (**tự tính, không nhập tay**); trạng thái thanh toán chỉ để tham khảo. **Không duyệt** (ma trận không có); không trùng (chiều + đối tác + ký hiệu + số); không xóa cứng – chỉ Hủy (bắt buộc lý do); ngày hóa đơn trong kỳ khóa → không tạo/sửa/hủy (BR08).
   - Liên kết (`PUT /api/invoices/:id/documents`) chỉ với phiếu **đã ghi sổ**, **cùng đối tác**, đúng chiều (mua ↔ NK `purchase`/XK `supplier_return`; bán ↔ XK `sales`/NK `sales_return`).
   - **Đối chiếu**: theo từng mặt hàng so SL hóa đơn với SL các phiếu đã liên kết (trả hàng tính âm); hiện Khớp / Lệch. `GET /api/invoices/unmatched`: phiếu đã ghi sổ chưa có hóa đơn và hóa đơn chưa liên kết đủ.
9. **Không làm ở GĐ5**: công nợ, thanh toán, tài khoản kế toán, hóa đơn điện tử, đóng đơn còn thiếu (ghi câu hỏi nếu cần), tính giá (GĐ6).

**Điều kiện hoàn thành (Claude sẽ kiểm tra theo danh sách này)**
- [ ] Đơn mua: chưa cấu hình duyệt → `APPROVAL_NOT_CONFIGURED`; cấu hình xong duyệt 2 cấp; đơn đã duyệt không sửa được.
- [ ] **Đơn mua nhận 2 lần: "Nhận một phần" rồi "Đã nhận đủ"**; nhận vượt còn lại bị `BR09` (kể cả 2 phiếu nháp cùng lúc); bỏ ghi sổ phiếu nhập → trạng thái đơn quay về đúng.
- [ ] Phiếu nhập khác nhà cung cấp với đơn bị chặn; NK `purchase` không có đơn bị `BR-MB1_SOURCE_REQUIRED`.
- [ ] Trả hàng NCC và hàng bán bị trả lại: bắt buộc gắn phiếu gốc, không vượt SL, giá trả lại = giá xuất gốc.
- [ ] Đơn bán: cảnh báo tồn khả dụng không đủ nhưng vẫn lưu; giao một phần rồi giao đủ; FEFO gợi ý đúng; xuất vượt tồn vẫn bị `BR03`.
- [ ] Hóa đơn: tổng tự tính; trùng số bị chặn; liên kết sai đối tác/chiều/phiếu chưa ghi sổ bị chặn; đối chiếu Khớp/Lệch đúng; danh sách chưa đối chiếu đúng; kỳ khóa bị chặn; hủy bắt buộc lý do.
- [ ] Mọi quy tắc GĐ3/GĐ4 vẫn đúng; dựng lại tồn từ sổ kho khớp.
- [ ] `npm test` đạt toàn bộ (có test mới cho từng mục); `npm run build` OK; `npm test` không đụng `server/data`.

## 6. Quy trình bàn giao mỗi giai đoạn (để Claude kiểm tra)

1. Làm trên **nhánh riêng** của giai đoạn (GĐ5: `git checkout -b gd5-mua-ban`). Không commit thẳng vào `main`.
2. Commit nhỏ, thông điệp tiếng Việt rõ ràng.
3. Cuối giai đoạn cập nhật `docs/04-tien-do.md`: đã làm gì, chưa làm gì, quyết định tự đưa ra, câu hỏi, cách kiểm tra thủ công.
4. Cập nhật `README.md` (mục "Phạm vi GĐx") và `docs/03-ke-hoach.md` (cột Trạng thái).
5. Chạy `npm test` và `npm run build`, cả hai phải đạt.
6. `git push -u origin <nhánh giai đoạn>`. Chủ dự án nhờ Claude review nhánh này so với `main` trước khi merge.
7. **Đánh dấu hoàn thành:** chỉ khi đã làm xong **toàn bộ** việc được giao và bước 5 đạt, commit cuối cùng có thông điệp chứa `[SAN-SANG-KIEM-TRA]` rồi push. Claude theo dõi nhánh tự động và chỉ kiểm tra khi thấy dấu này – **không** dùng dấu này cho commit làm dở.

### Lệnh cấm (bắt buộc, kể cả khi chạy chế độ tự đồng ý `--yolo`)
- Không push lên `main`; chỉ push lên nhánh của giai đoạn đang làm. Không merge vào `main`.
- Không `git push --force`, không `git reset --hard` / `git rebase` trên commit đã push, không xóa nhánh.
- Không chạy lệnh xóa/sửa/di chuyển bất cứ gì **ngoài thư mục dự án**; không cài phần mềm toàn hệ thống (`npm install -g`, trình cài đặt…).
- Không sửa hay xóa file `.env`, dữ liệu thật trong `server/data/`, thư mục sao lưu.
- Gặp lỗi không tự xử lý được: dừng, ghi vào `docs/04-tien-do.md` mục "Câu hỏi", commit + push (không gắn dấu hoàn thành).
