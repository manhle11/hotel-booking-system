import { describe, expect, it } from 'vitest';
import type { BookingStatus } from '../types/booking';
import type { BookingOrder, BookingOrderStatus } from '../types/booking-order';
import { getOrderRoomStatusSummary, getOrderStayStatus } from './booking-order-presentation';

function reservation(statuses: BookingStatus[], status: BookingOrderStatus = 'CONFIRMED') {
  return { status, rooms: statuses.map((roomStatus) => ({ status: roomStatus })) } as BookingOrder;
}

describe('Order stay status', () => {
  it.each([
    ['PENDING', 'Chờ thanh toán'],
    ['CONFIRMED', 'Chờ nhận phòng'],
    ['CHECKED_IN', 'Đang lưu trú'],
    ['CHECKED_OUT', 'Đã trả phòng'],
    ['CANCELLED', 'Đã hủy'],
    ['EXPIRED', 'Hết hạn thanh toán'],
    ['NO_SHOW', 'Không đến nhận phòng'],
  ] as const)('derives %s from rooms rather than the confirmed order flag', (status, label) => {
    expect(getOrderStayStatus(reservation([status, status])).label).toBe(label);
  });

  it.each([
    ['PENDING', 'Chờ thanh toán'],
    ['CANCELLED', 'Đã hủy'],
    ['EXPIRED', 'Hết hạn thanh toán'],
  ] as const)('respects the whole-order %s state', (status, label) => {
    expect(getOrderStayStatus(reservation(['CONFIRMED'], status)).label).toBe(label);
  });

  it('shows ongoing occupancy ahead of waiting, returned, cancelled or no-show rooms', () => {
    const order = reservation([
      'CHECKED_IN',
      'CHECKED_IN',
      'CONFIRMED',
      'CHECKED_OUT',
      'CANCELLED',
      'NO_SHOW',
    ]);
    expect(getOrderStayStatus(order)).toMatchObject({
      label: 'Đang lưu trú',
      description:
        '1 phòng chờ nhận phòng · 2 phòng đang lưu trú · 1 phòng đã trả phòng · 1 phòng đã hủy · 1 phòng không đến nhận phòng',
    });
    expect(getOrderRoomStatusSummary(order).reduce((count, group) => count + group.count, 0)).toBe(
      order.rooms.length,
    );
  });

  it('does not mark an order completed while a room still awaits check-in', () => {
    expect(getOrderStayStatus(reservation(['CHECKED_OUT', 'CONFIRMED'])).label).toBe(
      'Chờ nhận phòng',
    );
  });

  it('keeps a pending room visible when the other rooms have closed', () => {
    expect(getOrderStayStatus(reservation(['CHECKED_OUT', 'PENDING'])).label).toBe(
      'Chờ thanh toán',
    );
  });

  it.each([
    ['CHECKED_OUT', 'CANCELLED'],
    ['CHECKED_OUT', 'NO_SHOW'],
    ['CANCELLED', 'NO_SHOW'],
    ['EXPIRED', 'CANCELLED'],
  ] as const)(
    'summarizes mixed closed rooms (%s, %s) without claiming all guests stayed',
    (first, second) => {
      const presentation = getOrderStayStatus(reservation([first, second]));
      expect(presentation.label).toBe('Đã kết thúc');
      expect(presentation.description.split(' · ')).toHaveLength(2);
    },
  );

  it('handles an empty order without reporting a completed stay', () => {
    expect(getOrderStayStatus(reservation([])).label).toBe('Chờ nhận phòng');
    expect(getOrderRoomStatusSummary(reservation([]))).toEqual([]);
  });
});
