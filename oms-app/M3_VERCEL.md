# M3 · Preview SDL OMS với Vercel và Supabase (0 USD)

| Hạng mục | Cấu hình |
|---|---|
| Web | Vercel **Hobby**, preset **Next.js**, Node `22.x`, Functions tại Singapore (`sin1`), HTTPS mặc định `vercel.app` |
| Database | Một project **Supabase Free** riêng, Singapore (`ap-southeast-1`), 500 MB DB và 5 GB egress |

Phù hợp cho demo cá nhân, phi thương mại trong hạn mức Free. Không nâng gói, không thêm phương thức thanh toán, không mua add-on. Supabase Free có tối đa hai project hoạt động và có thể tạm dừng sau một tuần không hoạt động; mở lại DB từ Dashboard trước buổi demo nếu cần. Vercel chạy Next.js qua Functions; lượt đầu vẫn có thể chậm do cold start. Khi chạm hạn mức Hobby, chờ quota mở lại hoặc dừng preview. Chưa tạo tài nguyên, cấp quyền GitHub hay deploy.

Đã đối chiếu [Vercel Hobby](https://vercel.com/docs/plans/hobby), [quy tắc repo private](https://vercel.com/docs/deployments/troubleshoot-project-collaboration), [vùng Vercel](https://vercel.com/docs/regions), [Supabase Free](https://supabase.com/pricing) và [kết nối PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres) ngày 09/12/2026. Repo `MarcusCyborg/sdl-oms` là repo private của tài khoản cá nhân. Chủ scope Hobby dùng GitHub `MarcusCyborg` làm Login Connection; trên Hobby, tác giả commit của repo private phải khớp chủ scope. Chỉ cấp Vercel GitHub App quyền vào repo này, sau khi duyệt.

1. Tạo một Supabase project **Free** riêng tại Singapore. [Tắt Data API](https://supabase.com/docs/guides/api/securing-your-api#disable-the-data-api) vì ứng dụng dùng PostgreSQL trực tiếp. Lấy hai URL của **Shared Pooler** trong **Connect**: **Session** (cổng `5432`) cho migration/seed/kiểm từ máy quản trị, **Transaction** (cổng `6543`) dành cho web Next.js. Các truy vấn V0 không dùng prepared statement có tên. Lấy [CA certificate](https://supabase.com/docs/guides/platform/ssl-enforcement) và Project Reference ID từ Dashboard. Bật SSL enforcement cho project preview.
2. Tại `oms-app/` trên checkout của SHA được duyệt, dùng Node `22.x`, chạy `npm ci --include=dev` và `npm run build`. Sau đó mở PowerShell 7 riêng tại `oms-app/` để chuẩn bị DB **trước khi deploy**. Không ghi URL kết nối vào repo hoặc lịch sử lệnh; giữ CA ngoài repo và đóng cửa sổ PowerShell sau khi kiểm xong.

   ```powershell
   $env:DATABASE_URL = Read-Host -MaskInput 'Supabase Session pooler URL có sslmode=verify-full'
   $env:NODE_EXTRA_CA_CERTS = Read-Host 'Đường dẫn tuyệt đối tới CA certificate đã tải'
   $env:OMS_PREVIEW_PROJECT_REF = Read-Host 'Project Reference ID từ Dashboard'
   npm run db:preview:check && npm run db:migrate && npm run db:seed && npm run db:verify
   ```

   Bước kiểm đối chiếu tên người dùng pooler với Project Reference ID và xác nhận database `postgres` sau khi kết nối. Seed chỉ chạy lúc khởi tạo. Khi cập nhật, chạy `db:preview:check → db:migrate → db:verify` trước khi phát hành. Không có seed/reset trong lệnh build hoặc khi web khởi động.
3. Import repo vào scope Hobby, **Production Branch** `main`, **Root Directory** `oms-app`, preset **Next.js**, **Function Region** Singapore (`sin1`). Project này chỉ phục vụ demo: dùng môi trường **Production** của riêng project để nhận một domain ổn định cho người thử. Vercel có thể build ngay khi import, nên kiểm tra `main` đang trỏ vào SHA được duyệt và nhập cấu hình trước khi bấm Deploy.

   | Trường | Cấu hình |
   |---|---|
   | Install Command | `npm ci --include=dev` |
   | Build Command | `test "$VERCEL_GIT_COMMIT_SHA" = "$OMS_PREVIEW_COMMIT" && npm run build` |
   | `DATABASE_URL` | Secret Production: URL **Transaction pooler** từ cùng project DB đã kiểm; dùng URL gốc, không thêm query string TLS. |
   | `DATABASE_CA_CERT` | Biến Production chứa nguyên văn PEM của CA tải về từ Supabase. App dùng CA này để kiểm chứng máy chủ DB. |
   | `OMS_PREVIEW_COMMIT` | SHA đầy đủ đã duyệt; cập nhật sau khi kiểm DB và trước khi deploy SHA khác. |
   | `VERCEL`, `VERCEL_GIT_COMMIT_SHA` | Bật **Automatically expose System Environment Variables** để Vercel cấp. |

   Vercel dùng runtime Next.js sẵn có, không cần Start Command hay cấu hình `PORT`. Lệnh `npm run start` trên máy vẫn bind `127.0.0.1`.
4. Đối chiếu SHA trong Deployment Details với GitHub. Mở domain Production `vercel.app` thực tế trong cửa sổ riêng tư; người thử không cần đăng nhập GitHub hoặc Vercel. Kiểm Admin/Manager, Sales và Kho đều thấy `S-NUOC`: H=10, R=Q=D=0, khả dụng=10, đang về=0. Mở `GR-OPEN-S` → `PO-OPEN-S` đã đóng, xác nhận đúng một dòng `+10`, tải lại vẫn giữ vai trò Kho. Có thể chạy `npm run test:v0` từ PowerShell ở bước 2 với `OMS_TEST_URL` đặt thành URL HTTPS thật. Chỉ ghi URL web, SHA, định danh project và kết quả; không ghi URL kết nối DB.

Đã kiểm trên Windows với Node `22.23.5` và DB PostgreSQL 18.7 biệt lập: cài từ lockfile, typecheck, build và hai lượt Playwright (mỗi lượt đạt 2/2 trên Edge). Một lượt chạy cấu hình local và một lượt dùng CA riêng để kết nối PostgreSQL qua TLS theo cấu hình Vercel. Bước kiểm URL quản trị từ chối sai project, sai cổng và thiếu TLS; nhận fixture hợp lệ với kết nối mô phỏng. Chưa kiểm bằng project Supabase, bản build Vercel hoặc URL HTTPS thật.
