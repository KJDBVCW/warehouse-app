# Hướng dẫn cho trợ lý AI làm việc trên dự án này

File này dành cho Gemini (và các trợ lý AI khác – xem `AGENTS.md`, cùng nội dung). Đọc hết trước khi sửa code.

## Ưu tiên hiện tại – Triển khai ca thí điểm kho nguyên vật liệu

- Dành lượt triển khai tiếp theo cho **một ca ở một khu nguyên vật liệu thật**, từ phiếu nhập lô hạt nhựa, QC, chuyển vào ô, kiểm kê hai vòng đến đối chiếu sổ. Tạm hoãn mở rộng AI, QR và các tính năng mới. Dùng chức năng đã có, chỉ sửa lỗi tái hiện được gây gián đoạn ca.
- Làm theo [kịch bản triển khai và mẫu thu số liệu](docs/yeu-cau/thi-diem-kho-nvl.md). Trên Windows, dùng bản chạy thí điểm riêng. Chỉ dùng dữ liệu doanh nghiệp, mở truy cập mạng nội bộ hoặc ghi sổ thật sau khi chủ dự án và doanh nghiệp chốt phạm vi, tài khoản và mốc đối chiếu.
- Khi chưa chốt khu, diễn tập với dữ liệu mẫu và ghi đúng nguồn kết quả. Ca thực địa chỉ hoàn tất khi có số đo, hồ sơ từ chứng từ đến sổ kho và xác nhận của thủ kho. Báo cáo giá trị ứng dụng theo phạm vi đã đo.
- Khi nghiệm thu ca thật, sử dụng [bảng đánh giá 10 tiêu chí](docs/yeu-cau/thi-diem-kho-nvl.md#bảng-đánh-giá-ca-thí-điểm) về tính thực tế, số liệu báo cáo và chuẩn nghiệp vụ. Điền mã minh chứng và điểm sau khi thu hồ sơ của ca.

## 1. Dự án

Ứng dụng web **quản lý tập trung và điều hành kho** cho doanh nghiệp sản xuất nhựa (giả lập). Giao diện và tài liệu bằng **tiếng Việt**.

- Yêu cầu đã chốt: `docs/01-srs.md`
- Thiết kế (kiến trúc, dữ liệu, use case, màn hình, API): `docs/02-thiet-ke.md`
- Kế hoạch 8 giai đoạn và trạng thái: `docs/03-ke-hoach.md`
- Nhật ký tiến độ và quyết định từng giai đoạn: `docs/04-tien-do.md` (**bắt buộc cập nhật**, xem mục 6)
- Cách chạy: `README.md`

**Trạng thái:** đã rà soát ổn định sau GĐ10. Việc tiếp theo là chuẩn bị và nghiệm thu ca thí điểm kho nguyên vật liệu. Xem `docs/04-tien-do.md` để biết kết quả và phần còn chờ.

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

> **VIỆC TIẾP THEO (25/11/2026): GĐ6B đã đạt và đã merge `main` – làm ngay GĐ6C.** Làm **GĐ6C** theo `docs/yeu-cau/gd6c-danh-sach-va-tham-chieu.md` (nhánh `gd6c-danh-sach-tham-chieu`, tách từ `main` mới nhất). Xong GĐ6C thì làm **GĐ6D** theo `docs/yeu-cau/gd6d-ve-excel-bo-qr-ton-theo-vi-tri.md` (nhánh `gd6d-excel-ton-vi-tri`): vẽ sơ đồ chỉ bằng Excel, **bỏ QR**, báo cáo "Tồn theo vị trí". **2 điểm nhỏ của GĐ6B chuyển sang GĐ6D, không làm trong GĐ6C.** Xong GĐ6D mới sang GĐ7.

## 5. GĐ6 – Tính giá bình quân cuối kỳ, khóa sổ, báo cáo 01-VT, 02-VT, S12-DN, NXT (ĐÃ XONG – giữ làm tài liệu)

Nhánh: `gd6-tinh-gia`. GĐ3–GĐ5 đã xong trên `main` (đọc `docs/review/*.md`). Mọi quy tắc đã chốt vẫn áp dụng (khóa kỳ, quyền kho, nhật ký trong transaction, truy vết, không xóa cứng, `npm test` không đụng `server/data`).

Tài liệu: `docs/01-srs.md` mục 5.7 và **mục 6 (Tính giá xuất kho – làm đúng từng gạch đầu dòng)**; `docs/02-thiet-ke.md` (bảng `periods`, `costing_runs`, `period_item_costs`, API GĐ6, MH29, MH30). Quyền: `COSTING` (view, run), `PERIOD_LOCK` (view, run), `REPORT` (view, print, export). Tham khảo màn hình MISA ở link trong SRS mục 6.

**Phạm vi**
1. **Tính giá bình quân gia quyền cuối kỳ** (`POST /api/costing-runs`, màn hình tab "Tính giá xuất kho" của Kho):
   - Phạm vi tất cả / chọn vật tư; thời gian chọn nhanh tháng hoặc từ ngày – đến ngày, **chạy lần lượt từng tháng**, tồn cuối tháng trước là tồn đầu tháng sau (`period_item_costs`); theo kho / không theo kho mặc định theo thiết lập mặt hàng; chi nhánh: ẩn.
   - `Đơn giá = (GT tồn đầu + GT nhập) / (SL tồn đầu + SL nhập)`; SL mẫu = 0 → lấy đơn giá tháng trước, không có thì giá kế hoạch, không có thì 0.
   - Theo kho: CK đến là nhập kho đến với giá = giá xuất kho đi. Không theo kho: CK nội bộ loại khỏi nhập và xuất. **Hàng đang vận chuyển** (sổ vận chuyển riêng) cập nhật cùng giá với bước xuất đi.
   - Hàng bán trả lại: giá = **giá xuất đã tính** của dòng phiếu xuất gốc, không tham gia bình quân.
   - Cập nhật đơn giá cho đúng danh sách SRS mục 6 (XK bán/sản xuất/khác/thiếu kiểm kê/hao hụt chuyển kho, 2 bước CK, thành phần LR → giá bộ = tổng thành phần, NK hàng bán trả lại); dòng có cờ "không cập nhật giá xuất" giữ giá tay; NK thành phẩm/phế liệu giữ giá kế hoạch.
   - Thứ tự phụ thuộc: LR (bộ phụ thuộc thành phần) và CK giữa các kho tính theo thứ tự phụ thuộc; gặp vòng thì **lặp đến khi hội tụ** (chênh lệch tổng < 1 đồng, tối đa 100 vòng, quá thì dừng và báo lỗi `BR-C4_COSTING_NOT_CONVERGED`, không ghi gì).
   - **Làm tròn**: giá trị là số nguyên đồng; nếu tồn cuối kỳ SL = 0 thì GT tồn cuối phải = 0 (phần lệch làm tròn dồn vào dòng xuất cuối cùng của kỳ trong phạm vi đó).
   - Chỉ chứng từ có ngày hạch toán ≤ "Đến ngày" làm cơ sở; chỉ chứng từ trong khoảng ngày được cập nhật đơn giá.
   - Vận hành: **tự sao lưu SQLite trước khi chạy** (dùng `core/backup`), **khóa ghi sổ trong lúc chạy** (mọi ghi sổ/bỏ ghi sổ/nhận CK trả `BR-C3_COSTING_IN_PROGRESS`); toàn bộ lần tính trong **một transaction** – lỗi giữa chừng không để lại gì; ghi `costing_runs` (phạm vi, người chạy, thời gian, trạng thái, file sao lưu) và nhật ký.
   - Chặn chạy khi: kỳ đã khóa (`BR08`); trong khoảng có phiếu kiểm kê chưa hoàn tất (`BR-C1_STOCKTAKE_PENDING`). Phiếu nháp/chờ duyệt khác trong khoảng: **cảnh báo, liệt kê**, vẫn cho chạy.
   - Sau khi tính: kỳ `costed`; chứng từ ghi sổ/bỏ ghi sổ sau đó trong kỳ → `needs_recost` (đã có `markPeriodNeedsRecost`).
   - BR14: không đổi "tính giá theo kho" của mặt hàng khi mặt hàng đã có phát sinh trong năm tài chính hiện tại (`BR14_COSTING_METHOD_LOCKED`).
2. **Khóa sổ / mở khóa (MH29, `POST /api/periods/:id/lock`, `/unlock`)**: chỉ khóa kỳ đã `costed` (không `needs_recost`); **khóa theo thứ tự** – không khóa tháng M khi tháng trước đó (có phát sinh) chưa khóa; mở khóa chỉ kỳ khóa **gần nhất**, bắt buộc lý do; kết chuyển: tồn cuối kỳ khóa là tồn đầu kỳ sau (`period_item_costs`). Không duyệt (ma trận). Nhật ký đầy đủ.
3. **Báo cáo (MH30, phân hệ Báo cáo)** – xuất Excel (.xlsx), PDF, in; font DejaVu cho tiếng Việt:
   - **01-VT Phiếu nhập kho**, **02-VT Phiếu xuất kho** in từ phiếu đã ghi sổ (`/api/documents/:id/print?form=01-VT|02-VT`): thông tin doanh nghiệp, số, ngày, người giao/nhận, theo chứng từ số/ngày, kho, bảng dòng (STT, tên, mã, ĐVT, SL, đơn giá, thành tiền), tổng tiền, **số tiền bằng chữ tiếng Việt**, số chứng từ gốc kèm theo, ô chữ ký. Cột "SL theo chứng từ" và TK Nợ/Có **để trống** (chưa có dữ liệu – ghi câu hỏi). Phiếu 02-VT dùng cho cả XK, LR (phần xuất), CK.
   - **S12-DN Thẻ kho**: mở rộng thẻ kho hiện có thêm đơn giá, giá trị.
   - **Nhập – xuất – tồn** (`/api/reports/inventory-summary`): theo kỳ/khoảng ngày, kho, nhóm, mặt hàng; SL và GT tồn đầu, nhập, xuất, tồn cuối; tổng khớp `stock_balances` và sổ kho.
   - Kỳ chưa tính giá hoặc `needs_recost`: báo cáo có dòng ghi rõ **"Giá tạm – kỳ chưa tính giá"**.
4. Trang Quy trình: bật ô "Tính giá xuất kho" (mở màn hình tính giá) khi có quyền `COSTING run`.
5. Không làm ở GĐ6: bình quân tức thời, FIFO, giá thành sản xuất, báo cáo ngoài 4 mẫu trên, kế toán.

**Điều kiện hoàn thành (Claude sẽ kiểm tra theo danh sách này)**
- [ ] **Số liệu tính giá khớp bảng tính tay** cho cùng bộ dữ liệu (test có bảng tính tay ghi trong comment): theo kho, không theo kho, CK vòng A→B→A cùng tháng, hàng bán trả lại, lắp ráp, nhiều tháng liên tiếp.
- [ ] Tồn cuối SL = 0 thì GT = 0; tổng GT xuất + tồn cuối = tồn đầu + nhập (không lệch đồng nào).
- [ ] Có sao lưu trước khi chạy; ghi sổ trong lúc chạy bị `BR-C3`; lỗi giữa chừng không để lại thay đổi; kỳ khóa và kiểm kê chưa xong bị chặn.
- [ ] Sửa chứng từ sau khi tính → `needs_recost` → không khóa được; tính lại → khóa được; khóa theo thứ tự; mở khóa chỉ kỳ gần nhất, có lý do.
- [ ] 01-VT, 02-VT in đúng (PDF mở được, tiếng Việt đúng, tiền bằng chữ đúng); S12-DN và NXT xuất Excel/PDF, số liệu khớp sổ kho.
- [ ] BR14 đúng; mọi quy tắc GĐ3–GĐ5 vẫn đúng; dựng lại tồn khớp.
- [ ] `npm test` đạt toàn bộ (có test mới); `npm run build` OK; `npm test` không đụng `server/data` (kể cả thư mục sao lưu).

## 5B. GĐ10 – Quét mã QR qua Webcam laptop và tệp ảnh QR (chờ triển khai sau GĐ7–GĐ9)

Nhánh dự kiến: `gd10-quet-qr-webcam-anh` (tách từ `main` sau khi xong các giai đoạn trước). Mục tiêu là triển khai đề tài quét mã QR hoạt động trọn vẹn **ngay trên máy tính/laptop, không bắt buộc có điện thoại**, tuân thủ toàn bộ quy tắc nghiệp vụ chặt, quyền kho (`BR17`), khóa kỳ (`BR08`) và truy vết của dự án.

**Thư viện sử dụng (bổ sung vào `docs/03-ke-hoach.md` khi bắt đầu GĐ10):**
- Client: `html5-qrcode` (hỗ trợ cả quét bằng Webcam và quét trực tiếp từ tệp ảnh trong cùng một thư viện).
- Server: `qrcode` (sinh ảnh/tem mã QR để in hoặc tải về kiểm thử trên máy tính).

**Phạm vi**
1. **Hộp thoại quét QR 2 chế độ dùng chung (`QrScannerModal`):**
   - **Chế độ 1 (Chính) – Quét bằng Webcam máy tính/laptop:** mở camera ngay trên trình duyệt (`localhost` hoặc HTTPS), cho chọn thiết bị camera nếu máy có nhiều camera, tự động giải mã khi đưa mã QR vào khung và **tự giải phóng/tắt camera** khi quét xong hoặc đóng hộp thoại.
   - **Chế độ 2 (Dự phòng) – Quét từ tệp ảnh QR (`.png`, `.jpg`, `.jpeg`, `.webp`):** chọn hoặc kéo thả tệp ảnh chứa mã QR trên máy tính để giải mã thật bằng đúng bộ giải mã (`scanFile`) — đảm bảo demo/vận hành không bị gián đoạn khi webcam mờ, thiếu sáng hoặc PC không có webcam.
   - **Mở rộng tương thích:** ô nhận mã vẫn hỗ trợ máy quét QR cầm tay USB (chế độ bàn phím) và nhập/dán mã thủ công.
2. **Sinh & tải ảnh mã QR tối ưu cho Webcam laptop:**
   - Sinh mã QR nội dung ngắn gọn (mã định danh: `LOC:<kho>/<ô>`, `RCK:<kho>/<kệ>`, `ITM:<mã hàng>`, `LOT:<mã hàng>/<lô>`, `DOC:<số phiếu>`), mức sửa lỗi `M`/`Q`, hỗ trợ tải ảnh PNG hoặc in khổ lớn (tối thiểu 5 × 5 cm) để webcam laptop dễ lấy nét.
3. **API giải mã, đối chiếu & ghi vết:**
   - `GET /api/qr/resolve/:code` (hoặc tương đương): giải mã và trả đúng đối tượng kèm kiểm tra quyền chức năng & quyền kho (`BR17`, không rò rỉ dữ liệu ngoài quyền).
   - Tái sử dụng bảng `qr_scan_logs` (đã giữ lại trong CSDL từ GĐ6D) để ghi nhật ký mọi lượt quét (người quét, thời điểm, IP, nguồn `webcam` / `image` / `manual`, mã quét, kết quả).
   - Quét QR chỉ hỗ trợ tra cứu / điền nhanh / đối chiếu trên form; **không nới lỏng** bất kỳ kiểm tra nào của POG (`BR-PG1`, `BR-PG2`), điều kiện bảo quản (`BR-ST1`), lô hết hạn (`BR-L2`) hay duyệt 2 cấp.

**Điều kiện hoàn thành GĐ10**
- [ ] Quét được mã QR thật qua **Webcam laptop** và tự tắt luồng camera sạch sau khi quét / đóng hộp thoại.
- [ ] Giải mã được mã QR thật từ **tệp ảnh `.png`/`.jpg`** trong cùng màn hình; báo lỗi rõ khi ảnh không có QR hoặc mã không tồn tại.
- [ ] Tải/in được ảnh mã QR mẫu để tự kiểm thử trên máy tính không cần điện thoại.
- [ ] Kiểm tra chặt quyền chức năng & quyền kho (`403` khi quét đối tượng ngoài quyền); ghi đầy đủ `qr_scan_logs`.
- [ ] `npm test` đạt toàn bộ (có test mới cho GĐ10); `npm run build` OK; `npm test` không đụng `server/data`.

## 6. Quy trình bàn giao mỗi giai đoạn (để Claude kiểm tra)

1. Làm trên **nhánh riêng** của giai đoạn (GĐ6B: `git checkout -b gd6b-so-do-kho`). Không commit thẳng vào `main`.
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
