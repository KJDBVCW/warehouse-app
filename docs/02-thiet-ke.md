# Thiết kế chi tiết

Gồm Phần 1 (kiến trúc, mô hình dữ liệu) và Phần 2 (use case, màn hình, API), chốt ngày 24/11/2026. Khi code thực tế khác thiết kế, **code và `server/src/db/migrations/` là nguồn đúng**; tài liệu này mô tả ý đồ.

---

# Phần 1 – Kiến trúc và mô hình dữ liệu

## 1. Kiến trúc

React (Vite) gọi REST API của một server Express, server đọc ghi một file SQLite qua better-sqlite3.

1. **Frontend:** giao diện theo 10 phân hệ, form chứng từ, danh sách có lọc, ô nhập nhận mã từ máy quét QR.
2. **API:** route theo phân hệ, xác thực, kiểm tra quyền theo chức năng và theo kho, kiểm tra dữ liệu (Zod).
3. **Service nghiệp vụ:** áp dụng BR. Service chính: chứng từ (lập/sửa/gửi duyệt/duyệt/từ chối); **service ghi sổ duy nhất**; tính giá và khóa sổ; gợi ý Putaway và FEFO; nhật ký, báo cáo, Excel/PDF.
4. **Truy cập dữ liệu:** better-sqlite3, mỗi nghiệp vụ ghi sổ trong một transaction.
5. **Database:** một file SQLite, WAL, khóa ngoại bật. Sao lưu bằng API backup của better-sqlite3.

**Nguyên tắc bắt buộc**
- **Sổ kho (`stock_ledger`) là nguồn sự thật.** Mỗi dòng chứng từ đã ghi sổ sinh một hoặc nhiều dòng sổ kho. `stock_balances` chỉ là bản tổng hợp, dựng lại được từ sổ kho.
- **Ghi sổ và cập nhật tồn trong cùng một transaction.** Lỗi ở bất kỳ dòng nào thì cả chứng từ không được ghi.
- **Kiểm tra tồn ngay trong transaction ghi sổ** (BR-D4), không dựa vào số kiểm tra lúc lập phiếu.
- **Một mô hình chung cho mọi phiếu kho** (nhập, xuất, chuyển, lắp ráp, điều chỉnh, số dư đầu kỳ) để ghi sổ, tính giá, thẻ kho, nhập-xuất-tồn chỉ đọc một chỗ.

## 2. Mô hình dữ liệu (tổng quan)

```
Chứng từ nguồn ──sinh──► Phiếu kho (duyệt 2 cấp) ──ghi sổ──► Sổ kho ──► Tồn hiện tại
(purchase_orders,        (inventory_documents,                (stock_ledger)   (stock_balances)
 sales_orders,            inventory_document_lines,                  │
 production_orders,       transfer_discrepancies,                    └──► Tính giá (period_item_costs,
 stocktakes)              approval_histories)  ◄──cập nhật đơn giá xuất──    costing_runs)
Hóa đơn (invoices, invoice_lines, invoice_document_links) ──liên kết──► Phiếu kho
Danh mục: warehouses · zones · zone_item_groups · bins · item_bin_assignments · item_groups · items · units · item_units · lots · boms · bom_lines · partners
Hệ thống: users · roles · user_roles · role_permissions · user_warehouses · approval_configs · approval_modes · periods · doc_sequences · audit_logs · company_info
```

## 3. Nhóm Hệ thống *(đã làm ở GĐ1)*

| Bảng | Mục đích | Cột chính |
| --- | --- | --- |
| `users` | Người dùng | username, full_name, password_hash, status (active/locked) |
| `roles` | 9 vai trò | code, name |
| `user_roles` | Người dùng – vai trò | user_id, role_id |
| `role_permissions` | Quyền vai trò theo chức năng | role_id, function_code, action |
| `user_warehouses` | Kho được thao tác *(GĐ2)* | user_id, warehouse_id |
| `approval_configs` | Ai duyệt cấp nào | doc_type, level (1/2), role_id (NULL = để trống) |
| `approval_modes` | Số cấp duyệt theo loại chứng từ | doc_type, mode (`level1`, `level2`, `both`); vai trò cấp chưa chốt được lưu `NULL` trong `approval_configs` |
| `periods` | Kỳ tháng | year, month, lock_status, costing_status (not_costed/costed/needs_recost), last_costed_at |
| `doc_sequences` | Bộ đếm số chứng từ | prefix, year, current_value |
| `audit_logs` | Nhật ký (BR18) | occurred_at, user_id, action, entity, entity_id, before_json, after_json, ip |
| `company_info` | Thông tin in mẫu biểu | name, address, tax_code |

