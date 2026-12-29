# Hồ sơ chốt dữ liệu thật, UAT, diễn tập phục hồi, câu hỏi mở và trách nhiệm ngoại lệ trước ca thí điểm

Ngày lập: 29/12/2026  
Tài liệu liên kết: [`thi-diem-kho-nvl.md`](thi-diem-kho-nvl.md) · [`01-srs.md`](../01-srs.md) · [`04-tien-do.md`](../04-tien-do.md) · [`danh-gia-ca-mau-nghiep-vu-kho.md`](../review/danh-gia-ca-mau-nghiep-vu-kho.md)

> **Nguyên tắc bắt buộc:** Chỉ nhập dữ liệu doanh nghiệp, mở truy cập mạng nội bộ hoặc ghi sổ chính thức sau khi chủ dự án và doanh nghiệp điền và ký xác nhận các bảng chốt dưới đây. Các ô còn trống không được tự đặt giá trị mặc định.

---

## Phần 1. Bảng chốt và đối chiếu cấu hình dữ liệu thật

### 1.1. Danh mục dữ liệu nền và đối chiếu hiện trường

| Hạng mục | Dữ liệu cần doanh nghiệp cung cấp / chốt | Đối chiếu hiện trường bắt buộc | Người phụ trách | Trạng thái chốt |
| --- | --- | --- | --- | --- |
| **Danh sách hàng hóa & ĐVT/quy đổi** | Mã hàng, tên hàng, nhóm hàng, ĐVT cơ sở (`kg`/`cái`), bảng quy đổi (bao/kiện/pallet), cờ quản lý lô & HSD. | Đối chiếu đúng mã tem bao bì, trọng lượng tịnh/bao và quy cách xếp pallet thực tế. | ___ | [ ] Chưa chốt |
| **Lô tồn đầu kỳ & NCC** | Danh sách nhà cung cấp, tồn đầu kỳ theo kho/ô/lô (`DK`), ngày chốt tồn, trạng thái từng lô (`available` / `quarantine` / `locked`). | Cắt tồn thực tế cùng 1 mốc; đối chiếu số lượng và mã lô trên nhãn thực tế. | ___ | [ ] Chưa chốt |
| **Kho / Khu / Ô & Sơ đồ** | Mã kho, khu nhận/QC, khu lưu trữ, khu cách ly/hủy, danh sách mã ô và file Excel sơ đồ kho. | Đi 1 lượt thực địa với thủ kho để đối chiếu biển dán kệ/ô ngoài kho khớp 100% mã trên hệ thống. | ___ | [ ] Chưa chốt |
| **Quy hoạch vị trí (POG) & Sức chứa** | Quy cách đóng gói từng mã hàng, mặt hàng gán cố định từng ô, sức chứa tối thiểu/tối đa theo kiện. | Kiểm tra kích thước ô thực tế, tải trọng tối đa từng tầng kệ, chiều cao xếp tối đa và bề rộng lối xe nâng theo hồ sơ an toàn OSHA (không tự đặt số giả định). | ___ | [ ] Chưa chốt |

### 1.2. Phân quyền theo kho, vai trò duyệt và người thay thế

| Vai trò nghiệp vụ | Tài khoản chính thức | Phạm vi kho được cấp (`BR17`) | Người thay thế khi nghỉ phép/đổi ca | Đã thử đăng nhập & kiểm tra quyền |
| --- | --- | --- | --- | --- |
| Nhân viên lập phiếu nhập/xuất | ___ | ___ | ___ | [ ] |
| Nhân viên QC (bắt buộc tách khỏi người lập & ghi sổ nhập) | ___ | ___ | ___ | [ ] |
| Thủ kho (xác nhận cất/soạn/chuyển ô) | ___ | ___ | ___ | [ ] |
| Nhóm kiểm kê vòng 1 & vòng 2 (2 nhóm độc lập) | ___ | ___ | ___ | [ ] |
| Hội đồng kiểm kê / Xác minh chênh lệch | ___ | ___ | ___ | [ ] |
| Kế toán kho (kiểm tra, ghi sổ, tính giá, đối chiếu) | ___ | ___ | ___ | [ ] |
| Người phê duyệt cấp 2 / Ban Giám đốc | ___ | ___ | ___ | [ ] |

