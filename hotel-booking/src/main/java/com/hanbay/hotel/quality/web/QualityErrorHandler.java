package com.hanbay.hotel.quality.web;

import com.hanbay.hotel.common.response.ApiErrorResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.TypeMismatchException;
import org.springframework.core.annotation.Order;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.HandlerMapping;

@Order(0)
@RestControllerAdvice(assignableTypes = {QualityController.class, QualityPublicController.class})
public class QualityErrorHandler {
    private static final Logger LOGGER = LoggerFactory.getLogger(QualityErrorHandler.class);

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiErrorResponse> handle(Exception error, HttpServletRequest request) {
        String path = String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        if (error instanceof QualityException quality) {
            return response(quality.getHttpStatus().value(), quality.getErrorCode(), quality.getMessage(), path);
        }
        if (error instanceof ErrorResponse http) {
            return response(
                    http.getStatusCode().value(), "QM_VALIDATION", "Dữ liệu yêu cầu chất lượng không hợp lệ", path);
        }
        if (error instanceof TypeMismatchException) {
            return response(HttpStatus.BAD_REQUEST.value(), "QM_VALIDATION", "Tham số không đúng định dạng", path);
        }
        LOGGER.atError()
                .addKeyValue("quality_event", "request_failed")
                .addKeyValue("endpoint", path)
                .addKeyValue("exception", error.getClass().getSimpleName())
                .log("Yêu cầu chất lượng thất bại");
        return response(
                HttpStatus.INTERNAL_SERVER_ERROR.value(),
                "INTERNAL_SERVER_ERROR",
                "Đã xảy ra lỗi không mong muốn",
                path);
    }

    private static ResponseEntity<ApiErrorResponse> response(int status, String code, String message, String path) {
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .header("Referrer-Policy", "no-referrer")
                .body(new ApiErrorResponse(code, message, path, Instant.now(), Map.of()));
    }
}
