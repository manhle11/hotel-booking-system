import { ArrowLeftOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Input, Select, Skeleton, Tag, Timeline } from 'antd';
import { Link, useOutletContext, useParams } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityError,
  qualityOperations,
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
import { TicketSeverity, TicketSla } from './quality-tickets-page';

const eventLabels: Record<string, string> = {
  CREATED: 'Tạo ticket',
  STATUS_CHANGED: 'Đổi trạng thái',
  COMMENT: 'Bình luận',
  UPDATED: 'Cập nhật nội dung',
  ASSIGNED: 'Đổi người phụ trách',
  RULE_TRIGGERED: 'Luật cảnh báo khớp',
};

function eventDescriptions(event: TicketEvent, staffNames: TicketDetail['staffNames']) {
  const { payload } = event;
  const notes = [payload.text, payload.rule];
  if (event.type === 'STATUS_CHANGED' && payload.from && payload.to) {
    notes.push(`${ticketStatuses[payload.from]} → ${ticketStatuses[payload.to]}`);
  }
  if ('assignee' in payload || 'previousAssignee' in payload) {
    const name = (id?: string | null) => (id ? (staffNames[id] ?? 'Nhân sự') : 'Chưa phân công');
    notes.push(`${name(payload.previousAssignee)} → ${name(payload.assignee)}`);
  }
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
  const back = `${ROUTE_PATHS.qualityTickets}?${qualitySearch(period, params.get('view') === 'table' ? { view: 'table' } : {})}`;

  return (
    <>
      <Link to={back}>
        <ArrowLeftOutlined /> Danh sách ticket
      </Link>
      {detail.isPending && (
        <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải chi tiết ticket" />
      )}
      {detail.isError && <QualityLoadError retry={detail.refetch} error={detail.error} />}
      {detail.data && !detail.isError && <Detail data={detail.data} scope={scope} />}
    </>
  );
}

function Detail({ data, scope }: { data: TicketDetail; scope: QualityScope }) {
  const { ticket, review, events, staffNames } = data;
  const { period } = useQualitySearch();
  const client = useQueryClient();
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['quality', 'ticket', ticket.id] }),
      client.invalidateQueries({ queryKey: ['quality', 'tickets'] }),
      client.invalidateQueries({ queryKey: ['quality', 'dashboard'] }),
      client.invalidateQueries({ queryKey: ['quality', 'inbox'] }),
      client.invalidateQueries({ queryKey: ['quality', 'aspect'] }),
      client.invalidateQueries({ queryKey: ['quality', 'report'] }),
      ...(ticket.reviewId
        ? [client.invalidateQueries({ queryKey: ['quality', 'review', ticket.reviewId] })]
        : []),
    ]);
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
          <Tag>{ticketStatuses[ticket.status]}</Tag>
          <TicketSeverity severity={ticket.severity} />
          <TicketSla ticket={ticket} />
        </div>
      </header>
      <div className="qm-detail-grid">
        <section className="qm-panel qm-operation-content">
          <h2>Xử lý ticket</h2>
          <dl className="qm-booking-meta">
            <div>
              <dt>Người phụ trách</dt>
              <dd>
                {ticket.assigneeId
                  ? (staffNames[ticket.assigneeId] ?? 'Nhân sự')
                  : 'Chưa phân công'}
              </dd>
            </div>
            <div>
              <dt>Hạn xử lý</dt>
              <dd>{formatHotelDateTime(ticket.slaDueAt)}</dd>
            </div>
          </dl>
          <TicketEditor
            key={ticket.version}
            data={data}
            assign={scope?.role !== 'QM_STAFF'}
            refresh={refresh}
          />
          {review && (
            <>
              <h2>Review gốc</h2>
              <small>
                {sources[review.source]} · {formatHotelDateTime(review.createdAt)}
                {review.roomNo && ` · Phòng ${review.roomNo}`}
              </small>
              <p className="qm-full-review">{review.text || 'Review chỉ có số sao.'}</p>
              {scope?.role !== 'QM_STAFF' && (
                <Link
                  to={`${ROUTE_PATHS.qualityReviews}?${qualitySearch(period, { review: review.id })}`}
                >
                  Xem nhãn và phản hồi của review
                </Link>
              )}
            </>
          )}
        </section>
        <section className="qm-panel qm-operation-content">
          <h2>Dòng thời gian</h2>
          {events.length ? (
            <Timeline
              items={events.map((event) => ({
                title: (
                  <time dateTime={event.createdAt}>{formatHotelDateTime(event.createdAt)}</time>
                ),
                content: (
                  <>
                    <strong>
                      {eventLabels[event.type] ?? 'Hoạt động'} ·{' '}
                      {event.actorId ? (staffNames[event.actorId] ?? 'Nhân sự') : 'Hệ thống'}
                    </strong>
                    {eventDescriptions(event, staffNames).map((note, index) => (
                      <p key={index} className="qm-event-description">
                        {note}
                      </p>
                    ))}
                  </>
                ),
              }))}
            />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có hoạt động." />
          )}
          {comment.isError && <Alert type="error" showIcon title={qualityError(comment.error)} />}
          <Form
            form={commentForm}
            layout="vertical"
            onFinish={({ comment: value }) => comment.mutate(value.trim())}
          >
            <Form.Item
              name="comment"
              label="Bình luận"
              rules={[{ required: true, whitespace: true, message: 'Nhập nội dung bình luận.' }]}
            >
              <Input.TextArea rows={3} maxLength={4000} />
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={comment.isPending}>
              Gửi bình luận
            </Button>
          </Form>
        </section>
      </div>
    </>
  );
}

