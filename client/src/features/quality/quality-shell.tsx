import { Alert, Button, Skeleton } from 'antd';
import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { useAuth } from '../authentication/providers/auth-context';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { ApiClientError } from '../../types/api';
import { canManageQuality, qualityError, useQualityScope, type QualityScope } from './quality-data';
import { qualitySearch, useQualitySearch } from './quality-search';
import './quality-workspace.css';

export function QualityShell() {
  const { roles, session } = useAuth();
  const isStaff =
    roles.some((role) => role === 'MANAGER' || role === 'RECEPTIONIST' || role === 'HOUSEKEEPER') &&
    !roles.includes('ADMIN');
  const current = useQualityScope(isStaff, session?.user?.id);
  const location = useLocation();
  const { period, params } = useQualitySearch();
  if (isStaff && current.isPending)
    return <Skeleton active aria-label="Đang tải quyền chất lượng" />;
  if (!isStaff || (current.error instanceof ApiClientError && current.error.status === 403)) {
    return <Alert showIcon type="warning" title="Bạn chưa có quyền xem dữ liệu chất lượng." />;
  }
  if (current.isError || !current.data)
    return <QualityLoadError error={current.error} retry={current.refetch} />;
  const currentScope: QualityScope = current.data;
  const staffOnly = currentScope.role === 'QM_STAFF';
  const isAdmin = currentScope.role === 'QM_ADMIN';
  const canImport = canManageQuality(currentScope);
  const pathname = location.pathname;
  const isTicket =
    pathname === ROUTE_PATHS.qualityTickets ||
    pathname.startsWith(ROUTE_PATHS.qualityTickets + '/');
  const blocked =
    (staffOnly && !isTicket) ||
    (pathname === ROUTE_PATHS.qualityImport && !canImport) ||
    (pathname === ROUTE_PATHS.qualitySettings && !isAdmin);
  const search = params.has('from') || params.has('to') ? `?${qualitySearch(period)}` : '';
  const pages = [
    { path: ROUTE_PATHS.quality, label: 'Tổng quan', visible: !staffOnly, end: true },
    { path: ROUTE_PATHS.qualityReviews, label: 'Hộp thư review', visible: !staffOnly },
    { path: ROUTE_PATHS.qualityTickets, label: 'Ticket', visible: true },
    { path: ROUTE_PATHS.qualityAspects, label: 'Khía cạnh', visible: !staffOnly },
    { path: ROUTE_PATHS.qualityRooms, label: 'Theo phòng', visible: !staffOnly },
    { path: ROUTE_PATHS.qualityRoomCategories, label: 'Theo hạng phòng', visible: !staffOnly },
    { path: ROUTE_PATHS.qualityReports, label: 'Báo cáo', visible: !staffOnly },
    { path: ROUTE_PATHS.qualitySettings, label: 'Cài đặt', visible: isAdmin },
    { path: ROUTE_PATHS.qualityImport, label: 'Nhập từ tệp', visible: canImport },
  ];
  return (
    <div className="qm-workspace">
      <nav className="qm-nav" aria-label="Quản lý chất lượng">
        {pages
          .filter((page) => page.visible)
          .map(({ path, label, end }) => (
            <NavLink key={path} to={{ pathname: path, search }} end={end}>
              {label}
            </NavLink>
          ))}
      </nav>
      {blocked ? (
        <Alert showIcon type="warning" title="Bạn chưa có quyền truy cập màn hình này." />
      ) : (
        <Outlet context={currentScope} />
      )}
    </div>
  );
}

export function QualityLoadError({ error, retry }: { error: unknown; retry: () => unknown }) {
  return (
    <Alert
      type="error"
      showIcon
      title={qualityError(error)}
      action={
        <Button size="small" onClick={retry}>
          Thử lại
        </Button>
      }
    />
  );
}
