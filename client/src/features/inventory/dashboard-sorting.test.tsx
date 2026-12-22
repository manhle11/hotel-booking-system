// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiClient } from '../../lib/axios';
import { DEFAULT_STAY_POLICY } from '../../hooks/use-stay-policy';
import { RoomManagementPage } from './room-management-page';
import { RoomTypeManagementPage } from './room-type-management-page';
import { MaintenancePage } from '../maintenance/pages/maintenance-page';
import { TodayDeparturesPage } from '../front-desk/pages/today-departures-page';
import { PaymentMonitoringPage } from '../payment/pages/payment-monitoring-page';
import { RefundRequestsPage } from '../payment/pages/refund-requests-page';
import { HousekeepingPage } from '../housekeeping/pages/housekeeping-page';

vi.mock('../../lib/axios', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../authentication/providers/auth-context', () => ({
  useAuth: () => ({ roles: ['MANAGER'] }),
}));

let client: QueryClient;
type ListParams = {
  page?: number;
  size?: number;
  sort?: string;
  search?: string;
  floor?: number;
  roomTypeId?: string;
  categoryId?: string;
  keyword?: string;
  status?: string;
};
beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
  vi.mocked(apiClient.get).mockImplementation(async (url, config) => {
    const params = (config?.params ?? {}) as ListParams;
    const data =
      url === '/stay-policy'
        ? DEFAULT_STAY_POLICY
        : String(url).endsWith('/amenities') || String(url).endsWith('/room-categories')
          ? []
          : {
              content: [],
              page: params.page ?? 0,
              size: params.size ?? 20,
              totalElements: 41,
              totalPages: 3,
              first: !params.page,
              last: true,
            };
    return { data: { data } } as never;
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});

const cases = [
  {
    Page: HousekeepingPage,
    path: '/housekeeping',
    endpoint: '/housekeeping/rooms',
    column: 'Tầng',
    key: 'floor',
  },
  {
    Page: RoomTypeManagementPage,
    path: '/management/room-types',
    endpoint: '/management/room-types',
    column: 'Giá cơ bản / đêm',
    key: 'basePrice',
  },
  {
    Page: RoomManagementPage,
    path: '/management/rooms',
    endpoint: '/management/rooms',
    column: 'Số phòng',
    key: 'roomNumber',
  },
  {
    Page: MaintenancePage,
    path: '/maintenance',
    endpoint: '/maintenance-requests',
    column: 'Ngày tạo',
    key: 'createdAt',
  },
  {
    Page: TodayDeparturesPage,
    path: '/front-desk/departures/today',
    endpoint: '/front-desk/departures/today',
    column: 'Thanh toán',
    key: 'outstandingAmount',
  },
  {
    Page: PaymentMonitoringPage,
    path: '/payment-monitoring/payments',
    endpoint: '/payment-monitoring/payments',
    column: 'Số tiền',
    key: 'amount',
  },
  {
    Page: PaymentMonitoringPage,
    path: '/payment-monitoring/webhook-events',
    endpoint: '/payment-monitoring/webhook-events',
    column: 'Tiếp nhận lúc',
    key: 'receivedAt',
  },
  {
    Page: RefundRequestsPage,
    path: '/payment-monitoring/refunds',
    endpoint: '/payment-monitoring/refunds',
    column: 'Yêu cầu lúc',
    key: 'requestedAt',
  },
];

function Navigation() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/payment-monitoring/webhook-events')}>Mở nhật ký</button>
      <button onClick={() => navigate('/payment-monitoring/payments')}>Mở giao dịch</button>
    </>
  );
}
function open(Page: typeof RoomManagementPage, path: string) {
  return render(
    <QueryClientProvider client={client}>
      <App>
        <MemoryRouter initialEntries={[path]}>
          <Navigation />
          <Page />
        </MemoryRouter>
      </App>
    </QueryClientProvider>,
  );
}

function latestParams(endpoint: string) {
  return vi
    .mocked(apiClient.get)
    .mock.calls.filter(([url]) => url === endpoint)
    .at(-1)?.[1]?.params as ListParams | undefined;
}

