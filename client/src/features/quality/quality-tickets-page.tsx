import { useQueries, useQuery } from '@tanstack/react-query';
import { Button, Empty, Pagination, Segmented, Select, Skeleton, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityOperations,
  queryKeys,
  severityLabels,
  ticketStatuses,
  type QualityScope,
  type Ticket,
  type TicketStatus,
} from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { qualitySearch, useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';
import { CreateQualityTicketDialog } from './quality-ticket-create';

const statuses: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];
const pageSize = 12;

function ticketPath(id: string) {
  return `${ROUTE_PATHS.qualityTickets}/${id}`;
}

export function TicketSeverity({ severity }: { severity: Ticket['severity'] }) {
  return (
    <Tag className={severity === 'HIGH' || severity === 'CRITICAL' ? 'qm-negative' : 'qm-neutral'}>
      {severityLabels[severity]}
    </Tag>
  );
}

export function TicketSla({ ticket }: { ticket: Ticket }) {
  const [now, setNow] = useState(Date.now);
  const open = ticket.status === 'OPEN' || ticket.status === 'IN_PROGRESS';
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);
  if (!open) return <span>{ticketStatuses[ticket.status]}</span>;
  const remaining = Date.parse(ticket.slaDueAt) - now;
  const hours = Math.floor(Math.abs(remaining) / 3_600_000);
  const minutes = Math.floor((Math.abs(remaining) % 3_600_000) / 60_000);
  const duration = hours
    ? `${hours} giờ ${minutes} phút`
    : minutes
      ? `${minutes} phút`
      : 'dưới 1 phút';
  const urgent = remaining < 4 * 3_600_000;
  return (
    <Tag
      className={urgent ? 'qm-negative' : 'qm-neutral'}
      title={`Hạn xử lý ${formatHotelDateTime(ticket.slaDueAt)}`}
    >
      {remaining <= 0 ? 'Quá hạn' : 'Còn'} {duration}
    </Tag>
  );
}

