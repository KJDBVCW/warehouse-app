# Hệ thống quản lý tập trung và điều hành kho

Ứng dụng web quản lý kho cho doanh nghiệp sản xuất nhựa (giả lập).
Frontend React + Vite + Ant Design, backend Node.js + Express, database SQLite (better-sqlite3).

**Trạng thái: đã xong GĐ0 (khung dự án), GĐ1 (quản trị, phân quyền), GĐ2 (danh mục), GĐ3 (lõi kho), GĐ4 (chuyển kho, lắp ráp, lệnh SX, kiểm kê, trang Quy trình), GĐ5 (đơn mua, đơn bán, sinh phiếu kho từ đơn, hóa đơn & đối chiếu), GĐ6 (tính giá bình quân cuối kỳ, khóa sổ, báo cáo 01-VT, 02-VT, S12-DN, NXT), GĐ6B (sơ đồ kho 4 cấp, vẽ sơ đồ bằng Excel 50cm/ô, kho xử lý/hủy/tái chế/hàng mới, điều kiện bảo quản và POG có chức năng thật Phần G), GĐ6C (khung danh sách Master–Detail dùng chung cho 11 loại chứng từ, tham chiếu 2 chiều xếp chồng, một chứng từ nhiều góc nhìn ở Mua hàng / Bán hàng và nâng cấp form) và GĐ6D (vẽ sơ đồ nhà máy & kho hoàn toàn bằng Excel, bỏ QR và thay bằng ô chọn vị trí lọc POG/sức chứa, báo cáo Tồn theo vị trí đối chiếu NXT).** Xem các mục "Phạm vi" bên dưới.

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
│       ├── layouts/        khung trang, menu 10 phân hệ, đổi mật khẩu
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

## Phạm vi GĐ3 – Lõi kho

- **Kiến trúc lõi kho:** bảng chứng từ kho chung (`inventory_documents`, `inventory_document_lines`, có cột `version` chống ghi đè 409), lịch sử duyệt (`approval_histories`), sổ kho (`stock_ledger`) và tồn hiện tại theo Kho + Ô + Mặt hàng + Lô (`stock_balances`). Mọi thao tác ghi sổ và bỏ ghi sổ đi qua service duy nhất `server/src/core/posting/` trong cùng một transaction.
- **Duyệt 2 cấp dùng chung (`server/src/core/approval/`):** Nháp → Chờ duyệt cấp 1 → Chờ duyệt cấp 2 → Đã ghi sổ (tự ghi sổ sau cấp 2); từ chối bắt buộc lý do, quay về Nháp (BR-D2); sửa phiếu đang chờ duyệt quay về Nháp và mất lượt duyệt (BR-D3); chặn tự duyệt và một người duyệt cả 2 cấp (BR-D1); bỏ ghi sổ xóa dòng sổ kho và hoàn lại tồn (quyết định T2); chặn thao tác trong kỳ khóa (BR08) và ngoài kho được phân quyền (BR17).
- **Phiếu nhập kho (MH16) và Phiếu xuất kho (MH17):** trong phân hệ **Kho → Nhập kho / Xuất kho**. Hỗ trợ quy đổi đơn vị tính (BR02), tạo lô mới hoặc chọn lô có sẵn trên dòng (BR-L1), chặn xuất bán lô hết hạn / khóa (BR-L2), chặn xuất âm tại thời điểm ghi sổ (BR03, BR-D4), cảnh báo vượt sức chứa không chặn (BR-V2), quét QR điền nhanh trên form.
- **Gợi ý điều hành kho:** Putaway 4 bước (`GET /api/suggestions/putaway`), chọn lô/ô xuất theo FEFO (`GET /api/suggestions/picking`), tồn khả dụng (`GET /api/stock/available`).
- **Số dư ban đầu (MH26):** nhập tay hoặc nhập từ Excel 2 bước (mẫu `opening-balance`), duyệt theo `approval_configs` (mặc định đang để trống, cần cấu hình vai trò duyệt trước khi duyệt ghi sổ).
- **Danh sách chờ duyệt của tôi (MH25):** nút **Chờ duyệt** trên thanh đầu trang hiển thị đúng các phiếu đang chờ người dùng hiện tại duyệt.
- **Thẻ kho (MH28):** trong **Tổng hợp → Thẻ kho**, theo dõi tồn đầu, nhập, xuất, tồn cuối theo số lượng (đơn giá/thành tiền bổ sung ở GĐ6).
- **Ô quét QR toàn cục:** hỗ trợ `DOC:<số chứng từ>` mở trực tiếp phiếu nhập / xuất / số dư đầu kỳ.
- **Ràng buộc GĐ2 tự kích hoạt:** ô có tồn hiện "Đang dùng" và không khóa/ngừng được (BR-V3); mặt hàng đã phát sinh không đổi được ĐVT chính (BR12).

Điều kiện hoàn thành GĐ3: lập phiếu nhập có lô → duyệt 2 cấp → tồn tăng; xuất qua 2 cấp → tồn giảm, thẻ kho đúng; xuất âm và xuất bán lô hết hạn bị chặn; bỏ ghi sổ hoàn tồn đúng; số dư đầu kỳ nhập Excel ghi sổ đúng.

## Phạm vi GĐ4 – Chuyển kho, lắp ráp, lệnh sản xuất, kiểm kê, trang Quy trình

