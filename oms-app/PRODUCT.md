# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js App Router, TypeScript, PostgreSQL.

## Users

- Quản lý: đối chiếu số dư theo SKU với sổ kho.
- Sales: tra quy cách, đơn giá và lượng còn bán được.
- Kho: tra tồn vật lý, hàng đang về và phiếu nhập; xem hàng chờ soạn.

## Product Purpose

Cung cấp một nguồn dữ liệu kho dùng chung. Từ SKU, người dùng có thể xem cả số dư hiện tại và chứng từ tạo ra biến động.

## Capabilities and Constraints

### Phạm vi V0 (lịch sử)

V0 là bản local bằng tiếng Việt, mở thẳng giao diện quản lý. Bộ chọn vai trò là một phiên demo, không đăng nhập và không ghi giao dịch. Chỉ tra cứu SKU, nhật ký, đơn mua và phiếu nhập đầu kỳ. Số dư thật lấy từ PostgreSQL; đơn bán mẫu để trống.

### Hiện trạng đến M6 và luồng mua bù X3 (local)

Ứng dụng hiện đã triển khai qua các mốc M1–M6 trên PostgreSQL và khép kín đường điều hướng mua bù / giữ bù X3:

- **Sales Staff**: tra catalogue, tạo/sửa đơn bán sỉ và đơn sàn, xác nhận toàn đơn (giữ tồn + cấp invoice), hủy đơn trước xuất, và là vai trò duy nhất chủ động mở lại đơn nháp thiếu hàng (Draft) sau khi nhập kho để xác nhận lại (S4–S5).
- **Warehouse Staff**: chuyển đơn Confirmed sang Packing, bàn giao vận chuyển (sinh phiếu xuất), nhận trả hàng sau xuất, báo hỏng & cách ly (Q), lập/trình/gửi PO, ghi nhận phiếu nhập nhiều đợt (GR), và chủ động bấm **Giữ bù tồn cho đơn** trên đơn thiếu giữ (R1–R2, P1–P3, X3). Nhận hàng không tự giữ tồn và không tự gắn cứng GR cho một SO cố định: từ GR, Kho xem danh sách đơn đang thiếu giữ có SKU thực nhận để mở đúng SO và giữ bù.
- **Admin/Manager**: đối chiếu bốn số dư (H/R/Q/D) với sổ kho, duyệt hoặc trả sửa PO, duyệt hủy hàng hỏng trong kho (Q) hoặc tại khu hoàn (D), xem **Tổng quan công việc** trên `/` và trang **Báo cáo quản trị** (`/bao-cao`, xuất CSV tại `/bao-cao/xuat`).
- **Tổng quan theo vai trò (`/`) và Báo cáo quản trị (`/bao-cao`)**: cùng một URL `/` hiển thị KPI và hàng đợi ưu tiên theo vai trò đang chọn (mọi KPI đều mở đúng danh sách đã lọc/phân trang; ô tìm kiếm SKU giữ nguyên KPI toàn kho). Chỉ `MANAGER` thấy mục sidebar **Báo cáo**, truy cập `/bao-cao` và xuất `/bao-cao/xuat` (Sales/Kho truy cập trực tiếp bị chuyển về `/` hoặc nhận `403`).
- **Vai trò demo so với đăng nhập thật**: chưa có xác thực danh tính người dùng thật; bộ chọn **Vai trò demo** lưu vai trò trong cookie phiên phía server giữa 3 bản ghi đại diện (`MANAGER`, `SALES`, `WAREHOUSE`). Mọi thao tác ghi và guard báo cáo kiểm tra vai trò đang chọn trên server (không dùng cho môi trường sản xuất khi chưa có xác thực danh tính).

Xem quy tắc đầy đủ tại [05_Business_Rules.md](../OMS_Business_Flow_Revised/05_Business_Rules.md); ma trận UAT và kế hoạch mốc lưu trong tài liệu workspace ngoài Git `07_Ke_hoach_trien_khai_OMS.md`.

## Evidence on Hand

Các tài liệu workspace ngoài Git (`08_Prompt_trien_khai_OMS_local.md`, `07_Ke_hoach_trien_khai_OMS.md`), quy tắc [05_Business_Rules.md](../OMS_Business_Flow_Revised/05_Business_Rules.md), ERD [06_OMS_ERD.mmd](../OMS_Business_Flow_Revised/06_OMS_ERD.mmd) và hướng dẫn chạy/tự đi X3 trong [README.md](./README.md).

## Accessibility & Inclusion

Dùng được bộ chọn vai trò bằng bàn phím; hiển thị số liệu và đường dẫn chứng từ ở desktop và màn hình hẹp.
