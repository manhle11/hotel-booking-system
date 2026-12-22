import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Select, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import dayjs from 'dayjs';
import { ReloadOutlined } from '@ant-design/icons';
import { BookingReference, FrontDeskWorkspaceHeader } from '../components/front-desk-workspace';
import { useSearchParams } from 'react-router-dom';
import { formatHotelDateTime } from '../../../utils/hotel-time';
import {
  listBookingChanges,
  type ChangeStatus,
  type BookingChangeRequest,
} from '../api/booking-change-api';
import { BookingChangeReview } from '../components/booking-change-review';
import { refreshArrivalsAfterCheckIn } from '../api/front-desk-query';
import { BookingChangeSettlementMonitor } from '../components/booking-change-settlement-monitor';

export function BookingChangeRequestsPage() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<ChangeStatus | ''>('PENDING');
  const [tab, setTab] = useState('requests');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const id = selected ?? params.get('requestId');
  const query = useQuery({
    queryKey: ['booking-change-requests', status, page],
    queryFn: () => listBookingChanges(status, page),
    refetchInterval: 10000,
    enabled: tab === 'requests',
  });
  function updated() {
    setPage(0);
    void client.invalidateQueries({ queryKey: ['booking-change-requests'] });
    void client.invalidateQueries({ queryKey: ['booking-change-settlements'] });
    void refreshArrivalsAfterCheckIn(client);
    for (const key of [
      'arrival-handling',
      'booking-history',
      'booking-detail',
      'booking-order',
      'booking-order-history',
      'refund-requests',
      'room-map',
      'room-types',
      'dashboard-report',
    ])
      void client.invalidateQueries({ queryKey: [key] });
  }
  return (
    <main className="front-desk-workspace">
      <FrontDeskWorkspaceHeader
        title="Yêu cầu & quyết toán"
        description="Xử lý yêu cầu hủy, đổi lịch và theo dõi thu / hoàn sau đổi lịch."
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'requests', label: 'Yêu cầu khách' },
          { key: 'settlements', label: 'Thu / hoàn phát sinh' },
        ]}
      />
      <div style={{ display: tab === 'settlements' ? undefined : 'none' }}>
        <BookingChangeSettlementMonitor active={tab === 'settlements'} />
      </div>
      <div
        className="front-desk-workspace"
        style={{ display: tab === 'requests' ? undefined : 'none' }}
      >
        <p className="front-desk-workspace__hint">
          Hủy đã xác nhận sẽ giải phóng phòng; đổi lịch chỉ có hiệu lực khi áp dụng báo giá khách đã
          chấp thuận.
        </p>
        <div className="front-desk-workspace__toolbar">
          <Select
            aria-label="Trạng thái yêu cầu"
            value={status}
            style={{ width: 220 }}
            onChange={(value) => {
              setStatus(value);
              setPage(0);
            }}
            options={[
              { value: 'PENDING', label: 'Chờ xử lý' },
              { value: 'APPROVED', label: 'Đã duyệt' },
              { value: 'REJECTED', label: 'Đã từ chối / kết thúc' },
              { value: '', label: 'Tất cả' },
            ]}
          />
          <Button
            icon={<ReloadOutlined />}
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Làm mới
          </Button>
        </div>
        {query.isError && <Alert type="error" title={query.error.message} />}
        <Card>
          <Table<BookingChangeRequest>
            rowKey="id"
            loading={query.isLoading}
            dataSource={query.data?.content ?? []}
            tableLayout="fixed"
            scroll={{ x: 1040 }}
            pagination={{
              current: page + 1,
              pageSize: 20,
              total: query.data?.totalElements ?? 0,
              onChange: (value) => setPage(value - 1),
              showSizeChanger: false,
              hideOnSinglePage: true,
              showTotal: (total) => `Tổng ${total} yêu cầu`,
            }}
            columns={[
              {
                title: 'Đặt phòng / phạm vi',
                width: 250,
                render: (_, row) => (
                  <div className="front-desk-cell">
                    <BookingReference code={row.bookingCode} />
                    {row.orderCode && <BookingReference code={row.orderCode} />}
                    <Typography.Text type="secondary">
                      {row.orderCode ? 'Áp dụng toàn đơn' : 'Áp dụng một phòng'}
                    </Typography.Text>
                  </div>
                ),
              },
              {
                title: 'Nội dung yêu cầu',
                width: 250,
                render: (_, row) => (
                  <div className="front-desk-cell">
                    <Typography.Text strong>
                      {row.type === 'CANCELLATION' ? 'Khách báo hủy' : 'Khách xin đổi lịch'}
                    </Typography.Text>
                    {row.checkInDate && (
                      <Typography.Text type="secondary">
                        {dayjs(row.checkInDate).format('DD/MM/YYYY')} →{' '}
                        {dayjs(row.checkOutDate).format('DD/MM/YYYY')}
                      </Typography.Text>
                    )}
                  </div>
                ),
              },
              {
                title: 'Ghi nhận',
                width: 210,
                render: (_, row) => (
                  <div className="front-desk-cell">
                    <Typography.Text>{row.requestedBy}</Typography.Text>
                    <Typography.Text type="secondary">
                      {formatHotelDateTime(row.requestedAt)}
                    </Typography.Text>
                  </div>
                ),
              },
              {
                title: 'Trạng thái',
                width: 150,
                render: (_, row) => (
                  <Tag
                    color={
                      row.status === 'PENDING'
                        ? 'orange'
                        : row.status === 'APPROVED'
                          ? 'green'
                          : 'default'
                    }
                  >
                    {row.status === 'PENDING'
                      ? 'Chờ xử lý'
                      : row.status === 'APPROVED'
                        ? 'Đã duyệt'
                        : row.snapshot?.autoClosed
                          ? 'Đã kết thúc do hủy'
                          : 'Đã từ chối'}
                  </Tag>
                ),
              },
              {
                title: 'Thao tác',
                fixed: 'right',
                width: 180,
                render: (_, row) => (
                  <Button onClick={() => setSelected(row.id)}>Xem xét yêu cầu</Button>
                ),
              },
            ]}
          />
        </Card>
      </div>
      {id && (
        <BookingChangeReview
          key={id}
          id={id}
          onUpdated={updated}
          onClose={() => {
            setSelected(null);
            if (params.has('requestId')) {
              params.delete('requestId');
              setParams(params, { replace: true });
            }
          }}
        />
      )}
    </main>
  );
}
