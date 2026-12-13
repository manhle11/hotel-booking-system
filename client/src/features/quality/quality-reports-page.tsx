import { DownloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Segmented, Skeleton } from 'antd';
import dayjs from 'dayjs';

import {
  qualityDateLabel,
  qualityError,
  qualityOperations,
  qualityScoreLabel,
  type ReportType,
} from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

export function QualityReportsPage() {
  const { params, period, update } = useQualitySearch();
  const type: ReportType = params.get('type') === 'monthly' ? 'monthly' : 'weekly';
  const startFor = (selection: ReportType) =>
    (selection === 'monthly'
      ? dayjs(period.to).startOf('month')
      : dayjs(period.to).subtract(6, 'day')
    ).format('YYYY-MM-DD');
  const range = { ...period, from: params.has('from') ? period.from : startFor(type) };
  const report = useQuery({
    queryKey: ['quality', 'report', type, range],
    queryFn: ({ signal }) => qualityOperations.report(type, range, signal),
  });
  const download = useMutation({
    mutationFn: async (format: 'pdf' | 'xlsx') => ({
      format,
      type,
      to: range.to,
      data: await qualityOperations.exportReport(type, range, format),
    }),
    onSuccess: (file) => {
      const url = URL.createObjectURL(file.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `bao-cao-chat-luong-${file.type}-${file.to}.${file.format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const overview = report.data?.overview;
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Báo cáo chất lượng</h1>
          <p>Xem trước báo cáo theo tuần hoặc tháng và tải tệp.</p>
        </div>
      </header>
      <QualityPeriodControl period={range} onChange={(next) => update({ ...next })} />
      <div className="qm-operation-toolbar">
        <Segmented<ReportType>
          aria-label="Mẫu báo cáo"
          options={[
            { value: 'weekly', label: 'Theo tuần' },
            { value: 'monthly', label: 'Theo tháng' },
          ]}
          value={type}
          onChange={(next) => update({ type: next, from: startFor(next), to: range.to })}
        />
        <Button
          icon={<DownloadOutlined />}
          disabled={!report.isSuccess || download.isPending}
          onClick={() => download.mutate('pdf')}
        >
          Tải PDF
        </Button>
        <Button
          icon={<DownloadOutlined />}
          disabled={!report.isSuccess || download.isPending}
          onClick={() => download.mutate('xlsx')}
        >
          Tải Excel
        </Button>
      </div>
      {download.isError && <Alert type="error" showIcon title={qualityError(download.error)} />}
      {report.isPending && (
        <Skeleton active paragraph={{ rows: 9 }} aria-label="Đang tải bản xem trước" />
      )}
      {report.isError && <QualityLoadError error={report.error} retry={report.refetch} />}
      {report.isSuccess && overview && (
        <>
          <section className="qm-panel qm-operation-content">
            <div className="qm-section-title">
              <h2>Bản xem trước · {type === 'weekly' ? 'Tuần' : 'Tháng'}</h2>
              <p>
                {qualityDateLabel(report.data.from)} – {qualityDateLabel(report.data.to)}
              </p>
            </div>
            <dl className="qm-booking-meta qm-report-stats">
              <div>
                <dt>Điểm chất lượng</dt>
                <dd>{qualityScoreLabel(overview.score)}</dd>
              </div>
              <div>
                <dt>Review</dt>
                <dd>{overview.reviews.toLocaleString('vi-VN')}</dd>
              </div>
              <div>
                <dt>Tiêu cực</dt>
                <dd>{qualityScoreLabel(overview.negativePercent)}%</dd>
              </div>
              <div>
                <dt>Ticket đang mở</dt>
                <dd>{overview.openTickets}</dd>
              </div>
              <div>
                <dt>Ticket quá SLA</dt>
                <dd>{overview.overdueTickets}</dd>
              </div>
            </dl>
          </section>
          <section className="qm-panel qm-operation-content">
            <h2>Điểm khía cạnh</h2>
            {report.data.scores.length ? (
              <div
                className="qm-inbox-scroll"
                role="region"
                tabIndex={0}
                aria-label="Chi tiết báo cáo"
              >
                <table className="qm-inbox-table">
                  <thead>
                    <tr>
                      <th scope="col">Kỳ từ</th>
                      <th scope="col">Khía cạnh</th>
                      <th scope="col">Tích cực</th>
                      <th scope="col">Tiêu cực</th>
                      <th scope="col">Trung tính</th>
                      <th scope="col">Điểm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.scores.map((row) => (
                      <tr key={`${row.day}:${row.aspect}`}>
                        <td>{qualityDateLabel(row.day)}</td>
                        <td>{row.label}</td>
                        <td>{row.pos}</td>
                        <td>{row.neg}</td>
                        <td>{row.neu}</td>
                        <td>{qualityScoreLabel(row.score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chưa có điểm khía cạnh trong kỳ."
              />
            )}
          </section>
        </>
      )}
    </>
  );
}
