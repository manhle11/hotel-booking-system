# Xử lý ticket chất lượng qua quản lý

## Quản lý theo khía cạnh

Trang **Khía cạnh** hiển thị danh sách đầy đủ tên khía cạnh, số phản ánh tiêu
cực và số ticket còn cần xử lý. Mặc định sắp theo số phản ánh tiêu cực trong
kỳ, tự mở khía cạnh đầu tiên. Có thể tìm không dấu, lọc bộ phận, đổi sang
sắp theo điểm hoặc xem cả khía cạnh chưa có phản ánh.

- **Phản ánh**: đọc bình luận, xem phòng/nguồn/ngày, mở chi tiết để kiểm tra
  nhãn, chọn nhiều phản ánh cùng vấn đề và bấm **Tạo ticket chung**. Các lựa
  chọn được chuyển vào biểu mẫu tạo ticket, không phải chọn lại.
  Trong biểu mẫu, **Chọn tất cả phản ánh** chọn cả các trang khác trong cùng
  khía cạnh và kỳ đang xem. Nếu có hơn 50 phản ánh, nút đổi thành **Chọn tối
  đa 50 phản ánh**; giữ các lựa chọn hiện tại và bổ sung phản ánh mới nhất
  đến giới hạn. **Bỏ chọn tất cả** xóa lựa chọn mà không xóa bình luận.
- **Ticket cần xử lý**: xem cả ticket còn mở từ các kỳ trước, sắp mức độ cao
  trước rồi đến hạn sớm. Mở ticket và dùng **Quản lý khía cạnh** để quay lại.
- **Thống kê & hiệu quả**: xem xu hướng, phân bố cảm xúc, phòng được nhắc
  và so sánh điểm trước/sau khắc phục.

Số phản ánh được tính theo kỳ đã chọn; số ticket cần xử lý/quá hạn phản ánh
tình trạng hiện tại. Một bình luận có thể nhắc nhiều khía cạnh, một ticket
tổng hợp có thể liên quan nhiều khía cạnh; không cộng các số này để suy ra
số bình luận hoặc số ticket duy nhất của toàn khách sạn. Khía cạnh không
có dữ liệu có điểm trống, không được coi là điểm 0.

API đọc mới: `GET /api/v1/quality/aspects/summary?from=...&to=...`. API ticket
hỗ trợ `aspect` và `activeOnly=true`; khi không truyền ngày, lấy cả công việc
còn mở từ kỳ trước. Phân quyền Quality theo bộ phận vẫn được áp dụng.
Thay đổi giao diện này cần backend mới, không cần migration bổ sung.

## Các bước xử lý

1. Quản lý xem trang **Khía cạnh**, chọn kỳ và đọc các phản ánh tiêu cực.
2. Chọn **Tạo ticket cho vấn đề**, đặt tên vấn đề cụ thể và chọn các review
   cùng vấn đề. Có thể chọn tối đa 50 review, kể cả qua nhiều trang.
   Bộ phận được xác định theo khía cạnh. Cũng có thể tạo ticket từ trang
   **Ticket**, chọn bộ phận nếu vấn đề chưa có khía cạnh phù hợp.
3. Có thể chọn một mẫu **Gợi ý tên việc** theo khía cạnh, sau đó sửa hoặc thêm
   phòng/tầng nếu biết. Đây là mẫu tham khảo do quản lý lựa chọn, không phải
   kết luận tự động từ nội dung review. Ví dụ: **Kiểm tra tình trạng thoát
   nước nhà tắm** → **Kiểm tra thoát nước nhà tắm tầng 3**. Đặt hạn xử lý theo
   giờ Việt Nam. Biểu mẫu không yêu cầu đầu mối liên hệ và không hiển thị
   dòng bộ phận được chọn tự động; bộ phận vẫn được xác định theo khía cạnh.
4. Sau khi trao đổi qua điện thoại hoặc trực tiếp, quản lý chuyển ticket từ
   **Mới** sang **Đang xử lý**. Nhân viên xử lý và báo lại bên ngoài web.
5. Quản lý nhập **Kết quả xử lý**, sau đó lưu trạng thái **Đã xử lý**.
   Form chỉ có trạng thái và kết quả; không yêu cầu đầu mối, nguyên nhân gốc
   hoặc xác nhận kiểm tra riêng. Backend từ chối hoàn tất nếu kết quả để trống.

Quản lý và trưởng bộ phận có quyền trong phạm vi hiện có cập nhật ticket;
`QM_STAFF` chỉ xem ticket được giao. Quyền đọc review liên quan vẫn được
giới hạn theo bộ phận và ticket được giao.

Chi tiết ticket hiển thị review liên quan trong một khung, mỗi lần một review.
Có thể tìm theo nội dung/phòng, chọn review từ danh sách hoặc dùng nút trước/sau.
Mở nhãn và phản hồi bằng ngăn chi tiết ngay trên trang; việc duyệt review không
làm mất kết quả xử lý đang nhập. Bình luận dài được cuộn trong khung đọc.

## Sau khi hoàn tất

Ticket hoàn tất hiển thị ở chế độ xem: kết quả xử lý, người hoàn tất và thời
gian. Form chỉnh trạng thái/kết quả và form bình luận được ẩn. Quản lý dùng
nút **Mở lại xử lý** nếu lần khắc phục vừa rồi chưa đạt; thao tác này chuyển
sang **Đang xử lý**, giữ lịch sử cũ và yêu cầu kết quả mới khi hoàn tất.
Nếu vấn đề xảy ra ở một đợt sau, tạo ticket mới và ghi mã ticket cũ để tham chiếu.

- Giữ nguyên review, nhãn cảm xúc và công thức điểm. Hoàn tất ticket không
  xóa phản ánh tiêu cực hoặc cộng điểm cho khía cạnh.
- Lưu thời điểm hoàn tất và kết quả trong lịch sử. Có thể
  tiếp tục xem điểm trước/sau xử lý tại trang khía cạnh.
- Nếu xử lý chưa đạt, quản lý chuyển lại **Đang xử lý**. Hệ thống xóa kết
  quả hiện tại và yêu cầu nhập kết quả khi hoàn tất lần tiếp theo; kết quả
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