- **Chuyển kho (MH18, `CK`):** chuyển 2 bước giữa hai kho (duyệt 2 cấp ghi xuất kho đi → trạng thái Đang vận chuyển → Thủ kho kho đến nhận hàng, mở được bằng `DOC:<số phiếu>`, giá nhập = giá xuất kho đi BR15, không bỏ ghi sổ được sau khi nhận), tra cứu **Hàng đang vận chuyển** dựng từ sổ kho, tự tạo **Biên bản chênh lệch** khi nhận thiếu/thừa và xử lý bằng xuất hao hụt (`transfer_loss`) hoặc chuyển kho ngược; kèm chuyển vị trí 1 bước trong cùng kho (`relocate`).
- **Lắp ráp / tháo dỡ (MH20, `LR`):** gợi ý thành phần từ định mức loại `assembly`; xuất thành phần và nhập bộ (hoặc ngược lại) trong cùng 1 transaction, giá bộ = tổng giá trị thành phần, chặn thiếu thành phần (BR03).
- **Lệnh sản xuất (MH19, `LSX`):** tính NVL theo định mức hiệu lực, duyệt 2 cấp theo `approval_configs` (cần cấu hình trước khi dùng); lập phiếu xuất NVL (cho phép xuất phế liệu nghiền lại từ kho phế liệu; xuất vượt định mức cảnh báo + bắt buộc lý do vượt), nhập TP tự sinh lô `<số LSX>-01` theo giá kế hoạch, nhập phế liệu, trả NVL thừa; đóng lệnh (chặn khi còn phiếu mở, sau khi đóng không lập thêm phiếu BR16); báo cáo **Định mức – Thực tế**; **Truy xuất nguồn gốc lô** TP → LSX → lô NVL trong màn hình Lô hàng và từ quét `LOT:`.
- **Kiểm kê kho (MH21, `KK`):** lập theo phạm vi (toàn kho / nhóm hàng / khu / ô) và thời điểm chốt → chụp tồn sổ sách → khóa ghi sổ mọi phiếu ngày HT ≤ ngày chốt chạm phạm vi (`BR-K1`) → nhập số đếm tay / QR / Excel mẫu `stocktake-counts` → bắt buộc nguyên nhân & hướng xử lý khi lệch → duyệt 2 cấp (`Hội đồng kiểm kê` → `Ban giám đốc`) tự sinh và tự ghi sổ phiếu NK `stocktake_surplus` / XK `stocktake_shortage` đúng ngày chốt.
- **Trang Quy trình (MH14):** sơ đồ 7 bước trong **Kho → Quy trình** mở trực tiếp biểu mẫu lập mới dùng chung; bước Tính giá xuất kho hiển thị "Sẽ có ở GĐ6" (không bấm được); các bước thiếu quyền `create` bị làm mờ.
- **Mở rộng chung:** áp dụng toàn bộ quy tắc GĐ3 (hai ngày, bắt buộc version, chỉ người lập sửa/gửi/hủy, ADMIN không duyệt, lý do bắt buộc khi từ chối/hủy/bỏ ghi sổ, truy vết TV1–TV8, đính kèm, chờ duyệt và quét QR `DOC:`) cho mọi loại phiếu mới.

## Phạm vi GĐ5 – Đơn mua, đơn bán, sinh phiếu kho từ đơn, hóa đơn và đối chiếu

- **Đơn mua hàng (MH11, `DMH`):** menu **Mua hàng**, duyệt 2 cấp theo `approval_configs` (người duyệt mặc định để trống – cần cấu hình trước khi dùng), đơn đã duyệt không sửa được; lập phiếu nhập kho trực tiếp từ đơn với gợi ý số lượng còn lại, chặn nhận vượt còn lại (`BR09`, tính cả phiếu nháp/chờ duyệt), tự động cập nhật trạng thái **Chưa nhận / Nhận một phần / Đã nhận đủ** khi ghi sổ hoặc bỏ ghi sổ phiếu nhập.
- **Đơn bán hàng (MH12, `DBH`):** menu **Bán hàng**, duyệt 2 cấp tương tự đơn mua; cảnh báo tồn khả dụng không đủ nhưng vẫn cho lưu và không giữ hàng (BR05); lập phiếu xuất kho theo số lượng còn lại kèm gợi ý FEFO và thanh quét QR ô/lô đối chiếu tùy chọn, tự động cập nhật trạng thái **Chưa giao / Giao một phần / Đã giao đủ**.
- **Trả hàng nhà cung cấp & Hàng bán bị trả lại:** từ GĐ5, các lý do thương mại (`NK purchase`, `XK sales`, `XK supplier_return`, `NK sales_return`) bắt buộc gắn chứng từ nguồn tương ứng (`BR-MB1`); trả hàng NCC gắn phiếu nhập mua đã ghi sổ (cùng NCC, cùng kho, đúng hàng/lô); hàng bán bị trả lại gắn phiếu xuất bán đã ghi sổ và **tự khóa đơn giá = giá xuất gốc**.
- **Hóa đơn & Đối chiếu (MH13):** menu **Hóa đơn**, nhập hóa đơn mua vào / bán ra với tiền hàng, tiền thuế, tổng tự tính; chống trùng `(chiều + đối tác + ký hiệu + số)`; không xóa cứng (chỉ Hủy bắt buộc lý do); chặn thao tác trong kỳ khóa (BR08); liên kết chỉ với phiếu kho đã ghi sổ, cùng đối tác, đúng chiều; đối chiếu số lượng từng mặt hàng (trả hàng tính âm) hiển thị **Khớp / Lệch** và tab **Chưa đối chiếu** (`/api/invoices/unmatched`).
- **Mở rộng chung:** toàn bộ quy tắc kiểm soát & truy vết GĐ3–GĐ4 (hai ngày, `version`, chỉ người lập sửa/gửi/hủy, ADMIN không duyệt, đính kèm L1–L4, Lịch sử chứng từ chỉ đọc, chờ duyệt, QR `DOC:DMH`/`DOC:DBH`) áp dụng đầy đủ cho Đơn mua, Đơn bán và Hóa đơn.

## Phạm vi GĐ6 – Tính giá bình quân cuối kỳ, khóa sổ và báo cáo kho

- **Tính giá bình quân gia quyền cuối kỳ (MH22, tab Kho → Tính giá xuất kho & bật nút trên Trang Quy trình):**
  - Chạy cho tất cả hoặc vật tư đã chọn, chọn nhanh theo tháng hoặc từ ngày – đến ngày (chạy lần lượt từng tháng, kết chuyển tồn cuối sang tồn đầu kỳ sau qua `period_item_costs`); hỗ trợ theo kho / không theo kho mặc định theo thiết lập từng mặt hàng; chặn đổi "tính giá theo kho" khi mặt hàng đã phát sinh trong năm tài chính hiện tại (`BR14`).
  - Xử lý đầy đủ chuyển kho 2 bước (cập nhật đồng bộ sổ vận chuyển `in_transit_ledger`), chuyển kho vòng giữa các kho (lặp điểm cố định đến khi hội tụ < 1 đồng, tối đa 100 vòng, lỗi `BR-C4`), lắp ráp/tháo dỡ (giá bộ = tổng thành phần), hàng bán bị trả lại (lấy giá xuất gốc, không tham gia bình quân), dòng giữ giá tay (`keep_manual_cost`), làm tròn số nguyên đồng (tồn cuối SL = 0 → GT = 0).
  - An toàn vận hành: tự sao lưu SQLite trước khi chạy, khóa ghi sổ trong lúc chạy (`BR-C3`), thực thi trong một transaction (lỗi rollback sạch), chặn kỳ khóa (`BR08`) và kiểm kê chưa hoàn tất (`BR-C1`), cảnh báo chứng từ nháp/chờ duyệt khác trong khoảng.
