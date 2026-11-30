package com.hanbay.hotel.quality.exception;

import com.hanbay.hotel.common.exception.DomainException;
import org.springframework.http.HttpStatus;

public class QualityException extends DomainException {
    public QualityException(String code, String message, HttpStatus status) {
        super(code, message, status);
    }

    public static QualityException invalid(String message) {
        return new QualityException("QM_VALIDATION", message, HttpStatus.BAD_REQUEST);
    }

    public static QualityException missing() {
        return new QualityException(
                "QM_NOT_FOUND", "Không tìm thấy dữ liệu chất lượng trong phạm vi truy cập", HttpStatus.NOT_FOUND);
    }

    public static QualityException forbidden() {
        return new QualityException(
                "AUTH_FORBIDDEN", "Bạn không có quyền thực hiện thao tác chất lượng này", HttpStatus.FORBIDDEN);
    }

    public static QualityException conflict() {
        return new QualityException(
                "QM_CONFLICT",
                "Dữ liệu đã thay đổi hoặc yêu cầu đã được xử lý. Vui lòng tải lại.",
                HttpStatus.CONFLICT);
    }
}
