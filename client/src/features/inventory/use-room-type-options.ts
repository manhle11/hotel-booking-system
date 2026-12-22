import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/axios';
import type { ApiResponse, PageResponse } from '../../types/api';
import type { ManagedRoomType } from './room-type-management-page';

export function useManagedRoomTypeOptions() {
  return useQuery({
    queryKey: ['managed-room-type-options'],
    queryFn: async () => {
      const all: ManagedRoomType[] = [];
      for (let page = 0; ; page++) {
        const response = (
          await apiClient.get<ApiResponse<PageResponse<ManagedRoomType>>>(
            '/management/room-types',
            { params: { page, size: 100 } },
          )
        ).data.data;
        all.push(...response.content);
        if (response.last || page + 1 >= response.totalPages) return all;
      }
    },
  });
}
