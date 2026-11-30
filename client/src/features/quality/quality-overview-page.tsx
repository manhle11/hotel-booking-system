import {
  ArrowRightOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  FileTextOutlined,
  FlagOutlined,
  LineChartOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Drawer, Empty, Segmented, Skeleton, Tag } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import type {
  DashboardData,
  Department,
  Overview,
  Period,
  Score,
  TrendPoint,
} from './quality-data';
import { qualityApi, queryKeys, severityLabels, ticketStatuses } from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const shortDate = (value: string) => dayjs(value).format('DD/MM');

export function QualityOverviewPage() {
  const { period, update } = useQualitySearch();
  const query = useQuery({
    queryKey: queryKeys.dashboard(period),
    queryFn: ({ signal }) => qualityApi.dashboard(period, signal),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const search = `?${qualitySearch(period)}`;
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Tổng quan chất lượng</h1>
          <p>Theo dõi phản hồi của khách và các cảnh báo cần xử lý.</p>
        </div>
        <Link className="qm-action-link" to={{ pathname: ROUTE_PATHS.qualityReviews, search }}>
          Hộp thư review <ArrowRightOutlined />
        </Link>
      </header>
      <QualityPeriodControl
        period={period}
        onChange={(next) => update({ ...next, page: undefined })}
      />
      {query.isPending && (
        <Skeleton active paragraph={{ rows: 12 }} aria-label="Đang tải tổng quan chất lượng" />
      )}
      {query.isError && <QualityLoadError error={query.error} retry={query.refetch} />}
      {query.data && !query.isError && (
        <OverviewContent data={query.data} period={period} departments={departments.data ?? []} />
      )}
    </>
  );
}

const kpis = [
  {
    key: 'score',
    label: 'Điểm chất lượng',
    icon: DashboardOutlined,
    precision: decimal,
    unit: '',
    good: 1,
  },
  {
    key: 'reviews',
    label: 'Review trong kỳ',
    icon: FileTextOutlined,
    precision: number,
    unit: '',
    good: 0,
  },
  {
    key: 'negativePercent',
    label: 'Review tiêu cực',
    icon: LineChartOutlined,
    precision: number,
    unit: '%',
    good: -1,
  },
  {
    key: 'openTickets',
    label: 'Ticket đang mở',
    icon: FlagOutlined,
    precision: number,
    unit: '',
    good: -1,
  },
  {
    key: 'overdueTickets',
    label: 'Ticket quá SLA',
    icon: ClockCircleOutlined,
    precision: number,
    unit: '',
    good: -1,
  },
] as const;

function Metrics({ current, previous }: { current: Overview; previous: Overview }) {
  return (
    <div className="qm-metrics">
      {kpis.map(({ key, label, icon: Icon, precision, unit, good }) => {
        const value = current[key];
        const baseline = previous[key];
        const difference =
          value === null ||
          baseline === null ||
          (key === 'negativePercent' && (!current.reviews || !previous.reviews))
            ? null
            : value - baseline;
        const noValue = value === null || (key === 'negativePercent' && !current.reviews);
        const direction = difference === null ? 0 : Math.sign(difference) * good;
        const delta =
          difference === null
            ? 'Chưa có số liệu so sánh'
            : difference === 0
              ? 'Bằng kỳ trước'
              : `${difference > 0 ? '+' : '−'}${precision.format(Math.abs(difference))}${key === 'negativePercent' ? ' đ.%' : ''} so với kỳ trước`;
        return (
          <section className="qm-tile" key={key} aria-label={label}>
            <div className="qm-tile-label">
              <Icon aria-hidden /> {label}
            </div>
            <strong>{noValue ? '—' : `${precision.format(value)}${unit}`}</strong>
            <small data-direction={direction}>{delta}</small>
          </section>
        );
      })}
    </div>
  );
}

function OverviewContent({
  data,
  period,
  departments,
}: {
  data: DashboardData;
  period: Period;
  departments: Department[];
}) {
  const inbox = (extra: Record<string, string> = {}) =>
    `${ROUTE_PATHS.qualityReviews}?${qualitySearch(period, extra)}`;

  return (
    <>
      <Metrics current={data.current} previous={data.previous} />
      <div className="qm-analysis-grid">
        <section className="qm-panel">
          <div className="qm-section-title">
            <h2>Điểm theo tuần</h2>
            <p>Điểm khía cạnh theo tuần bắt đầu vào thứ Hai.</p>
          </div>
          <Heatmap
            scores={data.heatmap}
            weeks={data.trend.map((item) => item.week)}
            departments={departments}
            period={period}
          />
        </section>
        <section className="qm-panel">
          <div className="qm-section-title">
            <h2>Xu hướng chất lượng</h2>
            <p>Điểm tổng và số review theo tuần.</p>
          </div>
          <TrendChart trend={data.trend} />
        </section>
      </div>
      <div className="qm-detail-grid">
        <section className="qm-panel">
          <div className="qm-section-title">
            <h2>Khía cạnh bị phàn nàn nhiều nhất</h2>
          </div>
          {data.complaints.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa có khía cạnh tiêu cực trong kỳ."
            />
          ) : (
            <ul className="qm-feed">
              {data.complaints.map(({ score, reviewId, excerpt }) => (
                <li key={score.aspect}>
                  <div className="qm-feed-heading">
                    <Link
                      to={`${ROUTE_PATHS.qualityAspects}/${encodeURIComponent(score.aspect)}?${qualitySearch(period)}`}
                    >
                      {score.label}
                    </Link>
                    <Tag className="qm-negative">{number.format(score.neg)} tiêu cực</Tag>
                  </div>
                  {excerpt &&
                    (reviewId ? (
                      <Link className="qm-quote" to={inbox({ review: reviewId })}>
                        “{excerpt}”
                      </Link>
                    ) : (
                      <p className="qm-quote">“{excerpt}”</p>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="qm-panel">
          <div className="qm-section-title">
            <h2>Cảnh báo mới nhất</h2>
          </div>
          {data.alerts.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa phát sinh cảnh báo trong kỳ."
            />
          ) : (
            <ul className="qm-feed">
              {data.alerts.map((ticket) => (
                <li key={ticket.id}>
                  <div className="qm-feed-heading">
                    <Link
                      to={`${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period)}`}
                    >
                      {ticket.title}
                    </Link>
                    <Tag
                      className={
                        ticket.severity === 'HIGH' || ticket.severity === 'CRITICAL'
                          ? 'qm-negative'
                          : ''
                      }
                    >
                      {severityLabels[ticket.severity]}
                    </Tag>
                  </div>
                  <small>
                    {ticket.code} · {ticketStatuses[ticket.status]} ·{' '}
                    {formatHotelDateTime(ticket.createdAt)}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

type Counts = Pick<Score, 'pos' | 'neg' | 'neu'>;
const computeScore = ({ pos, neg, neu }: Counts) =>
  pos + neg + neu > 0 ? (pos - neg) / (pos + neg + neu) : null;
type HeatmapRow = { id: string; label: string; weeks: Map<string, Counts> };

function Heatmap({
  scores,
  weeks,
  departments,
  period,
}: {
  scores: Score[];
  weeks: string[];
  departments: Department[];
  period: Period;
}) {
  const [group, setGroup] = useState<'aspect' | 'department'>('aspect');
  const [selected, setSelected] = useState<{ row: HeatmapRow; week: string; values: Counts }>();
  if (!scores.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="Chưa có review đã phân tích. Hãy thử mở rộng khoảng ngày."
      />
    );
  const deptNames = new Map(departments.map((department) => [department.id, department.name]));
  const rows = new Map<string, HeatmapRow>();
  for (const score of scores) {
    const id = group === 'aspect' ? score.aspect : score.departmentId;
    const label = group === 'aspect' ? score.label : (deptNames.get(id) ?? 'Bộ phận');
    const row = rows.get(id) ?? { id, label, weeks: new Map() };
    const previous = row.weeks.get(score.day) ?? { pos: 0, neg: 0, neu: 0 };
    row.weeks.set(score.day, {
      pos: previous.pos + score.pos,
      neg: previous.neg + score.neg,
      neu: previous.neu + score.neu,
    });
    rows.set(id, row);
  }
  const display = [...rows.values()].sort((a, b) => a.label.localeCompare(b.label, 'vi'));

  return (
    <>
      <div className="qm-heatmap-controls">
        <Segmented<'aspect' | 'department'>
          aria-label="Nhóm bản đồ nhiệt"
          value={group}
          onChange={(value) => {
            setSelected(undefined);
            setGroup(value);
          }}
          options={[
            { label: 'Khía cạnh', value: 'aspect' },
            { label: 'Bộ phận', value: 'department' },
          ]}
        />
        <div className="qm-legend">
          <span className="qm-negative">−1</span>
          <span className="qm-neutral">0</span>
          <span className="qm-positive">+1</span>
        </div>
      </div>
      <div
        className="qm-heatmap-scroll"
        tabIndex={0}
        aria-label="Cuộn bản đồ nhiệt điểm chất lượng"
        role="region"
      >
        <table className="qm-heatmap">
          <thead>
            <tr>
              <th scope="col">{group === 'aspect' ? 'Khía cạnh' : 'Bộ phận'}</th>
              {weeks.map((week) => (
                <th key={week} scope="col">
                  {shortDate(week)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {display.map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.label}</th>
                {weeks.map((week) => {
                  const values = row.weeks.get(week);
                  const score = values ? computeScore(values) : null;
                  const tone =
                    score === null || Math.abs(score) < 0.001
                      ? 'neutral'
                      : score > 0
                        ? 'positive'
                        : 'negative';
                  return (
                    <td key={week}>
                      {values && score !== null ? (
                        <button
                          type="button"
                          className={`qm-${tone}`}
                          aria-label={`${row.label}, tuần ${shortDate(week)}, điểm ${decimal.format(score)}`}
                          onClick={() => setSelected({ row, week, values })}
                        >
                          {decimal.format(score)}
                        </button>
                      ) : (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="qm-visually-hidden">Chưa có dữ liệu</span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Drawer
        title={selected?.row.label}
        rootClassName="qm-heatmap-drawer"
        open={!!selected}
        onClose={() => setSelected(undefined)}
        size="min(440px, 100vw)"
      >
        {selected && (
          <div className="qm-cell-detail">
            <p>Tuần bắt đầu {dayjs(selected.week).format('DD/MM/YYYY')}</p>
            <dl>
              <div>
                <dt>Điểm</dt>
                <dd>{decimal.format(computeScore(selected.values) ?? 0)}</dd>
              </div>
              <div>
                <dt>Tích cực</dt>
                <dd>{selected.values.pos}</dd>
              </div>
              <div>
                <dt>Tiêu cực</dt>
                <dd>{selected.values.neg}</dd>
              </div>
              <div>
                <dt>Trung tính</dt>
                <dd>{selected.values.neu}</dd>
              </div>
            </dl>
            {group === 'aspect' && (
              <Link
                to={`${ROUTE_PATHS.qualityAspects}/${encodeURIComponent(selected.row.id)}?${qualitySearch(period)}`}
              >
                Chi tiết khía cạnh <ArrowRightOutlined />
              </Link>
            )}
            <Link
              to={`${ROUTE_PATHS.qualityReviews}?${qualitySearch(
                {
                  from: selected.week > period.from ? selected.week : period.from,
                  to: [
                    dayjs(selected.week).add(6, 'day').format('YYYY-MM-DD'),
                    period.to,
                  ].sort()[0],
                },
                group === 'aspect' ? { aspect: selected.row.id } : { department: selected.row.id },
              )}`}
            >
              Xem review trong tuần <ArrowRightOutlined />
            </Link>
          </div>
        )}
      </Drawer>
    </>
  );
}

export function TrendChart({ trend }: { trend: TrendPoint[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hasData = trend.some(({ reviews, score }) => reviews > 0 || score !== null);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !hasData) return;
    const draw = () => {
      const width = element.clientWidth;
      if (!width) return;
      const height = element.clientHeight;
      const ratio = window.devicePixelRatio || 1;
      element.width = width * ratio;
      element.height = height * ratio;
      const context = element.getContext('2d');
      if (!context) return;
      context.scale(ratio, ratio);
      const left = 30;
      const last = width - 10;
      const top = 14;
      const bottom = height - 35;
      const step = (last - left) / trend.length;
      const x = (index: number) => left + (index + 0.5) * step;
      const y = (score: number) => top + ((1 - score) * (bottom - top)) / 2;
      context.font = '11px system-ui';
      context.textBaseline = 'middle';
      context.textAlign = 'right';
      for (const score of [1, 0.5, 0, -0.5, -1]) {
        context.strokeStyle = score === 0 ? '#9ca9b8' : '#e4e9f0';
        context.beginPath();
        context.moveTo(left, y(score));
        context.lineTo(last, y(score));
        context.stroke();
        context.fillStyle = '#46576e';
        context.fillText(number.format(score), left - 5, y(score));
      }
      const maxReviews = Math.max(1, ...trend.map(({ reviews }) => reviews));
      trend.forEach(({ week, reviews }, index) => {
        const h = (reviews / maxReviews) * (bottom - top) * 0.6;
        const w = Math.min(step * 0.6, 28);
        context.fillStyle = '#cee0f5';
        if (h > 0) {
          context.strokeStyle = '#526f91';
          context.fillRect(x(index) - w / 2, bottom - h, w, h);
          context.strokeRect(x(index) - w / 2, bottom - h, w, h);
        }
        if (index % Math.max(1, Math.ceil(45 / step)) === 0) {
          context.fillStyle = '#46576e';
          context.textAlign = 'center';
          context.fillText(shortDate(week), x(index), bottom + 20);
        }
      });
      context.strokeStyle = '#204c83';
      context.fillStyle = '#204c83';
      context.lineWidth = 2.5;
      context.beginPath();
      let drawing = false;
      trend.forEach(({ score }, index) => {
        if (score === null) {
          drawing = false;
          return;
        }
        if (drawing) context.lineTo(x(index), y(score));
        else context.moveTo(x(index), y(score));
        drawing = true;
      });
      context.stroke();
      trend.forEach(({ score }, index) => {
        if (score === null) return;
        context.beginPath();
        context.arc(x(index), y(score), 3, 0, 2 * Math.PI);
        context.fill();
      });
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [trend, hasData]);
  if (!hasData)
    return (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có dữ liệu để vẽ xu hướng." />
    );
  return (
    <>
      <div className="qm-chart-legend">
        <span className="qm-line-key">Điểm chất lượng</span>
        <span className="qm-bar-key">Số review</span>
      </div>
      <canvas ref={canvas} className="qm-chart" aria-hidden="true" />
      <details className="qm-chart-data">
        <summary>Xem bảng số liệu</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Tuần từ</th>
              <th scope="col">Điểm</th>
              <th scope="col">Review</th>
            </tr>
          </thead>
          <tbody>
            {trend.map((point) => (
              <tr key={point.week}>
                <th scope="row">{dayjs(point.week).format('DD/MM/YYYY')}</th>
                <td>{point.score === null ? '—' : decimal.format(point.score)}</td>
                <td>{number.format(point.reviews)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