---

## Phần 2. Kịch bản UAT đầu–cuối trên bản thí điểm riêng

Chạy trên **bản triển khai thí điểm riêng** (`DB_PATH` và `UPLOAD_DIR` tách biệt, dùng đúng tài khoản đã chốt ở Phần 1). Biểu mẫu đo thời gian và thang điểm nghiệm thu 10 tiêu chí nằm tại [`thi-diem-kho-nvl.md`](thi-diem-kho-nvl.md).

| Bước UAT | Luồng nghiệp vụ cần thực hiện | Mã chứng từ sinh ra | Mốc bắt đầu – kết thúc | Ảnh / Minh chứng đính kèm | Thủ kho xác nhận |
| :-: | --- | --- | --- | --- | :-: |
| 1 | **Đơn mua → Phiếu nhập lô** (nhập vào ô nhận/chờ QC) | `DMH___` → `NK___` | ___ – ___ | Ảnh phiếu giao hàng NCC / tem lô | [ ] |
| 2 | **Cách ly / Kiểm tra QC** (tài khoản QC độc lập; lưu tiêu chí áp dụng & mã/link COA) | `QC___` | ___ – ___ | Biên bản QC / COA đính kèm | [ ] |
| 3 | **Chuyển vào ô cất (Putaway)** theo sơ đồ, POG & sức chứa | `CK___` | ___ – ___ | Ảnh vị trí ô đã cất & biển ô | [ ] |
| 4 | **Xuất bán / Chuyển kho 2 bước / Cấp sản xuất** (kiểm tra chặn xuất âm, chặn lô chờ QC/hết hạn) | `XK___` / `CK___` / `LSX___` | ___ – ___ | Phiếu soạn / biên bản giao nhận | [ ] |
| 5 | **Kiểm kê mù hai vòng** (phân biệt chưa đếm và đếm = 0; khóa phát sinh `BR-K1`) | `KK___` | ___ – ___ | Phiếu đếm vòng 1 & vòng 2 có chữ ký | [ ] |
| 6 | **Xác minh & Điều chỉnh được duyệt** (Hội đồng → Kế toán → Giám đốc) | `BB___` → `NK/XK___` | ___ – ___ | Biên bản xử lý chênh lệch PDF | [ ] |
| 7 | **Tính giá bình quân, Báo cáo & Đối chiếu sổ** (01-VT, 02-VT, S12-DN, NXT, Tồn theo vị trí, Checkpoint cuối ca) | Kỳ `___` · `CP-___` | ___ – ___ | PDF/Excel báo cáo & kết quả đối chiếu | [ ] |

**Xác nhận hoàn tất UAT:** Thủ kho (ký, ghi rõ họ tên): ___________________ · Kế toán kho: ___________________ · Ngày: ___/___/2026.

---

## Phần 3. Diễn tập phục hồi đúng bản triển khai

### 3.1. Lệnh chạy diễn tập phục hồi độc lập (không ảnh hưởng CSDL đang chạy)

```bash
node server/scripts/rehearse-restore.js
```
Hoặc phục hồi kiểm tra một gói sao lưu cụ thể:
```bash
node server/scripts/rehearse-restore.js <duong-dan-goi-sao-luu-day-du>
```
Trên giao diện quản trị, nút **Diễn tập phục hồi** (`POST /api/complete-backups/:name/rehearse`) đã được nâng cấp để tự động xác minh đủ 6 tiêu chí: `integrity_check` & khóa ngoại, checksum SHA-256 toàn bộ tệp đính kèm (`uploads/`), khớp 100% `stock_balances` ↔ `stock_ledger`, toàn vẹn chuỗi hash (`stock_ledger_events` + Merkle Root) và đối chiếu khớp các checkpoint độc lập ngoài SQLite.

### 3.2. Kết quả diễn tập phục hồi gần nhất trên bản triển khai Local (29/12/2026)

