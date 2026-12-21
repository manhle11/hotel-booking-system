import type { BookingStatus } from '../types/booking';
import type { BookingOrder, BookingOrderStatus } from '../types/booking-order';

interface StayStatusPresentation {
  label: string;
  color: string;
  description: string;
}

export const BOOKING_STAY_STATUS: Record<BookingStatus, StayStatusPresentation> = {
  PENDING: {
    label: 'Chờ thanh toán',
    color: 'orange',
    description: 'Phòng đang được giữ tạm thời, vui lòng thanh toán để xác nhận đặt phòng.',
  },
  CONFIRMED: {
    label: 'Chờ nhận phòng',
    color: 'gold',
    description: 'Đặt phòng đã được xác nhận, bạn chưa nhận phòng.',
  },
  CHECKED_IN: {
    label: 'Đang lưu trú',
    color: 'blue',
    description: 'Bạn đã nhận phòng và đang lưu trú tại khách sạn.',
  },
  CHECKED_OUT: {
    label: 'Đã trả phòng',
    color: 'green',
    description: 'Bạn đã trả phòng và hoàn tất kỳ lưu trú.',
  },
  CANCELLED: {
    label: 'Đã hủy',
    color: 'default',
    description: 'Đặt phòng đã được hủy.',
  },
  EXPIRED: {
    label: 'Hết hạn thanh toán',
    color: 'default',
    description: 'Đặt phòng đã hết thời gian giữ phòng do chưa hoàn tất thanh toán.',
  },
  NO_SHOW: {
    label: 'Không đến nhận phòng',
    color: 'red',
    description: 'Khách sạn đã ghi nhận bạn không đến nhận phòng theo quy định.',
  },
};

export const ORDER_STATUS: Record<BookingOrderStatus, StayStatusPresentation> = {
  PENDING: BOOKING_STAY_STATUS.PENDING,
  CONFIRMED: BOOKING_STAY_STATUS.CONFIRMED,
  CANCELLED: BOOKING_STAY_STATUS.CANCELLED,
  EXPIRED: BOOKING_STAY_STATUS.EXPIRED,
};

type OrderStay = Pick<BookingOrder, 'status' | 'rooms'>;

export function getOrderRoomStatusSummary(order: OrderStay) {
  return (Object.keys(BOOKING_STAY_STATUS) as BookingStatus[]).flatMap((status) => {
    const count = order.rooms.filter((room) => room.status === status).length;
    return count > 0 ? [{ status, count, ...BOOKING_STAY_STATUS[status] }] : [];
  });
}

export function getOrderStayStatus(order: OrderStay): StayStatusPresentation {
  // Order-level cancellation, expiry and payment apply to the entire reservation.
  if (order.status !== 'CONFIRMED' || order.rooms.length === 0) {
    return ORDER_STATUS[order.status];
  }

  const summary = getOrderRoomStatusSummary(order);
  if (summary.length === 1) return BOOKING_STAY_STATUS[summary[0].status];

  const description = summary
    .map(({ count, label }) => `${count} phòng ${label.toLocaleLowerCase('vi-VN')}`)
    .join(' · ');

  // A confirmed order stays confirmed after check-in/out; use its rooms for the stay stage.
  for (const status of ['CHECKED_IN', 'CONFIRMED', 'PENDING'] as const) {
    if (summary.some((item) => item.status === status)) {
      return { ...BOOKING_STAY_STATUS[status], description };
    }
  }

  return {
    label: 'Đã kết thúc',
    color: 'default',
    description,
  };
}
