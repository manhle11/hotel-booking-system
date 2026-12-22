import { formatTime, money } from '../utils/payment-format';
import { useState, useDeferredValue, type ReactNode } from 'react';
import {
  App,
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Empty,
  Form,
  Input,
  Pagination,
  Segmented,
  Select,
  Spin,
  Table,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CatalogStatus, CatalogTableHint } from '../../../components/catalog/catalog-workspace';
import { useTableSorting } from '../../../hooks/use-table-sorting';
import { confirmRefund, getPendingRefunds, supplyRefundDestination } from '../api/refund-api';
import type { RefundFilters, RefundInformation, RefundRequest } from '../types/refund';
import { RefundInformationForm } from '../components/refund-information-form';
import {
  PaymentCode,
  PaymentDateFilter,
  PaymentDrawer,
  PaymentMetrics,
  PaymentSort,
  PaymentWorkspace,
} from '../components/payment-workspace';

const PAGE_SIZE = 10;
const states: Record<RefundRequest['status'], { tone: string; label: string }> = {
  PENDING: { tone: 'pending', label: 'Chờ hoàn tiền' },
  PROCESSING: { tone: 'occupied', label: 'Đang xử lý' },
  SUCCESS: { tone: 'active', label: 'Đã hoàn tiền' },
  FAILED: { tone: 'error', label: 'Hoàn tiền lỗi' },
  CANCELLED: { tone: 'paused', label: 'Đã hủy' },
};
const hasDestination = (r: RefundRequest) =>
  Boolean(r.bankName?.trim() && r.accountHolderName?.trim() && r.accountNumber?.trim());
