import { ArrowLeftOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Input, Select, Skeleton, Tag, Timeline } from 'antd';
import { useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityError,
  qualityOperations,
  sentiments,
  ticketStatuses,
  type QualityScope,
  type TicketDetail,
  type TicketEvent,
  type TicketPatch,
  type TicketStatus,
} from './quality-data';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { DismissTicketDialog } from './quality-ticket-resolution';
import { TicketRelatedReviews } from './quality-ticket-reviews';
import { TicketSeverity, TicketSla } from './quality-tickets-page';

const eventLabels: Record<string, string> = {
  CREATED: 'Tạo ticket',
  STATUS_CHANGED: 'Đổi trạng thái',
  COMMENT: 'Bình luận',
  UPDATED: 'Cập nhật nội dung',
  ASSIGNED: 'Đổi người phụ trách',
  RULE_TRIGGERED: 'Luật cảnh báo khớp',
};

const ruleLabels: Record<string, string> = {
  LOW_RATING: 'Đánh giá từ ba sao trở xuống',
  CRITICAL_NEGATIVE: 'Phàn nàn về khía cạnh quan trọng',
  MULTI_NEGATIVE: 'Nhiều khía cạnh tiêu cực',
  FREQUENCY: 'Phàn nàn lặp lại',
  SCORE_DROP: 'Điểm chất lượng giảm',
};

function eventDescriptions(event: TicketEvent, staffNames: TicketDetail['staffNames']) {
  const { payload } = event;
  const notes = [payload.text, payload.rule && (ruleLabels[payload.rule] ?? 'Luật cảnh báo')];
  if (event.type === 'STATUS_CHANGED' && payload.from && payload.to) {
    notes.push(`${ticketStatuses[payload.from]} → ${ticketStatuses[payload.to]}`);
  }
  if ('assignee' in payload || 'previousAssignee' in payload) {
    const name = (id?: string | null) => (id ? (staffNames[id] ?? 'Nhân sự') : 'Chưa phân công');
    notes.push(`${name(payload.previousAssignee)} → ${name(payload.assignee)}`);
  }
  if (payload.previousDepartment && payload.department) {
    notes.push(`${payload.previousDepartment} → ${payload.department}`);
  }
  if (payload.dismissalReason) notes.push(payload.dismissalReason);
  if (payload.correctedAspect && payload.correctedSentiment) {
    notes.push(`${payload.correctedAspect} → ${sentiments[payload.correctedSentiment]}`);
  }
  if (payload.title) notes.push(`Vấn đề: ${payload.title}`);
  if (payload.contactNote !== undefined)
    notes.push(`Đầu mối liên hệ: ${payload.contactNote || 'Chưa ghi'}`);
  if (payload.slaDueAt) notes.push(`Hạn xử lý: ${formatHotelDateTime(payload.slaDueAt)}`);
  if (payload.actionTaken) notes.push(`Đã thực hiện: ${payload.actionTaken}`);
  if (payload.verificationNote) notes.push(`Xác nhận: ${payload.verificationNote}`);
  return notes.filter((note) => note !== undefined);
}

export function QualityTicketDetailPage() {
  const { id = '' } = useParams();
  const scope = useOutletContext<QualityScope>();
  const { period, params } = useQualitySearch();
  const queryKey = ['quality', 'ticket', id] as const;
  const detail = useQuery({
    queryKey,
    queryFn: ({ signal }) => qualityOperations.ticket(id, signal),
  });
  const aspect = params.get('aspect');
  const back = aspect
    ? `${ROUTE_PATHS.qualityAspects}/${encodeURIComponent(aspect)}?${qualitySearch(period)}`
    : `${ROUTE_PATHS.qualityTickets}?${qualitySearch(period, params.get('view') === 'table' ? { view: 'table' } : {})}`;

  return (
    <>
      <Link to={back}>
        <ArrowLeftOutlined /> {aspect ? 'Quản lý khía cạnh' : 'Danh sách ticket'}
      </Link>
      {detail.isPending && (
        <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải chi tiết ticket" />
      )}
      {detail.isError && <QualityLoadError retry={detail.refetch} error={detail.error} />}
      {detail.data && !detail.isError && <Detail key={id} data={detail.data} scope={scope} />}
    </>
  );
}

