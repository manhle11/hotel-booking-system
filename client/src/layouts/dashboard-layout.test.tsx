// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ConfigProvider } from 'antd';

import { useAuth } from '../features/authentication/providers/auth-context';
import { queryKeys, type QualityScope } from '../features/quality/quality-data';
import { apiClient } from '../lib/axios';
import { USER_ROLES, type UserRole } from '../types/common';
import { DashboardLayout } from './dashboard-layout';

vi.mock('../features/authentication/providers/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/axios', () => ({ apiClient: { get: vi.fn() } }));

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: null } });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderLayout(
  roles: UserRole[],
  scope?: QualityScope | null,
  pathname = '/dashboard',
  userId = 'staff-1',
) {
  vi.mocked(useAuth).mockReturnValue({
    logout: vi.fn(),
    roles,
    session: { user: { id: userId, fullName: 'Nhân viên' } },
  } as never);

  const queryClient = new QueryClient();
  if (scope !== undefined) queryClient.setQueryData(queryKeys.me(userId), scope);
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MemoryRouter initialEntries={[pathname]}>
          <DashboardLayout />
          <NavigationProbe />
        </MemoryRouter>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

function NavigationProbe() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="current-path">{pathname}</output>
      <button onClick={() => navigate(-1)}>Quay lại trang trước</button>
    </>
  );
}

function openGroup(label: string) {
  fireEvent.click(screen.getByText(label));
}

