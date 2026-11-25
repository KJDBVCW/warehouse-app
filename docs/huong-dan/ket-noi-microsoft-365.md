# Hướng dẫn kết nối Microsoft 365 (Excel Online) để xem, sửa sơ đồ kho

Có 2 phần: **Phần 1** do quản trị viên Microsoft 365 của công ty làm **một lần**; **Phần 2** mỗi nhân viên tự làm trên phần mềm.
Giao diện cổng quản trị của Microsoft có thể thay đổi tên mục theo thời gian – xem thêm tài liệu gốc ở cuối trang.

---

## Phần 1 – Quản trị viên Microsoft 365 (làm một lần)

**Cần có:** tài khoản quản trị Microsoft 365 / Microsoft Entra của công ty; địa chỉ chạy phần mềm (ví dụ `https://kho.congty.vn` hoặc `http://localhost:5173` khi chạy thử trên máy).

1. **Đăng ký ứng dụng**: vào Microsoft Entra admin center → **Identity → Applications → App registrations → New registration**.
   - Tên: `Phan mem quan ly kho`.
   - Loại tài khoản: **Accounts in this organizational directory only (Single tenant)** – chỉ tài khoản công ty.
   - Bấm **Register**.
2. **Ghi lại** ở trang **Overview**: **Application (client) ID** và **Directory (tenant) ID**.
3. **Địa chỉ chuyển hướng**: **Authentication → Add a platform → Web** → nhập
   `<địa chỉ phần mềm>/ms365/callback` (ví dụ `http://localhost:5173/ms365/callback`) → **Configure**.
4. **Mật khẩu ứng dụng**: **Certificates & secrets → Client secrets → New client secret** → chọn thời hạn → **Add** → **sao chép ngay cột Value** (chỉ hiện một lần). Ghi lại ngày hết hạn để gia hạn trước.
5. **Quyền**: **API permissions → Add a permission → Microsoft Graph → Delegated permissions** → chọn `User.Read`, `offline_access`, `Files.ReadWrite` (thêm `Sites.ReadWrite.All` nếu lưu tệp trên SharePoint) → **Add permissions** → **Grant admin consent for <công ty>**.
6. **Thư mục chứa tệp sơ đồ**: tạo thư mục (ví dụ `SoDoKho`) trên OneDrive/SharePoint, **chia sẻ quyền sửa cho đúng những người được sửa sơ đồ**.
7. **Gửi cho người quản trị phần mềm** để điền vào `server/.env` (không gửi qua chat/email công khai):
   ```
   MS365_TENANT_ID=<Directory (tenant) ID>
   MS365_CLIENT_ID=<Application (client) ID>
   MS365_CLIENT_SECRET=<Value của client secret>
   MS365_REDIRECT_URI=<địa chỉ phần mềm>/ms365/callback
   MS365_TOKEN_KEY=<chuỗi ngẫu nhiên dài ≥ 32 ký tự, dùng để mã hóa token>
   MS365_FOLDER_PATH=/SoDoKho
   ```
   Khởi động lại phần mềm.

## Phần 2 – Nhân viên tự kết nối (mỗi người một lần)

1. Đăng nhập phần mềm → **Hàng hóa và kho → Sơ đồ kho → nút "Excel Online"** (hoặc **Tài khoản → Kết nối Microsoft 365**).
2. Bấm **Kết nối Microsoft 365** → trang đăng nhập Microsoft mở ra → đăng nhập **bằng tài khoản công ty của chính mình** → bấm **Chấp nhận** khi được hỏi quyền.
3. Microsoft chuyển về phần mềm, hiện **"Đã kết nối: <email của bạn>"**.
4. Từ đây: **Xuất sơ đồ ra Excel Online**, **Mở trong Excel**, sửa sheet **Khu / Kệ / Ô** (sheet **Sơ đồ** chỉ để xem), rồi bấm **Lấy thay đổi từ Excel** → xem bảng so sánh trước/sau → **Xác nhận**.
5. **Ngắt kết nối**: Tài khoản → Kết nối Microsoft 365 → **Ngắt kết nối** (phần mềm xóa token của bạn).

**Lưu ý**
- Sửa được tệp Excel là do quyền chia sẻ trên Microsoft 365; **áp dụng thay đổi vào phần mềm** vẫn cần quyền "Kho, khu, ô – Sửa" và quyền trên kho đó.
- Không kết nối được (chưa cấu hình, mất mạng): dùng nút **Tải tệp Excel về máy** / **Nạp tệp Excel** – cùng định dạng.
- Thông báo "Phiên kết nối không hợp lệ hoặc đã hết hạn" → bấm Kết nối lại từ đầu (liên kết đăng nhập chỉ dùng được một lần, trong 10 phút).

## Tài liệu gốc của Microsoft
- Đăng ký ứng dụng: https://learn.microsoft.com/entra/identity-platform/quickstart-register-app
- Đăng ký ứng dụng dùng Microsoft Graph (thêm mật khẩu ứng dụng): https://learn.microsoft.com/graph/auth-register-app-v2
