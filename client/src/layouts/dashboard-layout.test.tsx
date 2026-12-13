// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import { useAuth } from '../features/authentication/providers/auth-context';
import { queryKeys, type QualityScope } from '../features/quality/quality-data';
import { apiClient } from '../lib/axios';
import { USER_ROLES, type UserRole } from '../types/common';
import { DashboardLayout } from './dashboard-layout';

vi.mock('../features/authentication/providers/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/axios', () => ({ apiClient: { get: vi.fn() } }));

beforeEach(() => {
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

afterEach(cleanup);

function renderLayout(roles: UserRole[], scope?: QualityScope | null) {
  vi.mocked(useAuth).mockReturnValue({
    logout: vi.fn(),
    roles,
    session: { user: { fullName: 'Nhân viên' } },
  } as never);

  const queryClient = new QueryClient();
  if (scope !== undefined) queryClient.setQueryData(queryKeys.me(), scope);
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DashboardLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DashboardLayout role menu', () => {
  it('shows quality after the backend grants the default manager scope', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { userId: 'manager', role: 'QM_MANAGER', departmentId: null } },
    });
    renderLayout([USER_ROLES.manager]);

    expect(await screen.findByText('Chất lượng')).not.toBeNull();
    expect(apiClient.get).toHaveBeenCalledWith('/quality/me', expect.any(Object));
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
      'Quản lý phòng',
      'Quản lý loại phòng',
      'Dịch vụ bổ sung',
      'Quy tắc giá',
      'Giám sát thanh toán',
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it('shows payment monitoring to an allowed manager', () => {
    renderLayout([USER_ROLES.manager]);

    expect(screen.getByText('Giám sát thanh toán')).not.toBeNull();
    expect(screen.getByText('Tổng quan')).not.toBeNull();
  });

  it('hides payment monitoring from a denied receptionist', () => {
    renderLayout([USER_ROLES.receptionist]);

    expect(screen.queryByText('Giám sát thanh toán')).toBeNull();
    expect(screen.queryByText('Tổng quan')).toBeNull();
  });

  it('shows maintenance management only to manager', () => {
    const { unmount } = renderLayout([USER_ROLES.manager]);
    expect(screen.getByText('Quản lý bảo trì')).not.toBeNull();
    unmount();

    for (const role of [USER_ROLES.admin, USER_ROLES.receptionist, USER_ROLES.housekeeper]) {
      const view = renderLayout([role]);
      expect(screen.queryByText('Quản lý bảo trì')).toBeNull();
      view.unmount();
    }
  });

  it.each([USER_ROLES.receptionist, USER_ROLES.manager])(
    'shows today arrivals to an allowed %s',
    (role) => {
      renderLayout([role]);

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

    expect(screen.getByText('Nhận phòng')).not.toBeNull();
  });

  it('shows today departures to a receptionist', () => {
    renderLayout([USER_ROLES.receptionist]);

    expect(screen.getByText('Khách trả phòng')).not.toBeNull();
  });

  it('hides today departures from a housekeeper', () => {
    renderLayout([USER_ROLES.housekeeper]);

    expect(screen.queryByText('Khách trả phòng')).toBeNull();
  });

  it('shows add-on management to manager only', () => {
    const { unmount } = renderLayout([USER_ROLES.manager]);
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
});