describe('DashboardLayout role menu', () => {
  it('shows quality after the backend grants the default manager scope', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { userId: 'manager', role: 'QM_MANAGER', departmentId: null } },
    });
    renderLayout([USER_ROLES.manager]);

    openGroup('Chất lượng');
    expect(await screen.findByText('Quản lý chất lượng')).not.toBeNull();
    expect(apiClient.get).toHaveBeenCalledWith('/quality/me', expect.any(Object));
  });

  it('opens the quality group when permissions finish loading on a nested quality URL', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { userId: 'manager', role: 'QM_MANAGER', departmentId: null } },
    });
    renderLayout([USER_ROLES.manager], undefined, '/quality/tickets/TICKET-1');
    const item = await screen.findByRole('menuitem', { name: 'Quản lý chất lượng' });
    expect(item).toBeVisible();
    expect(item).toHaveClass('ant-menu-item-selected');
  });

  it('shows the quality menu according to the scoped role', () => {
    const head = renderLayout([USER_ROLES.housekeeper], {
      userId: 'head',
      role: 'QM_DEPT_HEAD',
      departmentId: 'housekeeping',
    });
    expect(screen.getByText('Chất lượng')).not.toBeNull();
    head.unmount();
    renderLayout([USER_ROLES.housekeeper], {
      userId: 'staff',
      role: 'QM_STAFF',
      departmentId: 'housekeeping',
    });
    expect(screen.queryByText('Chất lượng')).toBeNull();
    expect(screen.getByText('Ticket chất lượng')).not.toBeNull();
  });
  it.each([
    [USER_ROLES.admin],
    [USER_ROLES.admin, USER_ROLES.manager, USER_ROLES.receptionist, USER_ROLES.housekeeper],
  ])('shows only account administration for admin roles %j', (...roles) => {
    renderLayout(roles);
    expect(screen.getByText('Quản lý tài khoản')).not.toBeNull();
    expect(screen.getByText('Quản lý vai trò')).not.toBeNull();
    for (const label of [
      'Tổng quan',
      'Tạo đặt phòng',
      'Khách đến hôm nay',
      'Nhận phòng',
      'Khách trả phòng',
      'Phòng cần dọn',
      'Danh sách phòng',
      'Hạng phòng',
      'Dịch vụ bổ sung',
      'Quy tắc giá',
      'Thanh toán',
      'Đặt phòng',
      'Vận hành phòng',
      'Danh mục & giá',
      'Chất lượng',
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it('shows payment monitoring to an allowed manager', () => {
    renderLayout([USER_ROLES.manager]);

    expect(screen.getByText('Thanh toán')).not.toBeNull();
    expect(screen.getByText('Tổng quan')).not.toBeNull();
  });

  it('hides payment monitoring from a denied receptionist', () => {
    renderLayout([USER_ROLES.receptionist]);

    expect(screen.queryByText('Thanh toán')).toBeNull();
    expect(screen.queryByText('Tổng quan')).toBeNull();
  });

  it('shows maintenance management only to manager', () => {
    const { unmount } = renderLayout([USER_ROLES.manager]);
    openGroup('Vận hành phòng');
    expect(screen.getByText('Bảo trì')).not.toBeNull();
    unmount();

    for (const role of [USER_ROLES.admin, USER_ROLES.receptionist, USER_ROLES.housekeeper]) {
      const view = renderLayout([role]);
      expect(screen.queryByText('Bảo trì')).toBeNull();
      view.unmount();
    }
  });

  it.each([USER_ROLES.receptionist, USER_ROLES.manager])(
    'shows today arrivals to an allowed %s',
    (role) => {
      renderLayout([role]);
      openGroup('Đặt phòng');

      expect(screen.getByText('Khách đến hôm nay')).not.toBeNull();
    },
  );

  it('hides today arrivals from housekeeper', () => {
    renderLayout([USER_ROLES.housekeeper]);

    expect(screen.queryByText('Khách đến hôm nay')).toBeNull();
    expect(screen.queryByText('Tạo đặt phòng')).toBeNull();
  });

  it.each([USER_ROLES.receptionist, USER_ROLES.manager])(
    'keeps booking creation for %s, including users with an additional housekeeper role',
    (role) => {
      const view = renderLayout([role]);
      expect(screen.getByText('Tạo đặt phòng')).not.toBeNull();
      view.unmount();
      renderLayout([USER_ROLES.housekeeper, role]);
      expect(screen.getByText('Tạo đặt phòng')).not.toBeNull();
    },
  );

  it('shows dirty rooms only to housekeeper', () => {
    renderLayout([USER_ROLES.housekeeper]);

    expect(screen.getByText('Phòng cần dọn')).not.toBeNull();
  });

  it('hides dirty rooms from manager', () => {
    renderLayout([USER_ROLES.manager]);

    expect(screen.queryByText('Phòng cần dọn')).toBeNull();
  });

  it('shows check-in only to receptionist', () => {
    renderLayout([USER_ROLES.receptionist]);
    openGroup('Đặt phòng');

    expect(screen.getByText('Nhận phòng')).not.toBeNull();
  });

  it('shows today departures to a receptionist', () => {
    renderLayout([USER_ROLES.receptionist]);
    openGroup('Đặt phòng');

    expect(screen.getByText('Khách trả phòng')).not.toBeNull();
  });

  it('hides today departures from a housekeeper', () => {
    renderLayout([USER_ROLES.housekeeper]);

    expect(screen.queryByText('Khách trả phòng')).toBeNull();
  });

  it('shows add-on management to manager only', () => {
    const { unmount } = renderLayout([USER_ROLES.manager]);
    openGroup('Danh mục & giá');
    expect(screen.getByText('Dịch vụ bổ sung')).not.toBeNull();
    unmount();

    renderLayout([USER_ROLES.admin]);
    expect(screen.queryByText('Dịch vụ bổ sung')).toBeNull();
  });

  it('hides add-on management from operational staff', () => {
    renderLayout([USER_ROLES.receptionist]);
    expect(screen.queryByText('Dịch vụ bổ sung')).toBeNull();
  });

  it('shows price-rule management only to manager', () => {
    const managerView = renderLayout([USER_ROLES.manager]);
    openGroup('Danh mục & giá');
    expect(screen.getByText('Quy tắc giá')).not.toBeNull();
    managerView.unmount();

    const adminView = renderLayout([USER_ROLES.admin]);
    expect(screen.queryByText('Quy tắc giá')).toBeNull();
    adminView.unmount();

    for (const role of [USER_ROLES.receptionist, USER_ROLES.housekeeper]) {
      const operationalView = renderLayout([role]);
      expect(screen.queryByText('Quy tắc giá')).toBeNull();
      operationalView.unmount();
    }
  });

  it('groups the manager menu into six entries and offers one booking shortcut', () => {
    renderLayout([USER_ROLES.manager]);
    const navigation = screen.getByRole('navigation', { name: 'Điều hướng quản lý' });
    const menu = within(navigation).getByRole('menu');
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(6);
    for (const label of [
      'Tổng quan',
      'Đặt phòng',
      'Vận hành phòng',
      'Danh mục & giá',
      'Chất lượng',
      'Thanh toán',
    ]) {
      expect(within(menu).getByText(label)).toBeVisible();
    }
    expect(screen.getAllByRole('link', { name: 'Tạo đặt phòng' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('link', { name: 'Tạo đặt phòng' }));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/rooms/search');
  });

  it('keeps multiple groups open and only closes the group explicitly toggled', () => {
    renderLayout([USER_ROLES.manager]);
    openGroup('Đặt phòng');
    openGroup('Danh mục & giá');
    openGroup('Thanh toán');
    expect(screen.getByRole('menuitem', { name: 'Khách đến hôm nay' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Hạng phòng' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Yêu cầu hoàn tiền' })).toBeVisible();
    openGroup('Danh mục & giá');
    expect(screen.queryByRole('menuitem', { name: 'Hạng phòng' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Khách đến hôm nay' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Yêu cầu hoàn tiền' })).toBeVisible();
  });

  it.each([
    ['/maintenance', 'Vận hành phòng', 'Bảo trì'],
    ['/payment-monitoring/refunds', 'Thanh toán', 'Yêu cầu hoàn tiền'],
    ['/management/floor-plans', 'Danh mục & giá', 'Cấu hình sơ đồ tầng'],
    ['/quality/tickets/TICKET-1', 'Chất lượng', 'Quản lý chất lượng'],
  ])('opens the containing group for a direct link to %s', (path, group, selected) => {
    renderLayout(
      [USER_ROLES.manager],
      { userId: 'manager', role: 'QM_MANAGER', departmentId: null },
      path,
    );
    const item = screen.getByRole('menuitem', { name: selected });
    expect(item).toBeVisible();
    expect(item).toHaveClass('ant-menu-item-selected');
    const parent = screen.getByRole('menuitem', { name: group });
    expect(parent).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens the active group after navigation and browser back while retaining other groups', () => {
    renderLayout([USER_ROLES.manager], undefined, '/maintenance');
    openGroup('Danh mục & giá');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hạng phòng' }));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/management/room-types');
    expect(screen.getByRole('menuitem', { name: 'Hạng phòng' })).toHaveClass(
      'ant-menu-item-selected',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại trang trước' }));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/maintenance');
    expect(screen.getByRole('menuitem', { name: 'Bảo trì' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Bảo trì' })).toHaveClass('ant-menu-item-selected');
    expect(screen.getByRole('menuitem', { name: 'Hạng phòng' })).toBeVisible();
  });

  it('restores the active group when the sidebar expands', () => {
    renderLayout([USER_ROLES.manager], undefined, '/payment-monitoring/refunds');
    expect(screen.getByRole('menuitem', { name: 'Yêu cầu hoàn tiền' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn menu' }));
    expect(screen.getByRole('link', { name: 'Tạo đặt phòng' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }));
    expect(screen.getByRole('menuitem', { name: 'Yêu cầu hoàn tiền' })).toBeVisible();
  });

  it('remembers expanded and closed groups when the layout is mounted again', () => {
    const first = renderLayout([USER_ROLES.manager]);
    openGroup('Đặt phòng');
    openGroup('Danh mục & giá');
    first.unmount();
    const second = renderLayout([USER_ROLES.manager]);
    expect(screen.getByRole('link', { name: 'Khách đến hôm nay' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Hạng phòng' })).toBeVisible();
    openGroup('Đặt phòng');
    second.unmount();
    renderLayout([USER_ROLES.manager]);
    expect(screen.queryByRole('link', { name: 'Khách đến hôm nay' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hạng phòng' })).toBeVisible();
  });

  it('retains expanded groups across collapse and expansion', () => {
    renderLayout([USER_ROLES.manager], undefined, '/payment-monitoring/refunds');
    openGroup('Đặt phòng');
    openGroup('Danh mục & giá');
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }));
    for (const label of ['Khách đến hôm nay', 'Hạng phòng', 'Yêu cầu hoàn tiền']) {
      expect(screen.getByRole('link', { name: label })).toBeVisible();
    }
  });

  it('adds the active group to saved preferences and ignores stale or invalid keys', () => {
    const key = 'hanbay:dashboard-open-groups:staff-1:MANAGER';
    window.localStorage.setItem(
      key,
      JSON.stringify(['bookings', 'removed', '/secret', 123, 'bookings']),
    );
    renderLayout([USER_ROLES.manager], undefined, '/maintenance');
    expect(screen.getByRole('link', { name: 'Khách đến hôm nay' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Bảo trì' })).toBeVisible();
    expect(JSON.parse(window.localStorage.getItem(key)!)).toEqual(['bookings', 'room-operations']);
  });

  it('keeps menu preferences separate for each account', () => {
    const first = renderLayout([USER_ROLES.manager]);
    openGroup('Thanh toán');
    first.unmount();
    renderLayout([USER_ROLES.manager], undefined, '/dashboard', 'other-manager');
    expect(screen.queryByRole('link', { name: 'Yêu cầu hoàn tiền' })).not.toBeInTheDocument();
  });

  it.each(['invalid JSON', '{}', '[null, 42, "removed"]'])(
    'ignores malformed preferences: %s',
    (value) => {
      window.localStorage.setItem('hanbay:dashboard-open-groups:staff-1:MANAGER', value);
      renderLayout([USER_ROLES.manager], undefined, '/maintenance');
      expect(screen.getByRole('link', { name: 'Bảo trì' })).toBeVisible();
    },
  );

  it('continues to navigate when browser storage is unavailable', () => {
    const prototype = Object.getPrototypeOf(window.localStorage);
    vi.spyOn(prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    vi.spyOn(prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    renderLayout([USER_ROLES.manager]);
    openGroup('Đặt phòng');
    openGroup('Danh mục & giá');
    expect(screen.getByRole('link', { name: 'Khách đến hôm nay' })).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'Hạng phòng' }));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/management/room-types');
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }])(
    'preserves native link actions for modified clicks %j',
    (modifiers) => {
      renderLayout([USER_ROLES.manager]);
      openGroup('Danh mục & giá');
      const link = screen.getByRole('link', { name: 'Hạng phòng' });
      expect(link).toHaveAttribute('href', '/management/room-types');
      fireEvent.click(link, modifiers);
      expect(screen.getByTestId('current-path')).toHaveTextContent('/dashboard');
    },
  );

  it('uses real links for primary navigation and the booking shortcut', () => {
    renderLayout([USER_ROLES.manager]);
    expect(screen.getByRole('link', { name: 'Tổng quan' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('link', { name: 'Tạo đặt phòng' })).toHaveAttribute(
      'href',
      '/rooms/search',
    );
    openGroup('Thanh toán');
    expect(screen.getByRole('link', { name: 'Yêu cầu hoàn tiền' })).toHaveAttribute(
      'href',
      '/payment-monitoring/refunds',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Yêu cầu hoàn tiền' }));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/payment-monitoring/refunds');
    expect(screen.getByRole('link', { name: 'Yêu cầu hoàn tiền' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
