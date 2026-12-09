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
