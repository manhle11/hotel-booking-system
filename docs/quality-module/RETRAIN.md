# Xuất phản hồi để hiệu chỉnh model ABSA

Dùng tỷ lệ `quality.aspect.corrected.ratio` cùng số lượng nhãn, độ chính xác
theo từng khía cạnh và phản hồi của người duyệt. Phân tích riêng lỗi do model,
thay đổi cách gán nhãn và thay đổi phân bố nội dung trước khi quyết định huấn
luyện lại.

## Xuất dữ liệu đã được xác nhận

Chạy từ máy được phép đọc database, với PostgreSQL service `quality_feedback_reader`
đã cấu hình bằng tài khoản chỉ đọc. Kết quả mỗi dòng là một cặp review–khía cạnh
đã được người dùng sửa. Giữ tệp trong khu vực dữ liệu nội bộ có kiểm soát truy cập.

```bash
umask 077
feedback_file=$(mktemp "${TMPDIR:-/tmp}/quality-feedback.XXXXXX")
PGSERVICE=quality_feedback_reader psql -X --quiet -v ON_ERROR_STOP=1 \
  > "$feedback_file" <<'SQL'
BEGIN READ ONLY;
COPY (
    SELECT dense_rank() OVER (ORDER BY r.id) AS review_group,
           r.text_clean,
           c.model_index,
           a.aspect_code,
           a.sentiment AS model_label,
           a.corrected_sentiment AS validated_label,
           a.model_version
    FROM qm_review_aspect a
    JOIN qm_review r ON r.id = a.review_id
    JOIN qm_aspect_catalog c ON c.code = a.aspect_code
    WHERE r.status = 'ANALYZED'
      AND a.corrected_sentiment IS NOT NULL
      AND btrim(r.text_clean) <> ''
    ORDER BY r.id, c.model_index
) TO STDOUT WITH (FORMAT CSV, HEADER TRUE);
COMMIT;
SQL
printf 'Tệp CSV: %s\n' "$feedback_file"
```

`review_group` là số nhóm trong lần xuất. Nó giữ các khía cạnh cùng review
trong một nhóm khi chia tập dữ liệu. Truy vấn dùng `text_clean` và bỏ các
định danh tài khoản, booking, email và người sửa. Rà soát lại các tên tự do
và dữ liệu cá nhân trong nội dung trước khi sử dụng; loại các dòng còn dữ
liệu nhận dạng. Giữ tệp xuất ngoài Git.

## Chuẩn bị và đánh giá

1. Gộp và chia train/dev/test theo review. Loại trùng nội dung giữa các tập.
2. Giữ `model_index` từ danh mục 34 khía cạnh và dùng `validated_label` làm
   nhãn giám sát. Các khía cạnh chưa được xác nhận cần được bỏ qua khi tính
   loss với nhãn một phần hoặc đưa đi gán nhãn đầy đủ. `NONE` là một nhãn
   hợp lệ khi người duyệt đã chọn rõ.
3. Giữ một tập kiểm thử có đủ khía cạnh, cảm xúc và review khó. So sánh
   macro-F1, recall tiêu cực và tỷ lệ nhãn dưới ngưỡng với checkpoint đang chạy.
   Dùng tập dev để điều chỉnh ngưỡng.
4. Đo lại tốc độ với 2 CPU và 2 GiB RAM. Chạy luồng ticket dựa trên đánh giá
   sao thấp và khía cạnh quan trọng với bộ nhãn mới.
5. Để đưa checkpoint mới lên staging, duyệt revision và custom code, kiểm
   tra checksum, xác nhận thứ tự nhãn và chạy lại kiểm thử end-to-end.
   Cập nhật lock và phiên bản Spring cùng đợt để health và worker nhận đúng model.

Xem [báo cáo hiệu chỉnh ban đầu](PHASE-1-REPORT.md) và
[kiểm thử model đã ghim](../../absa-service/README.md) để tái hiện mốc so sánh.
