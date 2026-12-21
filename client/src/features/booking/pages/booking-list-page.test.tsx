// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App, ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBooking, getCancellationEligibility, getMyBookings } from '../api/booking-api';
import { getMyBookingOrders } from '../api/booking-order-api';
import type { BookingHistoryItem } from '../types/booking';
import type { BookingOrder } from '../types/booking-order';
import { BookingHistorySection } from './booking-list-page';

vi.mock('../api/booking-api', () => ({
  getMyBookings: vi.fn(),
  getBooking: vi.fn(),
  getCancellationEligibility: vi.fn(),
  cancelBooking: vi.fn(),
  createPaymentRequest: vi.fn(),
  extendStay: vi.fn(),
}));
vi.mock('../api/booking-order-api', () => ({ getMyBookingOrders: vi.fn() }));
vi.mock('../components/arrival-policy-notice', () => ({ ArrivalPolicyNotice: () => null }));
vi.mock('../components/customer-reschedule', () => ({ CustomerReschedule: () => null }));

const booking: BookingHistoryItem = {
  bookingId: 'single-1',
  bookingCode: 'BK-TEST',
  roomType: { id: 'suite', name: 'Suite King', thumbnailUrl: null },
  bookingStatus: 'CONFIRMED',
  checkInDate: '2026-11-25',
  checkOutDate: '2026-11-27',
  adultCount: 2,
  childCount: 0,
  totalNights: 2,
  totalAmount: 10_400_000,
  outstandingAmount: 0,
  currency: 'VND',
  paymentId: null,
  paymentStatus: 'SUCCESS',
  refundStatus: null,
  refundAmount: null,
  createdAt: '2026-11-20T10:00:00Z',
};
const order: BookingOrder = {
  orderId: 'order-1',
  orderCode: 'ORD-C17528A08A89451EB7B83E2EB0E100EF',
  status: 'CONFIRMED',
  checkInDate: booking.checkInDate,
  checkOutDate: booking.checkOutDate,
  contactName: 'Guest',
  contactEmail: 'guest@example.test',
  bookedAmount: booking.totalAmount,
  additionalChargeAmount: 0,
  totalAmount: booking.totalAmount,
  paidAmount: booking.totalAmount,
  currency: 'VND',
  expiresAt: booking.createdAt,
  createdAt: booking.createdAt,
  payment: null,
  paymentStatus: 'SUCCESS',
  refundAmount: 0,
  refundStatus: null,
  refundInformationRequired: false,
  rooms: [
    {
      bookingId: booking.bookingId,
      bookingCode: booking.bookingCode,
      roomTypeId: booking.roomType.id,
      roomTypeName: booking.roomType.name,
      adults: 2,
      children: 0,
      totalAmount: booking.totalAmount,
      paidAmount: booking.totalAmount,
      status: 'CONFIRMED',
      roomNumber: null,
    },
  ],
};
const emptyPage = {
  content: [],
  totalElements: 0,
  totalPages: 0,
  page: 0,
  size: 6,
  first: true,
  last: true,
};

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMyBookings).mockResolvedValue(emptyPage);
  vi.mocked(getMyBookingOrders).mockResolvedValue({
    ...emptyPage,
    content: [order],
    totalElements: 1,
    totalPages: 1,
  });
});
afterEach(cleanup);

function mount(reviewBookingCode?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <MemoryRouter>
            <BookingHistorySection reviewBookingCode={reviewBookingCode} />
          </MemoryRouter>
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
  );
  return client;
}

