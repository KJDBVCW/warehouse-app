# Kết quả kiểm tra GĐ3 – lần 1 (Claude, 25/11/2026)

Nhánh: `gd3-loi-kho` · Kết luận: **CHƯA ĐẠT – chưa merge**.
10/11 tiêu chí trong GEMINI.md đạt; 53/53 test pass; client build OK.
Người dùng đã chốt nguyên tắc: **chọn phương án ít rủi ro nhất**. Gemini sửa đúng các mục dưới, không thêm gì ngoài danh sách.

Mỗi mục phải có test tự động mới trong `server/tests/inventory.test.js`. Mã lỗi dùng đúng tên ghi ở từng mục.

---

## A. Lỗi phải sửa

### A1. Xuất lùi ngày làm âm thẻ kho (BR03) – CHẶN
Hiện tại: chỉ so với tồn hiện tại. Ví dụ lô L2 nhập 10 ngày 10/03, phiếu xuất 10 ngày 05/03 vẫn ghi sổ → thẻ kho ngày 05/03 tồn −10.
Sửa: khi ghi sổ phiếu xuất và khi bỏ ghi sổ phiếu nhập/số dư đầu kỳ, kiểm tra **tồn lũy kế không âm tại mọi thời điểm từ `doc_date` trở về sau** cho từng khóa (kho, ô, mặt hàng, lô), tính trên `stock_ledger`, trong cùng transaction. Vi phạm → `BR03_NEGATIVE_STOCK`, thông báo nêu ngày bị âm.
Thứ tự trong cùng ngày: nhập trước, xuất sau.

### A2. Bắt buộc `version` cho mọi thao tác
`submit`, `approve`, `reject`, `cancel`, `unpost` phải bắt buộc `version` (thiếu → lỗi validate 400, sai → `VERSION_CONFLICT` 409), giống `PUT`. Client gửi `version` ở mọi thao tác.

### A3. Không tạo lô khi lưu nháp
Lô mới (`newLot`, và lô tự tạo khi nhập Excel số dư đầu kỳ) chỉ được tạo **khi ghi sổ**. Lúc nháp lưu thông tin lô trên dòng phiếu (thêm cột vào bảng dòng bằng migration mới `005_...sql`, không sửa 004). Nếu lúc ghi sổ đã có lô cùng số với cùng mặt hàng thì dùng lô đó, nhưng nếu HSD/ngày SX khác → báo lỗi `BR-L1_LOT_MISMATCH`.

---

## B. Quyết định của người dùng (phương án ít rủi ro nhất)

### B1. Đơn giá phiếu nhập
- Lý do `purchase`, `sales_return`, `material_return`, `other`: **bắt buộc đơn giá > 0** ở mọi dòng (lỗi `BR-C1_UNIT_COST_REQUIRED`).
- Lý do `production_finished`, `production_scrap`: để trống thì lấy **giá kế hoạch**; mặt hàng chưa có giá kế hoạch → **chặn** (lỗi `BR-C2_PLANNED_COST_MISSING`), không ghi giá 0.
- Kiểm tra cả khi lưu và khi ghi sổ.
- Số dư đầu kỳ (DK): bắt buộc đơn giá > 0.

### B2. ADMIN không được duyệt chứng từ
Người dùng có vai trò ADMIN **không được duyệt** bất kỳ cấp nào, kể cả khi được gán thêm vai trò duyệt (lỗi `BR-D6_ADMIN_CANNOT_APPROVE`). ADMIN vẫn xem được.

### B3. Chỉ người lập được sửa; ai đã sửa thì không được duyệt
- Chỉ **người lập** được sửa / gửi duyệt / hủy phiếu nháp (lỗi `BR-D7_NOT_CREATOR`). Người khác muốn thay đổi thì từ chối kèm lý do.
- Mở rộng BR-D1: người lập **và bất kỳ ai từng sửa phiếu** (theo nhật ký hoặc cột lưu vết) đều không được duyệt phiếu đó, ở cả 2 cấp.

### B4. Lô đang cách ly (`quarantine`)
Mọi phiếu xuất dùng lô `quarantine`, `locked` hoặc `expired` bị **chặn**, chỉ trừ lý do `supplier_return` và `disposal`. Kiểm tra khi lưu và khi ghi sổ. Mã lỗi: `BR-L2_LOT_NOT_AVAILABLE` (giữ `BR-L2_LOT_EXPIRED` cho hết hạn).

### B5. Chứng từ gốc
Chưa bắt buộc ở GĐ3 (chưa có mua/bán/sản xuất). Nhưng khi phiếu **không có chứng từ gốc** thì **bắt buộc nhập ghi chú** giải thích (lỗi validate tại trường `note`). Không làm thêm gì khác cho GĐ4–5.

### B6. Khóa số dư đầu kỳ khi kho đã có phát sinh
Khi kho đã có **bất kỳ phiếu NK/XK nào đã ghi sổ** thì với kho đó: không được lập mới, sửa, gửi duyệt hay bỏ ghi sổ phiếu DK; nhập Excel số dư đầu kỳ vào kho đó cũng bị chặn (lỗi `BR-OB1_WAREHOUSE_HAS_TRANSACTIONS`). Điều chỉnh sau đó bằng phiếu nhập/xuất lý do `other`.

### B7. Các điểm Gemini tự quyết
- Quyền hủy/duyệt/bỏ ghi sổ cho `OPENING_BALANCE`: **giữ**.
- Xuất vượt tồn: **chặn cứng cả khi lưu, khi gửi duyệt và khi ghi sổ** (không còn chỉ cảnh báo lúc lưu).
- Cảnh báo vượt sức chứa ô chỉ với KG/pallet: **giữ** (chỉ cảnh báo, không chặn).

---

## C. Cập nhật tài liệu
- `docs/01-srs.md`: thêm/sửa các quy tắc B1–B7 và mã lỗi mới.
- `docs/04-tien-do.md`: ghi đã sửa theo `docs/review/gd3-lan1.md`.

## D. Tiêu chí đạt lần 2
1. Tất cả mục A, B có test và pass; `npm test` toàn bộ pass; `npm run build` client OK.
2. 11 tiêu chí cũ trong GEMINI.md vẫn đạt.
3. Không có thay đổi ngoài danh sách này.
