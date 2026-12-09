# OMS — Quy tắc nghiệp vụ MVP

[Flow 04: Từ đơn bán đến bổ sung hàng trong kho](04_Overall_Business_Flow.mmd) dùng để trình bày với chủ doanh nghiệp. Các sơ đồ chi tiết bên dưới giải thích cùng quy trình cho nhóm triển khai.

## Bán hàng và xuất kho

Xem [Flow 01](01_Order_to_Cash_Stock_Out.mmd) và [vòng đời đơn hàng](03_Order_State_Machine.mmd). Cả hai kênh dùng chung tồn theo SKU; số lượng trên chứng từ quy đổi theo quy cách của từng SKU về đơn vị cơ sở. Đơn nháp thiếu hàng hiển thị số thiếu và không giữ hàng, không xuất invoice. Sau khi nhận thêm hàng hoặc sửa số lượng, Sales xác nhận lại toàn đơn.

Tồn khả dụng = On-hand − lượng cách ly trong kho − Reserved. Hàng giữ phải là hàng đủ điều kiện bán.

| Sự kiện | On-hand | Reserved | Chứng từ / trạng thái |
|---|---:|---:|---|
| Xác nhận đủ toàn đơn | Không đổi | + số lượng xác nhận | Confirmed; lập một invoice gắn với đơn |
| Hủy đơn đã xác nhận trước bàn giao | Không đổi | − lượng còn giữ | Cancelled; ghi nhận hủy invoice, giữ lịch sử |
| Bàn giao vận chuyển | − lượng xuất | − lượng xuất | Phiếu xuất gắn với đơn; Shipped |
| Giao thành công | Không đổi | Không đổi | Completed |

Kiểm tra đủ và giữ hàng trong cùng một giao dịch. Chỉ cho xuất khi đủ lượng giữ cho toàn đơn; xác nhận bàn giao lần hai không được tạo thêm phiếu hay trừ tồn lần hai.

Mỗi đơn bán có tối đa một invoice. Đơn nháp chưa có invoice; khi xác nhận đơn, hệ thống tự lập invoice ở trạng thái `Issued`. Hủy đơn trước bàn giao thì chuyển invoice đã lập sang `Void` và giữ bản ghi. Khi khách trả hàng sau xuất, giữ nguyên invoice gốc và liên kết phiếu trả với đơn bán. MVP không theo dõi thanh toán hoặc hoàn tiền.

## Nhập bổ sung, cách ly và hoàn hàng

Xem [Flow 02](02_Stock_In_Adjustment.mmd). Sau khi xuất kho, Kho kiểm tra `On-hand − lượng cách ly < ngưỡng của SKU` để cảnh báo nhập. Hàng tốt đã giữ cho đơn vẫn còn trong kho trước bàn giao, nên Kho không trừ Reserved khi xét ngưỡng này. Sales vẫn trừ Reserved khi kiểm tra tồn khả dụng để xác nhận đơn. Kho cũng có thể đặt thêm theo yêu cầu từ đơn nháp thiếu hàng.

Một đơn mua (PO) có thể nhận nhiều đợt. Mỗi dòng phiếu nhập gắn với dòng PO tương ứng. Duyệt hoặc gửi PO không làm tăng tồn; mỗi lần nhận chỉ ghi tăng theo lượng thực nhận, quy đổi về đơn vị cơ sở của SKU.

Trước khi đặt thêm, Kho xem **lượng đang về** của từng SKU: cộng phần còn chờ nhận (số đã đặt trừ tổng số đã nhận) của các dòng PO đã gửi nhà cung cấp và còn mở. Bỏ qua PO nháp, đã hủy hoặc đã đóng. Ví dụ: đặt 20 thùng, nhận 12 thì còn 8 thùng đang về; nếu đóng PO vì nhà cung cấp không giao tiếp thì 8 thùng này không còn được tính. Kho quyết định số lượng đặt thêm; Sales không được tính hàng đang về vào tồn khả dụng.

- Hỏng trong kho: ghi cách ly ngay. Nếu ảnh hưởng hàng đã giữ, chặn bàn giao; phân bổ lại hàng tốt hoặc giải phóng phần thiếu và báo Sales. Đơn chỉ được xuất khi đã giữ lại đủ hàng. Khi duyệt hủy, giảm đồng thời On-hand và lượng cách ly, nên tồn khả dụng không giảm thêm lần nữa.
- Hàng trả sau xuất: đối chiếu với đơn và phiếu xuất, ghi nhận theo số thực nhận. Phần bán được nhập lại đúng một lần. Phần hỏng được theo dõi riêng ngoài On-hand trong khu hàng hoàn chờ xử lý; khi hủy không ghi giảm On-hand. MVP mô tả trạng thái Returned ở cấp toàn đơn.
- Lịch sử kho theo SKU lưu thời điểm, loại nghiệp vụ, số lượng theo đơn vị cơ sở và chứng từ liên quan để kho đối chiếu số dư.

## Ca UAT đối chiếu nhanh

1. Bắt đầu với 10 unit tốt, xác nhận đơn sỉ 4: On-hand 10, Reserved 4, khả dụng 6; có một invoice.
2. Thử xác nhận đơn sàn 7: thiếu 1, vẫn Draft, chưa có invoice.
3. Bàn giao đơn sỉ: On-hand 6, Reserved 0, khả dụng 6. Giao thành công không đổi số dư.
4. Nhập thực tế 5: On-hand 11. Sales xác nhận lại đơn sàn 7: Reserved 7, khả dụng 4, lập invoice cho đơn sàn.
