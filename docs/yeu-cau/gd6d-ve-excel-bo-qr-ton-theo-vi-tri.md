# GĐ6D – Vẽ sơ đồ chỉ bằng Excel, bỏ QR, báo cáo "Tồn theo vị trí"

Chủ dự án chốt ngày 26/11/2026. Làm **sau GĐ6C, trước GĐ7**, trên nhánh `gd6d-excel-ton-vi-tri` tách từ `main` mới nhất.
Migration mới đánh số tiếp theo. Không sửa các migration đã merge.

Lý do: vẽ trên phần mềm khó dùng và phức tạp. Công ty không có thiết bị quét QR. Cần lấy được danh sách hàng theo kho, khu, ô một cách dễ dàng và ít sai sót.

## Phần 1 – Sơ đồ kho: chỉ vẽ trên Excel, phần mềm chỉ để xem

1. **Bỏ mọi chức năng vẽ và kéo thả trên phần mềm**, gồm nút "Chỉnh sửa mặt bằng (kéo thả)" ở sơ đồ khuôn viên.
   - Phần mềm chỉ hiện sơ đồ theo tệp Excel đã tải lên.
2. **Khuôn viên nhà máy vẽ trên Excel** bằng một tệp riêng, tải lên ở trang sơ đồ tổng quan.
   - Tỷ lệ: **1 m/ô**.
   - Mã ô:
     - `KHO:<mã kho>` – vùng một kho;
     - `CONG:<tên>` – cổng, đặt ở mép biên;
     - `DUONG <bề rộng m>` – đường nội bộ;
     - `XUONG:<tên>` – xưởng;
     - `BAI:<tên>` – bãi xe hoặc container;
     - `KHAC:<tên>` – công trình khác.
   - Cách tải lên giống hệt Phần C của GĐ6B:
     - có tệp mẫu và sheet "Hướng dẫn";
     - lỗi báo theo địa chỉ ô;
     - xem trước rồi mới xác nhận;
     - lưu tệp gốc của mọi lần tải lên, kể cả tệp bị từ chối;
     - không xác nhận được hai lần cho cùng một tệp;
     - ghi nhật ký có giá trị trước và sau.
   - Mã kho trên bản vẽ phải có trong danh mục kho. Sai một chỗ thì từ chối cả tệp.
3. **Mặt bằng kho, khu, kệ, ô:** giữ cách tải Excel 50 cm/ô (Phần C của GĐ6B). Giữ nút "Tự sinh ra Excel" để có tệp mẫu mà sửa.
4. **Form "Kho, khu, ô" trên phần mềm không cho sửa tọa độ và kích thước** của khu, kệ, ô.
   - Các trường này chỉ thay đổi qua tệp Excel và chỉ hiện để xem.
   - Các trường khác (tên, điều kiện bảo quản, ngưng dùng…) vẫn sửa trên form như cũ.
   - Mục đích: dữ liệu và bản vẽ luôn khớp nhau.
5. Bản vẽ trên màn hình giữ như GĐ6B:
   - màu kho và màu kệ theo % đầy;
   - mặt đứng kệ vẽ kiện theo số lượng.
6. Sửa 2 điểm nhỏ trong `docs/review/gd6b-lan2.md` mục 4:
   - cổng vẽ đúng mép biên theo tệp Excel, không còn nhãn cố định ở mép trên;
   - mặt đứng kệ phải báo "còn ngăn bên phải" khi cuộn ngang.

## Phần 2 – Bỏ QR (không có thiết bị quét)

1. **Bỏ khỏi giao diện:**
   - ô "Quét hoặc nhập mã QR" và nút "Camera" ở thanh trên cùng;
   - `QrCameraModal`;
   - tab "Hướng dẫn QR";
   - các màn hình và nút quét khi nhập kho, cất hàng, soạn hàng, kiểm kê, chuyển vị trí nhanh.
2. **Bỏ khỏi máy chủ:**
   - các route `/api/qr-ops/*`;
   - `/labels/qr` và hình QR trên nhãn in.
   - Gỡ thư viện `html5-qrcode`.
3. **Nhãn in kệ và ô vẫn giữ, nhưng không có QR.** Nhãn in mã vị trí bằng chữ to để nhân viên đọc bằng mắt.
4. **Không xóa bảng nhật ký quét cũ** (nếu đã có dữ liệu), chỉ ngưng dùng. Theo nguyên tắc không xóa cứng dữ liệu.
5. **Thay quét QR bằng ô chọn vị trí có lọc sẵn**, trên mọi phiếu có chọn ô: nhập, xuất, chuyển kho, chuyển vị trí, kiểm kê.
   - Khi đã chọn mặt hàng, danh sách ô **chỉ hiện các ô của kho đó có POG chứa mặt hàng này**.
   - Thứ tự: ô còn chỗ xếp trước. Mỗi ô ghi số kiện còn trống, ví dụ "A-01-03-02 · còn 4/12 kiện".
   - Ô đã đầy vẫn hiện nhưng mờ, không chọn được.
   - Muốn để vào ô ngoài POG thì vẫn bị chặn `BR-PG2` như GĐ6B. Hàng không có POG đưa vào Kho hàng mới.
   - Chặn lần cuối ở máy chủ khi lưu, gửi duyệt và ghi sổ. Không chỉ chặn trên giao diện.