## 4. Nhóm Danh mục *(đã làm ở GĐ2)*

| Bảng | Mục đích | Cột chính |
| --- | --- | --- |
| `warehouses` | Kho | code, name, address, type (raw/finished/scrap/goods), keeper_user_id, status |
| `zones` | Khu | warehouse_id, code, name, type (receiving/storage/quarantine/shipping/scrap) |
| `zone_item_groups` | Khu gán nhóm hàng (Putaway bước 3) | zone_id, item_group_id |
| `bins` | Ô | zone_id, warehouse_id, code (duy nhất trong kho), bin_type, capacity_milli, capacity_unit (pallet/kg), status (active/locked/inactive), allow_mixed_items, allow_mixed_lots |
| `item_groups` | Nhóm vật tư (cây) | code, name, parent_id |
| `units` | Đơn vị | code, name |
| `items` | Vật tư hàng hóa | code, name, item_type (raw/finished/semi/tool/scrap/goods), group_id, base_unit_id, lot_tracked, default_warehouse_id, min_stock_milli, max_stock_milli, planned_cost, costing_by_warehouse, spec, color, image_file |
| `item_units` | Quy đổi: 1 đơn vị phụ = ratio đơn vị chính | item_id, unit_id, ratio |
| `item_bin_assignments` | POG | item_id, bin_id, priority |
| `lots` | Lô | item_id, lot_no (duy nhất theo mặt hàng), mfg_date, exp_date, supplier_id, production_order_id (FK thêm ở GĐ4), status |
| `boms` / `bom_lines` | Định mức sản xuất / lắp ráp | item_id, bom_type, base_qty_milli, valid_from/to, is_active (unique partial index BR13) / bom_id, item_id, qty_milli, unit_id |
| `partners` | Khách hàng + NCC | code, name, is_customer, is_supplier, tax_code, address, phone |

## 5. Nhóm Mua – Bán – Hóa đơn *(GĐ5)*

Đơn mua/bán không làm thay đổi tồn; là chứng từ nguồn sinh phiếu kho.

| Bảng | Cột chính |
| --- | --- |
| `purchase_orders` | số, ngày, nhà cung cấp, ngày giao dự kiến, trạng thái duyệt, trạng thái nhận (chưa / một phần / đủ) |
| `purchase_order_lines` | item_id, đơn vị, SL đặt, đơn giá, thuế suất VAT, SL đã nhận |
| `sales_orders` | số, ngày, khách hàng, ngày giao dự kiến, trạng thái duyệt, trạng thái giao |
| `sales_order_lines` | item_id, đơn vị, SL đặt, đơn giá bán, thuế suất VAT, SL đã giao |
| `invoices` | chiều (mua/bán), ký hiệu, số, ngày, đối tác, tiền hàng, tiền thuế, tổng, trạng thái thanh toán (chỉ tham khảo) |
| `invoice_lines` | item_id, SL, đơn giá, thuế suất, tiền thuế |
| `invoice_document_links` | invoice_id, document_id |

Không có bảng công nợ, thanh toán, tài khoản kế toán.

## 6. Nhóm Chứng từ kho và Sản xuất *(GĐ3–GĐ4)*

Mọi phiếu làm thay đổi tồn dùng chung `inventory_documents` / `inventory_document_lines`.

| Loại | Tiền tố | Lý do |
| --- | --- | --- |
| Nhập kho | NK | Mua hàng, thành phẩm SX, phế liệu SX, hàng bán bị trả lại, NVL thừa trả về, thừa kiểm kê, khác |
| Xuất kho | XK | Bán hàng, NVL cho SX, trả NCC, thiếu kiểm kê, hủy / thanh lý, khác |
| Chuyển kho | CK | Giữa hai kho (2 bước), chuyển vị trí trong cùng kho (1 bước) |
| Lắp ráp / tháo dỡ | LR | Lắp ráp, tháo dỡ |
| Số dư đầu kỳ | DK | Tồn ban đầu |

