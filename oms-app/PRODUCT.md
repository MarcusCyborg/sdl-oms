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

V0 là bản local bằng tiếng Việt, mở thẳng giao diện quản lý. Bộ chọn vai trò là một phiên demo, không đăng nhập và không ghi giao dịch. Chỉ tra cứu SKU, nhật ký, đơn mua và phiếu nhập đầu kỳ. Số dư thật lấy từ PostgreSQL; đơn bán mẫu để trống.

## Evidence on Hand

File `08_Prompt_trien_khai_OMS_local.md`, ca V0 trong kế hoạch 07, quy tắc 05 và ERD 06 tại workspace gốc.

## Accessibility & Inclusion

Dùng được bộ chọn vai trò bằng bàn phím; hiển thị số liệu và đường dẫn chứng từ ở desktop và màn hình hẹp.
