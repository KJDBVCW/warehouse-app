# Hệ thống quản lý tập trung và điều hành kho

Ứng dụng web quản lý kho cho doanh nghiệp sản xuất nhựa (giả lập).
Frontend React + Vite + Ant Design, backend Node.js + Express, database SQLite (better-sqlite3).

**Trạng thái: Giai đoạn 0 – Khung dự án.** Xem mục "Phạm vi GĐ0" bên dưới.

## Yêu cầu

- Node.js 20 trở lên (đã thử với Node 22).
- Windows, macOS hoặc Linux. `better-sqlite3` tải bản dựng sẵn khi cài; nếu máy không tải được thì cần công cụ build C++ (Windows: "Desktop development with C++" của Visual Studio Build Tools).

## Cài đặt và chạy

```bash
# 1. Cài thư viện (tại thư mục gốc)
npm install

# 2. Tạo file cấu hình
#    Windows: copy server\.env.example server\.env
cp server/.env.example server/.env
#    Mở server/.env, đặt JWT_SECRET (chuỗi ngẫu nhiên dài) và ADMIN_PASSWORD.

# 3. Chạy chế độ phát triển (API + giao diện)
npm run dev
```

Mở http://localhost:5173 và đăng nhập bằng tài khoản `admin`.

- Mật khẩu admin là giá trị `ADMIN_PASSWORD` trong `server/.env` **ở lần chạy đầu tiên**.
- Nếu để trống `ADMIN_PASSWORD`, server tự sinh mật khẩu tạm và in ra console một lần. Đăng nhập rồi đổi ngay (menu tên người dùng → Đổi mật khẩu).
- Database được tạo tự động tại `server/data/warehouse.sqlite`. Migration và dữ liệu khởi tạo (9 vai trò, admin) chạy tự động khi server khởi động.

### Chạy bản build (một cổng duy nhất)

```bash
npm run build     # build giao diện vào client/dist
npm start         # server phục vụ cả API và giao diện tại http://localhost:3001
```

### Lệnh khác

| Lệnh | Tác dụng |
| --- | --- |
| `npm test` | Chạy kiểm thử server (Vitest) |
| `npm run migrate` | Chạy migration chưa chạy |
| `npm run seed` | Tạo vai trò và admin nếu chưa có |

Muốn làm lại từ đầu: dừng server, xóa các file `server/data/warehouse.sqlite*`, chạy lại.

## Cấu trúc thư mục

```
warehouse-app/
├── client/                 React + Vite
│   └── src/
│       ├── api/            gọi API (client.js: định dạng lỗi chung)
│       ├── auth/           ngữ cảnh đăng nhập
│       ├── layouts/        khung trang, menu 10 phân hệ, ô quét QR, đổi mật khẩu
│       ├── components/     thành phần dùng chung
│       ├── modules/        mã nguồn theo phân hệ (registry.jsx: danh sách phân hệ, tab Kho)
│       └── pages/          đăng nhập, 404
└── server/                 Express + SQLite
    ├── data/               file database (không đưa vào git)
    ├── tests/              kiểm thử
    └── src/
        ├── config/         đọc .env
        ├── db/             kết nối, migrations/, seed
        ├── core/           lỗi nghiệp vụ, nhật ký (sau này: ghi sổ, duyệt, đánh số)
        ├── middlewares/    xác thực, xử lý lỗi
        └── modules/        mỗi phân hệ: routes, service, repository, schema
```

## Phạm vi GĐ0

Đã có:

- Khung client/server, npm workspaces, proxy `/api` khi chạy dev.
- Kết nối SQLite (WAL, bật khóa ngoại), cơ chế migration đánh số.
- Bảng `users`, `roles`, `user_roles`, `audit_logs`; 9 vai trò theo SRS; tài khoản admin.
- Đăng nhập / đăng xuất / đổi mật khẩu: token trong cookie httpOnly, mật khẩu băm bcrypt.
- Định dạng lỗi chung `{ error: { code, message, details } }`.
- Nhật ký: đăng nhập, đăng nhập sai, đăng xuất, đổi mật khẩu.
- Giao diện: trang đăng nhập, menu 10 phân hệ, phân hệ Kho có 8 tab như giao diện mẫu, ô quét QR trên thanh đầu trang.

Chưa có (theo kế hoạch):

- Mọi trang phân hệ đang là trang chờ, ghi rõ giai đoạn sẽ xây.
- Ô quét QR mới nhận mã, chưa tra cứu (GĐ2).
- Chính sách mật khẩu: để trống theo SRS, hiện chỉ yêu cầu không rỗng và khác mật khẩu cũ.

Điều kiện hoàn thành GĐ0: đăng nhập bằng `admin` và thấy đủ menu 10 phân hệ.

## Ghi chú kỹ thuật

- Dùng `bcryptjs` (bản JavaScript thuần của bcrypt, cùng thuật toán) thay cho `bcrypt` để không cần build mã máy trên Windows.
- Server chạy dev bằng `node --watch`, không cần nodemon.