| Bảng | Cột chính |
| --- | --- |
| `inventory_documents` | số, ngày chứng từ, loại, lý do, kho, kho đến (CK), đối tác, chứng từ nguồn (loại + id), trạng thái, trạng thái chuyển (đang vận chuyển / đã nhận / có chênh lệch), thời điểm ghi sổ, thời điểm nhận, diễn giải, **version** |
| `inventory_document_lines` | item_id, đơn vị nhập, SL nhập, tỷ lệ quy đổi, SL theo đơn vị chính, lot_id, bin_id, ô đến (CK), SL thực nhận (CK), vai trò dòng (LR), đơn giá, thành tiền, cờ không cập nhật giá xuất, dòng nguồn |
| `transfer_discrepancies` | document_id, line_id, SL chênh lệch, hướng xử lý, trạng thái, phiếu xử lý |
| `production_orders` | số, ngày, thành phẩm, SL kế hoạch, bom_id, kho NVL, kho TP, trạng thái duyệt, trạng thái thực hiện |
| `production_order_materials` | order_id, item_id, SL định mức, SL đã xuất, SL đã trả |
| `stocktakes` / `stocktake_lines` | số, kho, phạm vi, thời điểm chốt, trạng thái / bin_id, item_id, lot_id, SL sổ sách (chụp lại), SL thực tế, chênh lệch, giá trị chênh lệch, nguyên nhân, hướng xử lý |
| `approval_histories` | loại chứng từ, id, cấp, hành động (gửi/duyệt/từ chối/bỏ ghi), user_id, ý kiến, thời điểm |

Trạng thái duyệt dùng chung: Nháp, Chờ duyệt cấp 1, Chờ duyệt cấp 2, Đã duyệt (chứng từ nguồn) hoặc Đã ghi sổ (phiếu kho), Hủy. Chứng từ chưa ghi sổ không xóa cứng mà chuyển Hủy.

## 7. Nhóm Tồn kho và Tính giá *(GĐ3, GĐ6)*

| Bảng | Cột chính |
| --- | --- |
| `stock_ledger` | ngày hạch toán (= ngày chứng từ), kỳ (yyyymm), document_id, line_id, warehouse_id, bin_id, item_id, lot_id, qty_in_milli, qty_out_milli, đơn giá, giá trị nhập, giá trị xuất, nguồn giá (giá nhập / tính giá / nhập tay / giá kế hoạch) |
| `stock_balances` | (warehouse_id, bin_id, item_id, lot_id) khóa gộp, qty_milli |
| `costing_runs` | từ kỳ, đến kỳ, phạm vi, theo kho, người chạy, bắt đầu, kết thúc, trạng thái, file sao lưu |
| `period_item_costs` | kỳ, item_id, warehouse_id (NULL nếu không theo kho), SL và giá trị tồn đầu / nhập / xuất / tồn cuối, đơn giá xuất |

| Phiếu | Dòng sổ kho sinh ra |
| --- | --- |
| Nhập, số dư đầu kỳ | Một dòng nhập tại ô nhập |
| Xuất | Một dòng xuất tại ô xuất |
| Chuyển giữa hai kho | Bước xuất đi: dòng xuất tại kho đi. Bước nhận: dòng nhập tại kho đến theo số thực nhận |
| Chuyển vị trí trong kho | Một dòng xuất ô cũ + một dòng nhập ô mới, cùng giá trị |
| Lắp ráp / tháo dỡ | Xuất từng thành phần + nhập thành phẩm bộ (hoặc ngược lại) |

Hàng đang vận chuyển = phiếu CK đã xuất đi chưa nhận, giá trị bằng giá xuất kho đi. Giá trị tồn hiện tại = tổng giá trị nhập − tổng giá trị xuất trong sổ kho (tháng chưa tính giá là giá tạm).

## 8. Quy ước dữ liệu

