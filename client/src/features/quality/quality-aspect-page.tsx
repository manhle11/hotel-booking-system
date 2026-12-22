import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Input, Segmented, Select, Skeleton, Tabs, Tag } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityOperations,
  qualityScoreLabel,
  queryKeys,
  type AspectDetail,
  type AspectSummary,
  type Period,
  type QualityScope,
} from './quality-data';
import { AspectFeedback, AspectTickets } from './quality-aspect-work';
import { TrendChart } from './quality-overview-page';
import { QualityPeriodControl } from './quality-period';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { CreateQualityTicketDialog } from './quality-ticket-create';

const number = new Intl.NumberFormat('vi-VN');
const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('vi')
    .replace(/đ/g, 'd');

export function QualityAspectPage() {
  const scope = useOutletContext<QualityScope>();
  const { code } = useParams();
  const { period, params, update } = useQualitySearch();
  const navigate = useNavigate();
  const search = params.get('q') ?? '';
  const department = params.get('department') ?? undefined;
  const showAll = params.get('show') === 'all';
  const sort = params.get('sort') === 'score' ? 'score' : 'complaints';
  const summary = useQuery({
    queryKey: ['quality', 'aspect', 'summary', period],
    queryFn: ({ signal }) => qualityOperations.aspectSummary(period, signal),
    refetchInterval: 30_000,
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const rows = summary.data ?? [];
  const filtered = rows
    .filter(
      (row) =>
        (showAll || row.neg > 0 || row.openTickets + row.inProgressTickets > 0) &&
        (!department || row.departmentId === department) &&
        normalize(`${row.label} ${row.departmentName}`).includes(normalize(search)),
    )
    .sort(
      (a, b) =>
        (sort === 'score' ? (a.score ?? Infinity) - (b.score ?? Infinity) : b.neg - a.neg) ||
        b.overdueTickets - a.overdueTickets ||
        a.label.localeCompare(b.label, 'vi'),
    );
  const selected = code ?? filtered[0]?.code;
  const current = rows.find((row) => row.code === selected);
  const detail = useQuery({
    queryKey: ['quality', 'aspect', selected, period],
    queryFn: ({ signal }) => qualityOperations.aspect(selected!, period, signal),
    enabled: Boolean(selected),
  });
  const href = (value: string) =>
    `${ROUTE_PATHS.qualityAspects}/${encodeURIComponent(value)}?${params.toString() || qualitySearch(period)}`;
  const withFilter = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries({ ...period, ...changes })) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    navigate(`${ROUTE_PATHS.qualityAspects}?${next}`);
  };
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Quản lý theo khía cạnh</h1>
          <p>Chọn khía cạnh cần chú ý, đọc phản ánh và theo dõi việc khắc phục.</p>
        </div>
        <Link
          className="qm-action-link"
          to={`${ROUTE_PATHS.qualityTickets}?${qualitySearch(period)}`}
        >
          Xem tất cả ticket
        </Link>
      </header>
      <QualityPeriodControl period={period} onChange={(next) => update({ ...next })} />
      {summary.isError && <QualityLoadError error={summary.error} retry={summary.refetch} />}
      {summary.isPending && (
        <Skeleton active paragraph={{ rows: 3 }} aria-label="Đang tải danh sách khía cạnh" />
      )}
      {summary.data && !summary.isError && (
        <>
          <div className="qm-aspect-kpis" aria-label="Tổng hợp khía cạnh trong kỳ">
            <div>
              <span>Khía cạnh bị phàn nàn</span>
              <strong>
                {number.format(rows.filter((row) => row.neg > 0).length)}
                <small> / {rows.length}</small>
              </strong>
            </div>
            <div>
              <span>Lượt phản ánh tiêu cực</span>
              <strong className="qm-aspect-negative">
                {number.format(rows.reduce((sum, row) => sum + row.neg, 0))}
              </strong>
            </div>
            <div>
              <span>Khía cạnh có ticket quá hạn</span>
              <strong>{number.format(rows.filter((row) => row.overdueTickets > 0).length)}</strong>
            </div>
          </div>
          <div className="qm-aspect-filters">
            <Input
              aria-label="Tìm khía cạnh"
              prefix={<SearchOutlined />}
              placeholder="Tìm khía cạnh hoặc bộ phận…"
              value={search}
              allowClear
              onChange={(event) => withFilter({ q: event.target.value })}
            />
            <Select
              aria-label="Lọc bộ phận"
              placeholder="Tất cả bộ phận"
              allowClear
              value={department}
              loading={departments.isPending}
              options={departments.data
                ?.filter((item) => item.active)
                .map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(value) => withFilter({ department: value })}
            />
            <Select
              aria-label="Sắp xếp khía cạnh"
              value={sort}
              options={[
                { value: 'complaints', label: 'Phàn nàn nhiều nhất' },
                { value: 'score', label: 'Điểm thấp nhất' },
              ]}
              onChange={(value) => withFilter({ sort: value })}
            />
          </div>
          {departments.isError && (
            <QualityLoadError error={departments.error} retry={departments.refetch} />
          )}
          <div className="qm-aspect-workspace">
            <aside className="qm-panel qm-aspect-directory" aria-label="Danh sách khía cạnh">
              <div className="qm-aspect-directory-heading">
                <h2>
                  Khía cạnh <span>{filtered.length}</span>
                </h2>
                <Segmented
                  aria-label="Phạm vi khía cạnh"
                  value={showAll ? 'all' : 'attention'}
                  options={[
                    { value: 'attention', label: 'Cần theo dõi' },
                    { value: 'all', label: 'Tất cả' },
                  ]}
                  onChange={(value) => withFilter({ show: value })}
                />
              </div>
              {filtered.length ? (
                <ul className="qm-aspect-directory-list">
                  {filtered.map((row) => (
                    <li key={row.code}>
                      <Link
                        to={href(row.code)}
                        aria-current={selected === row.code ? 'page' : undefined}
                        className={`qm-aspect-option${selected === row.code ? ' is-selected' : ''}`}
                      >
                        <div className="qm-aspect-option-heading">
                          <strong>{row.label}</strong>
                          <span className={row.neg ? 'qm-aspect-negative' : ''}>
                            {number.format(row.neg)}
                            <small>tiêu cực</small>
                          </span>
                        </div>
                        <span className="qm-aspect-department">{row.departmentName}</span>
                        <div className="qm-aspect-option-footer">
                          <span>{row.openTickets + row.inProgressTickets} ticket cần xử lý</span>
                          {row.overdueTickets > 0 && (
                            <span className="qm-aspect-overdue">{row.overdueTickets} quá hạn</span>
                          )}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="qm-aspect-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="Không có khía cạnh phù hợp."
                  />
                  <Button
                    onClick={() => withFilter({ show: 'all', q: undefined, department: undefined })}
                  >
                    Xem tất cả khía cạnh
                  </Button>
                </div>
              )}
              <p className="qm-aspect-directory-note">
                Phản ánh theo kỳ đã chọn. Ticket cần xử lý bao gồm cả các kỳ trước.
              </p>
            </aside>
            <section className="qm-aspect-main" aria-label="Chi tiết khía cạnh đang chọn">
              {selected && detail.isPending && (
                <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải khía cạnh" />
              )}
              {detail.isError && <QualityLoadError error={detail.error} retry={detail.refetch} />}
              {detail.data && !detail.isError && (
                <AspectWorkspace
                  key={`${selected}:${period.from}:${period.to}`}
                  detail={detail.data}
                  summary={current}
                  period={period}
                  scope={scope}
                />
              )}
              {!selected && (
                <section className="qm-panel qm-aspect-welcome">
                  <h2>Chọn khía cạnh để bắt đầu</h2>
                  <p>
                    Danh sách bên trái giúp bạn tìm vấn đề bị phản ánh nhiều và những ticket còn cần
                    xử lý.
                  </p>
                </section>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}

function AspectWorkspace({
  detail,
  summary,
  period,
  scope,
}: {
  detail: AspectDetail;
  summary?: AspectSummary;
  period: Period;
  scope: QualityScope;
}) {
  const [creating, setCreating] = useState<string[]>();
  const pos = summary?.pos ?? detail.trend.reduce((sum, row) => sum + row.pos, 0);
  const neg = summary?.neg ?? detail.trend.reduce((sum, row) => sum + row.neg, 0);
  const neu = summary?.neu ?? detail.trend.reduce((sum, row) => sum + row.neu, 0);
  const score = pos + neg + neu ? (pos - neg) / (pos + neg + neu) : null;
  const open = (summary?.openTickets ?? 0) + (summary?.inProgressTickets ?? 0);
  return (
    <section className="qm-panel qm-aspect-detail">
      <header className="qm-aspect-detail-heading">
        <div>
          <span className="qm-aspect-eyebrow">
            {summary?.departmentName ?? 'Chi tiết khía cạnh'}
          </span>
          <h2>{detail.aspect.label}</h2>
          <p>Đọc nội dung trước khi gom các phản ánh cùng vấn đề vào một ticket.</p>
        </div>
        {scope?.role !== 'QM_STAFF' && (
          <Button type="primary" onClick={() => setCreating([])}>
            Tạo ticket cho vấn đề
          </Button>
        )}
      </header>
      <div className="qm-aspect-metrics">
        <span>
          <strong>{number.format(neg)}</strong> phản ánh tiêu cực
        </span>
        <span>
          <strong>{number.format(pos + neg + neu)}</strong> lượt nhắc
        </span>
        <span>
          Điểm <strong>{score === null ? 'Chưa có điểm' : qualityScoreLabel(score)}</strong>
        </span>
        {(summary?.overdueTickets ?? 0) > 0 && (
          <Tag className="qm-negative">{summary!.overdueTickets} ticket quá hạn</Tag>
        )}
      </div>
      <Tabs
        defaultActiveKey="feedback"
        items={[
          {
            key: 'feedback',
            label: `Phản ánh (${number.format(neg)})`,
            children: (
              <AspectFeedback
                code={detail.aspect.code}
                period={period}
                scope={scope}
                create={setCreating}
              />
            ),
          },
          {
            key: 'tickets',
            label: `Ticket cần xử lý (${number.format(open)})`,
            children: <AspectTickets code={detail.aspect.code} period={period} />,
          },
          {
            key: 'statistics',
            label: 'Thống kê & hiệu quả',
            children: <AspectStatistics detail={detail} period={period} />,
          },
        ]}
      />
      {creating && (
        <CreateQualityTicketDialog
          period={period}
          aspectCode={detail.aspect.code}
          initialReviewIds={creating}
          close={() => setCreating(undefined)}
        />
      )}
    </section>
  );
}

function AspectStatistics({ detail, period }: { detail: AspectDetail; period: Period }) {
  const trend = detail.trend.map(({ day, pos, neg, neu, score }) => ({
    week: day,
    reviews: pos + neg + neu,
    score,
  }));
  const pos = detail.trend.reduce((sum, row) => sum + row.pos, 0);
  const neg = detail.trend.reduce((sum, row) => sum + row.neg, 0);
  const neu = detail.trend.reduce((sum, row) => sum + row.neu, 0);
  const total = pos + neg + neu;
  const impact = new Map(detail.impact.map((row) => [row.ticketId, row]));
  const resolved = detail.tickets.filter((ticket) => impact.has(ticket.id));
  return (
    <div className="qm-aspect-statistics">
      <section>
        <h3>Xu hướng theo tuần</h3>
        <TrendChart trend={trend} />
      </section>
      <section>
        <h3>Phân bố cảm xúc</h3>
        {total ? (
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
                    {number.format(value)} ({Math.round((value / total) * 100)}%)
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
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có phản hồi trong kỳ." />
        )}
      </section>
      <section>
        <h3>Phòng được nhắc nhiều nhất</h3>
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
          <p>Phản hồi trong kỳ chưa liên kết phòng.</p>
        )}
      </section>
      <section>
        <h3>Điểm trước và sau khi xử lý</h3>
        <p>So sánh phản hồi 30 ngày trước và sau ngày xử lý. Hoàn tất ticket không tự tăng điểm.</p>
        {resolved.length ? (
          <ul className="qm-feed">
            {resolved.map((ticket) => {
              const row = impact.get(ticket.id)!;
              return (
                <li key={ticket.id}>
                  <Link
                    to={`${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period, { aspect: detail.aspect.code })}`}
                  >
                    {ticket.code} · {ticket.title}
                  </Link>
                  <div className="qm-aspect-impact">
                    <Tag>Trước {qualityScoreLabel(row.before)}</Tag>
                    <Tag>Sau {qualityScoreLabel(row.after)}</Tag>
                    {row.after === null && <small>Chưa có phản hồi sau xử lý.</small>}
                  </div>
                  {ticket.resolvedAt && (
                    <small>Hoàn tất {formatHotelDateTime(ticket.resolvedAt)}</small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>Chưa có ticket hoàn tất trong kỳ.</p>
        )}
      </section>
    </div>
  );
}