type Values = { status: TicketStatus; assignee?: string; rootCause?: string; actionTaken?: string };

function TicketEditor({
  data,
  assign,
  refresh,
}: {
  data: TicketDetail;
  assign: boolean;
  refresh: () => Promise<void>;
}) {
  const { ticket, staffNames, allowedStatuses } = data;
  const [form] = Form.useForm<Values>();
  const desired = Form.useWatch('status', form) ?? ticket.status;
  const required = desired === 'RESOLVED' || desired === 'CLOSED';
  const assignees = useQuery({
    queryKey: ['quality', 'assignees', ticket.id],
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
  const requiredRule = { required, whitespace: true };
  return (
    <>
      {patch.isError && <Alert type="error" showIcon title={qualityError(patch.error)} />}
      {assign && assignees.isError && (
        <QualityLoadError retry={assignees.refetch} error={assignees.error} />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          status: ticket.status,
          assignee: ticket.assigneeId ?? undefined,
          rootCause: ticket.rootCause ?? '',
          actionTaken: ticket.actionTaken ?? '',
        }}
        onFinish={(values) => {
          const changes: TicketPatch = {
            version: ticket.version,
            status: values.status,
            rootCause: values.rootCause,
            actionTaken: values.actionTaken,
          };
          if (assign && values.assignee !== (ticket.assigneeId ?? undefined)) {
            if (values.assignee) changes.assigneeId = values.assignee;
            else changes.clearAssignee = true;
          }
          patch.mutate(changes);
        }}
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
        {assign && (
          <Form.Item label="Phân công" name="assignee">
            <Select
              aria-label="Phân công"
              allowClear
              loading={assignees.isPending}
              disabled={assignees.isError || assignees.isPending}
              placeholder="Chưa phân công"
              options={choices.map(({ id, name }) => ({ value: id, label: name }))}
            />
          </Form.Item>
        )}
        <Form.Item
          label="Nguyên nhân gốc"
          name="rootCause"
          rules={[{ ...requiredRule, message: 'Nhập nguyên nhân gốc để xử lý ticket.' }]}
        >
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
        <Form.Item
          label="Biện pháp khắc phục"
          name="actionTaken"
          rules={[{ ...requiredRule, message: 'Nhập biện pháp khắc phục để xử lý ticket.' }]}
        >
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={patch.isPending}>
          Lưu xử lý
        </Button>
      </Form>
    </>
  );
}