| Chủ đề | Quy ước |
| --- | --- |
| Tên bảng, cột | Tiếng Anh, snake_case. Nhãn tiếng Việt ở giao diện |
| Khóa chính | INTEGER tự tăng. Mã nghiệp vụ là cột riêng có ràng buộc duy nhất |
| **Số lượng** | **Số nguyên × 1000** (cột `*_milli`, tối đa 3 chữ số lẻ). Dùng `server/src/core/qty.js` (`toMilli`, `fromMilli`). API nhận/trả số thập phân |
| Tiền | Số nguyên, đơn vị đồng |
| Đơn giá | Số thực. Thành tiền = SL × đơn giá, làm tròn về đồng |
| Ngày chứng từ | TEXT `YYYY-MM-DD` |
| Thời điểm | TEXT ISO 8601 UTC, hiển thị giờ Việt Nam |
| Cờ | INTEGER 0/1 |
| Liệt kê | TEXT có CHECK |
| Khóa ngoại | Bật. Không xóa bản ghi đang được tham chiếu |
| Xóa | Danh mục: ngừng theo dõi. Chứng từ: Hủy. Không xóa cứng |
| Cột chung | created_at, created_by, updated_at, updated_by |
| Chỉ mục | `stock_ledger` theo (item, warehouse, ngày) và theo document_id; `stock_balances` theo (item, warehouse) |

## 9. Quyết định thiết kế đã chốt (T1–T5)

| # | Quyết định |
| --- | --- |
| T1 | Một cặp bảng chung cho mọi phiếu kho (NK, XK, CK, LR, DK) |
| T2 | Bỏ ghi sổ: **xóa** các dòng sổ kho của chứng từ và dựng lại tồn (không thêm dòng đảo). Chỉ làm khi kỳ chưa khóa. Lịch sử nằm ở nhật ký và lịch sử duyệt |
| T3 | Số lượng lưu số nguyên × 1000 |
| T4 | Đăng nhập: JWT trong cookie httpOnly, mật khẩu băm bcrypt (thực tế dùng `bcryptjs`) |
| T5 | Khách hàng và NCC chung bảng `partners`, có hai cờ |

---

# Phần 2 – Use case, màn hình, API

## 1. Use case

| Mã | Use case | Tác nhân chính |
| --- | --- | --- |
| UC01 | Đăng nhập, đăng xuất, đổi mật khẩu | Mọi người dùng |
| UC02–UC08 | Quản lý người dùng; vai trò và quyền; quyền kho; cấu hình duyệt; nhật ký; sao lưu/phục hồi; thông tin doanh nghiệp | Quản trị hệ thống |
| UC09 | Kho, khu, ô | Thủ kho, Quản trị |
| UC10 | Nhóm vật tư và vật tư | Thủ kho, Kế toán kho |
| UC11 | Đơn vị tính và quy đổi | Thủ kho, Kế toán kho |
| UC12 | Định mức NVL và thành phần bộ | Bộ phận sản xuất |
| UC13 | Khách hàng và NCC | NV mua hàng, NV bán hàng |
| UC14 | Lô và trạng thái lô | Thủ kho |
| UC15 | POG và gán nhóm hàng cho khu | Thủ kho |
| UC16 | In nhãn QR | Thủ kho, NV kho |
| UC17 | Nhập danh mục từ Excel | Thủ kho, Kế toán kho |
| UC18 | Nhập số dư đầu kỳ (tay hoặc Excel) | Kế toán kho |
| UC19 / UC20 | Lập đơn mua / đơn bán | NV mua hàng / NV bán hàng |
| UC21 | Ghi nhận hóa đơn và liên kết phiếu kho | NV mua, NV bán, Kế toán kho |
| UC22 | Lập phiếu nhập kho (gợi ý ô) | NV kho |
| UC23 | Lập phiếu xuất kho (gợi ý lô FEFO) | NV kho |
| UC24 | Lập phiếu chuyển kho, xuất đi | NV kho |
| UC25 | Xác nhận nhận hàng chuyển kho | Thủ kho (kho đến) |
| UC26 | Xử lý biên bản chênh lệch chuyển kho | Thủ kho, Kế toán kho |
| UC27–UC29 | Lập lệnh SX; xuất NVL, nhập TP và phế liệu theo lệnh; đóng lệnh | Bộ phận SX; NV kho |
| UC30 | Phiếu lắp ráp / tháo dỡ | NV kho |
| UC31–UC33 | Lập kiểm kê, chốt sổ sách; nhập số đếm; xử lý chênh lệch | Thủ kho; NV kho; Hội đồng kiểm kê |
| UC34 | Gửi duyệt, duyệt, từ chối | Người lập; người duyệt theo cấu hình |
| UC35 | Bỏ ghi sổ | Kế toán kho |
| UC36 | Hủy chứng từ chưa ghi sổ | Người lập |
| UC37 | Tính giá xuất kho | Kế toán kho |
| UC38 | Khóa sổ / mở khóa kỳ | Kế toán kho |
| UC39 | Tra cứu chứng từ, thẻ kho | Người có quyền |
| UC40 | Dashboard, tab Biểu đồ kho | BGĐ, Thủ kho, Kế toán kho |
| UC41 | Xem, in, xuất báo cáo | BGĐ, Thủ kho, Kế toán kho |
| UC42 | Tra cứu nhanh bằng quét QR | NV kho, Thủ kho |

