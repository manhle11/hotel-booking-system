# Xử lý ticket chất lượng qua quản lý

1. Quản lý xem trang **Khía cạnh**, chọn kỳ và đọc các phản ánh tiêu cực.
2. Chọn **Tạo ticket cho khía cạnh**, đặt tên vấn đề cụ thể và chọn các review
   cùng vấn đề. Có thể chọn tối đa 50 review, kể cả qua nhiều trang.
   Bộ phận được xác định theo khía cạnh. Cũng có thể tạo ticket từ trang
   **Ticket**, chọn bộ phận nếu vấn đề chưa có khía cạnh phù hợp.
3. Ghi đầu mối liên hệ (ví dụ: trưởng ca buồng phòng tầng 3) và hạn xử lý theo
   giờ Việt Nam. Đầu mối không cần tài khoản trên web. Người phụ trách có
   tài khoản vẫn có thể được quản lý chọn như trước.
4. Sau khi trao đổi qua điện thoại hoặc trực tiếp, quản lý chuyển ticket từ
   **Mới** sang **Đang xử lý**. Nhân viên xử lý và báo lại bên ngoài web.
5. Quản lý ghi **Kết quả xử lý** và **Xác nhận kết quả kiểm tra**, sau đó lưu
   trạng thái **Đã xử lý**. Nguyên nhân gốc là tùy chọn. Xác nhận có thể dựa
   trên kiểm tra thực tế, trưởng bộ phận hoặc khách còn lưu trú.

Quản lý và trưởng bộ phận có quyền trong phạm vi hiện có cập nhật ticket;
`QM_STAFF` chỉ xem ticket được giao. Quyền đọc review liên quan vẫn được
giới hạn theo bộ phận và ticket được giao.

## Sau khi hoàn tất

- Giữ nguyên review, nhãn cảm xúc và công thức điểm. Hoàn tất ticket không
  xóa phản ánh tiêu cực hoặc cộng điểm cho khía cạnh.
- Lưu thời điểm hoàn tất, kết quả và cách xác nhận trong lịch sử. Có thể
  tiếp tục xem điểm trước/sau xử lý tại trang khía cạnh.
- Nếu xử lý chưa đạt, quản lý chuyển lại **Đang xử lý**. Hệ thống xóa xác
  nhận hiện tại và yêu cầu xác nhận mới khi hoàn tất lần tiếp theo; xác nhận
  trước đó vẫn nằm trong dòng thời gian.
- Bảng chỉ có ba cột. Ticket `CLOSED` từ dữ liệu cũ được hiển thị cùng cột
  **Đã xử lý**. Trường hợp đóng do AI gắn nhãn sai vẫn có nhãn riêng và thao
  tác sửa nhãn riêng.

Các luật tạo ticket tự động hiện có được giữ nguyên. Khi chọn review đã có
ticket, giao diện hiển thị thông tin này để quản lý đối chiếu. Tạo một ticket
cho nhiều review không tự đóng hoặc gộp các ticket cũ, không tự sửa nội dung
hay nhãn của review.

Migration `V202612171400__manager_quality_ticket_workflow.sql` bổ sung đầu mối
liên hệ, xác nhận kiểm tra và bảng liên kết nhiều review. Không chuyển trạng
thái hoặc sửa điểm của dữ liệu cũ. Backend áp dụng migration bằng Flyway khi
khởi động lại; cần chạy phiên bản backend mới cùng frontend mới.