- **Khóa sổ / Mở khóa kỳ (MH29, Tổng hợp → Kỳ và khóa sổ):** chỉ khóa kỳ đã tính giá (`costed`, không `needs_recost`), khóa theo thứ tự tháng có phát sinh, mở khóa chỉ kỳ khóa gần nhất kèm lý do bắt buộc, ghi nhật ký đầy đủ.
- **Báo cáo & Mẫu in (MH30, phân hệ Báo cáo, xuất Excel / PDF font DejaVu tiếng Việt):**
  - **01-VT Phiếu nhập kho** và **02-VT Phiếu xuất kho** (in trực tiếp từ phiếu NK/DK/XK/CK/LR đã ghi sổ, có số tiền bằng chữ tiếng Việt).
  - **S12-DN Thẻ kho** (mở rộng thêm đơn giá, thành tiền nhập/xuất, giá trị tồn; xuất Excel/PDF).
  - **Báo cáo Nhập – Xuất – Tồn** (theo kỳ/khoảng ngày, kho, nhóm, mặt hàng; khớp 100% tồn hiện tại và sổ kho; xuất Excel/PDF).
  - Hiển thị cảnh báo **"Giá tạm – kỳ chưa tính giá"** khi kỳ chưa tính giá hoặc cần tính lại.

## Phạm vi GĐ6B – Sơ đồ kho (POG layout), QR vận hành, vẽ Excel 50cm/ô, loại kho, điều kiện bảo quản và POG có chức năng thật

- **Sơ đồ kho 4 cấp & Mặt bằng nhà máy kéo thả (`Hàng hóa và kho → Sơ đồ kho`):**
  - Cấp 1 (mặt bằng khuôn viên nhà máy vẽ đúng tỷ lệ: ranh giới, cổng, đường nội bộ, xưởng/bãi xe/khu tạm, hướng Bắc, thước tỷ lệ, khối kho theo loại kho kèm % và cảnh báo, khay "Chưa xếp vị trí", chế độ kéo thả/đổi kích thước/xoay 0°–90°/Lưu có xác nhận), Cấp 2 (mặt bằng kho tỷ lệ mét thật: kệ tô màu theo mức đầy + biểu tượng cảnh báo riêng), Cấp 3 (mặt đứng kệ Planogram vẽ đúng dạng kiện & số kiện thực tế), Cấp 4 (chi tiết ô & chỉnh POG trực tiếp trên ô).
  - **Vẽ sơ đồ bằng Excel 50cm/ô & Tải lên (Phần C):** tải tệp mẫu 5 sheet (`Hướng dẫn` kèm link MISA AMIS, `Mặt bằng` 1 ô = 50 cm với ô gộp `KHU:`/`KE:`/`SAN:`/`LOIDI`/`CUA:`, `Kệ`, `Ô sàn`, `POG`), tải lên đối chiếu lỗi theo `Sheet!Cell`, lưu mọi tệp đã tải (kể cả bị từ chối) cho phép tải lại, xem trước so sánh rồi bấm Xác nhận áp dụng nguyên tử. **Tự sinh sơ đồ (A4)** chỉ tính toán, xem trước và xuất tệp Excel đúng mẫu (không ghi thẳng CSDL).
  - **Danh sách in kiểm kê theo đường đi (A5):** mặc định đếm mù, PDF có QR từng ô + Excel nạp ngược, chỉ quyền duyệt kiểm kê mới được bật cột SL sổ sách.
- **QR vận hành 7 kịch bản (B1–B7) & camera trình duyệt/tablet (`html5-qrcode`):**
  - Hỗ trợ `LOC:`, `RCK:` (mã kệ mới), `ITM:`, `LOT:`, `DOC:` (in kèm QR `DOC:` lên mẫu PDF 01-VT và 02-VT); hỗ trợ đầy đủ 7 kịch bản B1–B7 (`Hàng hóa và kho → Hướng dẫn QR`) và ghi vết `qr_scan_logs`.
- **Phân loại kho mới & Điều kiện bảo quản (Phần D, E):**
  - Đủ 7 loại kho: NVL (`raw`), Thành phẩm (`finished`), Hàng hóa (`goods`), **Kho xử lý** (`processing` – chỉ ra theo 4 hướng, `BR-WH1`), **Kho tái chế** (`recycling`), **Kho hủy** (`disposal` – chỉ vào bằng chuyển kho `BR-WH2_DISPOSAL_IN_TRANSFER_ONLY`, chỉ xuất hủy `BR-WH2_DISPOSAL_OUT_ONLY`), **Kho hàng mới** (`new_items` – chỉ ra bằng chuyển kho sang kho có POG `BR-WH3_NEW_ITEMS_TRANSFER_ONLY`); chặn tạo mới khu cách ly (`BR-WH3`); chỉ đổi loại kho khi trống tồn & hết chứng từ mở (`BR-WH4`).
  - Điều kiện bảo quản & nhiệt độ/độ ẩm thiết kế: chặn cứng nhập/chuyển/POG sai điều kiện (`BR-ST1_STORAGE_CONDITION`), lọc ô sai điều kiện trên sơ đồ kho và Putaway.
- **POG có chức năng thật (Phần G – `Hàng hóa và kho → Bổ sung & Tuân thủ POG`):**
  - Quy cách đóng gói chính trên mặt hàng (`BR-PG0`), công thức gợi ý sức chứa theo kiện thử 2 hướng xoay ngang & giới hạn số lớp (sửa tay không vượt gợi ý), chặn vượt sức chứa kiện (`BR-PG1`) & ngoài POG (`BR-PG2`) tại lưu/gửi duyệt/ghi sổ/nhận CK/chuyển vị trí, tự động tạo & tự động đóng **Việc bổ sung hàng** (gợi ý ô nguồn FEFO), **Báo cáo tuân thủ POG & Hàng chờ xếp POG** (xuất Excel/PDF), soạn hàng & kiểm kê theo kiện (kèm cảnh báo nhập nhầm khi vượt sức chứa ô).

## Kế hoạch GĐ8 – Sơ đồ kho, POG và kiểm kê hai vòng

Thí điểm sơ đồ nền trên web gắn mã vị trí hiện có, chuẩn hóa POG và kiểm kê hai vòng có chữ ký. Kết quả đếm được lưu theo vòng. Chênh lệch được xác minh, lập biên bản và xử lý sau phê duyệt. Xem [phạm vi và tiêu chí nghiệm thu GĐ8](docs/yeu-cau/gd8-so-do-pog-kiem-ke.md).