## 2. Màn hình

Menu trái theo 10 phân hệ; phân hệ Kho có thanh tab ngang. Mỗi loại chứng từ có **danh sách** (tìm, lọc, xuất Excel) và **form chi tiết** (lập, sửa, xem, in, duyệt).

| Mã | Màn hình | Phân hệ | Trạng thái |
| --- | --- | --- | --- |
| MH01 | Đăng nhập | Chung | Đã làm |
| MH02 | Dashboard | 1 | GĐ7 |
| MH03–MH10 | Kho–Khu–Ô; nhóm và vật tư; form vật tư (tab chung, quy đổi, POG, định mức, ảnh); đơn vị; lô; đối tác; in nhãn QR; nhập Excel | 2 | Đã làm (GĐ2) |
| MH11 / MH12 / MH13 | Đơn mua / Đơn bán / Hóa đơn + đối chiếu | 3, 4, 5 | GĐ5 |
| MH14 | Quy trình (sơ đồ 7 bước) | 6 | GĐ4 |
| MH15 | Biểu đồ kho | 6 | GĐ7 |
| MH16 / MH17 | Phiếu nhập / Phiếu xuất | 6 | **GĐ3** |
| MH18 | Chuyển kho, nhận hàng, biên bản chênh lệch | 6 | GĐ4 |
| MH19 / MH20 / MH21 | Lệnh SX / Lắp ráp / Kiểm kê | 6 | GĐ4 |
| MH22 | Hộp thoại tính giá xuất kho (mẫu MISA) | 6 | GĐ6 |
| MH23 / MH24 | Tiện ích / Tùy chọn | 6 | **Để trống** |
| MH25 | Danh sách chờ duyệt của tôi | Chung | **GĐ3** |
| MH26 | Số dư ban đầu | 7 | **GĐ3** |
| MH27 / MH28 / MH29 | Tra cứu chứng từ / Thẻ kho / Khóa sổ | 8 | GĐ7 / **GĐ3** / GĐ6 (danh sách kỳ đã có) |
| MH30 | Báo cáo 01-VT, 02-VT, S12-DN, NXT | 9 | GĐ6 |
| MH31–MH35 | Người dùng, vai trò, cấu hình duyệt, nhật ký, sao lưu + doanh nghiệp | 10 | Đã làm (GĐ1) |

Ô quét QR toàn cục trên thanh đầu trang (đã làm; `DOC:` chưa mở được chứng từ – làm ở GĐ3).

### Mẫu form chứng từ: Phiếu nhập kho

Bố cục 4 vùng: (1) thanh tiêu đề: tên phiếu, số phiếu, nhãn trạng thái; (2) thông tin chung; (3) lưới chi tiết nhập trực tiếp, có ô quét QR thêm dòng nhanh; (4) thanh nút theo trạng thái và quyền. Tab phụ: Lịch sử duyệt, Chứng từ liên quan.

| Trường chung | Bắt buộc | Ghi chú |
| --- | --- | --- |
| Số phiếu | Tự sinh | NK + năm + số thứ tự, không sửa |
| Ngày chứng từ | Có | Không thuộc kỳ đã khóa |
| Lý do nhập | Có | Mua hàng, TP sản xuất, phế liệu, hàng bán trả lại, NVL thừa trả về, khác |
| Kho nhập | Có | Chỉ kho được phân quyền |
| Đối tác | Theo lý do | Bắt buộc với mua hàng và hàng bán trả lại |
| Chứng từ nguồn | Theo lý do | Chọn đơn mua / lệnh SX, kéo dòng còn lại |
| Diễn giải | Không | |