| Tiêu chí xác minh | Kết quả đo thực tế | Trạng thái |
| --- | --- | :-: |
| Gói sao lưu đầy đủ nguồn | `warehouse-full-20261202T190617-1188b64b` (tạo lúc `2026-12-02T19:06:17.448Z`) | Đạt |
| Khôi phục sang thư mục độc lập | `os.tmpdir()/warehouse-restore-rehearsal-*` (CSDL đang chạy không bị tác động) | Đạt |
| Tệp đính kèm (`uploads/`) | **6/6 tệp đính kèm** + 1 tệp SQLite khớp kích thước và SHA-256 (`7/7`) | Đạt |
| Toàn vẹn SQLite & khóa ngoại | `integrity_check = ok`, `foreign_key_check = 0` | Đạt |
| Đối chiếu sổ kho ↔ số dư | `stock_balances = 12` dòng, `stock_ledger = 24` dòng, **0 dòng chênh lệch** | Đạt |
| Chuỗi hash sổ kho (`stock_ledger_events`) | `valid = true`, `headSeq = 24`, `headHash = 2acf0aba...b3fd9a2`, `merkleRoot = 470762e2...3b6ee45` | Đạt |
| Đối chiếu Checkpoint độc lập ngoài SQLite | `CP-shift_end-20261229112553-438e51` (`headSeq = 24`): `fileIntact = true`, **`status = matched`**, `0` lỗi (`CP-day_end-...` ở `headSeq = 26` được nhận diện đúng là mốc mới hơn bản sao lưu) | Đạt |

> **Lưu ý khi triển khai tại doanh nghiệp:** Phải chạy lại đúng lệnh `node server/scripts/rehearse-restore.js` trên gói sao lưu tạo ra **sau khi nạp dữ liệu thật và chốt UAT**, và lưu kết quả JSON vào hồ sơ bàn giao.

---

## Phần 4. Bảng chốt 6 câu hỏi còn mở có tác động trực tiếp

Các câu hỏi dưới đây đang được lưu mở trong `docs/01-srs.md` / `docs/04-tien-do.md`. **Không tự đặt mặc định mới** — chủ dự án và doanh nghiệp chọn phương án chốt tại cột cuối.

| STT | Câu hỏi còn mở | Hiện trạng trong phần mềm | Phương án để lựa chọn | Quyết định chốt (Chủ dự án / DN) |
| :-: | --- | --- | --- | --- |
| 1 | **Giờ/ca làm việc khi dùng tác vụ ghi tay dự phòng** | Chưa khóa cứng khung giờ ca; bàn giao ca ghi theo thời điểm thực tế. | (A) Dùng 1 ca hành chính (8h–17h) · (B) Chia 2–3 ca cố định (ghi rõ khung giờ) · (C) Ghi theo giờ thực tế từng lượt bàn giao. | ___ |
| 2 | **Mức bắt buộc quét QR khi soạn hàng** | Hiện hỗ trợ quét QR (webcam/ảnh/USB) để điền nhanh & đối chiếu; vẫn cho nhập/chọn tay theo quyền. | (A) Bắt buộc quét QR ô + lô khi soạn (chặn nhập tay) · (B) Khuyến nghị quét QR, cho nhập tay có ghi lý do · (C) Tùy chọn theo từng kho. | ___ |
| 3 | **Chính sách cảnh báo lô sắp hết hạn trên sơ đồ kho** | Hỗ trợ ngưỡng chung (`expiry_warning_days`, mặc định 30 ngày) và cho phép ghi đè riêng từng mặt hàng. | (A) Áp dụng 1 ngưỡng chung toàn kho (ghi rõ số ngày) · (B) Cấu hình riêng theo từng nhóm/mặt hàng. | ___ |
| 4 | **Trường "SL theo chứng từ" (01-VT/02-VT) & 1 phiếu kho gắn nhiều hóa đơn** | `docQty` tự lấy từ `DMH`/`DBH`/`LSX` liên kết (trống với phiếu độc lập); đối chiếu hóa đơn đã so khớp số lượng giữa hóa đơn và phiếu kho. | (A) Giữ lấy từ `DMH`/`DBH`/`LSX` · (B) Lấy theo hóa đơn/biên bản giao hàng. Với 1 phiếu kho – nhiều hóa đơn: (1) Cho gắn nhiều hóa đơn và kiểm tổng SL ≤ SL phiếu kho · (2) Tách mỗi hóa đơn 1 phiếu kho riêng. | ___ |
| 5 | **Đóng đơn mua còn thiếu (sau thời hạn chờ giao bù)** | Quy trình chốt sau GĐ32 chỉ có 2 hướng: **chờ NCC giao bù** hoặc **lái xe mua trực tiếp + trình hóa đơn duyệt** (không có nút tự đóng thiếu). | (A) Giữ nguyên chỉ 2 phương án trên · (B) Cho phép đóng phần thiếu còn lại sau `X` ngày với phê duyệt Ban Giám đốc (ghi rõ điều kiện). | ___ |
| 6 | **Dung sai cấp NVL vượt định mức khi có định mức chính thức** | Đã có tham số `production_over_issue_tolerance_pct` cảnh báo mức cao và bắt buộc `overBomReason` khi xuất vượt định mức. | (A) Chỉ cảnh báo + bắt buộc lý do & duyệt cấp 2 · (B) Chặn cứng khi vượt quá `X%` định mức chuẩn (ghi rõ `X%` và người có quyền mở khóa). | ___ |