export function QualityTicketsPage() {
  const [creating, setCreating] = useState(false);
  const scope = useOutletContext<QualityScope>();
  const { params, period, update } = useQualitySearch();
  const board = params.get('view') !== 'table';
  const rawStatus = (
    params.get('status') === 'CLOSED' ? 'RESOLVED' : params.get('status')
  ) as TicketStatus | null;
  const status = rawStatus && statuses.includes(rawStatus) ? rawStatus : undefined;
  const rawDepartment = params.get('department') ?? '';
  const department = /^[a-f\d-]{36}$/i.test(rawDepartment) ? rawDepartment : undefined;
  const number = Number(params.get('page') ?? '1');
  const page = Number.isSafeInteger(number) && number > 0 && number < 10_000_000 ? number : 1;
  const groups = board ? statuses : [status];
  const [columnPages, setColumnPages] = useState<Partial<Record<TicketStatus, number>>>({});
  const filters = groups.map((group) => ({
    ...period,
    status: group,
    department,
    page: board && group ? (columnPages[group] ?? 1) - 1 : page - 1,
    size: pageSize,
  }));
  const items = useQueries({
    queries: filters.map((filter) => ({
      queryKey: ['quality', 'tickets', filter] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => qualityOperations.tickets(filter, signal),
      refetchInterval: 30_000,
    })),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const names = new Map(departments.data?.map((dept) => [dept.id, dept.name]));
  const href = (id: string) =>
    `${ticketPath(id)}?${qualitySearch(period, board ? {} : { view: 'table' })}`;
  const onFilter = (changes: Record<string, string | undefined>) => {
    setColumnPages({});
    update({ ...changes, page: undefined });
  };

  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Ticket chất lượng</h1>
          <p>Quản lý theo dõi vấn đề, liên hệ bộ phận và xác nhận kết quả xử lý.</p>
        </div>
        {scope?.role !== 'QM_STAFF' && (
          <Button type="primary" onClick={() => setCreating(true)}>
            Tạo ticket
          </Button>
        )}
      </header>
      <QualityPeriodControl period={period} onChange={(next) => onFilter({ ...next })} />
      <div className="qm-operation-toolbar">
        <Segmented
          aria-label="Chế độ xem ticket"
          options={[
            { value: 'board', label: 'Kanban' },
            { value: 'table', label: 'Bảng' },
          ]}
          value={board ? 'board' : 'table'}
          onChange={(view) => onFilter({ view, status: undefined })}
        />
        {!board && (
          <Select<TicketStatus>
            aria-label="Trạng thái ticket"
            placeholder="Mọi trạng thái"
            allowClear
            value={status}
            options={statuses.map((value) => ({ value, label: ticketStatuses[value] }))}
            onChange={(value) => onFilter({ status: value })}
          />
        )}
        {scope?.departmentId === null && (
          <Select
            aria-label="Bộ phận"
            placeholder="Mọi bộ phận"
            allowClear
            value={department}
            loading={departments.isPending}
            options={departments.data?.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(value) => onFilter({ department: value })}
          />
        )}
      </div>
      {departments.isError && (
        <QualityLoadError error={departments.error} retry={departments.refetch} />
      )}
      <div className={board ? 'qm-ticket-board' : 'qm-ticket-table-container'}>
        {items.map((query, index) => {
          const group = groups[index];
          return (
            <section
              className="qm-panel qm-ticket-column"
              key={group ?? 'all'}
              aria-label={group ? ticketStatuses[group] : 'Danh sách ticket'}
            >
              {board && group && (
                <h2>
                  {ticketStatuses[group]} {query.data && <span>{query.data.totalElements}</span>}
                </h2>
              )}
              {query.isPending && (
                <Skeleton active paragraph={{ rows: 3 }} aria-label="Đang tải ticket" />
              )}
              {query.isError && <QualityLoadError error={query.error} retry={query.refetch} />}
              {query.data && !query.isError && (
                <>
                  {query.data.content.length === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="Chưa có ticket trong khoảng ngày này."
                    />
                  ) : board ? (
                    <ul className="qm-ticket-cards">
                      {query.data.content.map((ticket) => (
                        <li key={ticket.id}>
                          <div>
                            <small>{ticket.code}</small>{' '}
                            <TicketSeverity severity={ticket.severity} />
                          </div>
                          <Link to={href(ticket.id)}>{ticket.title}</Link>
                          {ticket.dismissalReason && <Tag>Đóng do nhãn sai</Tag>}
                          <small>{names.get(ticket.departmentId) ?? 'Bộ phận'}</small>
                          <TicketSla ticket={ticket} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div
                      className="qm-inbox-scroll"
                      tabIndex={0}
                      role="region"
                      aria-label="Danh sách ticket dạng bảng"
                    >
                      <table className="qm-inbox-table" aria-label="Bảng ticket">
                        <thead>
                          <tr>
                            <th scope="col">Ticket</th>
                            <th scope="col">Bộ phận</th>
                            <th scope="col">Mức độ</th>
                            <th scope="col">Trạng thái</th>
                            <th scope="col">Hạn xử lý</th>
                          </tr>
                        </thead>
                        <tbody>
                          {query.data.content.map((ticket) => (
                            <tr key={ticket.id}>
                              <td>
                                <Link to={href(ticket.id)}>
                                  {ticket.code} · {ticket.title}
                                </Link>
                              </td>
                              <td>{names.get(ticket.departmentId) ?? '—'}</td>
                              <td>
                                <TicketSeverity severity={ticket.severity} />
                              </td>
                              <td>
                                {ticket.dismissalReason
                                  ? 'Đóng do nhãn sai'
                                  : ticketStatuses[ticket.status]}
                              </td>
                              <td>
                                <TicketSla ticket={ticket} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {query.data.totalElements > pageSize && (
                    <Pagination
                      simple={board}
                      showSizeChanger={false}
                      pageSize={pageSize}
                      current={filters[index].page + 1}
                      total={query.data.totalElements}
                      onChange={(next) => {
                        if (board && group)
                          setColumnPages((previous) => ({ ...previous, [group]: next }));
                        else update({ page: String(next) });
                      }}
                    />
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
      {creating && <CreateQualityTicketDialog period={period} close={() => setCreating(false)} />}
    </>
  );
}