| Cột lưới | Bắt buộc | Ghi chú |
| --- | --- | --- |
| Mã, tên hàng | Có | Gõ tìm hoặc quét QR |
| Đơn vị tính | Có | Chính hoặc quy đổi |
| Số lượng | Có | > 0; hiện thêm SL theo đơn vị chính |
| Lô | Nếu quản lý lô | Chọn lô có sẵn hoặc tạo mới trên dòng (số lô, NSX, HSD). TP từ lệnh SX tự sinh lô |
| Ô | Có | Tự điền theo gợi ý Putaway, sửa được, quét QR ô để xác nhận; cảnh báo vượt sức chứa |
| Đơn giá | Có | Mua hàng: từ đơn mua. TP, phế liệu: giá kế hoạch. Hàng bán trả lại: giá xuất |
| Thành tiền | Tự tính | |

| Trạng thái | Nút |
| --- | --- |
| Nháp | Lưu, Gửi duyệt, Hủy |
| Chờ duyệt cấp 1 / 2 | Duyệt, Từ chối (chỉ người duyệt đúng cấp). Sửa (người lập, phiếu về Nháp) |
| Đã ghi sổ | In 01-VT, In nhãn QR lô, Bỏ ghi sổ (Kế toán kho, kỳ chưa khóa) |
| Hủy | Chỉ xem |

## 3. Quy ước API

| Chủ đề | Quy ước |
| --- | --- |
| Đường dẫn | `/api/<danh-từ-số-nhiều>` chữ thường gạch ngang |
| Danh sách | `GET` + `page`, `pageSize` (mặc định 20, tối đa 200), `q`, bộ lọc theo tên cột; trả `{ data, page, pageSize, total }` (dùng `core/paging.js`) |
| Tạo / sửa | `POST` / `PUT` (chứng từ gửi cả đầu phiếu và dòng) |
| Hành động | `POST /{tài nguyên}/{id}/{hành động}`: submit, approve, reject, unpost, cancel, receive, close |
| Phiên bản | Chứng từ có `version`; sửa / duyệt kèm version đã đọc, lệch trả 409 |
| Lỗi | `{ error: { code, message, details: [{ field, message }] } }`. 400 dữ liệu sai, 401, 403, 404, 409, 422 vi phạm quy tắc |
| Mã lỗi nghiệp vụ | Theo mã BR: `BR03_NEGATIVE_STOCK`, `BR08_PERIOD_LOCKED`, `BR-D1_SELF_APPROVAL`, `BR-L2_LOT_EXPIRED`… (dùng `ruleViolation()` trong `core/errors`) |
| Số và ngày | SL gửi số thập phân, server nhân 1000. Tiền số nguyên đồng. Ngày `YYYY-MM-DD` |
| Tệp | Xuất trả file. Nhập Excel 2 bước `validate` / `commit` |
| Phân quyền | Mỗi API gắn `requirePermission(mã, hành động)`; API có kho kiểm tra thêm `assertWarehouseAccess` |
| Nhật ký | Mọi API ghi (tạo, sửa, hành động) gọi `writeAudit` |

## 4. API (đã có và dự kiến)

**Đã có (GĐ0–GĐ2):** `/api/auth/*`, `/api/users`, `/api/roles`, `/api/permission-catalog`, `/api/approval-configs`, `/api/audit-logs`, `/api/backups`, `/api/company-info`, `/api/periods`, `/api/warehouses` (+ `/:id/tree`), `/api/zones`, `/api/bins` (+ `/:id/status`), `/api/users/:id/warehouses`, `/api/item-groups`, `/api/units`, `/api/items` (+ `/:id/units`, `/:id/bins`, `/:id/image`), `/api/boms`, `/api/partners`, `/api/lots` (+ `/:id/status`, `/:id/trace`), `/api/scan/:code`, `/api/labels/qr`, `/api/imports/:template/{sample,validate,commit}`. Danh mục dùng `POST /:id/deactivate` và `/activate`.