Trên bản thử GĐ8, vào **Hàng hóa và kho → Sơ đồ kho**, chọn kho rồi mở **Sơ đồ nền**. Chọn ảnh PNG hoặc JPEG, gắn vị trí, xem trước và xác nhận. Dùng **In sơ đồ** để mở bản in có số phiên bản.

Vào **Hàng hóa và kho → Bổ sung và tuân thủ POG → Việc cần xử lý** để xem hàng sai ô, ô cần bổ sung và hàng chờ xếp. Lọc theo kho, loại việc hoặc tìm theo mã hàng và vị trí. Mở một việc để xem ô thực tế, POG đích, sức chứa và số lượng theo nguồn. Với việc bổ sung có nguồn, tài khoản được quyền Lập phiếu chuyển kho có thể mở nháp chuyển vị trí điền sẵn. Phiếu chỉ được tạo khi người dùng lưu.

Để thử GĐ8C, vào **Kho → Kiểm kê → Thêm**, chọn **Áp dụng kiểm kê hai vòng** rồi chụp tồn. Mỗi vòng có một người nhập thay mặt nhóm và một lượt hội đồng xác minh. In phiếu đếm mù, đính kèm bản đã ký, rồi mở bảng đối chiếu sau hai vòng để giao tìm hàng. Quyền **Tính giá xuất kho → Xem** cấp cho người được xem giá trên bảng đối chiếu.

Trong GĐ8D, hội đồng lập **Biên bản xử lý chênh lệch** khi các dòng đã có số cuối. Ghép ô thiếu và ô thừa cùng mã hàng, cùng lô nếu hàng đang nằm sai vị trí. Kế toán kho kiểm tra, giám đốc duyệt, sau đó hệ thống sinh chứng từ chuyển vị trí, nhập thừa và xuất thiếu theo biên bản. Cấp quyền **Kiểm kê → Xem, Duyệt**, **Tính giá xuất kho → Xem** và quyền kho cho hai tài khoản kế toán, giám đốc. In biên bản PDF để lưu hồ sơ và ký giấy khi cần.

Kịch bản mẫu `KK2026-00012` tại khu A kho `HH-TD` đã chạy từ sơ đồ, POG đến ghi sổ cả chuyển vị trí, nhập thừa và xuất thiếu. Xem số liệu từng ô và cách mở hồ sơ đã ghi sổ trong [nhật ký tiến độ](docs/04-tien-do.md).

Phiếu đếm mù của GĐ8 ghi khu, kệ, tầng và mã ô đối với hàng trên kệ. Đối chiếu mã này với nhãn chữ in từ Sơ đồ kho. Tài khoản in nhãn cần quyền in và quyền trên kho có vị trí được chọn.

## GĐ9 – Kiểm tra chất lượng đầu vào

Trong **Vật tư hàng hóa**, bật **Quản lý theo lô** và **Kiểm tra chất lượng khi nhập mua** cho mặt hàng áp dụng. Nhập mua bằng mã lô mới. Sau khi ghi sổ, mở **Hàng hóa và kho → Kiểm tra chất lượng** để ghi kết luận. Tài khoản QC cần quyền **Xem**, **Duyệt** và quyền trên kho nhập. Xem [tiến độ GĐ9](docs/04-tien-do.md).

Trong **Kho → Giao việc kho**, thủ kho giao việc theo ca có thể gắn số phiếu kho. Từ **Việc bổ sung hàng** của POG, nút **Giao việc** mở phân công với nguồn đã chọn. Cấp quyền **Giao việc kho → Xem, Thêm, Hủy** cho người phân công và **Xem, Sửa** cho người nhận trên kho được giao.

Trong **Kho → Kiểm kê luân phiên**, chọn kho, khu, ngày đầu và chu kỳ. Mở phiếu nháp hai vòng khi đến hạn, rồi chụp tồn và phân công như phiếu kiểm kê thường. Người tạo lịch cần quyền xem danh mục kho. Người mở phiếu cần quyền chạy lịch và quyền xem, thêm Kiểm kê.

**Kho → Phạm vi thu hồi lô** tra theo mã hàng và số lô để xem lô thành phẩm cần xác minh, tồn theo ô và phiếu giao, trả. **Kho → Giữ hàng** dành lượng tồn tại một ô/lô cho đơn bán hoặc LSX đã duyệt. **Kho → Đề nghị mua NVL** đối chiếu nhu cầu LSX với tồn dùng được và lượng mua chờ về đúng kho. Người có quyền mua có thể báo giá dự kiến và lập đơn nháp từ lượng thiếu.

## GĐ10 – Sao lưu đầy đủ và phục hồi thử

Trong **Quản trị hệ thống → Sao lưu và doanh nghiệp**, chọn **Tạo gói**, sau đó **Phục hồi thử**. Giữ nguyên cả thư mục gói khi sao chép, gồm `warehouse.sqlite`, `manifest.json` và `uploads` nếu có. Khi chạy một bản phục hồi thử trên máy khác, đặt `DB_PATH` tới file `warehouse.sqlite` và `UPLOAD_DIR` tới thư mục `uploads` cùng cấp, rồi khởi động bản ứng dụng tương ứng tại địa chỉ thử. Dùng tài khoản quản trị phù hợp với bản dữ liệu được phục hồi. Xem [kết quả phục hồi mẫu](docs/04-tien-do.md).

Phục hồi từ mục **Bản sao SQLite** kiểm tra dữ liệu và tạo bản trước khi phục hồi. Dùng **Sao lưu đầy đủ và phục hồi thử** để kiểm tra cùng tệp đính kèm. Xem [kết quả rà soát ổn định](docs/04-tien-do.md).

Ca thí điểm tại khu nguyên vật liệu dùng [kịch bản triển khai và phiếu ghi số liệu](docs/yeu-cau/thi-diem-kho-nvl.md).

## GĐ11 – Gợi ý nhập và trường chứng từ tùy chỉnh

Trong bảng vật tư của phiếu kho, đơn mua, đơn bán và hóa đơn, bấm **Thêm cột** cạnh **Thêm dòng** để đặt tên cột và nhập giá trị riêng cho từng dòng. Dùng các nút ở đầu cột để đổi tên hoặc xóa cột. Thay đổi được lưu khi lưu phiếu và hiện lại trong bảng chi tiết của phiếu.

