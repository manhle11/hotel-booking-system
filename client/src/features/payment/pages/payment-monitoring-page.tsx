import { formatTime, money } from '../utils/payment-format';
import { useState, useDeferredValue } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Typography,
  type TableColumnsType,
} from 'antd';
import { CatalogStatus, CatalogTableHint } from '../../../components/catalog/catalog-workspace';
import { useTableSorting } from '../../../hooks/use-table-sorting';
import { useAuth } from '../../authentication/providers/auth-context';
import { USER_ROLES } from '../../../types/common';
import {
  useMonitoredPayments,
  useMonitoredWebhookEvents,
  usePaymentMonitoringSummary,
  useWebhookEventDetail,
} from '../api/payment-monitoring-query';
import type {
  MonitoredPayment,
  MonitoredWebhookEvent,
  PaymentStatus,
  WebhookStatus,
} from '../types/payment-monitoring';
import {
  PaymentCode,
  PaymentDateFilter,
  PaymentDrawer,
  PaymentMetrics,
  PaymentSort,
  PaymentWorkspace,
} from '../components/payment-workspace';

const PAGE_SIZE = 10;
const paymentStatus: Record<PaymentStatus, { tone: string; label: string }> = {
  PENDING: { tone: 'pending', label: 'Chờ thanh toán' },
  SUCCESS: { tone: 'active', label: 'Thành công' },
  FAILED: { tone: 'error', label: 'Thất bại' },
  CANCELLED: { tone: 'paused', label: 'Đã hủy' },
  EXPIRED: { tone: 'paused', label: 'Hết hạn' },
  REFUNDED: { tone: 'refunded', label: 'Đã hoàn tiền' },
  PARTIALLY_REFUNDED: { tone: 'refunded', label: 'Hoàn tiền một phần' },
};
const webhookStatus: Record<WebhookStatus, { tone: string; label: string }> = {
  RECEIVED: { tone: 'occupied', label: 'Đã tiếp nhận' },
  PROCESSING: { tone: 'pending', label: 'Đang xử lý' },
  PROCESSED: { tone: 'active', label: 'Đã xử lý' },
  FAILED: { tone: 'error', label: 'Xử lý lỗi' },
  IGNORED: { tone: 'paused', label: 'Đã bỏ qua' },
};
function Status({ value, webhook = false }: { value: string; webhook?: boolean }) {
  const config = webhook
    ? webhookStatus[value as WebhookStatus]
    : paymentStatus[value as PaymentStatus];
  return <CatalogStatus tone={config?.tone ?? 'paused'}>{config?.label ?? value}</CatalogStatus>;
}
export function PaymentMonitoringPage() {
  const location = useLocation();
  // Sidebar navigation creates a fresh filter context for each route.
  return (
    <MonitoringView
      key={location.pathname + location.search}
      webhook={location.pathname.endsWith('/webhook-events')}
    />
  );
}
function MonitoringView({ webhook }: { webhook: boolean }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { roles } = useAuth();
  const canViewWebhookDetails =
    roles.includes(USER_ROLES.manager) && !roles.includes(USER_ROLES.admin);
  const [keyword, setKeyword] = useState(searchParams.get('keyword') ?? '');
  const deferredKeyword = useDeferredValue(keyword);
  const [status, setStatus] = useState<string>();
  const [dates, setDates] = useState<{ fromDate?: string; toDate?: string }>({});
  const [page, setPage] = useState(0);
  const paymentSorting = useTableSorting<MonitoredPayment>(() => setPage(0));
  const eventSorting = useTableSorting<MonitoredWebhookEvent>(() => setPage(0));
  const sorting = webhook ? eventSorting : paymentSorting;
  const [selectedPayment, setSelectedPayment] = useState<MonitoredPayment>();
  const [selectedEvent, setSelectedEvent] = useState<MonitoredWebhookEvent>();
  const params = {
    page,
    size: PAGE_SIZE,
    keyword: deferredKeyword,
    status,
    ...dates,
    ...(sorting.sort ? { sort: sorting.sort } : {}),
  };
  const summary = usePaymentMonitoringSummary();
  const payments = useMonitoredPayments(params, !webhook);
  const events = useMonitoredWebhookEvents(params, webhook);
  const current = webhook ? events : payments;
  const detailQuery = useWebhookEventDetail(selectedEvent?.id, canViewWebhookDetails);
  const detail = detailQuery.data;
  const relatedEvents = useMonitoredWebhookEvents(
    { page: 0, size: 10, keyword: selectedPayment?.paymentCode },
    Boolean(selectedPayment),
  );
  const relatedPayments = useMonitoredPayments(
    { page: 0, size: 10, keyword: selectedEvent?.paymentCode ?? undefined },
    Boolean(selectedEvent?.paymentCode),
  );
  const linkedPayment = relatedPayments.data?.content.find(
    (p) => p.paymentCode === selectedEvent?.paymentCode,
  );
  const refresh = () => {
    void summary.refetch();
    void current.refetch();
  };
  const openEvents = (code: string) =>
    navigate(`/payment-monitoring/webhook-events?keyword=${encodeURIComponent(code)}`);
  const paymentColumns: TableColumnsType<MonitoredPayment> = [
    {
      title: 'Giao dịch / đặt phòng',
      ...paymentSorting.column('paymentCode'),
      width: 280,
      render: (_, r) => (
        <div className="catalog-cell">
          <PaymentCode value={r.paymentCode} onOpen={() => setSelectedPayment(r)} />
          <PaymentCode value={r.bookingCode} />
        </div>
      ),
    },
    {
      title: 'Số tiền',
      ...paymentSorting.column('amount'),
      dataIndex: 'amount',
      width: 160,
      align: 'right',
      render: (value) => <span className="catalog-money">{money.format(value)}</span>,
    },
    {
      title: 'Trạng thái',
      ...paymentSorting.column('status'),
      width: 180,
      dataIndex: 'status',
      render: (value) => <Status value={value} />,
    },
    {
      title: 'Khởi tạo lúc',
      ...paymentSorting.column('createdAt'),
      dataIndex: 'createdAt',
      width: 170,
      render: formatTime,
    },
    {
      title: 'Thao tác',
      width: 110,
      fixed: 'right',
      render: (_, r) => (
        <Button size="small" onClick={() => setSelectedPayment(r)}>
          Chi tiết
        </Button>
      ),
    },
  ];
  const eventColumns: TableColumnsType<MonitoredWebhookEvent> = [
    {
      title: 'Sự kiện / ngân hàng',
      ...eventSorting.column('eventId'),
      width: 170,
      render: (_, r) => (
        <div className="catalog-cell">
          <PaymentCode
            value={r.eventId}
            onOpen={canViewWebhookDetails ? () => setSelectedEvent(r) : undefined}
          />
          <span className="catalog-secondary">{r.gateway ?? 'Chưa xác định'}</span>
        </div>
      ),
    },
    {
      title: 'Giao dịch liên quan',
      ...eventSorting.column('paymentCode'),
      width: 260,
      render: (_, r) => (
        <div className="catalog-cell">
          <PaymentCode value={r.paymentCode} />
          {r.lastError && (
            <Typography.Paragraph
              type="danger"
              style={{ margin: 0, fontSize: 12 }}
              ellipsis={{ rows: 2, tooltip: r.lastError }}
            >
              {r.lastError}
            </Typography.Paragraph>
          )}
        </div>
      ),
    },
    {
      title: 'Số tiền',
      ...eventSorting.column('transferAmount'),
      width: 155,
      align: 'right',
      dataIndex: 'transferAmount',
      render: (value) => <span className="catalog-money">{money.format(value)}</span>,
    },
    {
      title: 'Xử lý',
      ...eventSorting.column('status'),
      width: 155,
      render: (_, r) => (
        <div className="catalog-cell">
          <span>
            <Status value={r.status} webhook />
          </span>
          <span className="catalog-secondary">{r.attempts} lần thử</span>
        </div>
      ),
    },
    {
      title: 'Tiếp nhận lúc',
      ...eventSorting.column('receivedAt'),
      width: 170,
      dataIndex: 'receivedAt',
      render: formatTime,
    },
    ...(canViewWebhookDetails
      ? [
          {
            title: 'Thao tác',
            width: 110,
            fixed: 'right' as const,
            render: (_: unknown, r: MonitoredWebhookEvent) => (
              <Button size="small" onClick={() => setSelectedEvent(r)}>
                Chi tiết
              </Button>
            ),
          },
        ]
      : []),
  ];
  const pagination = {
    current: page + 1,
    pageSize: PAGE_SIZE,
    total: current.data?.totalElements ?? 0,
    showSizeChanger: false,
    onChange: (value: number) => setPage(value - 1),
  };
  return (
    <PaymentWorkspace
      title={webhook ? 'Nhật ký webhook' : 'Giao dịch'}
      description={
        webhook
          ? 'Theo dõi tiếp nhận và xử lý thông báo giao dịch từ ngân hàng.'
          : 'Tra cứu giao dịch và đối chiếu trạng thái thanh toán của đặt phòng.'
      }
      loading={current.isFetching}
      onRefresh={refresh}
    >
      {summary.isError ? (
        <Alert
          type="error"
          title="Chưa tải được thống kê"
          description={summary.error.message}
          action={<Button onClick={() => void summary.refetch()}>Thử lại</Button>}
        />
      ) : (
        <PaymentMetrics
          scope="Toàn bộ hệ thống · Không áp dụng bộ lọc bên dưới"
          items={
            webhook
              ? [
                  { label: 'Tổng sự kiện', value: summary.data?.totalWebhookEvents ?? '—' },
                  {
                    label: 'Xử lý lỗi',
                    value: summary.data?.failedWebhookEvents ?? '—',
                    tone: 'error',
                  },
                ]
              : [
                  { label: 'Tổng giao dịch', value: summary.data?.totalPayments ?? '—' },
                  {
                    label: 'Trạng thái thành công',
                    value: summary.data?.successfulPayments ?? '—',
                    tone: 'success',
                  },
                ]
          }
        />
      )}
      <Card>
        <div className="catalog-toolbar">
          <Input.Search
            allowClear
            maxLength={150}
            aria-label="Tra cứu giao dịch"
            placeholder={webhook ? 'Event hoặc mã thanh toán' : 'Booking hoặc mã thanh toán'}
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPage(0);
            }}
          />
          <Select
            allowClear
            aria-label="Lọc trạng thái"
            placeholder="Tất cả trạng thái"
            value={status}
            options={Object.entries(webhook ? webhookStatus : paymentStatus).map(([value, v]) => ({
              value,
              label: v.label,
            }))}
            onChange={(value) => {
              setStatus(value);
              setPage(0);
            }}
          />
          <PaymentDateFilter
            {...dates}
            onChange={(fromDate, toDate) => {
              setDates({ fromDate, toDate });
              setPage(0);
            }}
          />
        </div>
        <p className="payment-refund-notice">
          {webhook
            ? 'Khoảng ngày tính theo lúc tiếp nhận, múi giờ khách sạn. Trạng thái xử lý webhook được theo dõi riêng với kết quả thanh toán.'
            : 'Khoảng ngày tính theo lúc khởi tạo, múi giờ khách sạn. Có thể tìm theo mã thanh toán, booking hoặc mã đơn.'}
        </p>
        <div className="catalog-summary">
          <span>
            {current.isError ? (
              'Chưa tải được danh sách'
            ) : (
              <>
                <strong>{current.data?.totalElements ?? 0}</strong>{' '}
                {webhook ? 'sự kiện' : 'giao dịch'} phù hợp bộ lọc
              </>
            )}
          </span>
          <PaymentSort
            value={sorting.sort}
            onChange={sorting.setSort}
            fields={
              webhook
                ? [
                    ['eventId', 'Sự kiện'],
                    ['gateway', 'Ngân hàng'],
                    ['paymentCode', 'Mã thanh toán'],
                    ['transferAmount', 'Số tiền'],
                    ['status', 'Xử lý'],
                    ['attempts', 'Số lần thử'],
                    ['receivedAt', 'Tiếp nhận lúc'],
                  ]
                : [
                    ['paymentCode', 'Mã thanh toán'],
                    ['bookingCode', 'Đặt phòng'],
                    ['amount', 'Số tiền'],
                    ['status', 'Trạng thái'],
                    ['createdAt', 'Khởi tạo lúc'],
                    ['paidAt', 'Thanh toán lúc'],
                  ]
            }
          />
        </div>
        {current.isError ? (
          <Alert
            type="error"
            title="Không tải được danh sách"
            description={current.error.message}
            action={<Button onClick={() => void current.refetch()}>Thử lại</Button>}
          />
        ) : (
          <>
            <CatalogTableHint />
            {webhook ? (
              <Table<MonitoredWebhookEvent>
                rowKey="id"
                columns={eventColumns}
                dataSource={events.data?.content ?? []}
                loading={events.isFetching}
                tableLayout="fixed"
                scroll={{ x: 1020 }}
                pagination={pagination}
                onChange={eventSorting.onChange}
                locale={{ emptyText: <Empty description="Không có sự kiện phù hợp" /> }}
              />
            ) : (
              <Table<MonitoredPayment>
                rowKey="id"
                columns={paymentColumns}
                dataSource={payments.data?.content ?? []}
                loading={payments.isFetching}
                tableLayout="fixed"
                scroll={{ x: 900 }}
                pagination={pagination}
                onChange={paymentSorting.onChange}
                locale={{ emptyText: <Empty description="Không có giao dịch phù hợp" /> }}
              />
            )}
          </>
        )}
      </Card>
      <PaymentDrawer
        title="Chi tiết giao dịch"
        open={Boolean(selectedPayment)}
        onClose={() => setSelectedPayment(undefined)}
      >
        {selectedPayment && (
          <>
            <div className="payment-detail__amount">
              <span>Số tiền giao dịch</span>
              <strong>{money.format(selectedPayment.amount)}</strong>
              <Status value={selectedPayment.status} />
            </div>
            <Descriptions
              column={1}
              size="small"
              items={[
                {
                  key: 'pay',
                  label: 'Mã thanh toán',
                  children: (
                    <Typography.Text className="payment-full-code" copyable>
                      {selectedPayment.paymentCode}
                    </Typography.Text>
                  ),
                },
                {
                  key: 'book',
                  label: 'Booking / đơn',
                  children: (
                    <Typography.Text className="payment-full-code" copyable>
                      {selectedPayment.bookingCode}
                    </Typography.Text>
                  ),
                },
                {
                  key: 'created',
                  label: 'Khởi tạo lúc',
                  children: formatTime(selectedPayment.createdAt),
                },
                {
                  key: 'paid',
                  label: 'Thanh toán lúc',
                  children: formatTime(selectedPayment.paidAt),
                },
              ]}
            />
            <div className="catalog-summary">
              <strong>Webhook liên quan</strong>
              <Button size="small" onClick={() => openEvents(selectedPayment.paymentCode)}>
                Xem nhật ký liên quan
              </Button>
            </div>
            {relatedEvents.isLoading && <Spin />}
            {relatedEvents.isError && (
              <Alert
                type="error"
                title={relatedEvents.error.message}
                action={<Button onClick={() => void relatedEvents.refetch()}>Thử lại</Button>}
              />
            )}
            {relatedEvents.data && (
              <>
                <p className="payment-refund-notice">
                  {relatedEvents.data.totalElements} sự kiện khớp mã thanh toán · Hiển thị tối đa 10
                  sự kiện.
                </p>
                <Space orientation="vertical" style={{ width: '100%' }}>
                  {relatedEvents.data.content
                    .filter((e) => e.paymentCode === selectedPayment.paymentCode)
                    .map((e) => (
                      <Card key={e.id} size="small">
                        <div className="catalog-cell">
                          <PaymentCode
                            value={e.eventId}
                            onOpen={
                              canViewWebhookDetails
                                ? () => {
                                    setSelectedPayment(undefined);
                                    setSelectedEvent(e);
                                  }
                                : undefined
                            }
                          />
                          <span>{formatTime(e.receivedAt)}</span>
                          <span>
                            <Status webhook value={e.status} />
                          </span>
                        </div>
                      </Card>
                    ))}
                </Space>
                {relatedEvents.data.totalElements === 0 && (
                  <Empty description="Chưa có webhook liên quan" />
                )}
              </>
            )}
          </>
        )}
      </PaymentDrawer>
      <PaymentDrawer
        title="Chi tiết webhook"
        open={canViewWebhookDetails && Boolean(selectedEvent)}
        onClose={() => setSelectedEvent(undefined)}
      >
        {selectedEvent && (
          <>
            <div className="payment-detail__amount">
              <span>Số tiền trong thông báo ngân hàng</span>
              <strong>{money.format(selectedEvent.transferAmount)}</strong>
              <Status webhook value={selectedEvent.status} />
            </div>
            <Descriptions
              column={1}
              size="small"
              items={[
                {
                  key: 'event',
                  label: 'Event ID',
                  children: <Typography.Text copyable>{selectedEvent.eventId}</Typography.Text>,
                },
                { key: 'gateway', label: 'Ngân hàng', children: selectedEvent.gateway ?? '—' },
                {
                  key: 'pay',
                  label: 'Mã thanh toán',
                  children: selectedEvent.paymentCode ? (
                    <Typography.Text className="payment-full-code" copyable>
                      {selectedEvent.paymentCode}
                    </Typography.Text>
                  ) : (
                    'Chưa liên kết'
                  ),
                },
                {
                  key: 'status',
                  label: 'Kết quả thanh toán',
                  children: !selectedEvent.paymentCode ? (
                    'Chưa liên kết giao dịch'
                  ) : relatedPayments.isLoading ? (
                    'Đang tra cứu…'
                  ) : relatedPayments.isError ? (
                    'Chưa tải được giao dịch'
                  ) : linkedPayment ? (
                    <Status value={linkedPayment.status} />
                  ) : (
                    'Chưa tìm thấy giao dịch khớp mã'
                  ),
                },
                {
                  key: 'time',
                  label: 'Tiếp nhận lúc',
                  children: formatTime(selectedEvent.receivedAt),
                },
                { key: 'attempts', label: 'Số lần thử', children: selectedEvent.attempts },
                {
                  key: 'ref',
                  label: 'Tham chiếu ngân hàng',
                  children: selectedEvent.transactionReference ?? '—',
                },
              ]}
            />
            {selectedEvent.paymentCode && (
              <Button
                onClick={() =>
                  navigate(
                    `/payment-monitoring/payments?keyword=${encodeURIComponent(selectedEvent.paymentCode!)}`,
                  )
                }
              >
                Tra cứu giao dịch liên quan
              </Button>
            )}
          </>
        )}
        <div className="catalog-form-section">Thông tin xử lý và kỹ thuật</div>
        {detailQuery.isLoading && <Spin description="Đang tải chi tiết webhook" />}
        {detailQuery.isError && (
          <Alert
            type="error"
            title="Không tải được chi tiết webhook"
            description={detailQuery.error.message}
            action={<Button onClick={() => void detailQuery.refetch()}>Thử lại</Button>}
          />
        )}
        {detail && (
          <>
            {detail.lastError && <Alert type="error" title={detail.lastError} />}
            <Descriptions
              column={1}
              size="small"
              items={[
                { key: 'type', label: 'Loại sự kiện', children: detail.eventType ?? '—' },
                {
                  key: 'state',
                  label: 'Trạng thái xử lý hiện tại',
                  children: <Status webhook value={detail.status} />,
                },
                { key: 'attempts', label: 'Số lần xử lý hiện tại', children: detail.attempts },
                {
                  key: 'start',
                  label: 'Bắt đầu xử lý',
                  children: formatTime(detail.processingStartedAt),
                },
                { key: 'end', label: 'Xử lý xong', children: formatTime(detail.processedAt) },
                {
                  key: 'valid',
                  label: 'API key hợp lệ',
                  children: detail.signatureValid ? 'Có' : 'Không',
                },
                {
                  key: 'response',
                  label: 'Mã phản hồi',
                  children: detail.providerResponseStatusCode ?? '—',
                },
              ]}
            />
            <Collapse
              items={[
                {
                  key: 'dedup',
                  label: 'Thông tin chống trùng lặp',
                  children: (
                    <Descriptions
                      column={1}
                      items={[
                        {
                          key: 'key',
                          label: 'Khóa',
                          children: (
                            <Typography.Text className="payment-full-code" copyable>
                              {detail.deduplicationKey}
                            </Typography.Text>
                          ),
                        },
                        {
                          key: 'strategy',
                          label: 'Cách nhận diện',
                          children: detail.deduplicationStrategy,
                        },
                      ]}
                    />
                  ),
                },
                {
                  key: 'payload',
                  label: 'Nội dung webhook (payload)',
                  children: (
                    <pre className="payment-payload">{JSON.stringify(detail.payload, null, 2)}</pre>
                  ),
                },
                {
                  key: 'headers',
                  label: 'Thông tin header đã lọc',
                  children: (
                    <pre className="payment-payload">
                      {JSON.stringify(detail.safeHeaders ?? {}, null, 2)}
                    </pre>
                  ),
                },
              ]}
            />
          </>
        )}
      </PaymentDrawer>
    </PaymentWorkspace>
  );
}