**Dự kiến**

| API | Mô tả | GĐ |
| --- | --- | --- |
| `/api/inventory-documents?type=NK\|XK\|CK\|LR\|DK` | Mọi phiếu kho | 3 |
| `POST /:id/submit`, `/approve`, `/reject`, `/cancel`, `/unpost` | Duyệt (cấp 2 tự ghi sổ), từ chối (bắt buộc lý do), hủy, bỏ ghi sổ – dùng chung cho mọi chứng từ có duyệt | 3 |
| `GET /api/suggestions/putaway?itemId&lotId&warehouseId&qty` | Gợi ý ô cất | 3 |
| `GET /api/suggestions/picking?itemId&warehouseId&qty` | Gợi ý lô + ô xuất FEFO | 3 |
| `GET /api/stock/available?itemId&warehouseId` | Tồn khả dụng | 3 |
| `GET /api/approvals/pending` | Chờ duyệt của tôi | 3 |
| `GET /api/reports/stock-card?itemId&warehouseId&from&to` | Thẻ kho S12-DN | 3 |
| `POST /api/inventory-documents/:id/receive` | Nhận hàng chuyển kho | 4 |
| `/api/transfer-discrepancies` + `POST /:id/resolve` | Biên bản chênh lệch | 4 |
| `/api/production-orders` + `/:id/close`, `/:id/issue-draft`, `/:id/receipt-draft` | Lệnh SX | 4 |
| `/api/stocktakes` + `/:id/snapshot`, `PUT /:id/counts` | Kiểm kê | 4 |
| `/api/purchase-orders`, `/api/sales-orders` (+ `/:id/remaining`) | Đơn mua, đơn bán | 5 |
| `/api/invoices` + `PUT /:id/documents`, `GET /unmatched` | Hóa đơn | 5 |
| `POST /api/costing-runs`, `GET /api/costing-runs[/last]` | Tính giá | 6 |
| `POST /api/periods/:id/lock`, `/unlock` | Khóa sổ | 6 |
| `GET /api/reports/inventory-summary`, `/documents/:id/print?form=01-VT\|02-VT`, `format=xlsx\|pdf` | Báo cáo | 6 |
| `GET /api/documents/search`, `GET /api/dashboard[/warehouse/:id]` | Tra cứu, Dashboard | 7 |

## 5. Mã chức năng phân quyền

Định nghĩa trong `server/src/core/permissions/catalog.js` (nguồn đúng). Hành động: view, create, update, cancel, approve, unpost, print, export, import, run. ADMIN có toàn quyền trong code; vai trò khác không gán sẵn quyền.

| Phân hệ | Mã |
| --- | --- |
| Dashboard | DASHBOARD |
| Hàng hóa và kho | CAT_WAREHOUSE, CAT_ITEM, CAT_UNIT, CAT_BOM, CAT_PARTNER, CAT_LOT, CAT_QR |
| Mua / Bán / Hóa đơn | PURCHASE_ORDER / SALES_ORDER / INVOICE |
| Kho | INV_RECEIPT, INV_ISSUE, INV_TRANSFER, INV_ASSEMBLY, PRODUCTION_ORDER, STOCKTAKE, COSTING, WH_CHART |
| Số dư ban đầu | OPENING_BALANCE |
| Tổng hợp | DOC_SEARCH, STOCK_CARD, PERIOD_LOCK |
| Báo cáo | REPORT |
| Quản trị | SYS_USER, SYS_ROLE, SYS_APPROVAL_CONFIG, SYS_AUDIT, SYS_BACKUP, SYS_COMPANY |

Quyền **approve** chỉ cho bấm duyệt; duyệt được cấp nào do `approval_configs` quyết định.

## 6. Điểm Phần 2 đã chốt (P1–P4)

| # | Quyết định |
| --- | --- |
| P1 | Thêm cột `version` vào bảng chứng từ, chặn ghi đè (409) |
| P2 | Màn hình "Danh sách chờ duyệt của tôi" (MH25) |
| P3 | Ô quét QR toàn cục trên thanh đầu trang |
| P4 | Ma trận quyền chỉ khởi tạo mã chức năng, không gán sẵn quyền; riêng ADMIN toàn quyền |
