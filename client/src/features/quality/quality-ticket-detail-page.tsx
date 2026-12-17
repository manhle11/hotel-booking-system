import { ArrowLeftOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Empty, Form, Input, Select, Skeleton, Tag, Timeline } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime, HOTEL_TIME_ZONE } from '../../utils/hotel-time';
import {
  effectiveSentiment,
  qualityError,
  qualityOperations,
  sentiments,
  sources,
  ticketStatuses,
  type QualityScope,
  type TicketDetail,
  type TicketEvent,
  type TicketPatch,
  type TicketStatus,
} from './quality-data';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { DismissTicketDialog, TicketHandlingSuggestions } from './quality-ticket-resolution';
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
  const { ticket, review, reviewAspect, events, staffNames, departmentName } = data;
  const { period } = useQualitySearch();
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
      <dl className="qm-panel qm-booking-meta qm-ticket-summary">
        <div>
          <dt>Bộ phận phụ trách</dt>
          <dd>{departmentName}</dd>
        </div>
        <div>
          <dt>Người phụ trách</dt>
          <dd>
            {ticket.assigneeId
              ? (staffNames[ticket.assigneeId] ?? 'Nhân sự')
              : ticket.status === 'OPEN'
                ? 'Chờ bộ phận tiếp nhận'
                : 'Chưa gán nhân sự'}
          </dd>
        </div>
        <div>
          <dt>Đầu mối liên hệ</dt>
          <dd>{ticket.contactNote || 'Chưa ghi'}</dd>
        </div>
        <div>
          <dt>Hạn xử lý</dt>
          <dd>
            <time dateTime={ticket.slaDueAt}>{formatHotelDateTime(ticket.slaDueAt)}</time>
          </dd>
        </div>
        {ticket.resolvedAt && (
          <div>
            <dt>Hoàn tất lúc</dt>
            <dd>{formatHotelDateTime(ticket.resolvedAt)}</dd>
          </div>
        )}
      </dl>
      <div className="qm-ticket-detail-grid">
        <section className="qm-panel qm-operation-content">
          <h2>Xử lý ticket</h2>
          {saved && <Alert type="success" showIcon title="Đã lưu xử lý ticket." />}
          {ticket.dismissalReason && (
            <Alert showIcon type="info" title="Lý do đóng" description={ticket.dismissalReason} />
          )}
          {editable ? (
            <TicketEditor
              key={`${ticket.id}:${ticket.version}`}
              data={data}
              assign={Boolean(scope && scope.role !== 'QM_STAFF')}
              onEdit={() => setSaved(false)}
              refresh={refresh}
              onDismiss={data.canDismiss ? () => setDismissal(data) : undefined}
            />
          ) : (
            <>
              <p>Quản lý cập nhật tiến độ sau khi trao đổi với bộ phận phụ trách.</p>
              <p>{ticket.actionTaken}</p>
              <p>{ticket.verificationNote}</p>
            </>
          )}
        </section>
        <div className="qm-ticket-side">
          {relatedReviews.map((linkedReview) => (
            <section key={linkedReview.id} className="qm-panel qm-operation-content">
              <h2>{relatedReviews.length > 1 ? 'Review liên quan' : 'Review gốc'}</h2>
              <small className="qm-muted">
                {sources[linkedReview.source]} · {formatHotelDateTime(linkedReview.createdAt)}
                {linkedReview.roomNo && ` · Phòng ${linkedReview.roomNo}`}
                {linkedReview.rating !== null &&
                  linkedReview.rating !== undefined &&
                  ` · ${linkedReview.rating}/5 sao`}
              </small>
              <p className="qm-full-review">{linkedReview.text || 'Review chỉ có số sao.'}</p>
              {reviewAspect && linkedReview.id === review?.id && (
                <div>
                  <Tag>
                    {reviewAspect.label} · {sentiments[effectiveSentiment(reviewAspect)]}
                  </Tag>
                </div>
              )}
              {scope?.role !== 'QM_STAFF' && (
                <Link
                  to={`${ROUTE_PATHS.qualityReviews}?${qualitySearch(period, { review: linkedReview.id })}`}
                >
                  Xem nhãn và phản hồi của review
                </Link>
              )}
            </section>
          ))}
          <section className="qm-panel qm-operation-content">
            <h2>Dòng thời gian</h2>
            {comment.isError && <Alert type="error" showIcon title={qualityError(comment.error)} />}
            {editable && (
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

type Values = {
  title: string;
  contactNote?: string;
  due: string;
  verificationNote?: string;
  status: TicketStatus;
  assignee?: string;
  routeToSuggested?: boolean;
  rootCause?: string;
  actionTaken?: string;
};

function TicketEditor({
  data,
  assign,
  onEdit,
  refresh,
  onDismiss,
}: {
  data: TicketDetail;
  assign: boolean;
  onEdit: () => void;
  refresh: () => Promise<void>;
  onDismiss?: () => void;
}) {
  const { ticket, staffNames, allowedStatuses, suggestedDepartment, departmentName } = data;
  const [form] = Form.useForm<Values>();
  const initialDue = dayjs(ticket.slaDueAt).tz(HOTEL_TIME_ZONE).format('YYYY-MM-DDTHH:mm');
  const desired = Form.useWatch('status', form) ?? ticket.status;
  const routeToSuggested = Form.useWatch('routeToSuggested', form);
  const result = Form.useWatch('actionTaken', form) ?? ticket.actionTaken ?? '';
  const dismissed = Boolean(ticket.dismissalReason) && desired === 'CLOSED';
  const required = desired === 'RESOLVED' || (desired === 'CLOSED' && !dismissed);
  const assignees = useQuery({
    queryKey: ['quality', 'assignees', ticket.id, ticket.departmentId],
    queryFn: ({ signal }) => qualityOperations.assignees(ticket.id, signal),
    enabled: assign,
  });
  const available = assignees.data ?? [];
  const choices =
    ticket.assigneeId && !available.some((member) => member.id === ticket.assigneeId)
      ? [
          ...available,
          { id: ticket.assigneeId, name: staffNames[ticket.assigneeId] ?? 'Nhân sự hiện tại' },
        ]
      : available;
  const patch = useMutation({
    mutationFn: (values: TicketPatch) => qualityOperations.patchTicket(ticket.id, values),
    onSuccess: refresh,
  });
  const completionRequired = () => {
    const status = form.getFieldValue('status');
    return status === 'RESOLVED' || (status === 'CLOSED' && !ticket.dismissalReason);
  };
  return (
    <>
      {patch.isError && <Alert type="error" showIcon title={qualityError(patch.error)} />}
      {assign && assignees.isError && (
        <QualityLoadError retry={assignees.refetch} error={assignees.error} />
      )}
      <Form
        form={form}
        layout="vertical"
        onValuesChange={onEdit}
        initialValues={{
          title: ticket.title,
          contactNote: ticket.contactNote ?? '',
          due: initialDue,
          verificationNote: ticket.verificationNote ?? '',
          status: ticket.status,
          assignee: ticket.assigneeId ?? undefined,
          rootCause: ticket.rootCause ?? '',
          actionTaken: ticket.actionTaken ?? '',
        }}
        onFinish={(values) => {
          const changes: TicketPatch = {
            version: ticket.version,
            status: values.status,
            title: values.title,
            contactNote: values.contactNote,
            verificationNote: values.verificationNote,
            rootCause: values.rootCause,
            actionTaken: values.actionTaken,
          };
          if (values.due !== initialDue)
            changes.slaDueAt = dayjs.tz(values.due, HOTEL_TIME_ZONE).toISOString();
          if (values.routeToSuggested && suggestedDepartment) {
            changes.routeDepartmentId = suggestedDepartment.id;
          } else if (assign && values.assignee !== (ticket.assigneeId ?? undefined)) {
            if (values.assignee) changes.assigneeId = values.assignee;
            else changes.clearAssignee = true;
          }
          patch.mutate(changes);
        }}
      >
        <Form.Item
          label="Vấn đề cần xử lý"
          name="title"
          rules={[{ required: true, whitespace: true, message: 'Nhập vấn đề cụ thể cần xử lý.' }]}
        >
          <Input maxLength={200} />
        </Form.Item>
        <div className="qm-ticket-fields">
          <Form.Item
            label="Đầu mối liên hệ (tùy chọn)"
            name="contactNote"
            extra="Ghi người hoặc ca phụ trách đã liên hệ bên ngoài web."
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            label="Hạn xử lý (giờ Việt Nam)"
            name="due"
            rules={[
              { required: true, message: 'Chọn hạn xử lý.' },
              {
                validator: (_, value) =>
                  !value ||
                  value === initialDue ||
                  dayjs.tz(value, HOTEL_TIME_ZONE).isAfter(dayjs())
                    ? Promise.resolve()
                    : Promise.reject(new Error('Hạn xử lý phải ở tương lai.')),
              },
            ]}
          >
            <Input type="datetime-local" />
          </Form.Item>
        </div>
        {suggestedDepartment && (
          <Form.Item className="qm-ticket-route" name="routeToSuggested" valuePropName="checked">
            <Checkbox>Chuyển đến {suggestedDepartment.name} theo khía cạnh của ticket</Checkbox>
          </Form.Item>
        )}
        <div className="qm-ticket-fields">
          <Form.Item label="Trạng thái xử lý" name="status">
            <Select
              aria-label="Trạng thái xử lý"
              options={[ticket.status, ...allowedStatuses].map((value) => ({
                value,
                label: ticketStatuses[value],
              }))}
            />
          </Form.Item>
          {assign && (
            <Form.Item
              label="Người phụ trách"
              name="assignee"
              extra={
                !routeToSuggested && assignees.isSuccess && !available.length
                  ? `${departmentName} chưa có nhân sự được cấu hình để nhận ticket.`
                  : undefined
              }
            >
              <Select
                aria-label="Người phụ trách"
                allowClear
                showSearch={{ optionFilterProp: 'label' }}
                loading={assignees.isPending}
                disabled={
                  Boolean(routeToSuggested) ||
                  assignees.isError ||
                  assignees.isPending ||
                  !choices.length
                }
                placeholder={
                  routeToSuggested ? 'Bộ phận mới sẽ tiếp nhận' : 'Chọn nhân sự (tùy chọn)'
                }
                options={choices.map(({ id, name }) => ({ value: id, label: name }))}
              />
            </Form.Item>
          )}
        </div>
        {!dismissed && (
          <>
            {(ticket.status === 'OPEN' || desired === 'IN_PROGRESS' || required) && (
              <TicketHandlingSuggestions
                aspectCode={ticket.aspectCode}
                result={result}
                onAdd={(value) => {
                  form.setFieldValue('actionTaken', value);
                  onEdit();
                }}
              />
            )}
            <Form.Item
              label="Kết quả xử lý"
              name="actionTaken"
              dependencies={['status']}
              extra="Bắt buộc khi chuyển sang Đã xử lý. Ghi việc đã làm và kết quả kiểm tra."
              rules={[
                () => ({
                  required: completionRequired(),
                  whitespace: true,
                  message: 'Nhập kết quả xử lý trước khi hoàn tất ticket.',
                }),
              ]}
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} />
            </Form.Item>
            <Form.Item
              label="Xác nhận kết quả kiểm tra"
              name="verificationNote"
              dependencies={['status']}
              extra="Bắt buộc khi hoàn tất. Ghi cách kiểm tra và kết quả: kiểm tra thực tế, xác nhận với trưởng bộ phận hoặc với khách."
              rules={[
                () => ({
                  required: completionRequired(),
                  whitespace: true,
                  message: 'Ghi cách kiểm tra và kết quả xác nhận trước khi hoàn tất ticket.',
                }),
              ]}
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} />
            </Form.Item>
            <Form.Item
              label="Nguyên nhân gốc (tùy chọn)"
              name="rootCause"
              extra="Ghi nguyên nhân đã xác minh nếu cần theo dõi."
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} />
            </Form.Item>
          </>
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
