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

## 5. GĐ4 – Chuyển kho, lắp ráp, lệnh sản xuất, kiểm kê, trang Quy trình (việc tiếp theo)

Nhánh: `gd4-kho-mo-rong`. GĐ3 đã xong và nằm trên `main` – đọc `docs/review/gd3-lan1.md` … `gd3-lan4.md` để biết các quy tắc đã chốt (A1–A3, B1–B8, TV1–TV8, L1–L4). **Mọi quy tắc đó áp dụng cho mọi loại phiếu mới ở GĐ4** (hai ngày, bắt buộc version, chỉ người lập sửa/gửi/hủy, người từng sửa không duyệt, ADMIN không duyệt, lý do khi hủy/bỏ ghi sổ/từ chối, BR03 tồn lũy kế theo ngày hạch toán, lưu bản cũ khi bỏ ghi sổ, ảnh chụp mỗi lần ghi sổ, nhật ký trong transaction, đính kèm, Lịch sử chứng từ).

Tài liệu: `docs/01-srs.md` mục 5.3–5.6, ma trận duyệt mục 6; `docs/02-thiet-ke.md` Phần 1 mục 6–7, API mục GĐ4.

**Phạm vi**
1. **Chuyển kho (CK, MH18)** – 2 bước giữa hai kho:
   - Lập (kho đi, kho đến, mặt hàng, lô, ô đi, SL) → duyệt 2 cấp (Thủ kho kho đi → Kế toán kho) → tự ghi sổ **bước xuất đi**: dòng xuất tại kho đi; hàng ở trạng thái **Đang vận chuyển** (không thuộc tồn kho nào, nhưng phải tính lại được từ sổ kho).
   - **Bước nhận** (`POST /api/inventory-documents/:id/receive`): chỉ Thủ kho **có quyền kho đến** (không phải người lập); mở được bằng quét `DOC:<số phiếu>`; chọn ô đến, nhập SL thực nhận từng dòng, ngày nhận ≥ ngày hạch toán bước đi; ghi dòng nhập tại kho đến theo **SL thực nhận**, giá = giá xuất kho đi (BR15). Không duyệt thêm (ma trận duyệt).
   - Thiếu/thừa → tự tạo **biên bản chênh lệch** (`transfer_discrepancies`) trạng thái *Chờ xử lý*. Xử lý (`POST /api/transfer-discrepancies/:id/resolve`, Thủ kho hoặc Kế toán kho): **xuất hao hụt** (sinh phiếu XK lý do mới `transfer_loss`) hoặc **trả về kho đi** (sinh phiếu CK ngược). Phiếu sinh ra liên kết biên bản và phiếu CK gốc, đi qua duyệt 2 cấp bình thường.
   - Kho đi ≠ kho đến (BR10). **Chuyển vị trí trong cùng kho**: 1 bước – một dòng xuất ô cũ + một dòng nhập ô mới khi ghi sổ, vẫn duyệt 2 cấp.
   - Không bỏ ghi sổ được phiếu CK đã nhận (phải xử lý bằng chứng từ điều chỉnh/CK ngược).
2. **Lắp ráp / tháo dỡ (LR, MH20)**: một chứng từ, lý do `assembly` / `disassembly`; dòng có vai trò *thành phần* / *thành phẩm bộ*; gợi ý thành phần theo định mức loại lắp ráp. Ghi sổ trong **một transaction**: xuất thành phần + nhập bộ (tháo dỡ: ngược lại). Giá bộ = tổng giá trị thành phần (giá tạm GĐ3). Duyệt: Nhân viên kho → Thủ kho → Kế toán kho.
3. **Lệnh sản xuất (LSX, MH19)**: bảng `production_orders`, `production_order_materials`.
   - Lập (TP, SL kế hoạch, định mức đang hiệu lực, kho NVL, kho TP) → hệ thống tính NVL theo định mức → duyệt 2 cấp theo `approval_configs` (**đang để trống – không tự điền**; chưa cấu hình thì báo `APPROVAL_NOT_CONFIGURED`, test tự cấu hình).
   - Từ lệnh đã duyệt: **xuất NVL** (XK lý do `production_material`, nhiều lần, có lô; được xuất phế liệu nghiền lại từ kho phế liệu làm NVL), **nhập TP** (NK `production_finished`, **sinh lô tự động** mã `<số LSX>-<2 chữ số thứ tự>`, giá kế hoạch theo B1), **nhập phế liệu** (NK `production_scrap` vào kho phế liệu), **trả NVL thừa** (NK `material_return`). Mọi phiếu này liên kết lệnh (`source_type='LSX'`, `source_id`), qua duyệt 2 cấp NK/XK bình thường.
   - Từ GĐ4 trường chứng từ gốc chỉ nhận **LSX / CK / KK / biên bản chênh lệch có thật và hợp lệ** (đúng trạng thái, cùng kho) – vẫn từ chối mọi giá trị khác (giữ B5-a).
   - Xuất NVL **vượt định mức**: dung sai đang để trống → **không chặn**, nhưng cảnh báo và **bắt buộc nhập lý do vượt** trên dòng; hiện trong báo cáo định mức – thực tế.
   - **Đóng lệnh**: không còn phiếu nháp/chờ duyệt của lệnh; sau khi đóng không lập thêm phiếu cho lệnh (BR16). Báo cáo **định mức so với thực tế** theo từng NVL.
   - **Truy xuất lô**: lô TP → LSX → các lô NVL đã xuất cho lệnh (API + màn hình, mở từ màn hình lô và từ quét `LOT:`).
