import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Empty, Pagination, Skeleton, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityOperations,
  queryKeys,
  sources,
  ticketStatuses,
  type Period,
  type QualityScope,
} from './quality-data';
import { QualityReviewDrawer } from './quality-review-drawer';
import { qualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { TicketSeverity, TicketSla } from './quality-tickets-page';

export function AspectFeedback({
  code,
  period,
  scope,
  create,
}: {
  code: string;
  period: Period;
  scope: QualityScope;
  create: (ids: string[]) => void;
}) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [reviewId, setReviewId] = useState<string>();
  const feedback = useQuery({
    queryKey: ['quality', 'inbox', 'aspect-workspace', code, period, page],
    queryFn: ({ signal }) =>
      qualityApi.inbox({ ...period, aspect: code, sentiment: 'NEGATIVE', page: page - 1 }, signal),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  return (
    <div className="qm-aspect-feedback">
      <div className="qm-aspect-section-heading">
        <div>
          <h3>Phản ánh tiêu cực</h3>
          <p>Chọn các bình luận cùng một vấn đề để tạo ticket chung.</p>
        </div>
        <Link to={`${ROUTE_PATHS.qualityReviews}?${qualitySearch(period, { aspect: code })}`}>
          Xem mọi cảm xúc
        </Link>
      </div>
      {feedback.isPending && (
        <Skeleton active paragraph={{ rows: 5 }} aria-label="Đang tải phản ánh" />
      )}
      {feedback.isError && <QualityLoadError error={feedback.error} retry={feedback.refetch} />}
      {feedback.data && !feedback.isError && (
        <>
          {feedback.data.content.length ? (
            <ul className="qm-aspect-feedback-list">
              {feedback.data.content.map(({ review, aspects, ticketStatuses: statuses }) => {
                const aspect = aspects.find((item) => item.code === code);
                const uncertain =
                  aspect && aspect.correctedSentiment === null && aspect.confidence < 0.7;
                return (
                  <li key={review.id}>
                    <div className="qm-aspect-feedback-top">
                      <Checkbox
                        aria-label={`Chọn phản ánh ${review.roomNo ? `phòng ${review.roomNo}` : review.id}`}
                        checked={selected.includes(review.id)}
                        disabled={!selected.includes(review.id) && selected.length >= 50}
                        onChange={({ target }) =>
                          setSelected((current) =>
                            target.checked
                              ? [...new Set([...current, review.id])]
                              : current.filter((id) => id !== review.id),
                          )
                        }
                      >
                        <strong>
                          {review.roomNo ? `Phòng ${review.roomNo}` : 'Chưa xác định phòng'}
                        </strong>
                      </Checkbox>
                      <Tag className="qm-negative">Tiêu cực</Tag>
                    </div>
                    <p className="qm-full-review">{review.text || 'Review chỉ có số sao.'}</p>
                    <div className="qm-aspect-feedback-meta">
                      <span>
                        {sources[review.source]} · {formatHotelDateTime(review.createdAt)}
                        {review.rating != null && ` · ${review.rating}/5 sao`}
                      </span>
                      <Button type="link" onClick={() => setReviewId(review.id)}>
                        Xem chi tiết
                      </Button>
                    </div>
                    {uncertain && (
                      <small className="qm-aspect-review-note">
                        Nhãn cần kiểm tra lại. Đọc nội dung hoặc mở chi tiết để xác nhận.
                      </small>
                    )}
                    {statuses.length > 0 && (
                      <small className="qm-aspect-review-note">
                        Đã có ticket liên quan:{' '}
                        {[...new Set(statuses.map((status) => ticketStatuses[status]))].join(', ')}.
                        Kiểm tra trước khi tạo thêm.
                      </small>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Không có phản ánh tiêu cực trong kỳ này."
            />
          )}
          {feedback.data.totalElements > 15 && (
            <Pagination
              current={page}
              pageSize={15}
              total={feedback.data.totalElements}
              showSizeChanger={false}
              onChange={setPage}
            />
          )}
        </>
      )}
      {selected.length > 0 && (
        <div className="qm-aspect-selection" aria-live="polite">
          <div>
            <strong>Đã chọn {selected.length} phản ánh</strong>
            <small>Chỉ gom các phản ánh cùng vấn đề. Tối đa 50.</small>
          </div>
          <div>
            <Button onClick={() => setSelected([])}>Bỏ chọn</Button>
            <Button type="primary" onClick={() => create(selected)}>
              Tạo ticket chung
            </Button>
          </div>
        </div>
      )}
      {reviewId && (
        <QualityReviewDrawer
          id={reviewId}
          scope={scope}
          departments={departments.data ?? []}
          close={() => setReviewId(undefined)}
        />
      )}
    </div>
  );
}

export function AspectTickets({ code, period }: { code: string; period: Period }) {
  const [page, setPage] = useState(1);
  const filter = { aspect: code, activeOnly: true, page: page - 1, size: 10 };
  const tickets = useQuery({
    queryKey: ['quality', 'tickets', filter],
    queryFn: ({ signal }) => qualityOperations.tickets(filter, signal),
    refetchInterval: 30_000,
  });
  return (
    <div>
      <div className="qm-aspect-section-heading">
        <div>
          <h3>Việc cần xử lý của khía cạnh</h3>
          <p>Bao gồm ticket còn mở từ các kỳ trước. Ưu tiên mức độ cao, sau đó đến hạn sớm.</p>
        </div>
      </div>
      {tickets.isPending && (
        <Skeleton active paragraph={{ rows: 4 }} aria-label="Đang tải ticket của khía cạnh" />
      )}
      {tickets.isError && <QualityLoadError error={tickets.error} retry={tickets.refetch} />}
      {tickets.data && !tickets.isError && (
        <>
          {tickets.data.content.length ? (
            <ul className="qm-aspect-task-list">
              {tickets.data.content.map((ticket) => (
                <li key={ticket.id}>
                  <div className="qm-aspect-task-top">
                    <span>{ticket.code}</span>
                    <div>
                      <TicketSeverity severity={ticket.severity} />
                      <Tag>{ticketStatuses[ticket.status]}</Tag>
                    </div>
                  </div>
                  <Link
                    className="qm-aspect-task-title"
                    to={`${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period, { aspect: code })}`}
                  >
                    {ticket.title}
                  </Link>
                  <div className="qm-aspect-task-bottom">
                    <span>{ticket.contactNote || 'Chưa ghi đầu mối liên hệ'}</span>
                    <TicketSla ticket={ticket} />
                  </div>
                  <small>Hạn xử lý: {formatHotelDateTime(ticket.slaDueAt)}</small>
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Không có ticket đang mở cho khía cạnh này."
            />
          )}
          {tickets.data.totalElements > 10 && (
            <Pagination
              current={page}
              pageSize={10}
              total={tickets.data.totalElements}
              showSizeChanger={false}
              onChange={setPage}
            />
          )}
        </>
      )}
    </div>
  );
}