it.each(cases)(
  '$path sends server sorting, preserves it across pages, and resets the page when changing direction',
  async ({ Page, path, endpoint, column, key }) => {
    const { container } = open(Page, path);
    await waitFor(() => expect(latestParams(endpoint)?.page).toBe(0));
    expect(latestParams(endpoint)?.sort).toBeUndefined();
    const header = screen.getByRole('columnheader', { name: new RegExp(column) });
    expect(
      header.querySelectorAll('.ant-table-column-sorter-up, .ant-table-column-sorter-down'),
    ).toHaveLength(2);
    expect(screen.queryByRole('columnheader', { name: 'Thao tác' })?.className ?? '').not.toContain(
      'ant-table-column-has-sorters',
    );
    fireEvent.click(header);
    await waitFor(() =>
      expect(latestParams(endpoint)).toMatchObject({ page: 0, sort: `${key},asc` }),
    );
    expect(header.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(container.querySelector('.ant-pagination-item-2')!);
    await waitFor(() =>
      expect(latestParams(endpoint)).toMatchObject({ page: 1, sort: `${key},asc` }),
    );
    fireEvent.click(header);
    await waitFor(() =>
      expect(latestParams(endpoint)).toMatchObject({ page: 0, sort: `${key},desc` }),
    );
    expect(header.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(header);
    await waitFor(() => expect(header.hasAttribute('aria-sort')).toBe(false));
    // Clearing sorting can reuse the cached default request; there is no selected sorter.
    expect(
      container.querySelector(
        '.ant-table-column-sorter-up.active, .ant-table-column-sorter-down.active',
      ),
    ).toBeNull();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(apiClient.delete).not.toHaveBeenCalled();
  },
);

it('preserves monitoring filters during sorting and resets filters when using sidebar routes', async () => {
  open(PaymentMonitoringPage, '/payment-monitoring/payments');
  const endpoint = '/payment-monitoring/payments';
  fireEvent.change(screen.getByPlaceholderText('Booking hoặc mã thanh toán'), {
    target: { value: 'BK-123' },
  });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc trạng thái' }));
  fireEvent.click(
    await screen.findByText('Thành công', { selector: '.ant-select-item-option-content' }),
  );
  fireEvent.click(screen.getByRole('columnheader', { name: /Số tiền/ }));
  await waitFor(() =>
    expect(latestParams(endpoint)).toMatchObject({
      keyword: 'BK-123',
      status: 'SUCCESS',
      sort: 'amount,asc',
      page: 0,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mở nhật ký' }));
  await waitFor(() =>
    expect(latestParams('/payment-monitoring/webhook-events')?.sort).toBeUndefined(),
  );
  expect(screen.queryByRole('tab')).toBeNull();
  fireEvent.click(screen.getByRole('columnheader', { name: /Tiếp nhận lúc/ }));
  await waitFor(() =>
    expect(latestParams('/payment-monitoring/webhook-events')?.sort).toBe('receivedAt,asc'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mở giao dịch' }));
  expect(screen.getByPlaceholderText('Booking hoặc mã thanh toán').getAttribute('value')).toBe('');
  expect(screen.getByRole('columnheader', { name: /Số tiền/ }).hasAttribute('aria-sort')).toBe(
    false,
  );
});

it('sends combined room filters to the server and preserves them while paging and sorting', async () => {
  const endpoint = '/management/rooms';
  const { container } = open(RoomManagementPage, endpoint);
  await waitFor(() => expect(container.querySelector('.ant-pagination-item-2')).not.toBeNull());
  fireEvent.click(container.querySelector('.ant-pagination-item-2')!);
  await waitFor(() => expect(latestParams(endpoint)?.page).toBe(1));
  const search = screen.getByPlaceholderText('Tìm theo số phòng');
  fireEvent.change(search, { target: { value: ' 20 ' } });
  fireEvent.click(container.querySelector('.ant-input-search-btn')!);
  await waitFor(() => expect(latestParams(endpoint)).toMatchObject({ search: '20', page: 0 }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Lọc tầng' }), {
    target: { value: '2' },
  });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc trạng thái phòng' }));
  fireEvent.click(
    await screen.findByText('Bảo trì', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(latestParams(endpoint)).toMatchObject({
      search: '20',
      floor: 2,
      status: 'MAINTENANCE',
      page: 0,
    }),
  );
  fireEvent.click(screen.getByRole('columnheader', { name: /Số phòng/ }));
  await waitFor(() => expect(container.querySelector('.ant-pagination-item-2')).not.toBeNull());
  fireEvent.click(container.querySelector('.ant-pagination-item-2')!);
  await waitFor(() =>
    expect(latestParams(endpoint)).toMatchObject({
      search: '20',
      floor: 2,
      status: 'MAINTENANCE',
      sort: 'roomNumber,asc',
      page: 1,
    }),
  );
});

it('keeps room category and business status filters with code search across server pages', async () => {
  const defaultGet = vi.mocked(apiClient.get).getMockImplementation()!;
  vi.mocked(apiClient.get).mockImplementation(async (url, config) => {
    if (url === '/management/room-categories')
      return {
        data: { data: [{ id: 'deluxe', code: 'DELUXE', name: 'Deluxe', active: true }] },
      } as never;
    return defaultGet(url, config);
  });
  const endpoint = '/management/room-types';
  const { container } = open(RoomTypeManagementPage, endpoint);
  fireEvent.change(screen.getByPlaceholderText('Tìm theo tên hoặc mã hạng phòng'), {
    target: { value: 'KING' },
  });
  fireEvent.click(container.querySelector('.ant-input-search-btn')!);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc nhóm phòng' }));
  fireEvent.click(
    await screen.findByText('Deluxe', { selector: '.ant-select-item-option-content' }),
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc trạng thái hạng phòng' }));
  fireEvent.click(
    await screen.findByText('Ngừng kinh doanh', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(latestParams(endpoint)).toMatchObject({
      search: 'KING',
      categoryId: 'deluxe',
      status: 'INACTIVE',
      page: 0,
    }),
  );
  fireEvent.click(container.querySelector('.ant-pagination-item-2')!);
  await waitFor(() =>
    expect(latestParams(endpoint)).toMatchObject({
      search: 'KING',
      categoryId: 'deluxe',
      status: 'INACTIVE',
      page: 1,
    }),
  );
});
