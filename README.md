# Hệ thống quản lý tập trung và điều hành kho

Ứng dụng web quản lý kho cho doanh nghiệp sản xuất nhựa (giả lập).
Frontend React + Vite + Ant Design, backend Node.js + Express, database SQLite (better-sqlite3).

**Trạng thái: đã xong GĐ0 (khung dự án), GĐ1 (quản trị, phân quyền), GĐ2 (danh mục).** Xem các mục "Phạm vi" bên dưới.

## Tài liệu

- `docs/01-srs.md` – yêu cầu đã chốt
- `docs/02-thiet-ke.md` – kiến trúc, dữ liệu, use case, màn hình, API
- `docs/03-ke-hoach.md` – 8 giai đoạn và trạng thái
- `docs/04-tien-do.md` – nhật ký từng giai đoạn, quyết định cần xác nhận
- `GEMINI.md` / `AGENTS.md` – hướng dẫn cho trợ lý AI tiếp tục code

## Yêu cầu

- Node.js 22 hoặc 24 (bản LTS). Hai bản này có sẵn thư viện SQLite dựng sẵn cho Windows, không cần cài Visual Studio.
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

## Phạm vi GĐ1 – Quản trị và nền tảng chung

Menu **Quản trị hệ thống**:

- **Người dùng:** thêm, sửa, khóa, gán nhiều vai trò, đặt lại mật khẩu. Không tự khóa được mình, luôn phải còn ít nhất một Quản trị hệ thống đang hoạt động. Khóa tài khoản thì phiên đang mở bị chặn ngay.
- **Vai trò và quyền:** ma trận quyền theo mã chức năng × hành động (Xem, Thêm, Sửa, Hủy, Duyệt, Bỏ ghi sổ, In, Xuất file, Nhập Excel, Chạy nghiệp vụ). Chỉ Quản trị hệ thống có sẵn toàn quyền; các vai trò khác để trống để tự gán.
- **Cấu hình duyệt 2 cấp:** chọn vai trò duyệt từng cấp cho từng loại chứng từ. Lệnh sản xuất, Đơn mua hàng, Đơn bán hàng, Số dư đầu kỳ để trống.
- **Nhật ký thao tác:** lọc theo người, hành động, ngày; xem dữ liệu trước/sau.
- **Sao lưu và doanh nghiệp:** sao lưu ngay, phục hồi (tự sao lưu bản hiện tại trước), thông tin doanh nghiệp in trên mẫu biểu.

Menu **Tổng hợp → Kỳ và khóa sổ:** danh sách 12 kỳ tháng của năm. Khóa sổ làm ở GĐ6.

Nền tảng dùng cho các giai đoạn sau: kiểm tra kỳ đã khóa (BR08), cấp số chứng từ dạng `NK2026-00001`.

Menu và trang tự ẩn / chặn theo quyền; server kiểm tra lại quyền ở mọi API (trả 403).

Chưa có: quyền theo kho (cần danh mục kho, làm ở GĐ2).

Điều kiện hoàn thành GĐ1: tạo người dùng không có vai trò → đăng nhập thấy "Tài khoản chưa được phân quyền", vào thẳng `/admin/users` bị chặn; gán quyền Xem người dùng cho một vai trò → người đó xem được danh sách nhưng không thêm được.

## Phạm vi GĐ2 – Danh mục

Menu **Hàng hóa và kho**:

- **Kho, khu, ô:** kho (loại, thủ kho phụ trách) → khu (loại khu, nhóm hàng được gán) → ô (loại, sức chứa theo pallet hoặc kg, cho trộn mặt hàng / lô). Khóa / mở khóa ô; ô đang có tồn không khóa, không ngừng được (BR-V3, có hiệu lực từ GĐ3). Nhập ô từ Excel. Chọn nhiều ô để in nhãn QR.
- **Vật tư hàng hóa:** cây nhóm vật tư; thông tin chung (loại, nhóm, đơn vị chính, quản lý lô, kho mặc định, tồn min/max, giá kế hoạch, tính giá theo kho, quy cách, màu); đơn vị quy đổi; vị trí cố định (POG); định mức của mặt hàng; ảnh. Nhập từ Excel, in nhãn QR.
- **Đơn vị tính, Định mức** (sản xuất / lắp ráp; mỗi thành phẩm tối đa một định mức đang hiệu lực – BR13), **Khách hàng, nhà cung cấp**, **Lô hàng** (lọc theo hạn dùng, đổi trạng thái bằng tay; lô quá hạn được đánh dấu).
- Danh mục không xóa, chỉ **ngừng theo dõi** / **dùng lại** (BR11).

**Nhập Excel:** bấm "Tải file mẫu", điền sheet "Dữ liệu", chọn file. Hệ thống kiểm tra từng dòng và báo lỗi theo dòng/cột; chỉ khi không còn lỗi mới bấm Nhập được, và ghi tất cả hoặc không ghi gì. Chỉ thêm mới, mã đã có báo lỗi. Đơn vị, nhóm, kho, khu được tham chiếu phải tạo trước.

**Mã QR:** `LOC:<mã kho>/<mã ô>`, `ITM:<mã hàng>`, `LOT:<mã hàng>/<số lô>`. Quét (hoặc gõ) vào ô trên thanh đầu trang sẽ mở đúng ô / mặt hàng / lô. Nhãn in ra PDF khổ A4, 3 × 8 tem (70 × 37 mm) – khổ tem chưa chốt, sẽ chỉnh khi có yêu cầu.

**Quyền theo kho:** Quản trị hệ thống → Người dùng → Sửa → "Kho được thao tác". Áp dụng cho chứng từ từ GĐ3.

**Quy ước quyền danh mục:** danh sách tra cứu (kho, đơn vị, nhóm, vật tư, đối tác) chỉ cần đăng nhập vì mọi phiếu nghiệp vụ đều cần chọn; thêm / sửa / ngừng / nhập Excel / in nhãn kiểm tra quyền theo mã chức năng.

Điều kiện hoàn thành GĐ2: nhập Excel 500 mã hàng và in được nhãn QR ô.

## Ghi chú kỹ thuật

- Dùng `bcryptjs` (bản JavaScript thuần của bcrypt, cùng thuật toán) thay cho `bcrypt` để không cần build mã máy trên Windows.
- Server chạy dev bằng `node --watch`, không cần nodemon.
- PDF dùng font DejaVu Sans (gói `dejavu-fonts-ttf`) để hiển thị đủ dấu tiếng Việt.
- Ảnh vật tư lưu ở `server/data/uploads/items/` (không đưa vào git).
