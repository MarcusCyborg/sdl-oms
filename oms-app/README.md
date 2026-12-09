# OMS SDL · Chạy local

Ứng dụng Next.js App Router, TypeScript và PostgreSQL. V0 cho phép đổi giữa ba giao diện, tra SKU, xem số dư và lần từ nhật ký sang phiếu nhập và đơn mua nguồn. Không có đăng nhập: bộ chọn mô phỏng giao diện làm việc, không cấp quyền truy cập thật.

## Dựng từ đầu trên Windows x64

Cần Node.js 22.x và npm. PostgreSQL portable tải theo `npm ci`. Nó chạy riêng tại `127.0.0.1:55432`, lưu dữ liệu trong `oms-app/.postgres/`, không cần Docker hoặc cài dịch vụ toàn máy. `db:start` tạo `.env.local` với mật khẩu sinh tự động. Các tệp này nằm ngoài Git.

```powershell
Set-Location 'F:\SonDoongLab\oms-app'
npm ci
npm run db:start
npm run db:migrate
npm run db:seed
npm run db:seed
npm run db:verify
npm run typecheck
npm run build
npm run start
```

Mở [http://localhost:3000](http://localhost:3000). Nếu đang sửa code, dùng `npm run dev` thay cho `build` và `start`. Dừng tiến trình web đang chạy trong terminal bằng `Ctrl+C`; dừng DB riêng bằng `npm run db:stop`. `db:start` mở lại dữ liệu cũ; `db:seed` chỉ áp dụng bộ mẫu một lần.

Nếu `55432` đã được dùng, đặt `$env:OMS_DB_PORT = '55433'` **trước lần khởi tạo đầu tiên**. Khi dùng PostgreSQL đã có hoặc nền tảng khác, tạo một DB trống dành riêng cho demo, sao chép `.env.example` thành `.env.local` và đặt `DATABASE_URL` về DB đó. Bỏ qua `db:start` và `db:stop`; các lệnh migration, seed, kiểm và khởi động vẫn như trên. Nếu cổng web `3000` đã được dùng, chạy `npm run start -- --port 3001` và đặt `$env:OMS_TEST_URL = 'http://localhost:3001'` khi chạy kiểm thử.

## Tự kiểm V0

1. Mở URL trong cửa sổ riêng tư: vào thẳng **Admin/Manager**. Thử **Sales Staff** rồi **Warehouse Staff** bằng bộ chọn **Vai trò demo**. Sales có mục **Đơn bán**; Kho có mục **Hàng chờ soạn**. Cả hai hiển thị lý do danh sách trống và đường quay lại tra hàng.
2. Ở từng vai trò, về màn hình chính, tìm `S-NUOC` và mở **Nước uống đóng chai**. Đối chiếu tồn vật lý (H) **10 chai**, giữ (R), cách ly (Q), hoàn hỏng (D) đều **0**, khả dụng **10**, đang về **0**.
3. Ở **Nhật ký kho**, mở `GR-OPEN-S` từ dòng `STOCK_IN / ON_HAND` **+10 chai**. Phiếu nhận **10 chai** từ `PO-OPEN-S` đã đóng. Từ phiếu có thể quay lại nhật ký SKU.
4. Tải lại khi đang ở Kho: vẫn là **Warehouse Staff**. Mở một phiên riêng tư độc lập với phiên vừa thử: mặc định **Admin/Manager**. Nhật ký vẫn có **1 dòng**.

Khi app đã chạy, dùng `npm run test:v0` để chạy bằng Microsoft Edge cài trên máy, ở màn hình desktop và màn hình hẹp. Lệnh test chỉ đọc PostgreSQL và dùng phiên trình duyệt mới. `npm run db:verify` kiểm trực tiếp DB: migration, bộ seed, vai trò, phiếu đầu kỳ, biến động và số dư.

Xem [biên bản V0](./V0.md) và [phương án preview M3 miễn phí](./M3_VERCEL.md) để biết phạm vi các mốc trước.

## Kiểm hồi quy M4 trên PostgreSQL riêng

Chạy trong một bản sao sạch của commit cần kiểm trên Windows x64, có Node.js 22.x và Microsoft Edge:

```powershell
Set-Location oms-app
npm ci
npm run test:m4:local
```

Lệnh dựng hai cluster PostgreSQL portable trong thư mục tạm, dùng cổng loopback riêng và tạo DB trắng cho V0, M4 qua trình duyệt, M4 qua SQL và hai DB mồi. Nó xác minh cổng, tên DB thực (`current_database()`) và thư mục dữ liệu (`data_directory`) trước khi ghi. Tên, cổng và thư mục kỳ vọng lấy từ bước dựng cluster, độc lập với `DATABASE_URL`. Lệnh không đọc hay ghi lại cấu hình DB demo, không in chuỗi kết nối và dừng/dọn môi trường thử sau lượt chạy.

Runner gọi `db:migrate`, `db:seed`, `db:seed:m4`, `typecheck`, `build`, `db:verify`, `test:v0`, `test:m4:db` và `test:m4:ui`. V0 giữ giá 6.000 đ/chai, ngưỡng 3; chuỗi UI M4 dùng giá 10.000 đ/chai, ngưỡng 7 và chạy S1–S3 trên cùng DB. Playwright khởi động production build bằng URL DB đã xác minh cho đúng lượt thử và không dùng lại web server có sẵn. X1 và X2 chạy trên SKU riêng.

`db:seed:m4`, `test:m4:db` và `test:m4:ui` cần `OMS_TEST_DB_IDENTITY` do bước dựng môi trường cấp; chúng từ chối khi thiếu định danh, host không phải loopback dạng số, hoặc khi đích không khớp. Test UI còn dùng cổng riêng từ runner (`OMS_TEST_WEB_PORT`). Dùng lệnh tổng ở trên thay vì chạy ba lệnh ghi với `.env.local` của demo.

## Kiểm hồi quy và nghiệm thu M5 trên PostgreSQL riêng

Chạy từ `oms-app` trên Windows x64 (sau `npm ci`, có Node.js 22.x và Microsoft Edge):

```powershell
Set-Location oms-app
npm run test:m5:local
```

Một lệnh `npm run test:m5:local` thực hiện tuần tự trên các cluster PostgreSQL portable biệt lập trong thư mục tạm:
- Kiểm tra bảo vệ DB thử cho `db:seed:m4`, `db:seed:m5`, `test:m4:db`, `test:m5:db`, `test:m4:ui`, `test:m5:ui` trên hai DB mồi.
- Chạy `db:migrate` từ DB trắng và từ DB ở M4 có chứng từ cũ. Kiểm 004 giữ nguyên dữ liệu cũ, bỏ qua mã mở đầu kỳ, cấp mã mới không trùng và không lùi sequence qua mốc 9.999. Dừng web trước khi chạy migration local.
- Chạy `db:seed`, `typecheck`, `build`, `db:verify` và hồi quy `test:v0` (giữ `S-NUOC` giá 6.000 đ, ngưỡng 3).
- Chạy `test:m4:db` và `test:m5:db` để kiểm chứng từ, tranh khóa hủy/bàn giao và hai đợt nhận, yêu cầu sai, phát lại phiếu nhận và rollback.
- Chạy `test:m4:ui` và `test:m5:ui` trên production build qua Edge, mỗi bộ có DB riêng. Chuỗi **S1 → S5** của M5 giữ nguyên DB (`S-NUOC` 10.000 đ, ngưỡng 7). Bộ M5 còn kiểm **C1**, **P1 → P3**, hàng chờ duyệt có 100 Draft mới hơn, và chạy lại P1–P3 với lần nhận thứ hai chậm 1,5 giây trên DB riêng. Đối chiếu sổ theo từng SKU và từng bucket H/R/Q/D.

## Kiểm hồi quy và nghiệm thu M6 trên PostgreSQL riêng

Chạy từ `oms-app` trên Windows x64 (sau `npm ci`, có Node.js 22.x và Microsoft Edge):

```powershell
Set-Location oms-app
npm ci
npm run test:m6:local
```

Một lệnh `npm run test:m6:local` thực hiện tuần tự trên các cluster PostgreSQL portable biệt lập trong thư mục tạm:
- Kiểm tra bảo vệ DB thử cho `db:seed:m4`, `db:seed:m5`, `db:seed:m6`, `test:m4:db`, `test:m5:db`, `test:m6:db`, `test:m4:ui`, `test:m5:ui`, `test:m6:ui` trên hai DB mồi.
- Chạy `db:migrate` từ DB trắng và nâng cấp từ DB ở M5 có chứng từ thật. Kiểm `005` giữ nguyên 16 bảng dữ liệu cũ, sinh mã `RET-xxxx` / `DMG-xxxx` không trùng và không bị cắt qua mốc 9.999.
- Chạy hai ca nâng cấp hồi quy M5 trên schema mới nhất: kiểm checksum và dữ liệu cũ, cấp mã PO/GR sau mã đầu kỳ và qua mốc 9.999.
- Chạy `db:seed`, `typecheck`, `build`, `db:verify`, hồi quy `test:v0`, `test:m4:db`, `test:m5:db`, `test:m4:ui`, `test:m5:ui` (gồm cả `slowui`).
- Chạy `test:m6:db` để kiểm R1→R2 (`R-A`), nhận một phần (`R-PART`), hai phiếu trả cùng SKU (`R-MULTI`), chuỗi X3 liên tục (`X-HONG`), phân bổ đa đơn & hủy thiếu giữ (`X-ALLOC`), kiểm âm snapshot trước/sau, tranh chấp khóa đồng thời có ghi nhận PID/blocker (`R-RACE`, `X-M6-RACE`, rollback-retry khi xác nhận đơn mới), và rollback khi lỗi trigger.
- Chạy `test:m6:ui` trên production build qua Edge (kể cả kiểm thử màn hình hẹp `390x844` và form cũ sau đổi vai). Đối chiếu chênh lệch từng bucket H/R/Q/D = 0/0/0/0, tổng giữ theo dòng bằng R và truy ngược nguồn chứng từ trên mọi SKU.
- Mở lại hồ sơ cách ly sau khi đơn đã xuất hoặc đã hủy; kiểm lịch sử nhả giữ vẫn còn và cảnh báo thiếu hiện tại đã biến mất. Đối chiếu hàng đợi Quản lý trên hai màn hình khi chứng từ chờ nằm ngoài 100 dòng của lịch sử.

## Hướng dẫn tự đi luồng X3 (mua bù và giữ bù sau cách ly)

Dành cho người dùng tự thao tác toàn bộ ca X3 (`X-HONG`: đầu kỳ `H=10`, đặt 8, cách ly 5, duyệt hủy 5, mua bù 3, giữ bù 3 và bàn giao đủ 8) bằng giao diện mà không phải nhớ hoặc gõ lại mã chứng từ. Quy ước số kỳ vọng và luật nghiệp vụ theo [05_Business_Rules.md](../OMS_Business_Flow_Revised/05_Business_Rules.md) và ca X3 trong tài liệu workspace ngoài Git `07_Ke_hoach_trien_khai_OMS.md`.

> **Lưu ý dữ liệu đầu kỳ:** `npm run db:seed` mặc định chỉ tạo `S-NUOC`, **không** tạo `X-HONG`. Để tự bấm tay bảng dưới đây cần một baseline demo có sẵn `X-HONG`; khi chạy kiểm thử tự động, `npm run test:m6:local` tự nạp fixture M6 biệt lập (có `X-HONG`) trên PostgreSQL tạm.

| Bước | Vai trò | Bấm ở đâu | Bằng chứng cần thấy |
|---|---|---|---|
| 1 | **Sales Staff** | **Đơn bán → Tạo đơn bán**, chọn `X-HONG`, nhập `8` chai → **Lưu và xác nhận**. | Chuyển sang trang chi tiết `SO-…` (`Confirmed`), có đúng 1 `INV-…` (`Issued`), `H=10, R=8, V=2`. |
| 2 | **Warehouse Staff** | Tải lại `SO-…` → **Chuyển sang Đang soạn (Packing)**. | Trạng thái đơn `Packing` (`H=10, R=8, V=2`). |
| 3 | **Warehouse Staff** | **Hàng hỏng & trả → Báo hỏng & cách ly**, chọn `X-HONG`, nhập `5`, ghi lý do → **Ghi nhận cách ly hàng hỏng**. | Sinh `DMG-…`; bảng ảnh hưởng hiện link `SO-…`, mã dòng và `Thiếu 3 chai`; `H=10, Q=5, R=5, V=0`. |
| 4 | **Warehouse Staff** | Bấm link `SO-…` trên `DMG-…` → thử **Bàn giao vận chuyển**. | Cảnh báo `Đơn đang thiếu giữ` trỏ `DMG-…`; bàn giao bị chặn, không tạo `SHP-…`. |
| 5 | **Admin/Manager** | Tại trang chủ **Hàng đợi duyệt hủy hàng hỏng**, bấm **Xem & duyệt** ở dòng `DMG-…` → **Duyệt hủy hàng hỏng**. | `DMG-…` chuyển `Đã duyệt hủy`; `H=5, Q=0, R=5, V=0` (khả dụng `V` không giảm lần hai). |
| 6 | **Warehouse Staff** | Chọn một trong hai đường:<br>• **Đường A:** đổi về Kho trên `DMG-…` → bấm link `SO-…` → trên `SO-…` bấm **Đề nghị mua bù X-HONG** → vào `/don-mua/tao`.<br>• **Đường B:** mở `/hang-hong` → bấm **Mua bù** ở dòng `SO-…` trong bảng đơn thiếu giữ → mở thẳng `/don-mua/tao`. | Form PO mang `reason=reservation-shortage`, chọn sẵn `X-HONG`, ô lý do tự điền `Giữ bù cho SO-…: X-HONG thiếu giữ 3 chai` (không gán sang Draft). Kho tự nhập `3` → **Lưu và trình duyệt**. |
| 7 | **Admin/Manager** | Trang chủ **Hàng đợi duyệt đề nghị mua (PO)** → kiểm lý do có mã `SO-…` và `thiếu giữ 3 chai` → **Xem & duyệt → Duyệt PO**. | `PO-…` chuyển `Đã duyệt, chờ gửi`; `H` và `đang về` chưa tăng. |
| 8 | **Warehouse Staff** | Tải lại `PO-…` → **Xác nhận đã gửi NCC** → nhập `3` ở ô `Số thực nhận (X-HONG)` → **Ghi nhận phiếu nhập**. | Sinh `GR-…` (`H=8, R=5, Q=0, V=3`); nhận hàng chưa tự giữ (`R` vẫn 5). |
| 9 | **Warehouse Staff** | Từ banner kết quả trên `PO-…`, bấm link **mã `GR-…` vừa sinh**. | Trên `GR-…`, nhóm **Đơn đang thiếu giữ có SKU vừa nhận** liệt kê đúng `SO-…` (`X-HONG`, `Thiếu 3 chai`, `V = 3 chai`). |
| 10 | **Warehouse Staff** | Tìm đúng dòng `SO-…` trong nhóm vừa nhận, bấm **Mở đơn để giữ bù** → trên `SO-…` bấm **Giữ bù tồn cho đơn**. | Khi mới mở link, `R` vẫn là `5`; chỉ sau khi bấm giữ bù mới thành `H=8, R=8, V=0` và giữ nguyên `INV-…` cũ. |
| 11 | **Warehouse Staff** | Bấm **Bàn giao vận chuyển** trên `SO-…`; mở lại `DMG-…` hoặc `/sku/X-HONG` để đối chiếu. | Sinh đúng 1 `SHP-…`, `H=R=Q=D=V=0`; `DMG-…` giữ lịch sử nhả `-3 chai` với trạng thái `Đơn đã bàn giao`. |

**Tách biệt mức độ xác minh (chuẩn bị M7, chưa phải nghiệm thu M7/M8):**
- **Đã triển khai:** mã nguồn trong `oms-app/` (M1–M6 và khép kín đường điều hướng X3 nêu trên).
- **Đã test local:** chạy `npm run test:m6:local` trên PostgreSQL portable biệt lập và Microsoft Edge (`typecheck`, `build`, `db:verify`, `test:v0`, `test:m4:db`, `test:m5:db`, `test:m6:db`, `test:m4:ui`, `test:m5:ui` gồm `slowui`, `test:m6:ui` và đối chiếu sổ H/R/Q/D = 0/0/0/0).
- **Đã UAT trên URL demo:** chưa thực hiện (chỉ xác nhận sau khi triển khai và chạy thử trên môi trường demo ở mốc M8).
- **Danh sách kiểm M7:** kiểm tra bổ sung trường hợp một đơn bán có **nhiều dòng cùng một SKU dùng chung khả dụng `V`** (điều kiện hiển thị nút mua và giữ bù theo dòng).

## Tổng quan theo vai trò (`/`) và Báo cáo quản trị (`/bao-cao`)

### Định nghĩa số liệu và nguyên tắc đối chiếu

- **Múi giờ và biên kỳ:** Toàn bộ bộ lọc ngày và nhóm `ngày / tuần / tháng` dùng múi giờ `Asia/Ho_Chi_Minh` (`UTC+7`), khoảng truy vấn `[00:00 từ ngày, 00:00 ngày sau đến ngày)` (tối đa 366 ngày, `từ ≤ đến ≤ hôm nay`). Kỳ đang mở lấy tới thời điểm đọc (`Tính đến HH:mm dd/MM/yyyy`).
- **Hàng đợi “Hiện tại” vs chỉ số trong kỳ:** Các hàng đợi xử lý công việc (`PO chờ duyệt`, `Hồ sơ chờ duyệt hủy`, `Đơn bị chặn bàn giao`, `SKU lệch sổ`, `Nháp đủ tồn/thiếu hàng`, `Chờ soạn/Sẵn sàng bàn giao`, `PO chờ nhận`) phản ánh trạng thái hiện tại, **không đổi** khi chuyển kỳ báo cáo sang tháng trước hoặc tìm kiếm SKU trên `/`.
- **Giá trị hóa đơn còn hiệu lực:** Tính `SUM(invoices.total_amount)` của các hóa đơn có `issued_at` trong kỳ và chưa bị hủy trước mốc kết thúc kỳ (`voided_at IS NULL OR voided_at >= endExclusive` với kỳ đã đóng; `> readAt` với kỳ đang mở). Hóa đơn phát hành ngày `30/11` nhưng void ngày `01/12` vẫn được tính ở tháng 11 và không tính ở tháng 12. Đây là giá trị hóa đơn còn hiệu lực cuối kỳ, **không phải** tiền đã thu hay doanh thu thuần sau hoàn.
- **Công thức Nhập–Xuất–Tồn vật lý (`ON_HAND`):** Chỉ tổng hợp từ `stock_movements` có `balance_bucket = 'ON_HAND'` (một lần xuất ghi cả `ON_HAND` và `RESERVED` nhưng chỉ trừ tồn vật lý một lần; dòng `WRITE_OFF` ở `QUARANTINE` hay `RETURNED_DAMAGED` không trừ `ON_HAND` lần hai):
  `H cuối kỳ = H đầu kỳ + Nhập mua (STOCK_IN) + Hoàn tốt (RETURN_RESTOCK) − Xuất bán (SHIP_OUT) − Hủy hỏng tại kho (WRITE_OFF)`
- **Tách đơn vị cơ sở:** Không cộng ngang `chai` với `gói` trên biểu đồ luồng kho hoặc dòng tổng bảng Nhập–Xuất–Tồn (chỉ hiện dòng tổng khi lọc 1 ĐVT hoặc toàn bộ kết quả cùng 1 ĐVT).

### Dựng và chạy bộ dữ liệu mô phỏng 12 tuần (DB demo riêng, 12 SKU PDF)

> **Lưu ý:** Bộ dữ liệu 12 tuần là **dữ liệu mô phỏng** phục vụ demo trực quan (sinh qua các nghiệp vụ thật của `purchasing.ts`, `sales-dispatch.ts`, `returns-damage.ts`, seed `OMS_DEMO_SEED=20261209`, ngày tham chiếu `OMS_DEMO_REF_DATE=2026-12-09`, phiên bản `demo-12w-catalog12-v2`). Script tạo DB riêng **`oms_sdl_demo_12w`**, **không** ghi đè `oms_sdl_demo` hay `.env.local`.
> **Bộ kiểm thử tính tay (`db/seed-reports-test.mjs`) được giữ tách biệt hoàn toàn** (`TST-A`, `TST-B`, `TST-STILL`, `TST-ZERO`, `TST-CSV`, …) để bảo toàn các ca đối chiếu số học độc lập.

**Danh mục 12 SKU trong `oms_sdl_demo_12w`** (giữ đúng mã, thương hiệu và quy cách từ trang 5 [SDL_InternSWE_2026.pdf](../SDL_InternSWE_2026.pdf); **giá VND là giá giả lập quy đổi theo tỷ giá cố định `1 USD = 25.000 VND`** từ giá USD/thùng trên catalogue PDF để khớp định dạng tiền tệ VND và bảo toàn `đơn giá lẻ × quy cách thùng = giá thùng`):

| Mã SKU | Thương hiệu | Tên sản phẩm | Quy cách lẻ (`base_unit`) | Quy cách thùng | Giá thùng PDF (USD) | Giá VND giả lập (lẻ / thùng) | Ghi chú nghiệp vụ 12 tuần |
|---|---|---|---|---|---:|---:|---|
| `LNS217` | `COLOR MAN` | Nước mát Sài Gòn 320ml | `Lon 320ml` (`UNIT`) | `Thùng 24 lon` (thêm `Lốc 6 lon`) | `$24.00` | `25.000 đ` / `600.000 đ` | Bán sỉ theo lốc & thùng, có PO `OPEN` chờ nhận |
| `LNS233` | `HILLWAY` | Trà sữa trân châu tươi Hillway 70g | `Ly 70g` (`UNIT`) | `Thùng 48 ly` | `$81.12` | `42.250 đ` / `2.028.000 đ` | Có PO nhập thùng, đơn bán và đơn nháp hủy |
| `LNS_F2003` | `HOANG LINH BIOTECH` | Trà cốm gừng đông trùng hạ thảo (20 stick) | `Hộp 20 stick` (`UNIT`) | `Thùng 35 hộp` | `$199.15` | `142.250 đ` / `4.978.750 đ` | Phát sinh tuần thấp điểm W6 & cao điểm W10 |
| `LNS_F2014` | `JAYON TREE` | Hồng sâm linh chi táo đỏ 5 Mini Box (30 sticks) | `Hộp 30 stick` (`UNIT`) | `Thùng 10 hộp` | `$252.90` | `632.250 đ` / `6.322.500 đ` | **SKU tồn đứng yên:** đầu kỳ `10`, 0 biến động trong 12w |
| `LNS_F2015` | `JAYON TREE` | Hồng sâm linh chi táo đỏ 2 Mini Box (12 sticks) | `Hộp 12 stick` (`UNIT`) | `Thùng 10 hộp` | `$116.90` | `292.250 đ` / `2.922.500 đ` | **SKU ngừng bán:** bán `6` ở W1 rồi `is_active = false`, còn `14` |
| `LNS269` | `JAYON TREE` | Thạch collagen táo đỏ (15 gói) | `Hộp 15 stick` (`UNIT`) | `Thùng 30 hộp` | `$284.70` | `237.250 đ` / `7.117.500 đ` | Bán sàn W8 & có nháp đủ tồn |
| `LNS259` | `MEIZAN` | Nui thẳng cao cấp Meizan 400g | `Gói` (`PACK`) | `Thùng 12 gói` | `$35.88` | `74.750 đ` / `897.000 đ` | **Luồng nhập thùng – bán gói:** nhận `Thùng 12 gói`, bán `Gói`, có PO nhận 1 phần |
| `LNS260` | `MEIZAN` | Bún tươi Meizan 300g | `Gói` (`PACK`) | `Thùng 24 gói` | `$52.56` | `54.750 đ` / `1.314.000 đ` | Nhập `Thùng 24 gói` bù thiếu cho đơn `Gói`, có trả hỏng `D=2` chờ duyệt hủy |
| `LNS264` | `MEIZAN` | Mì trứng cao cấp sợi nhỏ Meizan 500g | `Gói` (`PACK`) | `Thùng 12 gói` | `$35.88` | `74.750 đ` / `897.000 đ` | Đơn `PACKING` bị chặn do cách ly `Q=3` (`X3`), dưới ngưỡng & có PO chờ duyệt |
| `LNS274` | `MEIZAN` | Bột chiên giòn Meizan 1 kg | `Gói` (`PACK`) | `Thùng 10 gói` | `$36.90` | `92.250 đ` / `922.500 đ` | Có ca trả hàng hỗn hợp `R1→R2` (2 tốt, 1 hỏng đã hủy) |
| `LNS246` | `NAM DUONG` | Tương ớt Nam Dương Sriracha 830g (29.27 oz) | `Chai` (`BOTTLE`) | `Thùng 12 chai` | `$47.88` | `99.750 đ` / `1.197.000 đ` | Nhập thùng, bán chai/thùng, có hóa đơn void qua tháng (`30/11 → 01/12`) |
| `LNS247` | `NAM DUONG` | Tương ớt Nam Dương Sriracha 480g (16.93 oz) | `Chai` (`BOTTLE`) | `Thùng 12 chai` | `$29.88` | `62.250 đ` / `747.000 đ` | Có void trong kỳ (W9), dưới ngưỡng nhập & có nháp thiếu hàng |

```powershell
Set-Location 'F:\SonDoongLab\oms-app'
# Tạo DB riêng oms_sdl_demo_12w, chạy migration và sinh dữ liệu mô phỏng 12 tuần (12 SKU PDF)
# OMS_DEMO_REF_DATE đổi ngày mốc. OMS_DEMO_SEED chỉ đổi lựa chọn hãng giao của đơn sàn; số lượng theo kịch bản cố định.
npm run demo:12w:setup
# Nếu muốn tạo lại từ đầu DB demo đang có phiên bản cũ:
npm run demo:12w:reset

# Khởi chạy web demo trỏ tới oms_sdl_demo_12w tại http://127.0.0.1:3002 (cần đã chạy `npm run build` trước)
npm run demo:12w:start
```

**Kỳ nên mở trên `/bao-cao` khi demo:** Các nút chọn nhanh tính theo ngày thực tế. Để xem lại đúng bộ demo mặc định, chọn Từ/Đến ngày như dưới đây.
1. **`12 tuần` (`2026-09-21` → `2026-12-09`, Theo tuần):** xem đủ `38` đơn bán (`Bán sỉ: 20`, `Đơn sàn: 18`), giá trị hóa đơn còn hiệu lực `27.721.750 đ` (`30` hóa đơn), tuần không phát sinh `W4` (`2026-10-12`), hai tuần cao điểm `W8` & `W10`, PO nhận 2 đợt theo thùng, thiếu hàng rồi mua bù theo thùng bán theo gói, hủy đơn, trả hàng tốt/hỏng, SKU ngừng bán còn tồn (`LNS_F2015`) và SKU đứng yên (`LNS_F2014`).
2. **`Tháng trước` (`last_month`):** kiểm chứng hóa đơn `LNS246` phát hành ngày `30/11` bị void ngày `01/12` vẫn giữ ở tháng trước, trong khi cụm **Đang cần xử lý (`Hiện tại – không đổi theo kỳ`)** giữ nguyên.
3. **`Tuần này` (`this_week`):** kiểm tra dữ liệu kỳ mở (`Tính đến ...`) và các đơn phát sinh hôm nay (`LNS246`, `LNS259`).
4. **Kiểm tra luồng nhập theo thùng – bán theo gói (`LNS259`):** mở `/sku/LNS259` để thấy các phiếu nhập `GR-0003`..`GR-0010` ghi bằng **`Thùng 12 gói`** (quy đổi `+12/+24/+36 gói` vào `ON_HAND`), trong khi các đơn bán `SO-0004`, `SO-0007`, `SO-0012`, `SO-0014`, `SO-0021`, `SO-0032` xuất bán bằng **`Gói`**.

### Hướng dẫn demo 3 vai trò

1. **Sales Staff:** chọn **Sales Staff** ở góc trên → trên `/`, kiểm tra 4 thẻ KPI (`Nháp đủ tồn`, `Nháp thiếu hàng`, `Đã xác nhận thiếu giữ`, `Đơn mới hôm nay`), bấm vào từng thẻ để mở đúng danh sách đã lọc/phân trang, thử tìm `LNS259` hoặc `LNS246` và thấy KPI toàn kho không đổi. Thử mở `/bao-cao` hoặc `/bao-cao/xuat` → bị chặn về `/` / nhận HTTP `403`.
2. **Warehouse Staff:** chuyển sang **Warehouse Staff** → trên `/`, ưu tiên hiển thị `Đơn cần giữ bù` (`LNS264`), `Đơn chờ soạn`, `Sẵn sàng bàn giao`, `PO chờ nhận` (gồm PO `LNS259` đã nhận `1/3 Thùng 12 gói` và PO `LNS217` chờ nhận `2 Thùng 24 lon`) và cảnh báo dưới ngưỡng (không hiển thị số tiền VND trên trang Kho). Thử mở `/bao-cao` → bị chuyển về `/`.
3. **Admin/Manager:** chuyển sang **Admin/Manager** → trên `/`, xem `PO chờ duyệt` (`LNS264`, `LNS247`), `Hồ sơ chờ duyệt hủy` (tách `Q`: `LNS264` và `D`: `LNS260`), `SO bị chặn bàn giao`, `SKU lệch sổ` và bấm **Xem báo cáo tuần/tháng** sang `/bao-cao`. Trên tab **Điều hành**, đổi giữa `Đơn bán` và `Luồng kho` (chọn `gói` / `chai` / `đơn vị` / 1 SKU như `LNS259`), bật **Xem bảng số liệu**, bấm một cột trên biểu đồ để mở chi tiết chứng từ. Trên tab **Nhập–xuất–tồn**, bấm một mã SKU để mở `/sku/[sku]?from=...&to=...&bucket=ON_HAND#nhat-ky` (lọc đúng nhật ký trong khi **Đối chiếu sổ kho** vẫn đối soát toàn lịch sử) và bấm **Xuất CSV** (`/bao-cao/xuat`).

### Kết quả kiểm thử và đối soát số liệu thực tế

- `npm run typecheck`: **PASS** (0 lỗi TypeScript).
- `npm run build`: **PASS** (build production thành công cho `/`, `/bao-cao`, `/bao-cao/xuat`, `/sku/[sku]`).
- `npm run test:m6:local`: **PASS** (toàn bộ DB guard, migration nâng cấp M4/M5/M6, `db:verify`, `test:v0`, `test:m4:db`, `test:m5:db`, `test:m6:db`, `test:m4:ui`, `test:m5:ui` gồm `slowui`, `test:m6:ui` và đối chiếu sổ kho 0/0/0/0 trên PostgreSQL tạm cô lập; mã app không thay đổi khi cập nhật dữ liệu demo 12 SKU).
- `npm run test:reports:local`: **PASS** trên PostgreSQL tạm cô lập và Microsoft Edge (desktop `1440×900` và mobile `390×844`):
  - `test:reports:db`: giữ nguyên và xác minh toàn bộ ca tính tay (`TST-A`, `TST-B`, `TST-STILL`, `TST-ZERO`, `TST-CSV`), biên múi giờ VN (`23:59:59.900+07` / `00:00:00+07`), hóa đơn void qua tháng, `31` nháp đủ tồn, đơn nhiều dòng cùng SKU, đơn bị chặn 2 dòng tính `1` đơn, kỳ trống, phát hiện lệch `R` độc lập; đồng thời xác minh bộ demo 12 tuần khớp đúng **12 SKU PDF**, hệ số quy đổi thùng, **luồng nhập thùng (`Thùng 12 gói`/`Thùng 24 gói`) – bán gói (`Gói`)** và đối chiếu sổ `12 SKU = 0/0/0/0`.
  - `test:reports:ui`: kiểm tra 3 context vai trò riêng, chặn `/bao-cao` và `/bao-cao/xuat` (`403`) cho Sales/Kho, đổi vai ngay trên `/bao-cao`, biểu đồ native + bảng số thay thế + drill-down, lọc nhật ký SKU giữ nguyên đối chiếu toàn lịch sử và tải CSV có UTF-8 BOM + chống Excel formula injection.
- **Đối soát thực tế từ chứng từ → sổ kho → báo cáo → CSV:**
  - **Bộ kiểm thử tính tay (`TST-A`, kỳ `2026-11-01` → `2026-11-30`):** đầu kỳ `10` (`STOCK_IN`), nhập tháng 11 `4 + 2 = +6`, hoàn tốt `+1` (kèm hoàn hỏng `1` vào `RETURNED_DAMAGED` không cộng `ON_HAND`), xuất `−4`, hủy hỏng tại kho `−2` (`QUARANTINE` giảm tương ứng không trừ `ON_HAND` lần hai) → số dư SQL `on_hand_qty = 11`, bảng NXT & CSV khớp `10,6,1,4,2,11`.
  - **Bộ demo 12 tuần (`oms_sdl_demo_12w`, kỳ `2026-09-21` → `2026-12-09`):**
    - `LNS259` (**Nui Meizan 400g · nhập `Thùng 12 gói`, bán `Gói`**): mở `24` (`2` thùng trước kỳ) + nhập mua `108` (`9` thùng qua `GR-0004`, `GR-0005`, `GR-0007`, `GR-0009`, `GR-0010`) + hoàn tốt `2` − xuất bán `59` (gồm các đơn bán theo `Gói`) − hủy kho `2` = cuối kỳ **`73 gói`** (dòng CSV: `2026-09-21,2026-12-09,LNS259,Nui thẳng cao cấp Meizan 400g,Đang bán,gói,24,108,2,59,2,73`).
    - `LNS246` (**Tương ớt Sriracha 830g · `Thùng 12 chai` → `Chai`**): `48 + 60 + 2 − 44 − 4 = 62 chai`.
