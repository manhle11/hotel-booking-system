import { ReloadOutlined, TeamOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  DatePicker,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Pagination,
  Tabs,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useAuth } from '../../authentication/providers/auth-context';
import { hasRouteRole, ROUTE_ROLES } from '../../../routes/route-access';
import { useArrivalOrders } from '../api/front-desk-query';
import type { TodayArrival, ArrivalWorkView } from '../types/today-arrivals';
import type { ArrivalReason } from '../types/arrival-handling';
import {
  ArrivalHandlingModal,
  type ArrivalHandlingSubject,
} from '../components/arrival-handling-modal';
import { getCheckInBookingContext } from '../../booking/api/booking-api';
import { hotelToday, HOTEL_TIME_ZONE } from '../../../utils/hotel-time';
import { reasonLabels } from '../arrival-presentation';
import { FrontDeskWorkspaceHeader } from '../components/front-desk-workspace';
import { ArrivalOrderCard, type ArrivalOrderOpenOptions } from '../components/arrival-order-card';
import './today-arrivals-page.css';

const { Text } = Typography;
const PAGE_SIZE = 20;
export function TodayArrivalsPage() {
  const { roles } = useAuth();
  const canCheckIn = hasRouteRole(roles, ROUTE_ROLES.reception);
  const [view, setView] = useState<ArrivalWorkView>('waiting');
  const [reason, setReason] = useState<ArrivalReason | undefined>();
  const [page, setPage] = useState(0);
  const [resolvedRange, setResolvedRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [selectedArrival, setSelectedArrival] = useState<ArrivalHandlingSubject | null>(null);
  const [detailOptions, setDetailOptions] = useState<ArrivalOrderOpenOptions>({});
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  function openArrival(arrival: TodayArrival, options: ArrivalOrderOpenOptions = {}) {
    setDetailOptions(options);
    setSelectedArrival(arrival);
  }
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  async function lookup(code: string) {
    if (!code.trim() || lookupBusy) return;
    setLookupBusy(true);
    setLookupError(null);
    try {
      setDetailOptions({});
      setSelectedArrival(await getCheckInBookingContext(code.trim()));
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : 'Không tra cứu được booking.');
    } finally {
      setLookupBusy(false);
    }
  }
  const arrivalsQuery = useArrivalOrders(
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
          setView(key as ArrivalWorkView);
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
      <section className="arrival-orders-list" aria-label="Danh sách đặt phòng">
        {!arrivalsQuery.isLoading && !arrivalsQuery.isError && (
          <div className="today-arrivals-page__summary">
            <TeamOutlined />
            <Text>
              Tổng cộng <Text strong>{arrivalsQuery.data?.totalElements ?? 0}</Text> đơn đặt phòng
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
          <>
            <Space wrap className="arrival-orders__controls">
              <Button
                onClick={() =>
                  setExpandedKeys(new Set(arrivalsQuery.data?.content.map((order) => order.key)))
                }
              >
                Mở tất cả
              </Button>
              <Button onClick={() => setExpandedKeys(new Set())}>Thu gọn tất cả</Button>
              <Text type="secondary">Mở từng đơn để xem và xử lý các phòng.</Text>
            </Space>
            {arrivalsQuery.isLoading ? (
              <Spin />
            ) : (
              arrivalsQuery.data?.content.map((order) => (
                <ArrivalOrderCard
                  key={order.key}
                  order={order}
                  expanded={expandedKeys.has(order.key)}
                  onToggle={() =>
                    setExpandedKeys((previous) => {
                      const next = new Set(previous);
                      if (next.has(order.key)) next.delete(order.key);
                      else next.add(order.key);
                      return next;
                    })
                  }
                  view={view}
                  canCheckIn={canCheckIn}
                  loading={arrivalsQuery.isPlaceholderData}
                  onOpen={openArrival}
                />
              ))
            )}
            <Pagination
              current={page + 1}
              pageSize={PAGE_SIZE}
              total={arrivalsQuery.data?.totalElements ?? 0}
              showSizeChanger={false}
              hideOnSinglePage
              onChange={(next) => setPage(next - 1)}
              showTotal={(total) => `Tổng ${total} đơn đặt phòng`}
            />
          </>
        )}
      </section>
      {selectedArrival && (
        <ArrivalHandlingModal
          key={`${selectedArrival.bookingCode}:${detailOptions.action ?? 'summary'}:${detailOptions.bookingCodes?.join(',') ?? ''}`}
          arrival={selectedArrival}
          initialAction={detailOptions.action}
          initialBookingCodes={detailOptions.bookingCodes}
          showOrderRooms={detailOptions.showOrderRooms}
          onClose={() => setSelectedArrival(null)}
        />
      )}
    </main>
  );
}