const newInformation = (): RefundInformation => ({
  method: 'BANK_TRANSFER',
  bankName: '',
  accountHolderName: '',
  accountNumber: '',
});
function RefundState({ value }: { value: RefundRequest['status'] }) {
  return (
    <CatalogStatus tone={states[value]?.tone ?? 'paused'}>
      {states[value]?.label ?? value}
    </CatalogStatus>
  );
}
export function RefundRequestsPage() {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(0);
  const sorting = useTableSorting<RefundRequest>(() => setPage(0));
  const [keyword, setKeyword] = useState('');
  const deferredKeyword = useDeferredValue(keyword);
  const [status, setStatus] = useState<RefundFilters['status']>('PENDING');
  const [dates, setDates] = useState<{ fromDate?: string; toDate?: string }>({});
  const [grouped, setGrouped] = useState(true);
  const [selected, setSelected] = useState<RefundRequest | null>(null);
  const [information, setInformation] = useState<RefundInformation>(newInformation);
  const [form] = Form.useForm<{ bankReference: string; verified: boolean }>();
  const filters = { keyword: deferredKeyword, status, ...dates };
  const refundQuery = useQuery({
    queryKey: ['refund-requests', page, sorting.sort, filters],
    queryFn: () => getPendingRefunds(page, PAGE_SIZE, sorting.sort, filters),
  });
  const refreshRelated = async () => {
    await queryClient.invalidateQueries({ queryKey: ['refund-requests'] });
    void queryClient.invalidateQueries({ queryKey: ['booking-change-settlements'] });
    void queryClient.invalidateQueries({ queryKey: ['booking-change-settlement'] });
    void queryClient.invalidateQueries({ queryKey: ['payment-monitoring'] });
  };
  const supplyDestination = useMutation({
    mutationFn: ({ refundId, information }: { refundId: string; information: RefundInformation }) =>
      supplyRefundDestination(refundId, information),
    onSuccess: async (record) => {
      setSelected(record);
      void message.success('Đã bổ sung tài khoản nhận hoàn.');
      await refreshRelated();
    },
    onError: (error: Error) => void message.error(error.message),
  });
  const confirmMutation = useMutation({
    mutationFn: ({ refundId, bankReference }: { refundId: string; bankReference: string }) =>
      confirmRefund(refundId, bankReference),
    onSuccess: async () => {
      setSelected(null);
      setPage(0);
      form.resetFields();
      void message.success('Đã xác nhận hoàn tiền cho khách.');
      await refreshRelated();
    },
    onError: (error: Error) => void message.error(error.message),
  });
  const busy = supplyDestination.isPending || confirmMutation.isPending;
  const open = (record: RefundRequest) => {
    form.resetFields();
    setInformation(newInformation());
    setSelected(record);
  };
  const records = refundQuery.data?.content ?? [];
  const pendingOnPage = records.filter((r) => r.status === 'PENDING');
  const groups = new Map<string, RefundRequest[]>();
  for (const r of records) {
    const key = r.bookingCode || r.paymentCode || r.refundId;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const columns: TableColumnsType<RefundRequest> = [
    {
      title: 'Đặt phòng / giao dịch',
      ...sorting.column('bookingCode'),
      width: 250,
      render: (_, r) => (
        <div className="catalog-cell">
          <PaymentCode value={r.bookingCode} />
          <PaymentCode value={r.paymentCode} />
          <PaymentCode
            value={r.refundId}
            onOpen={() => open(r)}
            label={`Mở khoản hoàn ${r.refundId}`}
          />
          <Typography.Paragraph
            type="secondary"
            style={{ margin: 0, fontSize: 12 }}
            ellipsis={{ rows: 2, tooltip: r.reason }}
          >
            {r.reason || 'Chưa ghi lý do'}
          </Typography.Paragraph>
        </div>
      ),
    },
    {
      title: 'Người nhận hoàn',
      ...sorting.column('bankAccount'),
      width: 220,
      render: (_, r) =>
        hasDestination(r) ? (
          <div className="catalog-cell">
            <strong>{r.accountHolderName}</strong>
            <span>{r.bankName}</span>
            <Typography.Text copyable={{ text: r.accountNumber! }}>
              {r.accountNumber}
            </Typography.Text>
          </div>
        ) : (
          <CatalogStatus tone="pending">Thiếu tài khoản nhận hoàn</CatalogStatus>
        ),
    },
    {
      title: 'Số tiền',
      ...sorting.column('amount'),
      width: 155,
      align: 'right',
      dataIndex: 'amount',
      render: (v) => <span className="catalog-money">{money.format(v)}</span>,
    },
    {
      title: 'Yêu cầu lúc',
      ...sorting.column('requestedAt'),
      width: 165,
      dataIndex: 'requestedAt',
      render: formatTime,
    },
    {
      title: 'Trạng thái',
      ...sorting.column('status'),
      width: 155,
      dataIndex: 'status',
      render: (value) => <RefundState value={value} />,
    },
    {
      title: 'Thao tác',
      width: 100,
      fixed: 'right',
      render: (_, r) => (
        <Button size="small" onClick={() => open(r)}>
          {r.status === 'PENDING' ? 'Xử lý' : 'Chi tiết'}
        </Button>
      ),
    },
  ];
  const renderTable = (data: RefundRequest[]) => (
    <Table<RefundRequest>
      rowKey="refundId"
      columns={columns}
      dataSource={data}
      pagination={false}
      onChange={sorting.onChange}
      tableLayout="fixed"
      scroll={{ x: 1045 }}
      locale={{ emptyText: <Empty description="Không có yêu cầu hoàn tiền phù hợp" /> }}
    />
  );
  const confirmReview = (values: { bankReference: string; verified: boolean }) => {
    if (!selected || selected.status !== 'PENDING' || !hasDestination(selected) || !values.verified)
      return;
    const record = selected,
      bankReference = values.bankReference.trim();
    modal.confirm({
      title: 'Xác nhận đã chuyển tiền?',
      content: (
        <>
          <p>Chỉ xác nhận sau khi đã chuyển tiền thành công cho khoản hoàn này.</p>
          <Descriptions
            column={1}
            size="small"
            items={[
              {
                key: 'id',
                label: 'Khoản hoàn',
                children: <span style={{ overflowWrap: 'anywhere' }}>{record.refundId}</span>,
              },
              {
                key: 'amount',
                label: 'Số tiền',
                children: <strong>{money.format(record.amount)}</strong>,
              },
              { key: 'holder', label: 'Người nhận', children: record.accountHolderName },
              { key: 'bank', label: 'Ngân hàng', children: record.bankName },
              { key: 'account', label: 'Số tài khoản', children: record.accountNumber },
              { key: 'ref', label: 'Mã tham chiếu', children: bankReference },
            ]}
          />
        </>
      ),
      okText: 'Xác nhận đã chuyển tiền',
      cancelText: 'Kiểm tra lại',
      onOk: () => confirmMutation.mutateAsync({ refundId: record.refundId, bankReference }),
    });
  };
  return (
    <PaymentWorkspace
      title="Yêu cầu hoàn tiền"
      description="Đối chiếu từng khoản hoàn và xác nhận sau khi đã chuyển tiền cho khách."
      loading={refundQuery.isFetching}
      onRefresh={() => void refundQuery.refetch()}
    >
      <PaymentMetrics
        scope="Trên trang hiện tại · Theo bộ lọc bên dưới"
        items={[
          { label: 'Khoản đang hiển thị', value: refundQuery.isError ? '—' : records.length },
          {
            label: 'Chờ hoàn',
            value: refundQuery.isError ? '—' : pendingOnPage.length,
            tone: 'warning',
          },
          {
            label: 'Tiền chờ hoàn trên trang',
            value: refundQuery.isError
              ? '—'
              : money.format(pendingOnPage.reduce((sum, r) => sum + r.amount, 0)),
            tone: 'warning',
          },
        ]}
      />
      <Card>
        <div className="catalog-toolbar">
          <Input.Search
            aria-label="Tìm khoản hoàn tiền"
            placeholder="Mã đơn, giao dịch hoặc người nhận"
            allowClear
            maxLength={150}
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value);
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc trạng thái hoàn tiền"
            value={status}
            options={[
              { value: 'ALL', label: 'Tất cả trạng thái' },
              ...Object.entries(states).map(([value, v]) => ({ value, label: v.label })),
            ]}
            onChange={(v) => {
              setStatus(v);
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
          Khoảng ngày tính theo lúc yêu cầu, múi giờ khách sạn. Mỗi khoản hoàn được đối chiếu và xác
          nhận riêng.
        </p>
        <div className="catalog-summary">
          <span>
            {refundQuery.isError ? (
              'Chưa tải được danh sách'
            ) : (
              <>
                <strong>{refundQuery.data?.totalElements ?? 0}</strong> khoản phù hợp bộ lọc
              </>
            )}
          </span>
          <Segmented
            aria-label="Cách xem khoản hoàn"
            options={[
              { value: true, label: 'Theo đơn' },
              { value: false, label: 'Từng khoản' },
            ]}
            value={grouped}
            onChange={setGrouped}
          />
          <PaymentSort
            value={sorting.sort}
            onChange={sorting.setSort}
            fields={[
              ['bookingCode', 'Đặt phòng'],
              ['paymentCode', 'Mã thanh toán'],
              ['amount', 'Số tiền'],
              ['bankAccount', 'Người nhận'],
              ['reason', 'Lý do'],
              ['requestedAt', 'Yêu cầu lúc'],
              ['status', 'Trạng thái'],
            ]}
          />
        </div>
        {grouped && (
          <p className="payment-refund-notice">
            Nhóm các khoản cùng đơn trên trang này; một đơn có thể còn khoản ở trang khác. Chọn
            “Từng khoản” để xem thứ tự sắp xếp toàn danh sách.
          </p>
        )}
        {refundQuery.isError ? (
          <Alert
            type="error"
            title={refundQuery.error.message}
            action={<Button onClick={() => void refundQuery.refetch()}>Thử lại</Button>}
          />
        ) : (
          <>
            <CatalogTableHint />
            <SpinWrapper loading={refundQuery.isFetching}>
              {grouped && records.length
                ? Array.from(groups, ([code, items]) => (
                    <section key={code} className="refund-group" aria-label={`Nhóm hoàn ${code}`}>
                      <div className="refund-group__header">
                        <PaymentCode value={code} />
                        <span>
                          <strong>{items.length}</strong> khoản trên trang
                        </span>
                        <span>
                          Chờ hoàn:{' '}
                          <strong>
                            {money.format(
                              items
                                .filter((r) => r.status === 'PENDING')
                                .reduce((sum, r) => sum + r.amount, 0),
                            )}
                          </strong>
                        </span>
                      </div>
                      {renderTable(items)}
                    </section>
                  ))
                : renderTable(records)}
            </SpinWrapper>
            {(refundQuery.data?.totalElements ?? 0) > PAGE_SIZE && (
              <Pagination
                align="end"
                current={page + 1}
                pageSize={PAGE_SIZE}
                total={refundQuery.data?.totalElements}
                showSizeChanger={false}
                onChange={(v) => setPage(v - 1)}
              />
            )}
          </>
        )}
      </Card>
      <PaymentDrawer
        title={
          selected?.status === 'PENDING' ? 'Xử lý khoản hoàn tiền' : 'Chi tiết khoản hoàn tiền'
        }
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        busy={busy}
        footer={
          selected?.status === 'PENDING' && hasDestination(selected) ? (
            <Button
              type="primary"
              loading={confirmMutation.isPending}
              disabled={busy}
              onClick={() => form.submit()}
            >
              Xác nhận đã chuyển tiền
            </Button>
          ) : undefined
        }
      >
        {selected && (
          <>
            <div className="payment-detail__amount">
              <span>Số tiền của khoản hoàn này</span>
              <strong>{money.format(selected.amount)}</strong>
              <RefundState value={selected.status} />
            </div>
            <Descriptions
              column={1}
              items={[
                {
                  key: 'bank',
                  label: 'Ngân hàng nhận',
                  children: selected.bankName || 'Chưa cung cấp',
                },
                {
                  key: 'holder',
                  label: 'Chủ tài khoản',
                  children: selected.accountHolderName || 'Chưa cung cấp',
                },
                {
                  key: 'account',
                  label: 'Số tài khoản',
                  children: selected.accountNumber ? (
                    <Typography.Text copyable>{selected.accountNumber}</Typography.Text>
                  ) : (
                    'Chưa cung cấp'
                  ),
                },
              ]}
            />
            <Descriptions
              column={1}
              size="small"
              items={[
                {
                  key: 'id',
                  label: 'Mã khoản hoàn',
                  children: (
                    <Typography.Text className="payment-full-code" copyable>
                      {selected.refundId}
                    </Typography.Text>
                  ),
                },
                {
                  key: 'booking',
                  label: 'Booking / đơn',
                  children: (
                    <Typography.Text className="payment-full-code" copyable>
                      {selected.bookingCode}
                    </Typography.Text>
                  ),
                },
                {
                  key: 'payment',
                  label: 'Mã thanh toán',
                  children: (
                    <Typography.Text className="payment-full-code" copyable>
                      {selected.paymentCode}
                    </Typography.Text>
                  ),
                },
                { key: 'reason', label: 'Lý do', children: selected.reason || '—' },
                {
                  key: 'requested',
                  label: 'Yêu cầu lúc',
                  children: formatTime(selected.requestedAt),
                },
                {
                  key: 'refunded',
                  label: 'Hoàn tiền lúc',
                  children: formatTime(selected.refundedAt),
                },
                {
                  key: 'bankReference',
                  label: 'Mã tham chiếu đã ghi nhận',
                  children: selected.bankReference || 'Chưa ghi nhận',
                },
              ]}
            />
            {selected.status === 'PENDING' && !hasDestination(selected) && (
              <>
                <Alert
                  type="warning"
                  title="Chưa đủ thông tin người nhận"
                  description="Xác minh tài khoản với khách trước khi chuyển tiền và xác nhận khoản hoàn."
                />
                {selected.refundMethod == null ? (
                  <>
                    <RefundInformationForm
                      value={information}
                      onChange={setInformation}
                      disabled={busy}
                    />
                    <Button
                      loading={supplyDestination.isPending}
                      disabled={
                        busy ||
                        !information.bankName.trim() ||
                        !information.accountHolderName.trim() ||
                        information.accountNumber.length < 4
                      }
                      onClick={() =>
                        supplyDestination.mutate({
                          refundId: selected.refundId,
                          information: {
                            ...information,
                            bankName: information.bankName.trim(),
                            accountHolderName: information.accountHolderName.trim(),
                          },
                        })
                      }
                    >
                      Lưu tài khoản nhận hoàn
                    </Button>
                  </>
                ) : (
                  <Alert
                    type="info"
                    title="Tài khoản đã được ghi nhận nhưng thiếu thông tin. Cần đối soát dữ liệu trước khi xác nhận."
                  />
                )}
              </>
            )}
            {selected.status === 'PENDING' && hasDestination(selected) && (
              <>
                <Alert
                  type="info"
                  title="Thao tác này ghi nhận khoản đã chuyển"
                  description="Thực hiện chuyển tiền qua ngân hàng trước, sau đó nhập mã tham chiếu để xác nhận. Mỗi khoản chỉ xác nhận một lần."
                />
                <Form form={form} layout="vertical" disabled={busy} onFinish={confirmReview}>
                  <Form.Item
                    name="bankReference"
                    label="Mã tham chiếu ngân hàng"
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: 'Vui lòng nhập mã tham chiếu ngân hàng',
                      },
                      { max: 120, message: 'Mã tham chiếu không được vượt quá 120 ký tự' },
                    ]}
                  >
                    <Input maxLength={120} placeholder="Mã giao dịch chuyển khoản hoàn tiền" />
                  </Form.Item>
                  <Form.Item
                    name="verified"
                    valuePropName="checked"
                    rules={[
                      {
                        validator: (_, v) =>
                          v
                            ? Promise.resolve()
                            : Promise.reject(
                                new Error('Vui lòng xác nhận đã đối chiếu khoản chuyển tiền'),
                              ),
                      },
                    ]}
                  >
                    <Checkbox>
                      Đã chuyển đúng số tiền và đối chiếu ngân hàng, chủ tài khoản, số tài khoản.
                    </Checkbox>
                  </Form.Item>
                </Form>
              </>
            )}
          </>
        )}
      </PaymentDrawer>
    </PaymentWorkspace>
  );
}
function SpinWrapper({ loading, children }: { loading: boolean; children: ReactNode }) {
  return <Spin spinning={loading}>{children}</Spin>;
}
