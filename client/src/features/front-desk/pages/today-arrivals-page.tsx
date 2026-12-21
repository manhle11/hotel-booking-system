import { ReloadOutlined, TeamOutlined, WarningOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Tabs,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../authentication/providers/auth-context';
import { hasRouteRole, ROUTE_ROLES } from '../../../routes/route-access';
import { useArrivals } from '../api/front-desk-query';
import type { TodayArrival, ArrivalView } from '../types/today-arrivals';
import type { ArrivalReason } from '../types/arrival-handling';
import {
  ArrivalHandlingModal,
  type ArrivalHandlingSubject,
} from '../components/arrival-handling-modal';
import { getCheckInBookingContext } from '../../booking/api/booking-api';
import { formatHotelDateTime, hotelToday, HOTEL_TIME_ZONE } from '../../../utils/hotel-time';
import { nextArrivalAction, reasonLabels, outcomeLabels } from '../arrival-presentation';
import { BookingReference, FrontDeskWorkspaceHeader } from '../components/front-desk-workspace';
import './today-arrivals-page.css';

const { Text } = Typography;
const PAGE_SIZE = 20;
const statuses: Record<string, string> = {
  CONFIRMED: 'Chờ khách đến',
  CHECKED_IN: 'Đã nhận phòng',
  CHECKED_OUT: 'Đã trả phòng',
  NO_SHOW: 'Đã đóng không đến',
  CANCELLED: 'Đã hủy theo yêu cầu',
};
export function TodayArrivalsPage() {
  const { roles } = useAuth();
  const canCheckIn = hasRouteRole(roles, ROUTE_ROLES.reception);
  const [view, setView] = useState<ArrivalView>('waiting');
  const [reason, setReason] = useState<ArrivalReason | undefined>();
  const [page, setPage] = useState(0);
  const [resolvedRange, setResolvedRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [selectedArrival, setSelectedArrival] = useState<ArrivalHandlingSubject | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  async function lookup(code: string) {
    if (!code.trim() || lookupBusy) return;
    setLookupBusy(true);
    setLookupError(null);
    try {
      setSelectedArrival(await getCheckInBookingContext(code.trim()));
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : 'Không tra cứu được booking.');
    } finally {
      setLookupBusy(false);
    }
  }
  const arrivalsQuery = useArrivals(
    {
      page,
      size: PAGE_SIZE,
      ...(reason ? { reason } : {}),
      ...(view === 'resolved' && resolvedRange
        ? {
            resolvedFrom: resolvedRange[0].format('YYYY-MM-DD'),
            resolvedTo: resolvedRange[1].format('YYYY-MM-DD'),
          }
        : {}),
    },
    view,
  );
  const hotelZone = arrivalsQuery.data?.content[0]?.zone ?? HOTEL_TIME_ZONE;
  const serverNow = arrivalsQuery.data?.content[0]?.serverNow;
  const today = serverNow
    ? dayjs(dayjs(serverNow).tz(hotelZone).format('YYYY-MM-DD'))
    : hotelToday(hotelZone);
  function changeResolvedRange(range: [Dayjs, Dayjs]) {
    setResolvedRange(range);
    setPage(0);
  }
  if (
    arrivalsQuery.isSuccess &&
    arrivalsQuery.data &&
    !arrivalsQuery.isPlaceholderData &&
    arrivalsQuery.data.page === page &&
    page > Math.max(0, arrivalsQuery.data.totalPages - 1)
  )
    setPage(Math.max(0, arrivalsQuery.data.totalPages - 1));
  const columns: TableColumnsType<TodayArrival> = [
    {
      title: 'Khách / đặt phòng',
      key: 'guest',
      width: 240,
      render: (_, b) => (
        <div className="front-desk-cell">
          {b.primaryGuest ? (
            <>
              <Text strong>{b.primaryGuest.fullName}</Text>
              <Text type="secondary">
                {b.primaryGuest.phone ?? b.primaryGuest.email ?? 'Chưa có liên hệ'}
              </Text>
            </>
          ) : (
            <Tag icon={<WarningOutlined />} color="warning">
              Thiếu thông tin khách
            </Tag>
          )}
          <BookingReference code={b.bookingCode} />
          {b.orderCode && (
            <>
              <BookingReference code={b.orderCode} />
              <Text type="secondary">
                Phòng {b.orderRoomNumber ?? '—'}/{b.roomCount}
              </Text>
            </>
          )}
        </div>
      ),
    },
    {
      title: 'Phòng / kỳ ở',
      key: 'stay',
      width: 210,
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
      width: 250,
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
            color={
              b.bookingStatus === 'CONFIRMED'
                ? 'blue'
                : b.bookingStatus === 'CHECKED_IN' || b.bookingStatus === 'CHECKED_OUT'
                  ? 'green'
                  : 'default'
            }
          >
            {statuses[b.bookingStatus] ?? b.bookingStatus}
          </Tag>
          {b.progress?.reasons.map((r) => (
            <Text key={r} type="warning">
              {reasonLabels[r]}
            </Text>
          ))}
          {b.progress?.holdPending && !b.progress.reasons.includes('HOLD_REQUEST') && (
            <Tag color="orange">Chờ duyệt nhận sau hạn</Tag>
          )}
          {!b.progress?.reasons.length && (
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
          {canCheckIn && b.progress?.canReceive && (
            <Link to={`/front-desk/check-in?bookingCode=${encodeURIComponent(b.bookingCode)}`}>
              <Button type="primary">Nhận phòng</Button>
            </Link>
          )}
          <Button onClick={() => setSelectedArrival(b)}>
            {view === 'resolved' ? 'Xem kết quả' : 'Xử lý khách'}
          </Button>
        </Space>
      ),
    },
  ];
  return (
    <main className="front-desk-workspace today-arrivals-page">
      <FrontDeskWorkspaceHeader
        title="Theo dõi khách đến"
        description="Theo dõi giờ hẹn, tiếp nhận khách và xử lý các trường hợp chưa đến."
        action={
          <Button
            icon={<ReloadOutlined />}
            loading={arrivalsQuery.isFetching}
            onClick={() => void arrivalsQuery.refetch()}
          >
            Làm mới
          </Button>
        }
      />
      <div className="front-desk-workspace__toolbar">
        <Input.Search
          aria-label="Tra cứu xử lý khách chưa đến theo mã booking"
          placeholder="Tra cứu mã booking, kể cả booking đã xử lý"
          enterButton="Tra cứu xử lý"
          loading={lookupBusy}
          onSearch={(code) => void lookup(code)}
        />
      </div>
      {lookupError && <Alert type="error" title={lookupError} />}
      <Tabs
        activeKey={view}
        onChange={(key) => {
          setView(key as ArrivalView);
          setPage(0);
          setReason(undefined);
        }}
        items={[
          { key: 'action', label: 'Cần xử lý' },
          { key: 'waiting', label: 'Chờ nhận phòng' },
          { key: 'resolved', label: 'Đã xử lý' },
        ]}
      />
      <p className="front-desk-workspace__hint">
        {view === 'resolved'
          ? 'Tra cứu theo ngày nhận phòng, đóng không đến hoặc hủy booking, theo giờ khách sạn. Kết quả mới nhất hiển thị trước.'
          : 'Bao gồm khách đến hôm nay, booking chưa đến từ ngày trước và các yêu cầu đang chờ duyệt.'}
      </p>
      {view === 'resolved' && (
        <Space wrap>
          <Text strong>Ngày xử lý:</Text>
          <DatePicker.RangePicker
            value={resolvedRange ?? [today, today]}
            format="DD/MM/YYYY"
            placeholder={['Từ ngày xử lý', 'Đến ngày xử lý']}
            allowClear={false}
            onChange={(dates) => {
              if (dates?.[0] && dates[1]) changeResolvedRange([dates[0], dates[1]]);
            }}
          />
          <Button onClick={() => changeResolvedRange([today, today])}>Hôm nay</Button>
          <Button
            onClick={() =>
              changeResolvedRange([today.subtract(1, 'day'), today.subtract(1, 'day')])
            }
          >
            Hôm qua
          </Button>
          <Button onClick={() => changeResolvedRange([today.subtract(6, 'day'), today])}>
            7 ngày qua
          </Button>
          <Button onClick={() => changeResolvedRange([today.startOf('month'), today])}>
            Tháng này
          </Button>
        </Space>
      )}
      {view === 'action' && (
        <Select
          aria-label="Lý do cần xử lý"
          value={reason ?? 'ALL'}
          style={{ width: 260 }}
          onChange={(value) => {
            setReason(value === 'ALL' ? undefined : (value as ArrivalReason));
            setPage(0);
          }}
          options={[
            { value: 'ALL', label: 'Tất cả lý do' },
            ...Object.entries(reasonLabels).map(([value, label]) => ({ value, label })),
          ]}
        />
      )}
      <Card>
        {!arrivalsQuery.isLoading && !arrivalsQuery.isError && (
          <div className="today-arrivals-page__summary">
            <TeamOutlined />
            <Text>
              Tổng cộng <Text strong>{arrivalsQuery.data?.totalElements ?? 0}</Text> booking trong
              nhóm
            </Text>
          </div>
        )}
        {arrivalsQuery.isError ? (
          <Alert
            type="error"
            showIcon
            title="Không thể tải danh sách khách đến"
            description={arrivalsQuery.error.message}
            action={
              <Button aria-label="Thử tải lại" onClick={() => void arrivalsQuery.refetch()}>
                Thử lại
              </Button>
            }
          />
        ) : !arrivalsQuery.isLoading && arrivalsQuery.data?.totalElements === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có booking trong nhóm này">
            <Button onClick={() => void arrivalsQuery.refetch()}>Làm mới</Button>
          </Empty>
        ) : (
          <Table<TodayArrival>
            columns={columns}
            dataSource={arrivalsQuery.data?.content ?? []}
            rowKey="bookingId"
            loading={arrivalsQuery.isLoading || arrivalsQuery.isPlaceholderData}
            pagination={{
              current: page + 1,
              pageSize: PAGE_SIZE,
              total: arrivalsQuery.data?.totalElements ?? 0,
              showSizeChanger: false,
              hideOnSinglePage: true,
              onChange: (next) => setPage(next - 1),
            }}
            tableLayout="fixed"
            scroll={{ x: 1060 }}
          />
        )}
      </Card>
      {selectedArrival && (
        <ArrivalHandlingModal
          key={selectedArrival.bookingCode}
          arrival={selectedArrival}
          onClose={() => setSelectedArrival(null)}
        />
      )}
    </main>
  );
}
