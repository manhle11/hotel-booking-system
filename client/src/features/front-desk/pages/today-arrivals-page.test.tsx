// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useArrivalOrders } from '../api/front-desk-query';
import type { TodayArrival } from '../types/today-arrivals';
import { TodayArrivalsPage } from './today-arrivals-page';

vi.mock('../api/front-desk-query', () => ({ useArrivalOrders: vi.fn() }));

const refetch = vi.fn();
vi.mock('../../authentication/providers/auth-context', () => ({
  useAuth: () => ({ roles: ['RECEPTIONIST'] }),
}));

const arrival: TodayArrival = {
  bookingId: '10000000-0000-0000-0000-000000000001',
  bookingCode: 'HAN-20260819-001',
  primaryGuest: {
    fullName: 'Nguyễn Văn A',
    phone: '0901234567',
    email: 'guest@example.com',
  },
  roomType: {
    id: '20000000-0000-0000-0000-000000000001',
    code: 'DLX',
    name: 'Deluxe',
  },
  checkInDate: '2026-08-19',
  checkOutDate: '2026-08-21',
  adultCount: 2,
  childCount: 1,
  bookingStatus: 'CONFIRMED',
  createdAt: '2026-08-10T08:30:00Z',
  progress: {
    group: 'WAITING',
    reasons: [],
    expectedAt: '2026-08-19T12:00:00Z',
    receptionDeadline: '2026-08-19T23:00:00Z',
    canReceive: true,
    holdPending: false,
    lastContactAt: null,
    lastContactChannel: null,
    lastContactOutcome: null,
    lastContactNote: null,
    changeRequestId: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(cleanup);

function queryResult(overrides: Record<string, unknown> = {}) {
  const data = overrides.data as { content: TodayArrival[] } | undefined;
  return {
    error: null,
    isSuccess: true,
    isPlaceholderData: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch,
    ...overrides,
    data: data
      ? {
          ...data,
          content: data.content.map((room) => ({
            key: `BOOKING:${room.bookingId}`,
            orderCode: null,
            contact: room.primaryGuest,
            matchedBookingIds: [room.bookingId],
            rooms: [room],
            zone: room.zone ?? 'Asia/Ho_Chi_Minh',
            serverNow: room.serverNow ?? '2026-08-19T05:00:00Z',
          })),
        }
      : undefined,
  };
}

describe('TodayArrivalsPage', () => {
  it('hiển thị danh sách arrivals và format dữ liệu vận hành', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [arrival],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          first: true,
          last: true,
        },
      }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(screen.getAllByText('HAN-20260819-001').length).toBeGreaterThan(0);
    expect(screen.getByText('Nguyễn Văn A')).not.toBeNull();
    expect(screen.getAllByText('Deluxe').length).toBeGreaterThan(0);
    expect(screen.getByText('Nhận: 19/08/2026')).not.toBeNull();
    expect(screen.getByText('Trả: 21/08/2026')).not.toBeNull();
    expect(screen.getByText('2 người lớn · 1 trẻ em')).not.toBeNull();
    expect(screen.getByText('Chờ khách đến')).not.toBeNull();
    expect(useArrivalOrders).toHaveBeenCalledWith({ page: 0, size: 20 }, 'waiting');
  });

  it('chuyển page UI một-based thành page API zero-based', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [arrival],
          page: 0,
          size: 20,
          totalElements: 21,
          totalPages: 2,
          first: true,
          last: false,
        },
      }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    const nextButton = document.querySelector<HTMLButtonElement>('.ant-pagination-next button');
    expect(nextButton).not.toBeNull();
    fireEvent.click(nextButton!);

    expect(useArrivalOrders).toHaveBeenLastCalledWith({ page: 1, size: 20 }, 'waiting');
  });

  it('tự chuyển về trang còn dữ liệu khi trang hiện tại rỗng', () => {
    vi.mocked(useArrivalOrders).mockImplementation(
      ({ page }) =>
        queryResult({
          data:
            page === 0
              ? {
                  content: [arrival],
                  page: 0,
                  size: 20,
                  totalElements: 21,
                  totalPages: 2,
                  first: true,
                  last: false,
                }
              : {
                  content: [],
                  page: 1,
                  size: 20,
                  totalElements: 1,
                  totalPages: 1,
                  first: false,
                  last: true,
                },
        }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    const nextButton = document.querySelector<HTMLButtonElement>('.ant-pagination-next button');
    fireEvent.click(nextButton!);

    expect(screen.queryByText('Không có booking trong nhóm này')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(document.querySelector('.ant-table-wrapper')).not.toBeNull();
    expect(useArrivalOrders).toHaveBeenLastCalledWith({ page: 0, size: 20 }, 'waiting');
  });

  it('mở nhận phòng với đúng mã booking', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [arrival],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          first: true,
          last: true,
        },
      }) as never,
    );
    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(screen.getByRole('link', { name: 'Nhận phòng' }).getAttribute('href')).toBe(
      '/front-desk/check-in?bookingCode=HAN-20260819-001',
    );
  });

  it('chuyển sang danh sách quá giờ và chỉ mở tra cứu booking', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [arrival],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          first: true,
          last: true,
        },
      }) as never,
    );
    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Cần xử lý' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith({ page: 0, size: 20 }, 'action');
    expect(screen.getByRole('combobox', { name: 'Lý do cần xử lý' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(screen.getByRole('button', { name: 'Xử lý khách' })).toBeTruthy();
  });

  it('hiển thị cảnh báo khi booking thiếu khách chính', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [{ ...arrival, primaryGuest: null }],
          page: 0,
          size: 20,
          totalElements: 1,
          totalPages: 1,
          first: true,
          last: true,
        },
      }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(screen.getByText('Thiếu thông tin khách')).not.toBeNull();
  });

  it('lọc lịch sử theo ngày xử lý, đặt lại phân trang và giữ bộ lọc khi đổi tab', () => {
    vi.mocked(useArrivalOrders).mockImplementation(
      ({ page }) =>
        queryResult({
          data: {
            content: [
              {
                ...arrival,
                bookingStatus: 'NO_SHOW',
                resolvedAt: '2026-11-12T23:30:00Z',
                serverNow: '2026-11-18T05:00:00Z',
                zone: 'Asia/Ho_Chi_Minh',
                progress: { ...arrival.progress!, group: 'RESOLVED', canReceive: false },
              },
            ],
            page,
            size: 20,
            totalElements: 21,
            totalPages: 2,
            first: page === 0,
            last: page === 1,
          },
        }) as never,
    );
    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mở tất cả' }));
    expect(screen.queryByPlaceholderText('Từ ngày xử lý')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Đã xử lý' }));
    expect(screen.getByPlaceholderText('Từ ngày xử lý').getAttribute('value')).toBe('18/11/2026');
    expect(screen.getAllByText('Thời điểm xử lý').length).toBeGreaterThan(0);
    expect(screen.getByText('13/11/2026 06:30')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Xem kết quả' })).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLButtonElement>('.ant-pagination-next button')!);
    expect(useArrivalOrders).toHaveBeenLastCalledWith({ page: 1, size: 20 }, 'resolved');
    fireEvent.click(screen.getByRole('button', { name: '7 ngày qua' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith(
      {
        page: 0,
        size: 20,
        resolvedFrom: '2026-11-12',
        resolvedTo: '2026-11-18',
      },
      'resolved',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Hôm qua' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith(
      {
        page: 0,
        size: 20,
        resolvedFrom: '2026-11-17',
        resolvedTo: '2026-11-17',
      },
      'resolved',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tháng này' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith(
      {
        page: 0,
        size: 20,
        resolvedFrom: '2026-11-01',
        resolvedTo: '2026-11-18',
      },
      'resolved',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Cần xử lý' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith({ page: 0, size: 20 }, 'action');
    fireEvent.click(screen.getByRole('tab', { name: 'Đã xử lý' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith(
      {
        page: 0,
        size: 20,
        resolvedFrom: '2026-11-01',
        resolvedTo: '2026-11-18',
      },
      'resolved',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Hôm nay' }));
    expect(useArrivalOrders).toHaveBeenLastCalledWith(
      {
        page: 0,
        size: 20,
        resolvedFrom: '2026-11-18',
        resolvedTo: '2026-11-18',
      },
      'resolved',
    );
  });

  it('hiển thị empty state và cho phép làm mới', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({
        data: {
          content: [],
          page: 0,
          size: 20,
          totalElements: 0,
          totalPages: 0,
          first: true,
          last: true,
        },
      }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Không có booking trong nhóm này')).not.toBeNull();

    fireEvent.click(screen.getAllByText('Làm mới')[0]);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('hiển thị lỗi và retry request', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(
      queryResult({ isError: true, error: new Error('Máy chủ không phản hồi') }) as never,
    );

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Không thể tải danh sách khách đến')).not.toBeNull();
    expect(screen.getByText('Máy chủ không phản hồi')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('hiển thị loading state mà không hiện empty state', () => {
    vi.mocked(useArrivalOrders).mockReturnValue(queryResult({ isLoading: true }) as never);

    render(
      <MemoryRouter>
        <TodayArrivalsPage />
      </MemoryRouter>,
    );

    expect(screen.queryByText('Không có booking trong nhóm này')).toBeNull();
    expect(document.querySelector('.ant-spin')).not.toBeNull();
  });
});
