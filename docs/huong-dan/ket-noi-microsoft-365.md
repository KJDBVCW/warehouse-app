# Hướng dẫn kết nối Microsoft 365 (Excel Online) để sửa sơ đồ kho

Áp dụng sau khi GĐ6B được sửa theo `docs/review/gd6b-lan1.md` (H2) và merge vào `main`.

Có 2 phần: **Phần 1** do quản trị viên Microsoft 365 của công ty làm **một lần**; **Phần 2** mỗi nhân viên tự làm trên phần mềm.

Tài liệu gốc của Microsoft: https://learn.microsoft.com/graph/auth-register-app-v2 (đăng ký ứng dụng, redirect URI, client secret).

---

## Phần 1 – Quản trị viên Microsoft 365 (làm một lần)

Cần tài khoản có quyền đăng ký ứng dụng trong Microsoft Entra (ví dụ Quản trị ứng dụng đám mây – Cloud Application Administrator) và quyền cấp đồng ý (admin consent) cho cả công ty.

### 1.1. Đăng ký ứng dụng
1. Vào **Microsoft Entra admin center** → **App registrations** → **New registration**.
2. Tên: `Phan mem quan ly kho`.
3. **Supported account types**: *Accounts in this organizational directory only (Single tenant)* – chỉ tài khoản của công ty.
4. **Redirect URI**: chọn loại **Web**, nhập địa chỉ trang nhận kết quả đăng nhập của phần mềm:
   - Chạy trên máy nội bộ: `http://localhost:5173/ms365/callback`
   - Khi chạy thật trên máy chủ: `https://<địa chỉ phần mềm>/ms365/callback`
5. Bấm **Register**. Ở trang **Overview**, chép lại:
   - **Application (client) ID** → dùng cho `MS365_CLIENT_ID`
   - **Directory (tenant) ID** → dùng cho `MS365_TENANT_ID`

### 1.2. Tạo mật khẩu ứng dụng (client secret)
1. Trong ứng dụng vừa tạo → **Certificates & secrets** → **Client secrets** → **New client secret**.
2. Ghi mô tả, chọn thời hạn (ví dụ 12 tháng – **ghi lịch gia hạn trước ngày hết hạn**).
3. Chép ngay cột **Value** (chỉ hiện một lần) → dùng cho `MS365_CLIENT_SECRET`. **Không gửi qua chat/email**, chỉ nhập trực tiếp vào tệp `.env` trên máy chủ.

### 1.3. Cấp quyền truy cập tệp
1. **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions** (quyền thay mặt người dùng, không chọn Application permissions).
2. Thêm: `User.Read`, `Files.ReadWrite.All`, `offline_access`.
3. Bấm **Grant admin consent for <tên công ty>** để nhân viên không phải tự xin quyền.

### 1.4. Thư mục chứa sơ đồ kho
1. Tạo thư mục trên SharePoint/OneDrive của công ty, ví dụ thư viện tài liệu **Kho** → thư mục `SoDoKho`.
2. **Chia sẻ quyền sửa** thư mục này cho những người được phép sửa sơ đồ (Thủ kho, Trưởng kho). Người chỉ cần xem thì cấp quyền xem.
3. Lấy **Drive ID** của thư viện (người phụ trách IT tra bằng Microsoft Graph Explorer: `GET /sites/{site-id}/drives`) → dùng cho `MS365_DRIVE_ID`; đường dẫn thư mục → `MS365_FOLDER_PATH` (ví dụ `/SoDoKho`).

### 1.5. Nhập thông tin vào phần mềm
Mở tệp `server/.env` trên máy chạy phần mềm, điền:
```
MS365_TENANT_ID=<Directory (tenant) ID>
MS365_CLIENT_ID=<Application (client) ID>
MS365_CLIENT_SECRET=<Value của client secret>
MS365_REDIRECT_URI=http://localhost:5173/ms365/callback
MS365_DRIVE_ID=<Drive ID>
MS365_FOLDER_PATH=/SoDoKho
MS365_TOKEN_KEY=<chuỗi ngẫu nhiên dài ít nhất 32 ký tự, giữ bí mật>
```
Khởi động lại phần mềm (`Ctrl + C` rồi `npm run dev`). `MS365_REDIRECT_URI` phải **giống hệt** Redirect URI đã khai ở bước 1.1.

