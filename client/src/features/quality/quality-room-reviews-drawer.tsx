import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Empty, Pagination, Skeleton, Tag } from 'antd';
import { useOutletContext } from 'react-router-dom';

import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityDateLabel,
  qualityScoreLabel,
  queryKeys,
  reviewStatuses,
  sources,
  ticketStatuses,
  type Period,
  type QualityScope,
  type ReviewFilters,
  type RoomScore,
} from './quality-data';
import { QualityReviewDrawer, SentimentTag } from './quality-review-drawer';
import { useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

export function QualityRoomReviewsDrawer({
  room,
  period,
  close,
}: {
  room: RoomScore;
  period: Period;
  close: () => void;
}) {
  const scope = useOutletContext<QualityScope>();
  const { params, update } = useQualitySearch();
  const rawPage = Number(params.get('roomPage') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage < 10_000_000 ? rawPage : 1;
  const filters: ReviewFilters = { ...period, roomId: room.roomId, page: page - 1 };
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
  const selectedReview = inbox.data?.content.find(
    ({ review }) => review.id === params.get('review'),
  );
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
    enabled: !!selectedReview,
  });
  return (
    <Drawer
      title={`Bình luận phòng ${room.roomNo}`}
      open
      onClose={close}
      size="min(760px, 100vw)"
      rootClassName="qm-room-reviews-drawer"
    >
      <div className="qm-room-review-content">
        <p className="qm-muted">
          Từ {qualityDateLabel(period.from)} đến {qualityDateLabel(period.to)}
        </p>
        <div className="qm-drawer-meta">
          <Tag>Điểm trong kỳ {qualityScoreLabel(room.score)}</Tag>
          <Tag>{room.complaints30Days} review phàn nàn / 30 ngày gần nhất</Tag>
          {room.needsInspection && <Tag className="qm-negative">Cần kiểm tra</Tag>}
        </div>
        {inbox.isPending && <Skeleton active aria-label="Đang tải bình luận của phòng" />}
        {inbox.isError && <QualityLoadError error={inbox.error} retry={inbox.refetch} />}
        {inbox.data && !inbox.isError && (
          <>
            <p role="status">
              {inbox.data.totalElements.toLocaleString('vi-VN')} bình luận trong kỳ
            </p>
            {inbox.data.content.length ? (
              <ul
                className="qm-room-review-feed"
                aria-label={`Danh sách bình luận phòng ${room.roomNo}`}
              >
                {inbox.data.content.map(({ review, aspects, ticketStatuses: statuses }) => (
                  <li key={review.id}>
                    <div className="qm-drawer-meta">
                      <Tag>{sources[review.source]}</Tag>
                      <Tag>{reviewStatuses[review.status]}</Tag>
                      {review.rating !== null && <Tag>{review.rating} sao</Tag>}
                      <time dateTime={review.createdAt}>
                        {formatHotelDateTime(review.createdAt)}
                      </time>
                    </div>
                    <p className="qm-full-review">{review.text || 'Review chỉ có số sao.'}</p>
                    {aspects.length ? (
                      <ul className="qm-room-review-aspects" aria-label="Kết quả phân tích AI">
                        {aspects.map((aspect) => (
                          <li key={aspect.id}>
                            <SentimentTag aspect={aspect} />
                            <small>Độ tin cậy {Math.round(aspect.confidence * 100)}%</small>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="qm-muted">
                        {review.status === 'PENDING'
                          ? 'Đang chờ phân tích AI.'
                          : 'Chưa có nhãn khía cạnh.'}
                      </p>
                    )}
                    <div className="qm-room-review-actions">
                      <Button onClick={() => update({ review: review.id })}>
                        Xem chi tiết và ticket
                      </Button>
                      {statuses.length > 0 && (
                        <span>
                          Ticket:{' '}
                          {Array.from(new Set(statuses))
                            .map((status) => ticketStatuses[status])
                            .join(', ')}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chưa có bình luận của phòng này trong kỳ. Hãy thử mở rộng khoảng ngày."
              />
            )}
            <Pagination
              current={page}
              total={inbox.data.totalElements}
              pageSize={inbox.data.size}
              showSizeChanger={false}
              hideOnSinglePage
              responsive
              onChange={(next) =>
                update({ roomPage: next === 1 ? undefined : String(next), review: undefined })
              }
            />
          </>
        )}
      </div>
      {selectedReview && (
        <QualityReviewDrawer
          key={selectedReview.review.id}
          id={selectedReview.review.id}
          scope={scope}
          departments={departments.data ?? []}
          close={() => update({ review: undefined })}
        />
      )}
    </Drawer>
  );
}
