import { apiClient } from '../../../lib/axios';
import type { ApiResponse } from '../../../types/api';
import type { RefundFilters, RefundRequest, RefundRequestPage } from '../types/refund';
import type { RefundInformation } from '../types/refund';

export async function supplyRefundDestination(
  refundId: string,
  information: RefundInformation,
): Promise<RefundRequest> {
  return (
    await apiClient.post<ApiResponse<RefundRequest>>(
      `/payment-monitoring/refunds/${refundId}/destination`,
      information,
    )
  ).data.data;
}

export async function getPendingRefunds(
  page: number,
  size: number,
  sort?: string,
  filters: RefundFilters = {},
): Promise<RefundRequestPage> {
  const response = await apiClient.get<ApiResponse<RefundRequestPage>>(
    '/payment-monitoring/refunds',
    {
      params: {
        page,
        size,
        ...(sort ? { sort } : {}),
        ...filters,
        keyword: filters.keyword?.trim() || undefined,
      },
    },
  );
  return response.data.data;
}

export async function confirmRefund(
  refundId: string,
  bankReference: string,
): Promise<RefundRequest> {
  const response = await apiClient.post<ApiResponse<RefundRequest>>(
    `/payment-monitoring/refunds/${refundId}/confirm`,
    { bankReference },
  );
  return response.data.data;
}