describe('Booking history navigation', () => {
  it('only shows order history and does not request the removed single-booking list', async () => {
    mount();
    expect(await screen.findByText(order.orderCode)).toBeInTheDocument();
    expect(screen.getByText('Suite King')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem chi tiết/ })).toHaveAttribute(
      'href',
      '/booking-orders/order-1',
    );
    expect(screen.queryByText('Bạn chưa có đặt phòng riêng lẻ')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: '1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByText('Đặt phòng riêng lẻ')).not.toBeInTheDocument();
    expect(getMyBookings).not.toHaveBeenCalled();
    expect(screen.getByText('Chờ nhận phòng')).toBeInTheDocument();
    expect(
      screen.getByText('Đặt phòng đã được xác nhận, bạn chưa nhận phòng.'),
    ).toBeInTheDocument();
  });

  it('requests the next page of orders and preserves payment actions', async () => {
    vi.mocked(getMyBookingOrders).mockImplementation(async (page = 0) => ({
      ...emptyPage,
      page,
      totalElements: 7,
      totalPages: 2,
      content: [
        {
          ...order,
          orderId: `order-${page}`,
          orderCode: `ORD-PAGE-${page}`,
          status: 'PENDING',
          rooms: [{ ...order.rooms[0], status: 'PENDING' }],
        },
      ],
    }));
    mount();
    expect(await screen.findByText('ORD-PAGE-0')).toBeInTheDocument();
    expect(screen.getByText('Chờ thanh toán')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem đơn \/ thanh toán/ })).toHaveAttribute(
      'href',
      '/booking-orders/order-0',
    );
    fireEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('ORD-PAGE-1')).toBeInTheDocument();
    expect(getMyBookingOrders).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/ }));
    await waitFor(() => expect(getMyBookingOrders).toHaveBeenCalledTimes(3));
  });

  it('keeps existing direct booking links working without a separate list or tab', async () => {
    vi.mocked(getBooking).mockResolvedValue(booking);
    vi.mocked(getCancellationEligibility).mockResolvedValue({
      canCancel: false,
      reasonCode: null,
      message: null,
      refundPercent: 0,
      refundAmount: 0,
      currency: 'VND',
      policyDescription: 'Không thể hủy',
    });
    mount(booking.bookingCode);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(await screen.findByText('Chi tiết đặt phòng')).toBeVisible();
    expect(screen.getByText(booking.bookingCode)).toBeInTheDocument();
    expect(getBooking).toHaveBeenCalledWith(booking.bookingCode);
    expect(getMyBookings).not.toHaveBeenCalled();
  });

  it.each([
    ['CONFIRMED', 'Chờ nhận phòng'],
    ['CHECKED_IN', 'Đang lưu trú'],
    ['CHECKED_OUT', 'Đã trả phòng'],
    ['CANCELLED', 'Đã hủy'],
    ['NO_SHOW', 'Không đến nhận phòng'],
    ['EXPIRED', 'Hết hạn thanh toán'],
  ] as const)(
    'shows actual %s room status even when the order remains confirmed',
    async (status, label) => {
      vi.mocked(getMyBookingOrders).mockResolvedValue({
        ...emptyPage,
        content: [{ ...order, rooms: [{ ...order.rooms[0], status }] }],
        totalElements: 1,
        totalPages: 1,
      });
      mount();
      expect(await screen.findByText(label)).toBeInTheDocument();
      if (status !== 'CONFIRMED')
        expect(screen.queryByText('Chờ nhận phòng')).not.toBeInTheDocument();
    },
  );

  it('explains partial check-in and cancellations rather than marking all rooms as occupied', async () => {
    vi.mocked(getMyBookingOrders).mockResolvedValue({
      ...emptyPage,
      content: [
        {
          ...order,
          rooms: [
            { ...order.rooms[0], bookingId: 'room-1', status: 'CHECKED_IN' },
            { ...order.rooms[0], bookingId: 'room-2', status: 'CONFIRMED' },
            { ...order.rooms[0], bookingId: 'room-3', status: 'CANCELLED' },
          ],
        },
      ],
      totalElements: 1,
      totalPages: 1,
    });
    mount();
    expect(await screen.findByText('Đang lưu trú')).toBeInTheDocument();
    expect(screen.getByText('1 phòng · Chờ nhận phòng')).toBeInTheDocument();
    expect(screen.getByText('1 phòng · Đang lưu trú')).toBeInTheDocument();
    expect(screen.getByText('1 phòng · Đã hủy')).toBeInTheDocument();
    expect(
      screen.getByText('1 phòng chờ nhận phòng · 1 phòng đang lưu trú · 1 phòng đã hủy'),
    ).toBeInTheDocument();
  });
});