Ô nhập hiển thị gợi ý theo nội dung, đơn vị hoặc định dạng ngày. Tại danh sách chứng từ, quản trị viên mở **Cài đặt cột hiển thị → Thêm trường chứng từ**, rồi nhập tên, chọn kiểu **Văn bản**, **Số** hoặc **Ngày** và ghi cách điền. Trường xuất hiện tại **Thông tin bổ sung** của phiếu, thành cột của danh sách và có thể xuất cùng danh sách Excel.

Trường bổ sung lưu ở cấp chứng từ. Ví dụ, phiếu nhập có thể có **Biển số xe** trong khi phiếu kiểm kê có **Ngày đối chiếu**. Người dùng lưu cùng phiếu theo quyền sửa và trạng thái hiện hành. Trường ngừng sử dụng giữ giá trị đã lưu trên hồ sơ cũ.

## Phạm vi GĐ7 – Dashboard, Biểu đồ kho và Tra cứu chứng từ

- **Dashboard** hiển thị biểu đồ giá trị nhập – xuất – tồn 12 tháng và ngày chốt của tháng cuối biểu đồ. Tab **Kho → Biểu đồ** hiển thị cùng biểu đồ, 5 chỉ số vận hành và bộ chọn kho theo quyền.
- **Tổng hợp → Tra cứu chứng từ** tìm theo số chứng từ, mã hàng hoặc diễn giải, lọc theo loại, kho, trạng thái và ngày hạch toán. Bấm số để mở chứng từ tương ứng. Quyền **Tra cứu chứng từ → Xuất** cho phép tải Excel theo bộ lọc.
- Bộ dữ liệu mẫu có 500 mã hàng, 4 kho, 10 người dùng và 12 tháng đã tính giá, khóa sổ. Kỳ hiện tại mở để tiếp tục thử nghiệp vụ. Lệnh tạo mẫu dùng SQLite trong thư mục tạm riêng của dự án rồi xuất ra `server/data/demo.sqlite`. Nếu tệp này đã tồn tại, lệnh dừng.

```powershell
# Tùy chọn gán mật khẩu riêng cho dữ liệu mẫu trước khi sinh bằng $env:DEMO_PASSWORD.
npm run seed:demo
$env:DB_PATH = 'data/demo.sqlite'
npm start
```

Mở `http://localhost:3001` sau khi đã chạy `npm run build`. Nếu bỏ qua `DEMO_PASSWORD`, lệnh sinh dữ liệu in mật khẩu ngẫu nhiên. Dùng `admin` để xem tất cả màn hình, `demo-accountant` để xem Dashboard và xuất tra cứu, hoặc `demo-staffgoods` để thử quyền giới hạn tại kho hàng hóa. Các mật khẩu trên chỉ dùng cho dữ liệu mẫu.

## Phạm vi GĐ6C – Chuẩn hóa khung danh sách Master–Detail, tham chiếu 2 chiều và nhiều góc nhìn

- **Khung danh sách chứng từ Master–Detail dùng chung (`DocumentListShell.jsx`):** áp dụng thống nhất cho toàn bộ 11 loại chứng từ (`NK`, `XK`, `CK`, `LR`, `DK`, `LSX`, `KK`, `DMH`, `DBH`, `HD`, `BBCL`):
  - Thanh công cụ chuẩn: nút `⤶` ẩn/hiện chi tiết, `Thực hiện hàng loạt ⌄` (chỉ In hàng loạt 01-VT/02-VT và Xuất Excel các dòng đã chọn – không duyệt/ghi sổ hàng loạt), `Lọc ⌄` (mặc định *"Đầu năm tới hiện tại"*, lọc Trạng thái, Kho, Đối tác, Người lập), tìm kiếm cả mã/tên mặt hàng trong dòng chi tiết, Làm mới, Xuất Excel danh sách, `⚙` cài đặt cột dùng chung toàn công ty (chỉ ADMIN sửa, ghi nhật ký), nút tách đôi `Thêm | ⌄` chọn nhanh lý do/loại phiếu.
  - Bảng trên (Master) có checkbox, sắp xếp từ server, dòng **Tổng** toàn bộ bản ghi đã lọc, cột **Tham chiếu**, cột **Chức năng** nút tách đôi `Xem | ⌄` (Kiểu 2) lọc theo trạng thái & quyền; thanh kéo chia đôi kèm nút tròn mũi tên nét mảnh (Kiểu A) thu/mở bảng **Chi tiết** bên dưới; phân trang `20 / 50 / 100 bản ghi trên 1 trang`.
- **Tham chiếu chứng từ 2 chiều (`GET /api/documents/:type/:id/references`):** tự động hiển thị liên kết 2 chiều giữa mọi cặp chứng từ (`DMH ↔ NK ↔ HD ↔ XK trả NCC`, `DBH ↔ XK ↔ HD ↔ NK hàng bán trả lại`, `LSX ↔ phiếu kho SX`, `CK ↔ BBCL ↔ phiếu xử lý`, `KK ↔ NK thừa/XK thiếu`, `phiếu điều chỉnh TV5 ↔ phiếu gốc`), lọc theo quyền & quyền kho (`canOpen: false` hiện mờ kèm tooltip), bấm mở modal chứng từ đích xếp chồng lên trên (`ReferenceModalHost`).
- **Một chứng từ, nhiều góc nhìn (Mua hàng & Bán hàng):** Mua hàng có đủ 3 tab (*Đơn mua hàng*, *Nhập mua*, *Trả lại hàng mua*); Bán hàng có đủ 3 tab (*Đơn bán hàng*, *Xuất bán*, *Hàng bán trả lại*). Dùng chung đúng 1 bản ghi NK/XK không nhân đôi dữ liệu, áp dụng phân quyền kép (cần đồng thời quyền phân hệ và quyền kho ở cả UI và API).
- **Nâng cấp form chứng từ:** bổ sung dòng **Tham chiếu** trên đủ 6 modal chứng từ; bổ sung chế độ xem góc nhìn mua hàng trên `InventoryDocModal`, đếm `"Tổng số: N bản ghi"`, phân trang bảng dòng hàng và nút **Thêm dòng** / **Xóa hết dòng**.

## Phạm vi GĐ6D – Vẽ sơ đồ kho chỉ bằng Excel, bỏ QR và báo cáo Tồn theo vị trí