> Bỏ trống các dòng trên thì phần mềm vẫn chạy bình thường; chỉ chức năng Excel Online báo chưa cấu hình, nhân viên vẫn dùng **Tải tệp Excel về máy / Nạp tệp Excel**.

---

## Phần 2 – Nhân viên (mỗi người tự làm)

Người làm cần quyền **Sửa kho, khu, ô** trên phần mềm và quyền trên kho đó; và được chia sẻ quyền sửa thư mục `SoDoKho` trên Microsoft 365.

### 2.1. Kết nối tài khoản (làm một lần)
1. Phần mềm → **Hàng hóa và kho** → **Sơ đồ kho** → chọn kho → nút **Excel Online / Tải Excel**.
2. Bấm **Kết nối Microsoft 365** → đăng nhập bằng **tài khoản Microsoft 365 công ty của chính mình** (không dùng tài khoản cá nhân, không dùng tài khoản người khác).
3. Đăng nhập xong phần mềm tự quay lại và báo **Đã kết nối** kèm email Microsoft của bạn. Muốn ngắt: bấm **Ngắt kết nối**.

### 2.2. Đưa sơ đồ kho lên Excel Online
1. Trong cùng màn hình bấm **Xuất lên Excel Online**. Phần mềm tạo tệp trong thư mục `SoDoKho` và hiện nút **Mở trong Excel**.
2. Tệp gồm:
   - Sheet **Sơ đồ**: hình vẽ tô màu – **chỉ để xem, in**, sửa ở đây sẽ không được đọc lại.
   - Sheet **Khu**, **Kệ**, **Ô**: bảng số liệu – **sửa ở đây**.

### 2.3. Sửa trên Excel
- Sửa vị trí, kích thước (cm, số nguyên), thêm kệ/ô mới… trong các sheet **Khu / Kệ / Ô**. Giữ nguyên tên cột, không xóa cột mã.
- **Không** đổi mã, không xóa, không chuyển kệ cho ô **đang có hàng hoặc đã từng phát sinh** – phần mềm sẽ từ chối khi lấy về.
- Excel Online tự lưu. Nhiều người có thể mở cùng lúc, nhưng nên thống nhất **một người sửa một lúc**.

### 2.4. Lấy thay đổi về phần mềm
1. Quay lại phần mềm → **Lấy thay đổi từ Excel**.
2. Phần mềm kiểm tra toàn bộ và hiện **bảng so sánh trước / sau**, kèm **người sửa cuối trên Excel** và thời điểm.
   - Có dòng sai (chồng lấn, nằm ngoài kho, đụng ô đang có hàng…) → **không ghi gì**, hiện danh sách lỗi theo dòng → sửa lại trên Excel rồi lấy lại.
3. Xem kỹ bảng so sánh → bấm **Xác nhận** mới áp dụng. Mọi lần lấy đều được lưu tệp và ghi nhật ký (ai, lúc nào, thay đổi gì).

### 2.5. Khi mất kết nối Microsoft 365
Dùng **Tải tệp Excel về máy** → sửa bằng Excel trên máy → **Nạp tệp Excel** → cũng có bảng so sánh và nút Xác nhận như trên.

---

## Lưu ý an toàn
- Mật khẩu ứng dụng (client secret) và `MS365_TOKEN_KEY` chỉ nằm trong `server/.env`, không đưa lên GitHub, không gửi qua chat.
- Nhân viên nghỉ việc: quản trị viên thu hồi tài khoản Microsoft 365 → kết nối của người đó tự mất hiệu lực; trên phần mềm khóa tài khoản như bình thường.
- Client secret hết hạn → chức năng Excel Online báo lỗi kết nối; quản trị viên tạo secret mới (bước 1.2), cập nhật `.env`, khởi động lại.