---

## Phần 5. Ma trận trách nhiệm (RACI) xử lý 6 nhóm ngoại lệ

Phần mềm đã có sẵn trạng thái và thao tác kiểm soát cho toàn bộ 6 nhóm ngoại lệ dưới đây; doanh nghiệp cần điền rõ **người có thẩm quyền ngoài hiện trường** và **thời hạn xử lý (SLA)** trước khi chạy ca thật.

| Nhóm ngoại lệ | Trạng thái / Thao tác đã có trên phần mềm | Người lập / ghi nhận (R) | Người xác minh / kiểm tra (C) | Người phê duyệt (A) | Người thay thế | Thời hạn xử lý (SLA) |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Hàng QC không đạt** | Lô chuyển `failed` (chặn xuất thường); cho phép xuất trả NCC (`supplier_return`), chuyển ô hủy hoặc xuất tiêu hủy (`disposal`). | ___ | ___ | ___ | ___ | ___ |
| **2. Hàng hỏng trong kho** | Báo cáo hư hỏng (`damage-reports`) tự khóa lô (`locked`); sau khi xác minh chuyển xử lý/hủy có chứng từ. | ___ | ___ | ___ | ___ | ___ |
| **3. Hàng chuyển kho thừa / thiếu** | Biên bản chênh lệch chuyển kho 2 bước; xử lý xuất hao hụt / trả kho đi (khi thiếu) hoặc CK bổ sung / trả ngoài sổ (khi thừa). | ___ | ___ | ___ | ___ | ___ |
| **4. Khách nhận thiếu kéo dài** | Ghi nhận thực nhận trên chuyến giao (`delivery_receipts`), lập phiếu nháp nhập trả (`sales_return`) hoặc xuất bù (`reship_issue`) chặn vượt lượng thiếu. | ___ | ___ | ___ | ___ | ___ |
| **5. Hủy giữ hàng (`STOCK_RESERVATION`)** | Chức năng tạo/giải phóng giữ hàng có hạn trong `Kho → Giữ hàng`, ghi nhật ký thao tác đầy đủ. | ___ | ___ | ___ | ___ | ___ |
| **6. Phiếu điều chỉnh sau ghi sổ / kiểm kê** | Lập phiếu điều chỉnh liên kết chứng từ gốc (`adjustedDocumentId`) hoặc từ biên bản kiểm kê qua Hội đồng → Kế toán → Giám đốc. | ___ | ___ | ___ | ___ | ___ |

**Xác nhận chốt quy trình ngoại lệ:** Đại diện doanh nghiệp: ___________________ · Chủ dự án: ___________________ · Ngày: ___/___/2026.
