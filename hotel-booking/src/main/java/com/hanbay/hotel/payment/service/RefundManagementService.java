package com.hanbay.hotel.payment.service;

import com.hanbay.hotel.common.response.PageResponse;
import com.hanbay.hotel.payment.domain.PaymentRefundStatus;
import com.hanbay.hotel.payment.dto.request.ConfirmRefundRequest;
import com.hanbay.hotel.payment.dto.response.RefundRequestResponse;
import java.time.LocalDate;
import java.util.UUID;

public interface RefundManagementService {
    PageResponse<RefundRequestResponse> getPendingRefunds(int page, int size);

    PageResponse<RefundRequestResponse> getPendingRefunds(int page, int size, String sort);

    PageResponse<RefundRequestResponse> getRefunds(
            int page,
            int size,
            String sort,
            String keyword,
            PaymentRefundStatus status,
            LocalDate fromDate,
            LocalDate toDate);

    RefundRequestResponse confirmRefund(UUID refundId, ConfirmRefundRequest request);

    RefundRequestResponse supplyDestination(
            UUID refundId, com.hanbay.hotel.payment.dto.request.RefundInformationRequest request);
}
