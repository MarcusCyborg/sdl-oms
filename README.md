# SDL OMS

Web app quản lý đơn bán sỉ, đơn sàn và tồn kho cho dự án Son Doong Lab.

Bản local V0 đã có trong `oms-app/`, dùng Next.js, TypeScript và PostgreSQL. Có thể chuyển giữa Admin/Manager, Sales Staff và Warehouse Staff mà không cần đăng nhập, tra SKU và lần từ nhật ký kho tới phiếu nhập và đơn mua nguồn. Chưa có URL preview.

- [Dựng và kiểm ứng dụng local](oms-app/README.md).
- [Biên bản và kết quả xác minh V0](oms-app/V0.md).

- [Quy tắc nghiệp vụ](OMS_Business_Flow_Revised/05_Business_Rules.md): cách giữ hàng, xuất kho, nhận hàng và xử lý hàng hoàn.
- [Luồng tổng quan](OMS_Business_Flow_Revised/04_Overall_Business_Flow.mmd): từ đơn bán đến nhập bổ sung.
- [ERD](OMS_Business_Flow_Revised/06_OMS_ERD.svg): quan hệ giữa đơn bán, đơn mua, chứng từ và số dư kho.
