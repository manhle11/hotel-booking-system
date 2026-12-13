# Sử dụng Quản lý chất lượng

Mở **Chất lượng** trong menu PMS. Bộ lọc ngày xuất hiện trên các màn hình
thống kê và được lưu trong địa chỉ trang để chia sẻ cùng kỳ.

Tài khoản `MANAGER` đang hoạt động và chưa được cấu hình quyền Quality riêng
mặc định có quyền `QM_MANAGER`. Mở **Chất lượng → Hộp thư review**, bấm
**Nhập review** ở góc trên bên phải để kiểm thử phân tích AI. Địa chỉ màn hình
là `/quality/reviews`. Comment khách gửi trong **Đánh giá hạng phòng** tại
`/management/reviews` được tự động đưa sang Quality với nguồn **Đánh giá PMS**.
Không cần nhập lại comment ở màn hình Chất lượng.

Khi bật Quality, worker mặc định mỗi 30 giây lấy tối đa 32 đánh giá chưa đồng
bộ, gồm cả dữ liệu đã có trước khi triển khai, rồi chạy phân tích AI. Hệ thống
giữ ngày đánh giá gốc, số sao, booking và phòng đã giao; che thông tin cá nhân
trước khi lưu vào Quality. Các đánh giá đã xóa trước lúc đồng bộ được bỏ qua.
Review chỉ có số sao vẫn được nhận và áp dụng luật điểm thấp mà không cần
gọi model. Với dữ liệu cũ, chọn khoảng ngày chứa ngày đánh giá gốc để xem
trên dashboard; hàng đợi lớn được xử lý qua nhiều lượt.

| Vai trò | Công việc |
| --- | --- |
| `QM_ADMIN` | Vận hành module, chỉnh danh mục khía cạnh, luật cảnh báo, email và theo dõi model. |
| `QM_MANAGER` | Xem toàn khách sạn, nhập review, xử lý ticket và xuất báo cáo. |
| `QM_DEPT_HEAD` | Theo dõi review, ticket, điểm và báo cáo thuộc bộ phận mình. |
| `QM_STAFF` | Mở **Ticket chất lượng** trong menu và xử lý ticket được giao. |

## Xem phản hồi và xác nhận nhãn

1. Mở **Tổng quan** để xem điểm chất lượng, số review, tỷ lệ tiêu cực và
   ticket quá hạn. Chọn một ô trên bản đồ nhiệt rồi mở chi tiết khía cạnh
   hoặc hộp thư của tuần đã chọn.
2. Trong **Hộp thư review**, lọc theo nguồn, số sao, bộ phận hoặc khía cạnh.
   Mở review để xem nhận xét, phòng, nhãn và ticket liên quan.
3. Kiểm tra các nhãn có viền nét đứt và chữ **Cần xác nhận**. Dùng **Sửa nhãn**
   nếu cảm xúc thực tế khác kết quả model. Lưu bản nháp phản hồi trong phần
   chi tiết để xem lại trước khi liên hệ khách.
4. Tạo ticket từ review khi cần chuyển thêm việc cho một bộ phận. Số sao thấp
   và các quy tắc đã bật có thể tạo ticket tự động.

## Xử lý ticket

1. Mở **Ticket**, chọn Kanban hoặc bảng. Dùng mức độ nghiêm trọng và đồng hồ
   SLA để ưu tiên. Ticket đổi màu khi còn dưới 4 giờ.
2. Mở một ticket để xem review gốc và nhật ký. Quản lý hoặc trưởng bộ phận có
   quyền chọn người phụ trách trong bộ phận của ticket.
3. Chuyển sang **Đang xử lý**. Khi khắc phục xong, điền **Nguyên nhân gốc** và
   **Biện pháp khắc phục**, chọn **Đã xử lý** rồi bấm **Lưu xử lý**.
4. Dùng mục **Bình luận** để ghi lại lần kiểm tra hoặc bàn giao. Quản lý có
   thể đóng hoặc mở lại ticket đã xử lý theo quy trình của khách sạn.

## Theo dõi sau khi xử lý

- **Khía cạnh** hiển thị xu hướng tuần, phân bố cảm xúc, review liên quan và
  điểm trong 30 ngày trước và sau ngày xử lý ticket. Dấu gạch ngang biểu
  thị cửa sổ thời gian chưa có nhãn.
- **Theo phòng** sắp phòng theo tầng. Cờ **Cần kiểm tra** xuất hiện khi phòng
  có ít nhất ba review phàn nàn trong 30 ngày gần nhất.
  Bấm vào một phòng để đọc đầy đủ bình luận, số sao và kết quả phân tích AI
  ngay trong bảng bên cạnh. Danh sách chỉ lấy bình luận của phòng đó trong
  khoảng ngày đang chọn; có phân trang khi nhiều hơn 15 bình luận.
  Bấm **Xem chi tiết và ticket** dưới bình luận để xem nhãn và ticket liên
  quan. Đóng phần chi tiết sẽ quay lại danh sách bình luận của phòng.
- **Báo cáo** có mẫu tuần và tháng. Chọn kỳ, xem trước và tải **PDF**
  hoặc **Excel**. Tệp tải dùng cùng phạm vi với bản xem trước.
- **Cài đặt** cho phép `QM_ADMIN` sửa tên và bộ phận của khía cạnh, chỉnh
  luật cảnh báo và thử số lần khớp trong 30 ngày qua trước khi lưu.

## Khảo sát khách

Khi khách đã checkout và có địa chỉ email phù hợp, PMS có thể gửi liên kết
khảo sát một lần. Khách chọn tiếng Việt hoặc tiếng Anh, số sao, chủ đề gợi ý
và ghi nhận xét tự do. Sau khi gửi, trang hiển thị lời cảm ơn và review vào
hộp thư từ nguồn khảo sát.
