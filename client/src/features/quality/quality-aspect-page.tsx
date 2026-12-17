import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Select, Skeleton, Tag } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityOperations,
  qualityScoreLabel,
  queryKeys,
  sources,
  type AspectDetail,
  type Period,
  type QualityScope,
} from './quality-data';
import { TrendChart } from './quality-overview-page';
import { QualityPeriodControl } from './quality-period';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { CreateQualityTicketDialog } from './quality-ticket-create';

const number = new Intl.NumberFormat('vi-VN');

export function QualityAspectPage() {
  const scope = useOutletContext<QualityScope>();
  const [creating, setCreating] = useState(false);
  const { code } = useParams();
  const { period, update } = useQualitySearch();
  const navigate = useNavigate();
  const catalog = useQuery({
    queryKey: queryKeys.catalog,
    queryFn: ({ signal }) => qualityApi.catalog(signal),
  });
  const detail = useQuery({
    queryKey: ['quality', 'aspect', code, period],
    queryFn: ({ signal }) => qualityOperations.aspect(code!, period, signal),
    enabled: !!code,
  });
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>{detail.data?.aspect.label ?? 'Chi tiết khía cạnh'}</h1>
          <p>Phân bố cảm xúc, phản hồi và điểm quanh thời điểm xử lý ticket.</p>
        </div>
        {detail.data && scope?.role !== 'QM_STAFF' && (
          <Button type="primary" onClick={() => setCreating(true)}>
            Tạo ticket cho khía cạnh
          </Button>
        )}
      </header>
      <QualityPeriodControl period={period} onChange={(next) => update({ ...next })} />
      <div className="qm-operation-toolbar">
        <Select
          aria-label="Khía cạnh"
          placeholder="Chọn khía cạnh"
          showSearch={{ optionFilterProp: 'label' }}
          value={code}
          loading={catalog.isPending}
          options={catalog.data?.map((item) => ({ label: item.label, value: item.code }))}
          onChange={(next) =>
            navigate(
              `${ROUTE_PATHS.qualityAspects}/${encodeURIComponent(next)}?${qualitySearch(period)}`,
            )
          }
        />
      </div>
      {catalog.isError && <QualityLoadError error={catalog.error} retry={catalog.refetch} />}
      {code && detail.isPending && (
        <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải khía cạnh" />
      )}
      {detail.isError && <QualityLoadError error={detail.error} retry={detail.refetch} />}
      {!code && catalog.isSuccess && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="Chọn khía cạnh để xem điểm và các review liên quan."
        />
      )}
      {detail.data && !detail.isError && <AspectContent detail={detail.data} period={period} />}
      {creating && (
        <CreateQualityTicketDialog
          period={period}
          aspectCode={code}
          close={() => setCreating(false)}
        />
      )}
    </>
  );
}

function AspectContent({ detail, period }: { detail: AspectDetail; period: Period }) {
  const trend = detail.trend.map(({ day, pos, neg, neu, score }) => ({
    week: day,
    reviews: pos + neg + neu,
    score,
  }));
  const pos = detail.trend.reduce((sum, score) => sum + score.pos, 0);
  const neg = detail.trend.reduce((sum, score) => sum + score.neg, 0);
  const neu = detail.trend.reduce((sum, score) => sum + score.neu, 0);
  const total = pos + neg + neu;
  const impact = new Map(detail.impact.map((row) => [row.ticketId, row]));
  const resolved = detail.tickets.filter((ticket) => impact.has(ticket.id));
  const inbox = (extra: Record<string, string> = {}) =>
    `${ROUTE_PATHS.qualityReviews}?${qualitySearch(period, { aspect: detail.aspect.code, ...extra })}`;
  return (
    <>
      <div className="qm-detail-grid">
        <section className="qm-panel qm-operation-content">
          <h2>Xu hướng theo tuần</h2>
          <TrendChart trend={trend} />
        </section>
        <section className="qm-panel qm-operation-content">
          <h2>Phân bố cảm xúc</h2>
          {total === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa có nhãn trong khoảng ngày này."
            />
          ) : (
            <ul className="qm-distribution">
              {[
                { name: 'Tích cực', value: pos, tone: 'positive' },
                { name: 'Tiêu cực', value: neg, tone: 'negative' },
                { name: 'Trung tính', value: neu, tone: 'neutral' },
              ].map(({ name, value, tone }) => (
                <li key={tone}>
                  <div>
                    <strong>{name}</strong>
                    <span>
                      {number.format(value)} ({number.format(Math.round((value / total) * 100))}%)
                    </span>
                  </div>
                  <progress
                    className={`qm-progress-${tone}`}
                    value={value}
                    max={total}
                    aria-label={name}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="qm-detail-grid">
        <section className="qm-panel qm-operation-content">
          <div className="qm-section-title">
            <h2>Review liên quan</h2>
          </div>
          {detail.reviews.length ? (
            <>
              <ul className="qm-feed">
                {detail.reviews.slice(0, 8).map((review) => (
                  <li key={review.id}>
                    <small>
                      {sources[review.source]} · {formatHotelDateTime(review.createdAt)}
                    </small>
                    <Link className="qm-quote qm-line-clamp" to={inbox({ review: review.id })}>
                      {review.text || 'Review chỉ có số sao.'}
                    </Link>
                  </li>
                ))}
              </ul>
              <Link to={inbox()}>Mở hộp thư theo khía cạnh</Link>
            </>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa có review liên quan trong kỳ."
            />
          )}
        </section>
        <section className="qm-panel qm-operation-content">
          <h2>Phòng được nhắc nhiều nhất</h2>
          {detail.rooms.length ? (
            <ol className="qm-room-ranking">
              {detail.rooms.map((room) => (
                <li key={room.roomId}>
                  <strong>Phòng {room.roomNo}</strong>
                  <span>
                    {number.format(room.pos + room.neg + room.neu)} lượt · Điểm{' '}
                    {qualityScoreLabel(room.score)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Review trong kỳ chưa liên kết phòng."
            />
          )}
        </section>
      </div>
      <section className="qm-panel qm-operation-content">
        <div className="qm-section-title">
          <h2>Điểm trước và sau khi xử lý</h2>
          <p>So sánh 30 ngày trước và sau ngày xử lý, theo các ngày có dữ liệu.</p>
        </div>
        {resolved.length ? (
          <ul className="qm-feed">
            {resolved.map((ticket) => {
              const row = impact.get(ticket.id)!;
              return (
                <li key={ticket.id}>
                  <div className="qm-feed-heading">
                    <Link
                      to={`${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period)}`}
                    >
                      {ticket.code} · {ticket.title}
                    </Link>
                    <div>
                      <Tag className="qm-neutral">Trước {qualityScoreLabel(row.before)}</Tag>
                      <Tag className="qm-neutral">Sau {qualityScoreLabel(row.after)}</Tag>
                    </div>
                  </div>
                  {ticket.resolvedAt && (
                    <small>Xử lý lúc {formatHotelDateTime(ticket.resolvedAt)}</small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="Chưa có ticket khía cạnh xử lý trong kỳ."
          />
        )}
      </section>
    </>
  );
}
