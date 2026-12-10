# SDL OMS

Web app quản lý đơn bán sỉ, đơn sàn TMĐT và tồn kho cho dự án Son Doong Lab (MVP 1.0), viết bằng Next.js (App Router), TypeScript và PostgreSQL.

- Bản live (UAT): [https://sdl-oms-xi.vercel.app](https://sdl-oms-xi.vercel.app)
- Báo cáo dự án MVP 1.0: [`Report_SDL_OMS_MVP1.0.pdf`](./Report_SDL_OMS_MVP1.0.pdf)
- Kế hoạch chuyển đổi số: [`SDL_OMS_Digital_Transformation_Action_Plan.pdf`](./SDL_OMS_Digital_Transformation_Action_Plan.pdf)
- Quy tắc nghiệp vụ: [`OMS_Business_Flow_Revised/05_Business_Rules.md`](./OMS_Business_Flow_Revised/05_Business_Rules.md)
- Dựng và chạy kiểm thử local: [`oms-app/README.md`](./oms-app/README.md)

## Nghiệp vụ theo vai trò

Ba vai trò làm việc trên cùng dữ liệu tồn kho theo SKU (quy đổi mọi quy cách Thùng, Lốc, Lẻ về đơn vị cơ sở):

- **Sales Staff**: tra Catalogue và lượng còn bán được, tạo đơn bán sỉ hoặc đơn sàn TMĐT. Đơn đủ hàng khi xác nhận sẽ giữ tồn và phát hành một Hóa đơn (Invoice) có mẫu in A4; đơn thiếu hàng được lưu nháp để chờ kho nhập thêm.
- **Warehouse Staff**: soạn đơn (`Packing`), bàn giao vận chuyển kèm Phiếu xuất kho A4, theo dõi mặt hàng xuống dưới ngưỡng nhập và lượng hàng đang về để lập đơn mua (PO), nhận hàng một hoặc nhiều đợt (GR), ghi cách ly hàng hỏng, nhận hàng trả sau xuất và giữ bù tồn cho đơn thiếu giữ.
- **Admin/Manager**: xem tổng quan đơn hàng hai kênh theo kỳ, duyệt hoặc trả sửa PO, duyệt hủy hàng hỏng, đối soát Nhập - Xuất - Tồn cùng 4 số dư (`H / R / Q / D`) với nhật ký biến động kho và xuất báo cáo Excel (`.xlsx`) hoặc CSV.

## Dùng thử bản live

Mở [https://sdl-oms-xi.vercel.app](https://sdl-oms-xi.vercel.app) trực tiếp trên trình duyệt:

- Chọn nhanh giữa `Admin/Manager`, `Sales Staff` và `Warehouse Staff` ở góc trên bên trái (chế độ demo không yêu cầu đăng nhập).
- DB live đã nạp sẵn bộ dữ liệu mẫu 12 tuần (`21/09/2026 - 09/12/2026`) gồm 12 SKU thực phẩm, 38 đơn bán hai kênh, các đợt nhập theo thùng - xuất theo lẻ, đơn nháp chờ hàng và hồ sơ hàng hỏng.
- Khi đang chọn vai trò `Admin/Manager`, có thể bấm `Reset demo` ở cuối thanh menu trái để đưa toàn bộ số liệu về lại trạng thái mẫu ban đầu.

## Sơ đồ luồng và dữ liệu

Luồng bán hàng, xuất kho và đặt nhập bổ sung:

![Quy trình nghiệp vụ chính](./OMS_Business_Flow_Revised/07_Main_Business_Flow_Swimlane.png)

Xử lý hàng hỏng tại kho, khách trả hàng và hủy đơn trước xuất:

![Quy trình xử lý ngoại lệ](./OMS_Business_Flow_Revised/08_Exception_Damage_Return_Flow.png)

Sơ đồ quan hệ thực thể (ERD):

![Sơ đồ ERD](./OMS_Business_Flow_Revised/06_OMS_ERD.png)

## Chạy local

Cần Node.js 22.x và npm trên Windows x64 (PostgreSQL portable tự tải khi cài dependencies, không cần Docker):

```powershell
Set-Location oms-app
npm ci
npm run db:start
npm run db:migrate
npm run db:seed
npm run dev
```

Mở `http://localhost:3000`. Chi tiết biến môi trường và các bộ test hồi quy xem trong [`oms-app/README.md`](./oms-app/README.md).