function Detail({ data, scope }: { data: TicketDetail; scope: QualityScope }) {
  const { ticket, review, reviewAspect, events, staffNames } = data;
  const client = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [dismissal, setDismissal] = useState<TicketDetail>();
  const active = ticket.status === 'OPEN' || ticket.status === 'IN_PROGRESS';
  const editable = Boolean(scope && scope.role !== 'QM_STAFF');
  const relatedReviews = data.relatedReviews?.length ? data.relatedReviews : review ? [review] : [];
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['quality', 'ticket', ticket.id] }),
      client.invalidateQueries({ queryKey: ['quality', 'tickets'] }),
      client.invalidateQueries({ queryKey: ['quality', 'dashboard'] }),
      client.invalidateQueries({ queryKey: ['quality', 'inbox'] }),
      client.invalidateQueries({ queryKey: ['quality', 'aspect'] }),
      client.invalidateQueries({ queryKey: ['quality', 'rooms'] }),
      client.invalidateQueries({ queryKey: ['quality', 'room-categories'] }),
      client.invalidateQueries({ queryKey: ['quality', 'report'] }),
      ...(ticket.reviewId
        ? [client.invalidateQueries({ queryKey: ['quality', 'review', ticket.reviewId] })]
        : []),
    ]);
    setSaved(true);
  };
  const [commentForm] = Form.useForm<{ comment: string }>();
  const comment = useMutation({
    mutationFn: (content: string) => qualityOperations.comment(ticket.id, content),
    onSuccess: (newEvents) => {
      client.setQueryData<TicketDetail>(['quality', 'ticket', ticket.id], (previous) =>
        previous ? { ...previous, events: newEvents } : undefined,
      );
      commentForm.resetFields();
      void client.invalidateQueries({ queryKey: ['quality', 'ticket', ticket.id] });
    },
  });
  const reopen = useMutation({
    mutationFn: () =>
      qualityOperations.patchTicket(ticket.id, { version: ticket.version, status: 'IN_PROGRESS' }),
    onSuccess: refresh,
  });
  const completion = [...events]
    .reverse()
    .find(
      (event) =>
        event.type === 'STATUS_CHANGED' &&
        (event.payload.to === 'RESOLVED' || event.payload.to === 'CLOSED'),
    );
  return (
    <>
      <header className="qm-page-header">
        <div>
          <p>{ticket.code}</p>
          <h1>{ticket.title}</h1>
        </div>
        <div className="qm-operation-toolbar">
          <Tag>{ticket.dismissalReason ? 'Đóng do nhãn sai' : ticketStatuses[ticket.status]}</Tag>
          <TicketSeverity severity={ticket.severity} />
          {active && <TicketSla ticket={ticket} />}
        </div>
      </header>
      <Alert
        showIcon
        type="info"
        title={
          active
            ? 'Trao đổi và xử lý với nhân viên qua điện thoại hoặc trực tiếp.'
            : ticket.dismissalReason
              ? 'Ticket được đóng do nhãn sai.'
              : 'Đã hoàn tất khắc phục — tiếp tục theo dõi phản hồi.'
        }
        description="Hoàn tất xử lý không xóa đánh giá cũ và không tự tăng điểm khía cạnh. Điểm được tính từ phản hồi của khách trong kỳ đang xem."
      />
      <div className="qm-ticket-detail-grid">
        <section className="qm-panel qm-operation-content">
          <h2>{active ? 'Xử lý ticket' : 'Kết quả xử lý'}</h2>
          {saved && <Alert type="success" showIcon title="Đã lưu xử lý ticket." />}
          {ticket.dismissalReason && (
            <Alert showIcon type="info" title="Lý do đóng" description={ticket.dismissalReason} />
          )}
          {!active ? (
            <>
              <dl className="qm-ticket-completion">
                <div>
                  <dt>Trạng thái</dt>
                  <dd>{ticket.dismissalReason ? 'Đóng do nhãn sai' : 'Đã xử lý'}</dd>
                </div>
                <div>
                  <dt>Người hoàn tất</dt>
                  <dd>
                    {completion?.actorId
                      ? (staffNames[completion.actorId] ?? 'Nhân sự')
                      : completion
                        ? 'Hệ thống'
                        : 'Chưa có thông tin'}
                  </dd>
                </div>
                <div>
                  <dt>Thời gian hoàn tất</dt>
                  <dd>
                    {ticket.resolvedAt
                      ? formatHotelDateTime(ticket.resolvedAt)
                      : 'Chưa có thông tin'}
                  </dd>
                </div>
              </dl>
              {!ticket.dismissalReason && (
                <p className="qm-ticket-completed-result">
                  {ticket.actionTaken || 'Chưa có kết quả được ghi nhận.'}
                </p>
              )}
              {reopen.isError && <Alert type="error" showIcon title={qualityError(reopen.error)} />}
              {editable && data.allowedStatuses.includes('IN_PROGRESS') && (
                <>
                  <p>
                    Chỉ mở lại nếu lần khắc phục này chưa đạt. Nếu vấn đề xảy ra ở đợt sau, hãy tạo
                    ticket mới và ghi mã ticket này để tham chiếu.
                  </p>
                  <Button loading={reopen.isPending} onClick={() => reopen.mutate()}>
                    Mở lại xử lý
                  </Button>
                </>
              )}
            </>
          ) : editable ? (
            <TicketEditor
              key={`${ticket.id}:${ticket.version}`}
              data={data}
              onEdit={() => setSaved(false)}
              refresh={refresh}
              onDismiss={data.canDismiss ? () => setDismissal(data) : undefined}
            />
          ) : (
            <>
              <p>Quản lý cập nhật tiến độ sau khi trao đổi với bộ phận phụ trách.</p>
              <p>{ticket.actionTaken}</p>
            </>
          )}
        </section>
        <div className="qm-ticket-side">
          <TicketRelatedReviews
            reviews={relatedReviews}
            scope={scope}
            aspect={reviewAspect}
            primaryReviewId={review?.id}
          />
          <section className="qm-panel qm-operation-content">
            <h2>Dòng thời gian</h2>
            {comment.isError && <Alert type="error" showIcon title={qualityError(comment.error)} />}
            {editable && active && (
              <Form
                form={commentForm}
                layout="vertical"
                onFinish={({ comment: value }) => comment.mutate(value.trim())}
              >
                <Form.Item
                  name="comment"
                  label="Bình luận"
                  rules={[
                    { required: true, whitespace: true, message: 'Nhập nội dung bình luận.' },
                  ]}
                >
                  <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} />
                </Form.Item>
                <Button htmlType="submit" loading={comment.isPending}>
                  Gửi bình luận
                </Button>
              </Form>
            )}
            {events.length ? (
              <Timeline
                className="qm-ticket-history"
                items={[...events].reverse().map((event) => ({
                  content: (
                    <div className="qm-ticket-event">
                      <strong>
                        {(event.payload.dismissalReason
                          ? 'Đóng do nhãn sai'
                          : event.type === 'UPDATED' && event.payload.department
                            ? 'Chuyển bộ phận'
                            : eventLabels[event.type]) ?? 'Hoạt động'}{' '}
                        · {event.actorId ? (staffNames[event.actorId] ?? 'Nhân sự') : 'Hệ thống'}
                      </strong>
                      <time dateTime={event.createdAt}>{formatHotelDateTime(event.createdAt)}</time>
                      {eventDescriptions(event, staffNames).map((note, index) => (
                        <p key={index} className="qm-event-description">
                          {note}
                        </p>
                      ))}
                    </div>
                  ),
                }))}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có hoạt động." />
            )}
          </section>
        </div>
      </div>
      {dismissal && (
        <DismissTicketDialog
          data={dismissal}
          close={() => setDismissal(undefined)}
          saved={refresh}
        />
      )}
    </>
  );
}

