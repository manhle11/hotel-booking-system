// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalOrderWork, TodayArrival } from '../types/today-arrivals';
import { ArrivalOrderCard } from './arrival-order-card';

const room: TodayArrival = {
  bookingId: 'b1',
  bookingCode: 'BK-ROOM-1',
  orderCode: 'ORD-GROUP-A',
  orderRoomNumber: 1,
  roomCount: 3,
  primaryGuest: { fullName: 'Khách đoàn A', phone: '0901234567', email: null },
  roomType: { id: 'type1', code: 'DLX', name: 'Deluxe King' },
  checkInDate: '2026-12-21',
  checkOutDate: '2026-12-24',
  adultCount: 2,
  childCount: 0,
  bookingStatus: 'CONFIRMED',
  createdAt: '2026-12-01T00:00:00Z',
  progress: {
    group: 'ACTION_REQUIRED',
    reasons: ['RECEPTION_EXPIRED'],
    expectedAt: null,
    receptionDeadline: '2026-12-21T23:00:00Z',
    canReceive: false,
    holdPending: false,
    lastContactAt: null,
    lastContactChannel: null,
    lastContactOutcome: null,
    lastContactNote: null,
    changeRequestId: null,
  },
};
const order: ArrivalOrderWork = {
  key: 'ORDER:a',
  orderCode: 'ORD-GROUP-A',
  contact: room.primaryGuest,
  matchedBookingIds: ['b1', 'b2'],
  rooms: [
    room,
    { ...room, bookingId: 'b2', bookingCode: 'BK-ROOM-2', orderRoomNumber: 2 },
    {
      ...room,
      bookingId: 'b3',
      bookingCode: 'BK-ROOM-3',
      orderRoomNumber: 3,
      bookingStatus: 'CHECKED_IN',
      progress: { ...room.progress!, group: 'RESOLVED', reasons: [] },
    },
  ],
  zone: 'Asia/Ho_Chi_Minh',
  serverNow: '2026-12-22T00:00:00Z',
};
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(cleanup);
function mount(value = order, expanded = true, onOpen = vi.fn()) {
  render(
    <MemoryRouter>
      <ArrivalOrderCard
        order={value}
        expanded={expanded}
        view="action"
        canCheckIn
        loading={false}
        onToggle={vi.fn()}
        onOpen={onOpen}
      />
    </MemoryRouter>,
  );
  return onOpen;
}
describe('whole-order arrivals', () => {
  it('shows one contact and mixed state counts while collapsed, without treating the order as one stay', () => {
    const onOpen = mount(order, false);
    expect(screen.getAllByText('Khách đoàn A')).toHaveLength(1);
    expect(screen.getByText('2 chờ nhận phòng')).toBeTruthy();
    expect(screen.getByText('1 đã nhận phòng')).toBeTruthy();
    expect(screen.getByText('2/3 phòng cần xử lý')).toBeTruthy();
    expect(screen.queryByText('BK-ROOM-1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
    expect(onOpen).toHaveBeenCalledWith(room, { showOrderRooms: true });
  });
  it('keeps out-of-filter rooms visible and excludes them from bulk selection', () => {
    const onOpen = mount();
    expect(screen.getAllByText('Khách đoàn A')).toHaveLength(1);
    expect(screen.getByText('BK-ROOM-3')).toBeTruthy();
    const closed = screen.getByLabelText('Chọn phòng BK-ROOM-3');
    expect(closed).toHaveProperty('disabled', true);
    expect(screen.getByText('Ngoài bộ lọc')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ghi liên hệ' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText('Chọn phòng BK-ROOM-1'));
    fireEvent.click(screen.getByLabelText('Chọn phòng BK-ROOM-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Ghi liên hệ' }));
    expect(onOpen).toHaveBeenCalledWith(room, {
      action: 'contact',
      bookingCodes: ['BK-ROOM-1', 'BK-ROOM-2'],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật giờ đến' }));
    expect(onOpen).toHaveBeenLastCalledWith(room, {
      action: 'estimate',
      bookingCodes: ['BK-ROOM-1', 'BK-ROOM-2'],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xin nhận sau hạn' }));
    expect(onOpen).toHaveBeenLastCalledWith(room, {
      action: 'request-hold',
      bookingCodes: ['BK-ROOM-1', 'BK-ROOM-2'],
    });
  });
  it('keeps receiving and no-show actions scoped to individual rooms', () => {
    const available = {
      ...order,
      rooms: [
        { ...room, progress: { ...room.progress!, canReceive: true } },
        ...order.rooms.slice(1),
      ],
    };
    const onOpen = mount(available);
    expect(screen.getByRole('link', { name: 'Nhận phòng' }).getAttribute('href')).toBe(
      '/front-desk/check-in?bookingCode=BK-ROOM-1',
    );
    const first = screen.getByText('BK-ROOM-1').closest('tr')!;
    fireEvent.click(within(first).getByRole('button', { name: 'Xử lý khách' }));
    expect(onOpen).toHaveBeenCalledWith(available.rooms[0]);
    const third = screen.getByText('BK-ROOM-3').closest('tr')!;
    expect(within(third).getByRole('button', { name: 'Xem kết quả' })).toBeTruthy();
  });
  it('uses the same header and detail action for a one-room order', () => {
    const onOpen = mount({ ...order, rooms: [room], matchedBookingIds: [room.bookingId] }, false);
    expect(screen.getByText('ORD-GROUP-A')).toBeTruthy();
    expect(screen.getByText('1 phòng')).toBeTruthy();
    expect(screen.getByText('Deluxe King')).toBeTruthy();
    expect(screen.queryByText('BK-ROOM-1')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Mở đơn ORD-GROUP-A' }).getAttribute('aria-expanded'),
    ).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
    expect(onOpen).toHaveBeenCalledWith(room, { showOrderRooms: false });
  });

  it('gives a legacy booking the same expandable card and detail action', () => {
    const onOpen = mount(
      {
        ...order,
        key: 'BOOKING:b1',
        orderCode: null,
        rooms: [{ ...room, orderCode: null }],
        matchedBookingIds: ['b1'],
      },
      false,
    );
    expect(screen.getByText('BK-ROOM-1')).toBeTruthy();
    expect(screen.getByText('Khách đoàn A')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Mở đơn BK-ROOM-1' }).getAttribute('aria-expanded'),
    ).toBe('false');
    expect(document.querySelector('.arrival-order__header')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Ghi liên hệ' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ bookingCode: 'BK-ROOM-1' }), {
      showOrderRooms: false,
    });
  });
});
