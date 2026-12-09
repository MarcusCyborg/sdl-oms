# M3 · Phương án preview SDL OMS trên Render

Chờ chủ dự án duyệt trước khi cấp quyền GitHub, tạo dịch vụ hoặc triển khai. Preview dùng dữ liệu giả của V0. Web có HTTPS công khai; bộ chọn vai trò chỉ mô phỏng giao diện và không yêu cầu đăng nhập.

| Hạng mục | Cấu hình đề xuất | Chi phí dự kiến |
|---|---|---:|
| Workspace | Hobby, do chủ dự án sở hữu | 0 USD/tháng + tài nguyên |
| Web Service `sdl-oms-preview` | Singapore, Node native, `0.5c-512mb` trả phí, 1 instance, không gắn disk | 7 USD/tháng |
| Render Postgres `sdl-oms-preview-db` | Singapore, PostgreSQL 18, `0.1c-256mb`, database `oms_sdl_preview`, 1 GB lưu trữ, tắt tự tăng dung lượng | 6 USD/tháng + 0,30 USD/tháng |

**Tổng: khoảng 13,30 USD/tháng** khi giữ cả hai tài nguyên cả tháng, chưa gồm thuế hoặc vượt hạn mức workspace. Web trả phí không áp dụng sleep 15 phút của Free và hỗ trợ pre-deploy. Filesystem của web là tạm; PostgreSQL trả phí giữ dữ liệu qua các lần deploy/restart và không hết hạn 30 ngày như Free. Hobby có cửa sổ khôi phục DB 3 ngày; xuất dữ liệu nếu cần giữ lại trước khi xóa DB.

Đã đối chiếu [bảng giá](https://render.com/pricing), [vùng](https://render.com/docs/regions), [giới hạn Free](https://render.com/docs/free), [khôi phục Postgres](https://render.com/docs/postgresql-backups) và [quyền dùng pre-deploy](https://render.com/docs/deploys#pre-deploy-command) ngày 09/12/2026. Chưa xác nhận giá cuối và mức sử dụng trong workspace thực tế. Nếu Dashboard khác cấu hình hoặc dự toán trên, dừng để xác nhận lại.

1. Sau khi duyệt, chủ repo `MarcusCyborg` hoặc người có quyền quản trị repo cấp cho [Render GitHub App](https://render.com/docs/github) quyền với **chỉ** `MarcusCyborg/sdl-oms`. Chủ workspace Render cấp quyền quản lý tài nguyên và thanh toán nếu cần.
2. Tạo PostgreSQL preview riêng theo bảng, cùng vùng với web. Trong Dashboard, lấy **Internal Database URL** từ đúng DB vừa tạo; tắt truy cập PostgreSQL từ bên ngoài. Tạo Web Service từ nhánh `main`, đặt **Root Directory** là `oms-app`, **Runtime** là Node, **Auto-Deploy** là Off, **Health Check Path** là `/`. Trang này đọc PostgreSQL. Trước lần deploy đầu, kiểm tra đầu nhánh `main` là SHA đã duyệt vì Render bắt đầu build khi tạo Web Service. Các lần kế tiếp dùng **Manual Deploy → Deploy a specific commit**.
3. Khai báo môi trường trong Web Service. Không đưa thông tin kết nối vào Git, command, ảnh chụp hoặc log bàn giao.

   | Biến | Nơi cấp hoặc giá trị lấy từ đâu |
   |---|---|
   | `DATABASE_URL` | Secret: **Internal Database URL** của DB preview cùng vùng, từ mục **Connect**. |
   | `OMS_PREVIEW_DB_NAME` | Tên database hiển thị trên Dashboard của đúng DB preview. Dùng để đối chiếu trước khi ghi dữ liệu. |
   | `NODE_VERSION` | Ghim Node.js `22.23.5` trong Dashboard (repo yêu cầu Node ≥22, lockfile v3). |
   | `OMS_PREVIEW_COMMIT` | SHA đầy đủ của commit chuẩn bị preview đã duyệt. |
   | `RENDER_GIT_COMMIT`, `PORT`, `NODE_ENV` | Render cấp tự động; `NODE_ENV` là `production` khi chạy web. |

4. Dùng các lệnh sau trong Dashboard; Render chạy theo thứ tự build → pre-deploy → start. Cài từ lockfile, kể cả phụ thuộc build; không chạy `db:start`/`db:stop` của PostgreSQL portable Windows.

   | Trường | Lệnh |
   |---|---|
   | Build Command | `test "$RENDER_GIT_COMMIT" = "$OMS_PREVIEW_COMMIT" && npm ci --include=dev && npm run build` |
   | Pre-Deploy Command cho lần đầu | `npm run db:preview:check && npm run db:migrate && npm run db:seed && npm run db:verify` |
   | Start Command | `npm run start:render` |

   `start:render` lắng nghe trên `0.0.0.0` và Next.js nhận `PORT` từ Render. `npm run start` ở local vẫn bind `127.0.0.1`. Sau lần khởi tạo đã đạt, đổi pre-deploy của các lần phát hành kế tiếp thành `npm run db:preview:check && npm run db:migrate && npm run db:verify`. Seed có phiên bản và chỉ dùng khi khởi tạo; start/restart không seed hay reset DB.
5. Đối chiếu SHA trong **Events** của lần deploy với GitHub; trong log pre-deploy, đối chiếu tên DB với bản ghi Dashboard, migration `001`, seed `v0-opening-001`, đúng một `GR-OPEN-S` và một dòng `+10`. Chỉ ghi tên DB, SHA và số kiểm, không ghi URL kết nối.
6. Khi Web Service báo Live, mở **URL HTTPS thật** trong cửa sổ riêng tư. Phiên mới vào Admin/Manager; chuyển Sales và Kho, tìm `S-NUOC` ở cả ba: H=10, R=Q=D=0, khả dụng=10, đang về=0. Mở `GR-OPEN-S` → `PO-OPEN-S` đã đóng, quay lại nhật ký có một dòng `+10`; tải lại vẫn giữ vai trò Kho. Kiểm lại DB preview và ghi URL, SHA, các số thực đo. Chỉ khi cả web và PostgreSQL đạt mới đánh dấu xong M3.

Đã diễn tập trên Windows với Node `22.23.5`, npm `10.9.9` và DB PostgreSQL 18.7 trống trong cluster thử: cài/build đạt, kiểm DB đích từ chối tên sai, chuỗi pre-deploy đạt, web lắng nghe trên `0.0.0.0` theo `PORT` và Playwright đạt 2/2. Chạy lại bước phát hành với DB đã có seed cũng đạt. Chưa chạy trên Render hoặc kiểm qua HTTPS.