type Values = { status: TicketStatus; actionTaken?: string };

function TicketEditor({
  data,
  onEdit,
  refresh,
  onDismiss,
}: {
  data: TicketDetail;
  onEdit: () => void;
  refresh: () => Promise<void>;
  onDismiss?: () => void;
}) {
  const { ticket, allowedStatuses } = data;
  const [form] = Form.useForm<Values>();
  const desired = Form.useWatch('status', form) ?? ticket.status;
  const dismissed = Boolean(ticket.dismissalReason) && desired === 'CLOSED';
  const patch = useMutation({
    mutationFn: (values: TicketPatch) => qualityOperations.patchTicket(ticket.id, values),
    onSuccess: refresh,
  });
  return (
    <>
      {patch.isError && <Alert type="error" showIcon title={qualityError(patch.error)} />}
      <p>Mới → Đang xử lý → Đã xử lý. Nhập kết quả trước khi hoàn tất.</p>
      <Form
        form={form}
        layout="vertical"
        onValuesChange={onEdit}
        initialValues={{ status: ticket.status, actionTaken: ticket.actionTaken ?? '' }}
        onFinish={(values) =>
          patch.mutate({
            version: ticket.version,
            status: values.status,
            actionTaken: values.actionTaken,
          })
        }
      >
        <Form.Item label="Trạng thái xử lý" name="status">
          <Select
            aria-label="Trạng thái xử lý"
            options={[ticket.status, ...allowedStatuses].map((value) => ({
              value,
              label: ticketStatuses[value],
            }))}
          />
        </Form.Item>
        {!dismissed && (ticket.status !== 'OPEN' || desired !== 'OPEN') && (
          <Form.Item
            label="Kết quả xử lý"
            name="actionTaken"
            dependencies={['status']}
            extra="Ghi việc đã làm và kết quả. Bắt buộc khi chuyển sang Đã xử lý."
            rules={[
              ({ getFieldValue }) => ({
                required: getFieldValue('status') === 'RESOLVED',
                whitespace: true,
                message: 'Nhập kết quả xử lý trước khi hoàn tất ticket.',
              }),
            ]}
          >
            <Input.TextArea
              autoSize={{ minRows: 4, maxRows: 8 }}
              maxLength={4000}
              placeholder="Ví dụ: Đã thông tắc đường thoát nước và kiểm tra lại, nước thoát bình thường."
            />
          </Form.Item>
        )}
        <div className="qm-operation-toolbar">
          <Button type="primary" htmlType="submit" loading={patch.isPending}>
            Lưu xử lý
          </Button>
          {onDismiss && <Button onClick={onDismiss}>Đóng do nhãn sai</Button>}
        </div>
      </Form>
    </>
  );
}
