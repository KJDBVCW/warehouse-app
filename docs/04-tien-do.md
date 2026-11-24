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
