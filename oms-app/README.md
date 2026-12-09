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
