import { Link } from 'react-router-dom';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { qualitySearch, useQualitySearch } from './quality-search';
import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  MinusCircleOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Form, Input, Modal, Select, Skeleton, Tag } from 'antd';
import { useState } from 'react';

import { formatHotelDateTime } from '../../utils/hotel-time';
import type {
  Aspect,
  Department,
  QualityScope,
  ReplyDraft,
  ReviewDetail,
  Sentiment,
  Severity,
} from './quality-data';
import {
  canManageQuality,
  effectiveSentiment,
  qualityApi,
  qualityError,
  queryKeys,
  reviewStatuses,
  sentiments,
  severityLabels,
  sources,
  ticketStatuses,
  useRefreshQuality,
} from './quality-data';
import { QualityLoadError } from './quality-shell';

export function SentimentTag({ aspect }: { aspect: Aspect }) {
  const sentiment = effectiveSentiment(aspect);
  const tone =
    sentiment === 'POSITIVE' ? 'positive' : sentiment === 'NEGATIVE' ? 'negative' : 'neutral';
  const Icon =
    tone === 'positive'
      ? CheckCircleOutlined
      : tone === 'negative'
        ? ExclamationCircleOutlined
        : MinusCircleOutlined;
  const uncertain = aspect.confidence < 0.7 && aspect.correctedSentiment === null;
  return (
    <Tag className={`qm-${tone} ${uncertain ? 'qm-uncertain' : ''}`} icon={<Icon />}>
      {aspect.label} · {sentiments[sentiment]}
      {uncertain && ' · Cần xác nhận'}
    </Tag>
  );
}

export function QualityReviewDrawer({
  id,
  scope,
  departments,
  close,
}: {
  id: string;
  scope: QualityScope;
  departments: Department[];
  close: () => void;
}) {
  const query = useQuery({
    queryKey: queryKeys.review(id),
    queryFn: ({ signal }) => qualityApi.detail(id, signal),
    refetchInterval: (state) => {
      const status = state.state.data?.review.status;
      return status === 'PENDING' || status === 'FAILED' ? 5000 : false;
    },
  });
  return (
    <Drawer
      title="Chi tiết review"
      open
      onClose={close}
      size="min(580px, 100vw)"
      rootClassName="qm-review-drawer"
    >
      {query.isPending && (
        <Skeleton active paragraph={{ rows: 10 }} aria-label="Đang tải chi tiết review" />
      )}
      {query.isError && <QualityLoadError error={query.error} retry={query.refetch} />}
      {query.data && !query.isError && (
        <ReviewContent data={query.data} scope={scope} departments={departments} />
      )}
    </Drawer>
  );
}

