import {
  ArrowRightOutlined,
  CalendarOutlined,
  HomeOutlined,
  MoonOutlined,
  ReloadOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Pagination, Skeleton, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getMyBookingOrders } from '../api/booking-order-api';
import { getOrderRoomStatusSummary, getOrderStayStatus } from '../utils/booking-order-presentation';
import '../pages/booking-list.css';

const PAGE_SIZE = 6;
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function BookingOrderHistorySection() {
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ['booking-order-history', page],
    queryFn: () => getMyBookingOrders(page),
    placeholderData: keepPreviousData,
  });

  return (
    <section aria-label="Các đơn đặt phòng" aria-busy={query.isFetching}>
      <div className="booking-history-page__toolbar">
        <div>
          <Typography.Title level={4}>Các đơn đặt phòng của bạn</Typography.Title>
          <Typography.Text type="secondary" aria-live="polite">
            {query.data
              ? `${query.data.totalElements} đơn đặt phòng được lưu trong tài khoản`
              : 'Thông tin lưu trú và thanh toán cho mỗi kỳ nghỉ.'}
          </Typography.Text>
        </div>
        <Button
          type="text"
          icon={<ReloadOutlined spin={query.isFetching} />}
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          Làm mới
        </Button>
      </div>
      {query.isLoading ? (
        <div className="booking-order-history__loading">
          <Skeleton active paragraph={{ rows: 4 }} />
          <Skeleton active paragraph={{ rows: 4 }} />
        </div>
      ) : query.isError ? (
        <Alert
          type="error"
          showIcon
          title="Không tải được lịch sử đơn"
          action={<Button onClick={() => void query.refetch()}>Thử lại</Button>}
        />
      ) : !query.data?.content.length ? (
        <div className="booking-history-page__empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Bạn chưa có đơn đặt phòng">
            <Button type="primary" href="/room-types">
              Khám phá phòng
            </Button>
          </Empty>
        </div>
      ) : (
        <>
          <div className="booking-order-history__list">
            {query.data.content.map((order) => {
              const nights = dayjs(order.checkOutDate).diff(dayjs(order.checkInDate), 'day');
              const guests = order.rooms.reduce(
                (total, room) => total + room.adults + room.children,
                0,
              );
              const roomNames = [...new Set(order.rooms.map((room) => room.roomTypeName))];
              const stayStatus = getOrderStayStatus(order);
              const roomStatuses = getOrderRoomStatusSummary(order);

              return (
                <article className="booking-order-card" key={order.orderId}>
                  <div className="booking-order-card__header">
                    <div className="booking-order-card__reference">
                      <span>Mã đơn</span>
                      <span className="booking-order-card__code" title={order.orderCode}>
                        {order.orderCode}
                      </span>
                    </div>
                    <div className="booking-order-card__statuses">
                      <Tag color={stayStatus.color}>{stayStatus.label}</Tag>
                      <span className="booking-order-card__status-description">
                        {stayStatus.description}
                      </span>
                    </div>
                  </div>
                  <div className="booking-order-card__body">
                    <div className="booking-order-card__stay">
                      <div className="booking-order-card__room">
                        <span className="booking-order-card__room-icon">
                          <HomeOutlined />
                        </span>
                        <div>
                          <h3>{roomNames.join(' · ')}</h3>
                          <div className="booking-order-card__occupancy">
                            <span>
                              <HomeOutlined /> {order.rooms.length} phòng
                            </span>
                            <span>
                              <TeamOutlined /> {guests} khách
                            </span>
                            <span>
                              <MoonOutlined /> {nights} đêm
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="booking-order-card__dates">
                        <CalendarOutlined />
                        <div>
                          <span>Nhận phòng</span>
                          <strong>{dayjs(order.checkInDate).format('DD/MM/YYYY')}</strong>
                        </div>
                        <ArrowRightOutlined />
                        <div>
                          <span>Trả phòng</span>
                          <strong>{dayjs(order.checkOutDate).format('DD/MM/YYYY')}</strong>
                        </div>
                      </div>
                      {roomStatuses.length > 1 && (
                        <div
                          className="booking-order-card__room-statuses"
                          aria-label="Trạng thái từng nhóm phòng"
                        >
                          {roomStatuses.map(({ status, count, label, color }) => (
                            <Tag key={status} color={color}>
                              {count} phòng · {label}
                            </Tag>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="booking-order-card__summary">
                      <span className="booking-order-card__total-label">Tổng tiền</span>
                      <strong className="booking-order-card__amount">
                        {money.format(order.totalAmount)}
                      </strong>
                      <Link
                        className="booking-order-card__detail"
                        to={`/booking-orders/${order.orderId}`}
                      >
                        {order.status === 'PENDING' ? 'Xem đơn / thanh toán' : 'Xem chi tiết'}
                        <ArrowRightOutlined />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {query.data.totalElements > PAGE_SIZE && (
            <div className="booking-history-page__pagination">
              <Typography.Text type="secondary">
                Hiển thị {page * PAGE_SIZE + 1}–
                {Math.min((page + 1) * PAGE_SIZE, query.data.totalElements)} /{' '}
                {query.data.totalElements} đơn
              </Typography.Text>
              <Pagination
                current={page + 1}
                pageSize={PAGE_SIZE}
                total={query.data.totalElements}
                showSizeChanger={false}
                onChange={(value) => setPage(value - 1)}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
