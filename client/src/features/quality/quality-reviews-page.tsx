import { useRefreshQuality } from './quality-data';
import { EyeOutlined, PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Input, Modal, Pagination, Select, Skeleton, Tag } from 'antd';
import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import { QualityReviewDrawer, SentimentTag } from './quality-review-drawer';
import {
  canManageQuality,
  effectiveSentiment,
  qualityApi,
  qualityError,
  queryKeys,
  reviewStatuses,
  sentiments,
  sources,
  ticketStatuses,
  type QualityScope,
  type ReviewFilters,
  type ReviewSummary,
} from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export function QualityReviewsPage() {
  const scope = useOutletContext<QualityScope>();
  const manage = canManageQuality(scope);
  const { params, period, update } = useQualitySearch();
  const [createOpen, setCreateOpen] = useState(false);
  const rawPage = Number(params.get('page') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage < 10_000_000 ? rawPage : 1;
  const rawId = params.get('review') ?? '';
  const reviewId = uuid.test(rawId) ? rawId : undefined;
  const filters: ReviewFilters = {
    ...period,
    page: page - 1,
    source: options(sources).some(({ value }) => value === params.get('source'))
      ? params.get('source')!
      : undefined,
    sentiment: options(sentiments).some(({ value }) => value === params.get('sentiment'))
      ? params.get('sentiment')!
      : undefined,
    aspect: params.get('aspect')?.slice(0, 80) || undefined,
    department: uuid.test(params.get('department') ?? '') ? params.get('department')! : undefined,
    rating: /^[1-5]$/.test(params.get('rating') ?? '') ? params.get('rating')! : undefined,
    q: params.get('q')?.slice(0, 200) || undefined,
  };
  const change = (field: string, value?: string) => update({ [field]: value, page: undefined });
  const catalog = useQuery({
    queryKey: queryKeys.catalog,
    queryFn: ({ signal }) => qualityApi.catalog(signal),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const inbox = useQuery({
    queryKey: queryKeys.inbox(filters),
    queryFn: ({ signal }) => qualityApi.inbox(filters, signal),
    refetchInterval: (query) =>
      query.state.data?.content.some(
        ({ review }) => review.status === 'PENDING' || review.status === 'FAILED',
      )
        ? 8000
        : false,
  });

  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Hộp thư review</h1>
          <p>Tìm phản hồi của khách, xác nhận nhãn và theo dõi ticket.</p>
        </div>
        {manage && (
          <div className="qm-page-actions">
            <Link
              className="qm-action-link"
              to={`${ROUTE_PATHS.qualityImport}?${qualitySearch(period)}`}
            >
              <UploadOutlined /> Nhập từ tệp
            </Link>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              Nhập review
            </Button>
          </div>
        )}
      </header>
      <QualityPeriodControl
        period={period}
        onChange={(next) => update({ ...next, page: undefined })}
      />
      <section className="qm-panel qm-inbox-panel">
        <div className="qm-inbox-filters">
          <SearchBox
            key={filters.q ?? ''}
            value={filters.q ?? ''}
            apply={(value) => change('q', value || undefined)}
          />
          <Select
            aria-label="Nguồn"
            placeholder="Mọi nguồn"
            allowClear
            value={filters.source}
            options={options(sources)}
            onChange={(value) => change('source', value)}
          />
          <Select
            aria-label="Cảm xúc"
            placeholder="Mọi cảm xúc"
            allowClear
            value={filters.sentiment}
            options={options(sentiments)}
            onChange={(value) => change('sentiment', value)}
          />
          <Select
            aria-label="Khía cạnh"
            placeholder="Mọi khía cạnh"
            allowClear
            showSearch={{ optionFilterProp: 'label' }}
            loading={catalog.isPending}
            value={filters.aspect}
            options={catalog.data?.map(({ code, label }) => ({ value: code, label }))}
            onChange={(value) => change('aspect', value)}
          />
          <Select
            aria-label="Bộ phận"
            placeholder="Mọi bộ phận"
            allowClear
            value={filters.department}
            loading={departments.isPending}
            options={departments.data?.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(value) => change('department', value)}
          />
          <Select
            aria-label="Số sao"
            placeholder="Mọi điểm sao"
            allowClear
            value={filters.rating}
            options={[5, 4, 3, 2, 1].map((value) => ({
              value: String(value),
              label: `${value} sao`,
            }))}
            onChange={(value) => change('rating', value)}
          />
        </div>
        {catalog.isError && <QualityLoadError error={catalog.error} retry={catalog.refetch} />}
        {departments.isError && (
          <QualityLoadError error={departments.error} retry={departments.refetch} />
        )}
        {inbox.isPending && (
          <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải hộp thư review" />
        )}
        {inbox.isError && <QualityLoadError error={inbox.error} retry={inbox.refetch} />}
        {inbox.data && !inbox.isError && (
          <>
            <div className="qm-inbox-count" role="status">
              {inbox.data.totalElements.toLocaleString('vi-VN')} review
            </div>
            {inbox.data.content.length ? (
              <ReviewTable rows={inbox.data.content} open={(id) => update({ review: id })} />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chưa tìm thấy review trong kỳ. Hãy mở rộng ngày hoặc bỏ bộ lọc."
              >
                {(filters.source ||
                  filters.sentiment ||
                  filters.aspect ||
                  filters.department ||
                  filters.rating ||
                  filters.q) && (
                  <Button
                    onClick={() =>
                      update({
                        source: undefined,
                        sentiment: undefined,
                        aspect: undefined,
                        department: undefined,
                        rating: undefined,
                        q: undefined,
                        page: undefined,
                      })
                    }
                  >
                    Xóa bộ lọc
                  </Button>
                )}
              </Empty>
            )}
            {inbox.data.totalElements > 0 && (
              <Pagination
                current={page}
                total={inbox.data.totalElements}
                pageSize={inbox.data.size}
                showSizeChanger={false}
                responsive
                onChange={(next) => update({ page: next === 1 ? undefined : String(next) })}
              />
            )}
          </>
        )}
      </section>
      {reviewId && (
        <QualityReviewDrawer
          key={reviewId}
          id={reviewId}
          scope={scope}
          departments={departments.data ?? []}
          close={() => update({ review: undefined })}
        />
      )}
      {createOpen && (
        <CreateReviewDialog
          close={() => setCreateOpen(false)}
          created={(id) => {
            setCreateOpen(false);
            update({ review: id });
          }}
        />
      )}
    </>
  );
}

function SearchBox({ value, apply }: { value: string; apply: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="qm-search"
      aria-label="Tìm review"
      onSubmit={(event) => {
        event.preventDefault();
        apply(draft.trim());
      }}
    >
      <Input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        prefix={<SearchOutlined />}
        maxLength={200}
        allowClear
        aria-label="Tìm theo nội dung"
        placeholder="Tìm trong nội dung…"
      />
      <Button htmlType="submit">Tìm</Button>
    </form>
  );
}

function ReviewTable({ rows, open }: { rows: ReviewSummary[]; open: (id: string) => void }) {
  return (
    <div className="qm-inbox-scroll" role="region" aria-label="Danh sách review" tabIndex={0}>
      <table className="qm-inbox-table">
        <thead>
          <tr>
            <th scope="col">Nguồn và ngày</th>
            <th scope="col">Sao</th>
            <th scope="col">Nội dung</th>
            <th scope="col">Khía cạnh</th>
            <th scope="col">Ticket</th>
            <th scope="col">Chi tiết</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ review, aspects, ticketStatuses: statuses }) => {
            const visibleAspects = aspects.filter((item) => effectiveSentiment(item) !== 'NONE');
            return (
              <tr key={review.id} onClick={() => open(review.id)}>
                <td>
                  <strong>{sources[review.source]}</strong>
                  <small>{formatHotelDateTime(review.createdAt)}</small>
                </td>
                <td>
                  {review.rating === null ? (
                    '—'
                  ) : (
                    <>
                      <span aria-hidden="true">{review.rating} ★</span>
                      <span className="qm-visually-hidden">{review.rating} sao</span>
                    </>
                  )}
                </td>
                <td className="qm-review-text">
                  <p>{review.text || 'Review chỉ có số sao.'}</p>
                  {review.status !== 'ANALYZED' && <small>{reviewStatuses[review.status]}</small>}
                </td>
                <td>
                  <div className="qm-tag-wrap">
                    {visibleAspects.slice(0, 3).map((item) => (
                      <SentimentTag key={item.id} aspect={item} />
                    ))}
                    {visibleAspects.length > 3 && <Tag>+{visibleAspects.length - 3} khía cạnh</Tag>}
                    {!visibleAspects.length && <span>—</span>}
                  </div>
                </td>
                <td>
                  <div className="qm-tag-wrap">
                    {statuses.length ? (
                      statuses.map((status) => <Tag key={status}>{ticketStatuses[status]}</Tag>)
                    ) : (
                      <span>Chưa có</span>
                    )}
                  </div>
                </td>
                <td>
                  <Button
                    aria-label={`Xem review ${sources[review.source]} lúc ${formatHotelDateTime(review.createdAt)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      open(review.id);
                    }}
                    icon={<EyeOutlined />}
                  >
                    Xem
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type CreateValues = { text?: string; rating?: number; roomNo?: string };

function CreateReviewDialog({
  close,
  created,
}: {
  close: () => void;
  created: (id: string) => void;
}) {
  const refresh = useRefreshQuality();
  const [form] = Form.useForm<CreateValues>();
  const [validation, setValidation] = useState(false);
  const create = useMutation({
    mutationFn: qualityApi.createReview,
    onSuccess: (review) => {
      void refresh(review.id);
      created(review.id);
    },
  });
  return (
    <Modal
      title="Nhập review"
      open
      onCancel={create.isPending ? undefined : close}
      okText="Lưu review"
      cancelText="Hủy"
      onOk={() => form.submit()}
      confirmLoading={create.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => {
          const text = values.text?.trim();
          const valid = !!text || !!values.rating;
          setValidation(!valid);
          if (valid) create.mutate({ ...values, text, roomNo: values.roomNo?.trim() || undefined });
        }}
      >
        {validation && <Alert type="error" showIcon title="Nhập nội dung hoặc chọn số sao." />}
        {create.isError && <Alert type="error" showIcon title={qualityError(create.error)} />}
        <Form.Item label="Nội dung" name="text">
          <Input.TextArea rows={4} maxLength={16000} />
        </Form.Item>
        <Form.Item label="Số sao" name="rating">
          <Select
            allowClear
            options={[1, 2, 3, 4, 5].map((value) => ({ value, label: `${value} sao` }))}
          />
        </Form.Item>
        <Form.Item label="Số phòng" name="roomNo">
          <Input maxLength={30} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
