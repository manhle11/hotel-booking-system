import { Alert, Button, Skeleton } from 'antd';
import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { useAuth } from '../authentication/providers/auth-context';
import { ROUTE_PATHS } from '../../routes/routePaths';
import { ApiClientError } from '../../types/api';
import {
  canManageQuality,
  canViewQuality,
  qualityError,
  useQualityScope,
  type QualityScope,
} from './quality-data';
import { qualitySearch, useQualitySearch } from './quality-search';
import './quality-workspace.css';

export function QualityShell() {
  const { roles, session } = useAuth();
  const isStaff =
    roles.some((role) => role === 'MANAGER' || role === 'RECEPTIONIST' || role === 'HOUSEKEEPER') &&
    !roles.includes('ADMIN');
  const current = useQualityScope(isStaff, session?.user?.id);
  const location = useLocation();
  const { period } = useQualitySearch();
  if (isStaff && current.isPending)
    return <Skeleton active aria-label="Đang tải quyền chất lượng" />;
  if (
    !isStaff ||
    (current.error instanceof ApiClientError && current.error.status === 403) ||
    (current.isSuccess && !canViewQuality(current.data))
  ) {
    return <Alert showIcon type="warning" title="Bạn chưa có quyền xem dữ liệu chất lượng." />;
  }
  if (current.isError || !current.data)
    return <QualityLoadError error={current.error} retry={current.refetch} />;
  const search = `?${qualitySearch(period)}`;
  return (
    <div className="qm-workspace">
      <nav className="qm-nav" aria-label="Quản lý chất lượng">
        <NavLink to={{ pathname: ROUTE_PATHS.quality, search }} end>
          Tổng quan
        </NavLink>
        <NavLink to={{ pathname: ROUTE_PATHS.qualityReviews, search }}>Hộp thư review</NavLink>
        {canManageQuality(current.data) && (
          <NavLink to={{ pathname: ROUTE_PATHS.qualityImport, search }}>Nhập từ tệp</NavLink>
        )}
      </nav>
      {location.pathname === ROUTE_PATHS.qualityImport && !canManageQuality(current.data) ? (
        <Alert showIcon type="warning" title="Bạn chưa có quyền nhập review từ tệp." />
      ) : (
        <Outlet context={current.data satisfies QualityScope} />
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