- **Sơ đồ kho chỉ bằng Excel, phần mềm chỉ để xem:**
  - Gỡ bỏ kéo thả mặt bằng trong phần mềm (`PUT /api/layout/factory`); bổ sung tệp Excel mẫu mặt bằng khuôn viên nhà máy **1 m/ô** (`KHO:<mã>`, `CONG:<tên>`, `DUONG <m>`, `XUONG:`, `BAI:`, `KHAC:`), kiểm tra lỗi theo `Sheet!Cell`, lưu mọi tệp gốc đã tải (kể cả khi bị từ chối), xem trước rồi xác nhận áp dụng nguyên tử có nhật ký trước/sau.
  - Khóa tọa độ & kích thước khu/kệ/ô trên form danh mục (`BR-LY5_GEOMETRY_EXCEL_ONLY`), vẫn sửa được tên, điều kiện bảo quản và các trường khác.
  - Sửa 2 điểm nhỏ của GĐ6B: cổng mặt bằng nhà máy vẽ đúng theo `wall`/`offsetCm` (không vẽ cổng cứng ở giữa cạnh trên); Planogram cuộn ngang có dấu hiệu *"Còn ngăn bên phải →"* và nút *"Thu gọn vừa khung"*.
- **Bỏ QR hoàn toàn & ô chọn vị trí lọc theo POG/sức chứa:**
  - Gỡ toàn bộ giao diện, route, biểu mẫu in QR và thư viện `html5-qrcode`, `qrcode`; giữ nguyên bảng `qr_scan_logs` trong CSDL để bảo toàn dữ liệu lịch sử.
  - Giữ lại tính năng in nhãn vị trí chữ to không QR (`POST /api/labels/locations`, quyền `CAT_WAREHOUSE:print`).
  - Mọi màn hình lập/nhận phiếu và kiểm kê dùng ô chọn vị trí lọc POG (`GET /api/bins/for-item`, `PogBinSelect.jsx`), hiển thị ô còn chỗ trước kèm số kiện trống, làm mờ ô đầy; server vẫn chặn cứng `BR-PG2`/`BR-PG1`.
- **Báo cáo "Tồn theo vị trí" (`Báo cáo → Tồn theo vị trí`):**
  - Một báo cáo duy nhất kèm lối tắt **"Danh sách hàng"** từ cả 5 cấp trên Sơ đồ kho (ẩn khi thiếu quyền `REPORT:view`).
  - Dựng từ sổ kho `stock_ledger` theo ngày chốt (hỗ trợ ngày quá khứ), tách nhóm **"Chưa xếp vào ô lưu trữ"** và bảng **Hàng đi đường**, cộng tổng **tách riêng từng ĐVT**, bấm dòng xem phiếu nguồn mở trực tiếp qua `ReferenceModalHost`.
  - **Đối chiếu tự động từng kho với Báo cáo Nhập – Xuất – Tồn** cùng ngày chốt; nếu lệch báo đỏ và chặn xuất Excel/PDF (`BR-RPT1_RECONCILIATION_MISMATCH`). Xuất Excel (số thật) và PDF khổ A4 ngang font DejaVu có chân trang người in, thời điểm, số trang, ghi nhật ký `REPORT_LOCATION_EXPORT`.

## Phạm vi GĐ10 – Quét mã QR qua Webcam laptop và tệp ảnh QR (không cần điện thoại)

- **Hộp thoại quét QR 2 chế độ (`QrScannerModal.jsx`):** hoạt động trọn vẹn trên máy tính/laptop gồm **Quét bằng Webcam** (chọn camera, tự tắt & giải phóng camera sạch sau khi quét hoặc đóng) và **Quét từ tệp ảnh QR** (`.png`, `.jpg`, `.jpeg`, `.webp` giải mã thật bằng `html5-qrcode`), kèm ô nhận mã tương thích **máy quét QR cầm tay USB** và nhập tay.
- **Tạo & tải ảnh QR mẫu (`Hàng hóa và kho → Quét & Tạo mã QR`):** hỗ trợ xem trước, tải ảnh PNG (`POST /api/qr/generate-png`) và in tờ PDF khổ lớn **6 × 6 cm** (`POST /api/qr/generate-sheet`) cho Ô (`LOC:`), Kệ (`RCK:`), Mặt hàng (`ITM:`), Lô (`LOT:`) và Chứng từ (`DOC:`).
- **Giải mã chặt quyền & truy vết (`GET /api/qr/resolve/:code`, `GET /api/qr/logs`):** kiểm tra quyền chức năng & quyền kho (`BR17`, trả `403` ngoài quyền), tái sử dụng bảng `qr_scan_logs` (migration `016_`) bổ sung nguồn quét (`webcam` / `image` / `usb` / `manual`), tích hợp nút **Quét QR** trên thanh đầu trang, **Quét QR điền dòng** trên phiếu kho, **Quét QR chọn ô nhận** trên nhận chuyển kho, **Quét QR đếm nhanh** trong kiểm kê và mã QR `DOC:` trên mẫu PDF 01-VT/02-VT mà không nới lỏng bất kỳ ràng buộc POG/bảo quản/hạn dùng nào.
- **Chuẩn hóa Sơ đồ kho, POG & Vận hành kho toàn diện (migration `017_`):** Sơ đồ kho chế độ mặc định **Luồng 3 làn & 4 chế độ Tác vụ WMS** (Tổng quan / Putaway / FEFO / Soát rủi ro); Trung tâm **Quy hoạch vị trí (POG)** 4 bước có Ma trận Hàng ↔ Ô; **Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển** (`Báo cáo → Tuổi tồn & Chậm luân chuyển`); **Kiểm soát kho & Bàn giao ca** (`Kho → Kiểm soát & Bàn giao`: nhiệt độ/độ ẩm tự cảnh báo vượt chuẩn, checklist PCCC/5S, hàng hư hỏng tự cách ly lô, bàn giao ca chụp tồn việc cuối ca); **Điều phối & Giao nhận hàng** (`Kho → Giao nhận hàng`: chuyến giao gom phiếu XK đã ghi sổ, theo dõi tiến độ/phát sinh và xuất báo cáo giao nhận Excel).

## GĐ12 – Soạn hàng và điều kiện bàn giao