function ReviewContent({
  data,
  scope,
  departments,
}: {
  data: ReviewDetail;
  scope: QualityScope;
  departments: Department[];
}) {
  const { review, aspects, tickets, bookingCode, replyDraft } = data;
  const { period } = useQualitySearch();
  const manage = canManageQuality(scope);
  const [selected, setSelected] = useState<Aspect>();
  const [newTicket, setNewTicket] = useState(false);
  const [notice, setNotice] = useState<string>();
  const refresh = useRefreshQuality();
  const reanalyze = useMutation({
    mutationFn: () => qualityApi.reanalyze(review.id),
    onSuccess: () => {
      setNotice('Đã đưa review vào hàng đợi phân tích.');
      void refresh(review.id);
    },
  });

  return (
    <div className="qm-drawer-content">
      {notice && <Alert type="success" showIcon title={notice} />}
      {reanalyze.isError && <Alert type="error" showIcon title={qualityError(reanalyze.error)} />}
      <div className="qm-drawer-meta">
        <Tag>{sources[review.source]}</Tag>
        <Tag>{reviewStatuses[review.status]}</Tag>
        {review.rating !== null && <Tag>{review.rating} ★</Tag>}{' '}
        <time dateTime={review.createdAt}>{formatHotelDateTime(review.createdAt)}</time>
      </div>
      <section>
        <h3>Nội dung đánh giá</h3>
        <p className="qm-full-review">{review.text || 'Review chỉ có số sao.'}</p>
      </section>
      <dl className="qm-booking-meta">
        <div>
          <dt>Mã booking</dt>
          <dd>{bookingCode ?? '—'}</dd>
        </div>
        <div>
          <dt>Số phòng</dt>
          <dd>{review.roomNo ?? '—'}</dd>
        </div>
        <div>
          <dt>Ngày lưu trú</dt>
          <dd>{review.stayDate ? review.stayDate.split('-').reverse().join('/') : '—'}</dd>
        </div>
      </dl>
      <section>
        <div className="qm-drawer-heading">
          <h3>Khía cạnh</h3>
          {manage && review.status !== 'PENDING' && (
            <Button size="small" loading={reanalyze.isPending} onClick={() => reanalyze.mutate()}>
              Phân tích lại
            </Button>
          )}
        </div>
        {aspects.length ? (
          <ul className="qm-aspect-list">
            {aspects.map((aspect) => (
              <li key={aspect.id}>
                <div>
                  <SentimentTag aspect={aspect} />
                  <small>
                    Độ tin cậy {Math.round(aspect.confidence * 100)}%
                    {aspect.correctedSentiment && ' · Đã sửa nhãn'}
                  </small>
                </div>
                <Button
                  size="small"
                  aria-label={`Sửa nhãn ${aspect.label}`}
                  onClick={() => setSelected(aspect)}
                >
                  Sửa nhãn
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="qm-muted">
            {review.status === 'PENDING'
              ? 'Nhãn xuất hiện sau khi phân tích xong.'
              : 'Chưa có nhãn khía cạnh.'}
          </p>
        )}
      </section>
      <section>
        <div className="qm-drawer-heading">
          <h3>Ticket liên quan</h3>
          <Button
            onClick={() => setNewTicket(true)}
            disabled={!departments.some((dept) => dept.active)}
          >
            Tạo ticket
          </Button>
        </div>
        {tickets.length ? (
          <ul className="qm-ticket-list">
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link to={`${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period)}`}>
                  {ticket.code} · {ticket.title}
                </Link>
                <div>
                  <Tag>{ticketStatuses[ticket.status]}</Tag>
                  <Tag>{severityLabels[ticket.severity]}</Tag>
                </div>
                <small>Hạn xử lý {formatHotelDateTime(ticket.slaDueAt)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="qm-muted">Chưa có ticket cho review này.</p>
        )}
      </section>
      {manage && replyDraft && (
        <ReplyEditor key={replyDraft.version} id={review.id} draft={replyDraft} />
      )}
      {selected && (
        <CorrectionDialog
          aspect={selected}
          close={() => setSelected(undefined)}
          corrected={() => {
            setSelected(undefined);
            setNotice('Đã lưu nhãn đã sửa.');
            void refresh(review.id);
          }}
        />
      )}
      {newTicket && (
        <TicketDialog
          reviewId={review.id}
          departments={departments}
          aspects={aspects}
          close={() => setNewTicket(false)}
          created={() => {
            setNewTicket(false);
            setNotice('Đã tạo ticket.');
            void refresh(review.id);
          }}
        />
      )}
    </div>
  );
}

function ReplyEditor({ id, draft }: { id: string; draft: ReplyDraft }) {
  const [text, setText] = useState(draft.text ?? '');
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => qualityApi.saveReplyDraft(id, text, draft.version),
    onSuccess: (replyDraft) => {
      queryClient.setQueryData<ReviewDetail>(
        queryKeys.review(id),
        (detail) => detail && { ...detail, replyDraft },
      );
    },
  });
  return (
    <section className="qm-reply">
      <h3>Phản hồi cho khách</h3>
      <p className="qm-muted">
        Bản nháp được lưu trong PMS. Bạn có thể dùng nội dung này để phản hồi qua kênh của khách.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        <Input.TextArea
          rows={3}
          maxLength={4000}
          aria-label="Nội dung bản nháp phản hồi"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="qm-drawer-heading">
          <small role="status">
            {draft.savedAt ? `Đã lưu lúc ${formatHotelDateTime(draft.savedAt)}` : ''}
          </small>
          <Button
            htmlType="submit"
            loading={mutation.isPending}
            disabled={text === (draft.text ?? '')}
          >
            Lưu bản nháp
          </Button>
        </div>
      </form>
      {mutation.isError && (
        <Alert
          type="error"
          showIcon
          title={qualityError(mutation.error)}
          action={
            <Button
              size="small"
              onClick={() => void queryClient.invalidateQueries({ queryKey: queryKeys.review(id) })}
            >
              Tải bản mới
            </Button>
          }
        />
      )}
    </section>
  );
}

function CorrectionDialog({
  aspect,
  close,
  corrected,
}: {
  aspect: Aspect;
  close: () => void;
  corrected: () => void;
}) {
  const [value, setValue] = useState(effectiveSentiment(aspect));
  const mutation = useMutation({
    mutationFn: () => qualityApi.correct(aspect.id, value),
    onSuccess: corrected,
  });
  return (
    <Modal
      open
      title={`Sửa nhãn · ${aspect.label}`}
      onCancel={close}
      cancelText="Hủy"
      okText="Lưu nhãn"
      onOk={() => mutation.mutate()}
      confirmLoading={mutation.isPending}
    >
      {mutation.isError && <Alert type="error" showIcon title={qualityError(mutation.error)} />}
      <Select<Sentiment>
        aria-label="Nhãn cảm xúc"
        className="qm-control-full"
        value={value}
        onChange={setValue}
        options={Object.entries(sentiments).map(([key, label]) => ({
          label,
          value: key as Sentiment,
        }))}
      />
    </Modal>
  );
}

const automaticDepartment = 'auto';

type TicketValues = {
  title: string;
  departmentId: string;
  aspectCode?: string;
  severity: Severity;
};

function TicketDialog({
  reviewId,
  departments,
  aspects,
  close,
  created,
}: {
  reviewId: string;
  departments: Department[];
  aspects: Aspect[];
  close: () => void;
  created: () => void;
}) {
  const activeDepartments = departments.filter((item) => item.active);
  const initialDepartment =
    activeDepartments.length === 1 ? activeDepartments[0].id : automaticDepartment;
  const [form] = Form.useForm<TicketValues>();
  const department = Form.useWatch('departmentId', form) ?? initialDepartment;
  const mutation = useMutation({
    mutationFn: (value: TicketValues) =>
      qualityApi.createTicket({
        ...value,
        reviewId,
        departmentId: value.departmentId === automaticDepartment ? undefined : value.departmentId,
      }),
    onSuccess: created,
  });
  return (
    <Modal
      open
      title="Tạo ticket cho review"
      onCancel={close}
      cancelText="Hủy"
      okText="Tạo ticket"
      onOk={() => form.submit()}
      confirmLoading={mutation.isPending}
    >
      {mutation.isError && <Alert type="error" showIcon title={qualityError(mutation.error)} />}
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          departmentId: initialDepartment,
          severity: 'MEDIUM',
        }}
        onFinish={(values) => mutation.mutate(values)}
      >
        <Form.Item
          label="Tiêu đề"
          name="title"
          rules={[{ required: true, whitespace: true, message: 'Nhập tiêu đề ticket.' }]}
        >
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item
          label="Bộ phận"
          name="departmentId"
          rules={[{ required: true, message: 'Chọn bộ phận phụ trách.' }]}
        >
          <Select
            options={[
              { value: automaticDepartment, label: 'Tự động chọn bộ phận' },
              ...activeDepartments.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onChange={() => form.setFieldValue('aspectCode', undefined)}
          />
        </Form.Item>
        <Form.Item
          label="Khía cạnh"
          name="aspectCode"
          extra={
            department === automaticDepartment &&
            'Hệ thống dựa vào khía cạnh hoặc nội dung đã phân tích để chọn bộ phận.'
          }
        >
          <Select
            allowClear
            options={aspects
              .filter(
                (item) => department === automaticDepartment || item.departmentId === department,
              )
              .map(({ code, label }) => ({ label, value: code }))}
          />
        </Form.Item>
        <Form.Item label="Mức độ" name="severity">
          <Select
            options={Object.entries(severityLabels).map(([value, label]) => ({ value, label }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
