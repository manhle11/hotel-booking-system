import {
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  PhoneOutlined,
  RightOutlined,
  TeamOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  Button,
  ConfigProvider,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
  type ThemeConfig,
} from 'antd';
import dayjs from 'dayjs';
import { useState, type Key } from 'react';
import { Link } from 'react-router-dom';
import type { ArrivalOrderWork, ArrivalWorkView, TodayArrival } from '../types/today-arrivals';
import { formatHotelDateTime } from '../../../utils/hotel-time';
import { nextArrivalAction, reasonLabels, outcomeLabels } from '../arrival-presentation';
import { BookingReference } from './front-desk-workspace';
import type { ArrivalQuickAction } from './arrival-handling-modal';

const { Text } = Typography;
const statuses: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  CONFIRMED: 'Chờ khách đến',
  CHECKED_IN: 'Đã nhận phòng',
  CHECKED_OUT: 'Đã trả phòng',
  NO_SHOW: 'Không đến',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn thanh toán',
};
const summaryLabels: Record<string, string> = {
  PENDING: 'chờ thanh toán',
  CONFIRMED: 'chờ nhận phòng',
  CHECKED_IN: 'đã nhận phòng',
  CHECKED_OUT: 'đã trả phòng',
  NO_SHOW: 'không đến',
  CANCELLED: 'đã hủy',
  EXPIRED: 'hết hạn thanh toán',
};
const tableTheme: ThemeConfig = {
  components: {
    Table: {
      rowSelectedBg: '#eff6ff',
      rowSelectedHoverBg: '#e1efff',
      rowHoverBg: '#f8fafc',
      selectionColumnWidth: 44,
    },
    Checkbox: { colorPrimary: '#2563eb', colorPrimaryHover: '#1d4ed8' },
  },
};
export interface ArrivalOrderOpenOptions {
  action?: ArrivalQuickAction;
  bookingCodes?: string[];
  showOrderRooms?: boolean;
}
export function ArrivalOrderCard({
  order,
  expanded,
  onToggle,
  view,
  canCheckIn,
  loading,
  onOpen,
}: {
  order: ArrivalOrderWork;
  expanded: boolean;
  onToggle: () => void;
  view: ArrivalWorkView;
  canCheckIn: boolean;
  loading: boolean;
  onOpen: (arrival: TodayArrival, options?: ArrivalOrderOpenOptions) => void;
}) {
  const [checked, setChecked] = useState<Key[]>([]);
  const matched = new Set(order.matchedBookingIds);
  const selectable = order.rooms.filter(
    (r) =>
      matched.has(r.bookingId) &&
      r.bookingStatus === 'CONFIRMED' &&
      r.progress?.group !== 'RESOLVED',
  );
  const selected = selectable.filter((r) => checked.includes(r.bookingId));
  const counts = order.rooms.reduce<Record<string, number>>((result, r) => {
    result[r.bookingStatus] = (result[r.bookingStatus] ?? 0) + 1;
    return result;
  }, {});
  function bulk(action: ArrivalQuickAction) {
    if (selected[0])
      onOpen(selected[0], { action, bookingCodes: selected.map((r) => r.bookingCode) });
  }
  const anchor = order.rooms.find((r) => matched.has(r.bookingId)) ?? order.rooms[0];
  const reference = order.orderCode ?? anchor.bookingCode;
  const contact = order.contact ?? anchor.primaryGuest;
  const multiple = order.rooms.length > 1;
  const roomTypes = [...new Set(order.rooms.map((room) => room.roomType.name))];
  const sameStay = order.rooms.every(
    (room) => room.checkInDate === anchor.checkInDate && room.checkOutDate === anchor.checkOutDate,
  );
  const guests = order.rooms.reduce((total, room) => total + room.adultCount + room.childCount, 0);
  const workLabel =
    view === 'action' ? 'cần xử lý' : view === 'resolved' ? 'đã xử lý' : 'chờ nhận phòng';
  const tone = view === 'action' ? 'attention' : view === 'resolved' ? 'resolved' : 'waiting';
  const columns: TableColumnsType<TodayArrival> = [
    {
      title: 'Phòng đặt / khách',
      key: 'guest',
      width: 190,
      render: (_, b) => (
        <div className="front-desk-cell">
          <Text strong>
            Phòng đặt {b.orderRoomNumber ?? order.rooms.indexOf(b) + 1}/{order.rooms.length}
          </Text>
          <BookingReference code={b.bookingCode} />
          {b.primaryGuest ? (
            (b.primaryGuest.fullName !== contact?.fullName ||
              b.primaryGuest.phone !== contact?.phone) && (
              <>
                <Text strong>{b.primaryGuest.fullName}</Text>
                <Text type="secondary">
                  {b.primaryGuest.phone ?? b.primaryGuest.email ?? 'Chưa có liên hệ'}
                </Text>
              </>
            )
          ) : (
            <Tag icon={<WarningOutlined />} color="warning">
              Thiếu thông tin khách
            </Tag>
          )}
          {!matched.has(b.bookingId) && <Tag>Ngoài bộ lọc</Tag>}
        </div>
      ),
    },
    {
      title: 'Phòng / kỳ ở',
      key: 'stay',
      width: 220,
      render: (_, b) => (
        <div className="front-desk-cell">
          <Text strong>{b.roomType.name}</Text>
          <Text>Nhận: {dayjs(b.checkInDate).format('DD/MM/YYYY')}</Text>
          <Text>Trả: {dayjs(b.checkOutDate).format('DD/MM/YYYY')}</Text>
          <Text type="secondary">
            {b.adultCount} người lớn · {b.childCount} trẻ em
          </Text>
        </div>
      ),
    },
    {
      title: 'Theo dõi tiếp nhận',
      key: 'tracking',
      width: 240,
      render: (_, b) => (
        <div className="front-desk-cell">
          {b.progress?.expectedAt ? (
            <Text>Hẹn: {formatHotelDateTime(b.progress.expectedAt, b.zone)}</Text>
          ) : (
            <Text type="secondary">Chưa có giờ hẹn</Text>
          )}
          {b.progress && (
            <Text>Hạn: {formatHotelDateTime(b.progress.receptionDeadline, b.zone)}</Text>
          )}
          {b.progress?.lastContactAt ? (
            <Text type="secondary" title={b.progress.lastContactNote ?? undefined}>
              Liên hệ: {formatHotelDateTime(b.progress.lastContactAt, b.zone)}
              {b.progress.lastContactOutcome &&
                ` · ${outcomeLabels[b.progress.lastContactOutcome]}`}
            </Text>
          ) : (
            <Text type="secondary">Chưa ghi nhận liên hệ</Text>
          )}
          {view === 'resolved' && b.resolvedAt && (
            <Text type="secondary">
              <span>Thời điểm xử lý</span>: <span>{formatHotelDateTime(b.resolvedAt, b.zone)}</span>
            </Text>
          )}
        </div>
      ),
    },
    {
      title: 'Trạng thái / cần làm',
      key: 'action',
      width: 210,
      render: (_, b) => (
        <div className="front-desk-cell" title={nextArrivalAction(b.progress)}>
          <Tag
            className={`arrival-order__status arrival-order__status--${b.bookingStatus.toLowerCase()}`}
          >
            {statuses[b.bookingStatus] ?? b.bookingStatus}
          </Tag>
          {b.progress?.reasons.map((reason) => (
            <span
              key={reason}
              className={`arrival-order__reason${reason === 'RECEPTION_EXPIRED' ? ' arrival-order__reason--urgent' : ''}`}
            >
              {reasonLabels[reason]}
            </span>
          ))}
          {b.progress?.holdPending && !b.progress.reasons.includes('HOLD_REQUEST') && (
            <Tag color="orange">Chờ duyệt nhận sau hạn</Tag>
          )}
          {b.bookingStatus === 'CONFIRMED' && !b.progress?.reasons.length && (
            <Text type="secondary">{nextArrivalAction(b.progress)}</Text>
          )}
        </div>
      ),
    },
    {
      title: 'Thao tác',
      key: 'buttons',
      fixed: 'right',
      width: 150,
      render: (_, b) => (
        <Space orientation="vertical" size={8}>
          {!loading && canCheckIn && b.progress?.canReceive && (
            <Link to={`/front-desk/check-in?bookingCode=${encodeURIComponent(b.bookingCode)}`}>
              <Button type="primary">Nhận phòng</Button>
            </Link>
          )}
          <Button disabled={loading} onClick={() => onOpen(b)}>
            {view === 'resolved' || b.bookingStatus !== 'CONFIRMED' ? 'Xem kết quả' : 'Xử lý khách'}
          </Button>
        </Space>
      ),
    },
  ];

  const table = (
    <Table<TodayArrival>
      aria-label={`Các phòng trong đơn ${reference}`}
      columns={columns}
      dataSource={order.rooms}
      rowKey="bookingId"
      pagination={false}
      tableLayout="fixed"
      scroll={{ x: multiple ? 1054 : 1010 }}
      loading={loading}
      rowClassName={(room) => (matched.has(room.bookingId) ? '' : 'arrival-order__outside-filter')}
      rowSelection={
        multiple && selectable.length > 0
          ? {
              selectedRowKeys: selected.map((r) => r.bookingId),
              onChange: setChecked,
              getCheckboxProps: (r) => ({
                disabled: loading || !selectable.some((s) => s.bookingId === r.bookingId),
                'aria-label': `Chọn phòng ${r.bookingCode}`,
              }),
            }
          : undefined
      }
    />
  );
  return (
    <ConfigProvider theme={tableTheme}>
      <section
        className={`arrival-order arrival-order--${tone}${expanded ? ' arrival-order--expanded' : ''}`}
        aria-label={`Đơn ${reference}`}
      >
        <div className="arrival-order__header">
          <div className="arrival-order__identity">
            <span className="arrival-order__avatar" aria-hidden="true">
              <HomeOutlined />
            </span>
            <div className="front-desk-cell">
              <div className="arrival-order__guest-heading">
                <Text strong>{contact?.fullName ?? 'Chưa có thông tin người đặt'}</Text>
                <span className="arrival-order__room-count">{order.rooms.length} phòng</span>
              </div>
              <div className="arrival-order__contact">
                <PhoneOutlined aria-hidden="true" />
                <Text type="secondary">
                  {contact?.phone ?? contact?.email ?? 'Chưa có thông tin liên hệ'}
                </Text>
              </div>
              <BookingReference code={reference} />
            </div>
          </div>
          <div className="arrival-order__summary">
            <div className={`arrival-order__work arrival-order__work--${tone}`}>
              {view === 'action' ? (
                <WarningOutlined aria-hidden="true" />
              ) : view === 'resolved' ? (
                <CheckCircleOutlined aria-hidden="true" />
              ) : (
                <ClockCircleOutlined aria-hidden="true" />
              )}
              <span>
                {order.matchedBookingIds.length}/{order.rooms.length} phòng {workLabel}
              </span>
            </div>
            <div className="arrival-order__statuses">
              {Object.entries(counts).map(([status, count]) => (
                <Tag
                  key={status}
                  className={`arrival-order__status arrival-order__status--${status.toLowerCase()}`}
                >
                  {count} {summaryLabels[status] ?? status}
                </Tag>
              ))}
            </div>
          </div>
          <div className="arrival-order__actions">
            <Button
              type="primary"
              className="arrival-order__detail"
              disabled={loading}
              onClick={() => onOpen(anchor, { showOrderRooms: multiple })}
            >
              Xem chi tiết <ArrowRightOutlined aria-hidden="true" />
            </Button>
            <Button
              type="text"
              className="arrival-order__toggle"
              icon={
                expanded ? (
                  <DownOutlined aria-hidden="true" />
                ) : (
                  <RightOutlined aria-hidden="true" />
                )
              }
              onClick={onToggle}
              aria-label={`${expanded ? 'Thu gọn' : 'Mở'} đơn ${reference}`}
              aria-expanded={expanded}
              aria-controls={`order-rooms-${order.key}`}
            >
              {expanded ? 'Thu gọn' : `Xem ${order.rooms.length} phòng`}
            </Button>
          </div>
        </div>
        <div className="arrival-order__meta">
          <span>
            <CalendarOutlined aria-hidden="true" />{' '}
            {sameStay
              ? `${dayjs(anchor.checkInDate).format('DD/MM/YYYY')} → ${dayjs(anchor.checkOutDate).format('DD/MM/YYYY')}`
              : 'Các phòng có kỳ ở khác nhau'}
          </span>
          <span title={roomTypes.join(' · ')}>
            <HomeOutlined aria-hidden="true" />{' '}
            {roomTypes.length === 1 ? roomTypes[0] : `${roomTypes.length} hạng phòng`}
          </span>
          <span>
            <TeamOutlined aria-hidden="true" /> {guests} khách
          </span>
        </div>
        {expanded && (
          <div id={`order-rooms-${order.key}`} className="arrival-order__body">
            {multiple && selectable.length > 0 && (
              <div
                className={`arrival-order__toolbar${selected.length ? ' arrival-order__toolbar--selected' : ''}`}
              >
                <div className="arrival-order__selection">
                  <Text strong>
                    {selected.length
                      ? `Đã chọn ${selected.length} phòng`
                      : 'Chọn phòng để thao tác'}
                  </Text>
                  <Tooltip title="Chỉ áp dụng cho các phòng được chọn, phù hợp bộ lọc và chưa nhận phòng.">
                    <InfoCircleOutlined aria-label="Thông tin phạm vi cập nhật" />
                  </Tooltip>
                  {selected.length > 0 && (
                    <Button type="text" size="small" onClick={() => setChecked([])}>
                      Bỏ chọn
                    </Button>
                  )}
                </div>
                <Space wrap size={8}>
                  <Button
                    size="small"
                    disabled={loading || !selected.length}
                    onClick={() => bulk('estimate')}
                  >
                    Cập nhật giờ đến
                  </Button>
                  <Button
                    size="small"
                    disabled={loading || !selected.length}
                    onClick={() => bulk('contact')}
                  >
                    Ghi liên hệ
                  </Button>
                  <Button
                    size="small"
                    disabled={loading || !selected.length}
                    onClick={() => bulk('request-hold')}
                  >
                    Xin nhận sau hạn
                  </Button>
                </Space>
              </div>
            )}
            {table}
          </div>
        )}
      </section>
    </ConfigProvider>
  );
}