4. **Kiểm kê (KK, MH21)**: bảng `stocktakes`, `stocktake_lines`.
   - Thủ kho lập (kho, phạm vi toàn kho / nhóm hàng / khu / ô, **thời điểm chốt**) → `POST /:id/snapshot` chụp tồn sổ sách theo ô + lô tại thời điểm chốt.
   - Trong khi phiếu kiểm kê chưa hoàn tất: **chặn ghi sổ** mọi phiếu có ngày hạch toán ≤ thời điểm chốt chạm vào ô thuộc phạm vi (lỗi `BR-K1_STOCKTAKE_IN_PROGRESS`) để số sổ sách không đổi sau khi chụp.
   - Nhập số đếm (`PUT /:id/counts`, nhập tay, quét QR ô/hàng/lô, hoặc Excel mẫu `stocktake-counts`) → tính chênh lệch SL và giá trị (giá tạm) → bắt buộc nguyên nhân + hướng xử lý cho dòng có chênh lệch.
   - Duyệt 2 cấp: Hội đồng kiểm kê → Ban giám đốc. Duyệt cấp 2 xong: **trong cùng transaction** sinh và **tự ghi sổ** phiếu NK lý do `stocktake_surplus` (thừa) và XK `stocktake_shortage` (thiếu), ngày hạch toán = thời điểm chốt, liên kết phiếu kiểm kê (đã được duyệt 2 cấp ở phiếu kiểm kê). Thêm 2 lý do này vào danh sách lý do; người dùng **không** chọn được 2 lý do này khi lập tay.
5. **Trang Quy trình (MH14)**: sơ đồ 7 bước như mẫu MISA – (1) Lệnh sản xuất, (2) Lắp ráp/tháo dỡ, (3) Xuất kho, (4) Nhập kho, (5) Chuyển kho, (6) Tính giá xuất kho (GĐ6 – hiện "Sẽ có ở GĐ6", không bấm được), (7) Kiểm kê. Bấm icon **mở form lập mới** của chứng từ tương ứng (cùng form ở các tab, không làm form mới); icon mờ nếu không có quyền `create`.
6. Thẻ kho, tồn khả dụng, gợi ý Putaway/FEFO, danh sách chờ duyệt, Lịch sử chứng từ, đính kèm: **mở rộng cho mọi loại phiếu mới**. Thêm tra cứu **hàng đang vận chuyển**.
7. Không làm ở GĐ4: tính giá (GĐ6), đơn mua/bán (GĐ5), cài đặt ẩn/hiện trường (để sau), dữ liệu mẫu (GĐ7).

**Điều kiện hoàn thành (Claude sẽ kiểm tra theo danh sách này)**
- [ ] CK giữa 2 kho: duyệt 2 cấp → kho đi giảm, hàng đang vận chuyển; Thủ kho kho đến nhận đủ → kho đến tăng; người không có quyền kho đến không nhận được; nhận thiếu → biên bản → xử lý xuất hao hụt hoặc trả về, mọi số liệu khớp; dựng lại tồn từ sổ kho khớp (kể cả hàng đang vận chuyển).
- [ ] Chuyển vị trí trong kho: ô cũ giảm, ô mới tăng, tổng kho không đổi.
- [ ] LR lắp ráp và tháo dỡ: thành phần và bộ thay đổi đúng trong một lần ghi sổ; thiếu thành phần → `BR03_NEGATIVE_STOCK`, không ghi gì.
- [ ] **Một lệnh SX chạy trọn vòng**: lập → duyệt (sau khi cấu hình) → xuất NVL 2 lần có lô → nhập TP sinh lô tự động → nhập phế liệu → trả NVL thừa → đóng lệnh → báo cáo định mức – thực tế đúng; sau khi đóng không lập thêm phiếu.
- [ ] **Truy xuất được lô TP về lô hạt nhựa** đã xuất cho lệnh.
- [ ] Xuất vượt định mức: cảnh báo, thiếu lý do vượt → bị chặn.
- [ ] Kiểm kê: chụp tồn → nhập số đếm (tay và Excel) → chênh lệch đúng → duyệt Hội đồng → BGĐ → tự sinh và ghi sổ NK thừa / XK thiếu đúng ngày chốt; trong lúc kiểm kê chưa xong, phiếu chạm ô trong phạm vi với ngày ≤ thời điểm chốt bị `BR-K1_STOCKTAKE_IN_PROGRESS`.
- [ ] Mọi quy tắc GĐ3 (duyệt, version, người lập, ADMIN, lý do, BR03 lũy kế, khóa kỳ, quyền kho, truy vết TV1–TV8) đúng với CK, LR, LSX, KK.
- [ ] Trang Quy trình mở đúng form; icon không quyền bị mờ.
- [ ] `npm test` đạt toàn bộ (kể cả test GĐ0–GĐ3), có test mới cho từng mục; `npm run build` OK; `npm test` không đụng `server/data`.

## 6. Quy trình bàn giao mỗi giai đoạn (để Claude kiểm tra)

1. Làm trên **nhánh riêng** của giai đoạn (GĐ4: `git checkout -b gd4-kho-mo-rong`). Không commit thẳng vào `main`.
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