- **Soạn hàng.** Lưu phiếu xuất kho nháp gắn đơn bán hoặc lệnh sản xuất đã duyệt. Thủ kho giao phiếu kiểm soạn cho nhân viên. Nhân viên đối chiếu ô, mã hàng, lô và số lượng từng dòng bằng QR hoặc nhập mã. Người kiểm khác xác nhận và ghi người nhận trước khi gửi duyệt phiếu. Lịch sử trên phiếu giữ cả lượt sai, mã đã nhập, người thao tác và thời điểm.
- **Điều kiện bàn giao.** Trên đơn bán đã lưu, mở **Lịch thanh toán & điều kiện giao**. Nhập số đợt, tiền tệ, tổng hợp đồng và đánh dấu đợt phải thu trước khi giao. Kế toán kho xác nhận số đã thu theo chứng từ, có thể nhiều lượt trên một đợt. Màn **Giao nhận hàng** chặn xuất phát và xác nhận đã giao nếu thiếu đợt bắt buộc. Giám đốc có thể duyệt ngoại lệ trên đơn đã duyệt và ghi lý do.
- **Ví dụ.** Hợp đồng 10.000 USD thu thành 3 đợt 3.000, 4.000 và 3.000 USD. Hai đợt đầu phải thu trước khi giao. Nếu đã thu 3.000 và 2.500 USD theo từng đợt, phiếu giao còn thiếu 1.500 USD ở đợt 2. Đợt 3 không chặn giao nếu được đặt sau bàn giao.
- **Phạm vi áp dụng.** Kiểm soạn được kích hoạt theo đơn hoặc lệnh khi giao phiếu kiểm soạn đầu tiên. Việc kiểm điều kiện giao áp dụng cho đơn có lịch thanh toán. Lịch dùng giá trị và tiền tệ theo hợp đồng, phục vụ điều phối kho. Nghiệp vụ hóa đơn, công nợ và hạch toán thuộc hệ thống kế toán.

## GĐ13 – Mẫu phiếu nhập và điều hành ca

- Trên phiếu nhập, mở **Cài đặt mẫu phiếu nhập** bằng biểu tượng bánh răng. Có mẫu chuẩn, sửa và thêm mẫu riêng, quản lý mẫu, phím tắt **Alt+Shift+D** vào chi tiết. Mẫu riêng lưu cột bổ sung và dùng lại cho phiếu nháp.
- Trên **Kho → Giao nhận hàng**, ghi xe đã rời kho rồi chốt người nhận, mã biên bản và lượng thực nhận từng dòng. Trên đơn bán, đối chiếu trạng thái ghi sổ xuất và thực nhận.
- **Kho → Điều hành ca** liệt kê việc còn mở theo kho và ca, cho mở chứng từ nguồn. Người có quyền giao việc có thể bổ sung người phụ trách và hạn. Xem [kịch bản và kết quả diễn tập](docs/yeu-cau/thi-diem-kho-nvl.md).

## GĐ14 – Gọn màn hình điều hành và tra cứu

- Tìm kiếm thông minh ở thanh đầu trang. Tra cứu chứng từ trong Tổng hợp có bộ lọc nhiều loại chứng từ và đối tác, kèm xuất Excel.
- Biểu đồ theo dõi tồn và vận hành ở Dashboard. Điều hành ca theo dõi thêm báo cáo hàng hư hỏng và cách ly đang mở.
- Đối chiếu hóa đơn đi từ Mua hoặc Bán theo chiều giao dịch. Luồng kho là góc nhìn mặc định của sơ đồ kho.

## GĐ15 – Tùy chỉnh mẫu phiếu nhập

- Mở bánh răng trên phiếu nhập để chỉnh bảng Hàng tiền và Thông tin bổ sung, thêm mẫu, áp dụng lại mẫu hoặc trở về mẫu chuẩn.
- Mẫu riêng dùng theo tài khoản. Quản trị có thể chia sẻ mẫu cho người có quyền xem phiếu nhập. In phiếu 01-VT dùng mẫu nghiệp vụ riêng.

## GĐ16 – Xuất và in biểu mẫu nghiệp vụ

- Mở phiếu đã ghi sổ hoặc tab mẫu chứng từ ở phân hệ Báo cáo để in PDF và tải Excel 01-VT/02-VT.
- Các tệp báo cáo và danh sách có cấu hình khổ giấy, vùng in và tiêu đề lặp. Các mẫu PDF nhiều trang ngắt bảng theo chiều cao dòng.

## GĐ17 – Chọn loại nhập trên phiếu

- Chọn loại nhập ở cạnh tên phiếu. Các trường chứng từ nguồn cập nhật theo nghiệp vụ mua hàng, sản xuất hoặc hàng bán trả lại.
- Thêm cột của phiếu nhập tại bánh răng, chọn Sửa mẫu hiện tại hoặc Thêm mẫu mới, rồi mở Hàng tiền.

## GĐ18 – Giao diện thiết lập

- Từ menu tài khoản, mở Thiết lập tài khoản, Thiết lập bảo mật, Đổi mật khẩu hoặc Ngôn ngữ bằng ngăn trượt bên phải. Khung này cũng dùng cho cài đặt mẫu phiếu nhập.

## GĐ19 – Tên đăng nhập theo họ tên

- Tại Quản trị → Người dùng, có thể lấy họ tên đầy đủ để đặt tên đăng nhập.
- Đăng nhập và phân công dùng cùng quy tắc chuẩn hóa chữ hoa, chữ thường và khoảng trắng.

## GĐ20 – Kiểm thử nghiệp vụ loại kho

- [Ma trận kiểm thử kho, QC, xử lý và xuất hủy](docs/review/gd20-kiem-thu-kho.md).

## GĐ21 – Mặt bằng kho nhìn từ trên xuống

- Chọn kho trên sơ đồ tổng quan để xem khu màu, vị trí, cửa và lối đi. Mỗi kho có thể khai báo bản vẽ qua Mặt bằng & thiết lập.
- Dữ liệu thiếu tọa độ hiển thị theo danh mục khu, kệ, ô. Nút Xem mặt bằng minh họa mở bản mẫu riêng.

## GĐ22 – Sơ đồ tổng quan khuôn viên nhà máy

- Hàng hóa và kho → Sơ đồ kho mở sẵn mặt bằng minh họa. Chuyển sang Đang áp dụng để xem và mở kho thực tế.
- Người có quyền cập nhật kho dùng Chỉnh sửa sơ đồ hiện tại để tải bản Excel đã điền sơ đồ, tải lại sau khi sửa, xem trước và xác nhận áp dụng.
- Trong Đang áp dụng, dùng Định vị cạnh kho chưa có tọa độ. Gộp một vùng trống trên sheet Khuôn viên theo kích thước và vị trí thực (1 ô = 1 m) rồi điền mã `KHO:<mã kho>` hiển thị trong hướng dẫn. Có thể khai báo văn phòng bằng `VP:<tên>`, khu nhận bằng `NHAN:<tên>` và khu xuất bằng `XUAT:<tên>`. Đọc phần xem trước để phát hiện kho bị bỏ khỏi bản đồ trước khi xác nhận.
- Quy ước tên hiển thị là Kho <chức năng> NN, Khu <chức năng> NN và Ô <mã ô>. Mã danh mục dùng cho chứng từ và QR tiếp tục được sử dụng.