## Phần 3 – Báo cáo "Tồn theo vị trí"

### 3.1 Vị trí trên phần mềm
- **Chỉ có một báo cáo**, đặt ở menu **Báo cáo**, là một tab cạnh "Báo cáo Nhập – Xuất – Tồn" và "Thẻ kho (S12-DN)".
- **Lối tắt từ sơ đồ kho:** đang xem kho, khu, kệ hoặc ô thì bấm "Danh sách hàng" để mở chính báo cáo này, đã lọc sẵn.
  - Không làm một danh sách thứ hai tính riêng.
  - Người không có quyền xem báo cáo thì không thấy nút này.

### 3.2 Cách tính (tránh sai sót)
- **Tính thẳng từ sổ kho** (mỗi dòng sổ đã bắt buộc có ô). Không lấy từ số nhập tay, không có chỗ sửa số trên báo cáo.
- **Ngày chốt:** mặc định là hôm nay, chọn được ngày trong quá khứ. Tính theo ngày ghi sổ và chỉ lấy phiếu đã ghi sổ.
- **Hàng đang ở khu nhận hàng hoặc khu chưa có kệ** hiện thành nhóm riêng "Chưa xếp vào ô lưu trữ", không bị ẩn.
- **Dòng đối chiếu ở cuối mỗi kho:** tổng các ô phải bằng tồn của kho theo báo cáo Nhập – Xuất – Tồn cùng ngày.
  - Lệch thì tô đỏ, ghi số chênh và không cho xuất tệp. Đây là dấu hiệu lỗi dữ liệu cần lần sửa.
- **Hàng đi đường** (đang chuyển kho) không thuộc ô nào nên hiện riêng, ghi rõ từ kho nào sang kho nào.

### 3.3 Bộ lọc
Kho (chọn nhiều), Khu, Kệ, Ô, Nhóm hàng, Mặt hàng, Lô, Ngày chốt, "Chỉ hàng sai POG", "Chỉ lô sắp hết hạn hoặc đã hết hạn".

### 3.4 Cột
Kho · Khu · Kệ · Ô · Mã hàng · Tên hàng · ĐVT · Lô · Hạn dùng · Số lượng · Số kiện (số chẵn + kiện lẻ) · Đúng POG (Có/Không) · Ngày nhập gần nhất vào ô.

### 3.5 Cộng dồn và xem nguồn
- **Dòng cộng:** cộng theo từng khu, rồi từng kho, cuối cùng tổng cộng.
  - Chỉ cộng số lượng trong cùng một ĐVT.
  - Không cộng lẫn các mặt hàng khác ĐVT vào một con số.
- **Xem nguồn:** bấm vào một dòng để xem danh sách phiếu đã ghi sổ tạo nên số tồn của ô đó: số phiếu, ngày ghi sổ, nhập/xuất, số lượng. Bấm số phiếu để mở phiếu.

### 3.6 Xuất tệp
- **Excel:**
  - giữ đúng nhóm và dòng cộng;
  - số là số thật, không phải chữ;
  - dòng đầu ghi bộ lọc và ngày chốt.
- **PDF A4 ngang (font DejaVu):**
  - đầu trang ghi tên công ty, bộ lọc, ngày chốt;
  - cuối trang ghi người in, thời điểm in và số trang.
- **Ghi nhật ký** mỗi lần xuất: người xuất, bộ lọc, thời điểm.

### 3.7 Quyền
Dùng quyền xem báo cáo kho hiện có. Không tạo quyền mới.

## Điều kiện hoàn thành (Claude sẽ kiểm tra)
1. Không còn chỗ nào vẽ hay kéo thả trên phần mềm. Khuôn viên tải lên bằng Excel, đủ: mẫu, lỗi theo ô, xem trước, xác nhận, lưu tệp, chặn xác nhận lần hai.
2. Không còn chữ "QR", camera, route `qr-ops` hay thư viện `html5-qrcode` trong mã và giao diện. Nhãn in vẫn có mã vị trí bằng chữ.
3. Ô chọn vị trí chỉ gợi ý ô đúng POG và còn chỗ. Gọi API thẳng với ô sai vẫn bị chặn.
4. **Báo cáo khớp số:**
   - tổng theo ô cộng nhóm "Chưa xếp vào ô lưu trữ" bằng tồn Nhập – Xuất – Tồn của từng kho;
   - đúng ở ngày hôm nay và ở một ngày trong quá khứ;
   - có kiểm thử tự động cho trường hợp lệch.
5. Lối tắt từ sơ đồ mở đúng báo cáo, đã lọc sẵn. Người không có quyền không thấy nút.
6. Excel và PDF mở được, tiếng Việt hiện đúng, dòng cộng đúng.
7. `npm test` đạt, `npm run build` đạt, nâng cấp từ CSDL `main` không mất dữ liệu.

## Quyết định của Claude khi soạn – chủ dự án xác nhận sau
1. Tỷ lệ bản vẽ khuôn viên là 1 m/ô. Mặt bằng kho giữ 50 cm/ô.
2. Bỏ QR toàn bộ (quét, camera, hình QR trên nhãn), chỉ giữ nhãn chữ.
3. Tọa độ và kích thước khu, kệ, ô chỉ sửa qua Excel.
4. Báo cáo lệch đối chiếu thì không cho xuất tệp.