## GĐ23 – Tên đăng nhập theo họ tên không dấu

- Khi thêm người dùng hoặc chọn Dùng họ tên không dấu, ứng dụng gợi ý tên đăng nhập như Nguyen Van An từ họ tên Nguyễn Văn An. Tên đăng nhập trùng sau chuẩn hóa phải được chọn lại.
- Họ tên trong hồ sơ giữ dấu. Có thể dùng tên đăng nhập đã lưu hoặc nhập có dấu khi đăng nhập.

## GĐ24 – Chỉnh sửa thông tin vai trò

- Vào Quản trị hệ thống → Vai trò và quyền, chọn vai trò rồi bấm Sửa vai trò ngay trong khung Vai trò bên trái. Mã vai trò dùng để liên kết người dùng, ma trận quyền và cấu hình duyệt.
- Lưu quyền áp dụng riêng các thay đổi ở ma trận. Vai trò quản trị vẫn được cấp toàn quyền khi đổi tên hiển thị.

## GĐ25 – Cấu hình cấp duyệt theo loại chứng từ

- Tại Quản trị hệ thống → Cấu hình duyệt, chọn Chỉ cấp 1, Chỉ cấp 2 hoặc Cấp 1 và cấp 2 cho từng loại chứng từ. Chọn vai trò cho cấp áp dụng và lưu.
- Mỗi lần gửi duyệt lưu lựa chọn số cấp. Cấp cuối hoàn tất phê duyệt và ghi sổ nếu chứng từ có phát sinh kho. Hai cấp yêu cầu hai người duyệt riêng.
- Biên bản xử lý chênh lệch kiểm kê hai vòng tiếp tục dùng luồng phê duyệt riêng.

## GĐ26 – Hồ sơ kiểm thử kho trên Local 5173

- Xem mã chứng từ, số liệu và liên kết trực tiếp trong [hồ sơ KT26-1201](docs/review/gd26-kiem-thu-du-lieu-kho.md).
- Thẻ kho S12-DN nằm trong Báo cáo. Mở Kho → Kiểm kê → Kiểm kê luân phiên để xem lịch theo khu.

## GĐ28 – Tab Quy trình kho

- Khi mở phân hệ Kho, tab Quy trình đứng đầu và được mở mặc định. Điều hành ca nằm ngay sau.

## GĐ29 – Tra số chứng từ ở đầu phiếu kho

- Đầu phiếu nhập, xuất, chuyển, lắp ráp/tháo dỡ và số dư đầu kỳ dùng chung vị trí cho loại nghiệp vụ và số chứng từ.
- Với nghiệp vụ có chứng từ nguồn, gõ số để tra đơn mua, đơn bán, lệnh sản xuất hoặc phiếu gốc. Nghiệp vụ ngoài hệ thống có thể ghi số tham chiếu riêng.

## GĐ30 – Đồng nhất mẫu chứng từ

- Mở Hóa đơn từ menu chính. Mục Chưa đối chiếu vẫn tra hóa đơn và các phiếu kho liên quan.
- Nút bánh răng ở đầu phiếu dùng chung cách chọn mẫu chuẩn, sửa mẫu, thêm mẫu và quản lý mẫu. Mỗi loại chứng từ có danh sách mẫu riêng.
- Nhập kho mở từ Kho, Mua hàng và Bán hàng dùng cùng đầu phiếu và bảng dòng hàng. Hóa đơn đặt loại và số hóa đơn ở đầu biểu mẫu.

## GĐ31 – Chuyển lô cách ly sang Kho hủy

Trong **Kho → Chuyển kho**, chọn Kho xử lý làm kho đi và Kho hủy làm kho đến. Với lô đang cách ly, chọn phiếu nhập hoặc phiếu chuyển gốc đã ghi nhận lô vào Kho xử lý. Phiếu đi qua cấu hình duyệt đang áp dụng. Thủ kho tại Kho hủy nhập lượng nhận thực tế. Hệ thống giữ mã lô và trạng thái cách ly, đồng thời lập biên bản nếu nhận lệch.

## Ghi chú kỹ thuật

- Mở lại bộ dữ liệu diễn tập đã lưu bằng `npm run start:rehearsal`. Ứng dụng thử chạy ở `http://127.0.0.1:4208` và đọc SQLite cùng tệp đính kèm tại `server/data/rehearsal/`. Cần có sẵn bản dữ liệu mẫu trong thư mục này.

- Dùng `bcryptjs` (bản JavaScript thuần của bcrypt, cùng thuật toán) thay cho `bcrypt` để không cần build mã máy trên Windows.
- Server chạy dev bằng `node --watch`, không cần nodemon.
- PDF dùng font DejaVu Sans (gói `dejavu-fonts-ttf`) để hiển thị đủ dấu tiếng Việt.
- Ảnh vật tư lưu ở `server/data/uploads/items/` (không đưa vào git).


## Phạm vi GĐ32 – Theo dõi nhà cung cấp giao thiếu

Theo dõi hai phương án: nhà cung cấp giao bù hoặc lái xe mua trực tiếp lượng thiếu và nộp hóa đơn để người được phân quyền duyệt. Phiếu NK giao bù đợt sau gắn đơn mua gốc; khi nhận đủ, đơn và hồ sơ giao bù tự hoàn tất. Không lập đơn mua mới; hàng lái xe mua chỉ tăng tồn qua phiếu nhập kho gắn với hồ sơ. Chi tiết: docs/yeu-cau/gd32-xu-ly-nha-cung-cap-giao-thieu.md.

## Phạm vi GĐ33 – Chỉ số QC và khắc phục an toàn

Màn Kiểm tra chất lượng có bảng tổng hợp lô đạt/không đạt/chờ kiểm theo nhà cung cấp và tháng, giới hạn theo quyền kho. Checklist an toàn có người phụ trách, hạn và trạng thái xử lý đến khi đóng; kết quả đóng được ghi nhật ký. Chỉ số QC đang đếm theo số lô đã kết luận, chưa phải tỷ lệ theo lượng lấy mẫu hay đánh giá nhà cung cấp đã chuẩn hóa. Dashboard phân biệt rõ tỷ lệ ô có hàng với mức sử dụng tải trọng kho.
