import {
  ApartmentOutlined,
  AuditOutlined,
  BankOutlined,
  BookOutlined,
  DashboardOutlined,
  HomeOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  NotificationOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Avatar, Button, Dropdown, Layout, Space, Typography, type MenuProps } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../features/authentication/providers/auth-context';
import { canViewQuality, useQualityScope } from '../features/quality/quality-data';
import { ROUTE_PATHS } from '../routes/routePaths';
import { USER_ROLES } from '../types/common';
import { hasRouteRole, ROUTE_ROLES } from '../routes/route-access';
import { DashboardNavigation, type NavigationItem } from './dashboard-navigation';
import './dashboard-layout.css';

const { Content, Header, Sider } = Layout;
const { Text } = Typography;

export function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const { logout, roles, session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isAdmin = roles.includes(USER_ROLES.admin);
  const canManage = hasRouteRole(roles, ROUTE_ROLES.management);
  const canCreateBooking = hasRouteRole(roles, ROUTE_ROLES.frontDesk);
  const qualityAccess = useQualityScope(!isAdmin && roles.length > 0, session?.user?.id);
  const qualityEntry: NavigationItem | undefined =
    !isAdmin && canViewQuality(qualityAccess.data)
      ? { key: ROUTE_PATHS.quality, label: 'Quản lý chất lượng' }
      : !isAdmin && qualityAccess.data?.role === 'QM_STAFF'
        ? { key: ROUTE_PATHS.qualityTickets, label: 'Ticket chất lượng' }
        : undefined;

  const bookingItems: NavigationItem[] = canCreateBooking
    ? [
        { key: ROUTE_PATHS.arrivals, label: 'Khách đến hôm nay' },
        ...(hasRouteRole(roles, ROUTE_ROLES.reception)
          ? [{ key: ROUTE_PATHS.frontDeskCheckIn, label: 'Nhận phòng' }]
          : []),
        { key: ROUTE_PATHS.departures, label: 'Khách trả phòng' },
        { key: ROUTE_PATHS.bookingRequests, label: 'Yêu cầu hủy / đổi lịch' },
      ]
    : [];
  const roomItems: NavigationItem[] = [
    ...(canCreateBooking
      ? [
          { key: ROUTE_PATHS.roomMap, label: 'Sơ đồ phòng' },
          { key: ROUTE_PATHS.roomAssignments, label: 'Lịch gán phòng' },
        ]
      : []),
    ...(hasRouteRole(roles, ROUTE_ROLES.housekeeping)
      ? [{ key: ROUTE_PATHS.housekeeping, label: 'Phòng cần dọn' }]
      : []),
    ...(hasRouteRole(roles, ROUTE_ROLES.maintenance)
      ? [{ key: ROUTE_PATHS.maintenance, label: 'Bảo trì' }]
      : []),
  ];

  const menuItems: NavigationItem[] = [
    ...(isAdmin
      ? [
          {
            key: ROUTE_PATHS.adminAccounts,
            icon: <TeamOutlined aria-hidden />,
            label: 'Quản lý tài khoản',
          },
          {
            key: ROUTE_PATHS.adminRoles,
            icon: <SafetyCertificateOutlined aria-hidden />,
            label: 'Quản lý vai trò',
          },
        ]
      : []),
    ...(canManage
      ? [
          {
            key: ROUTE_PATHS.dashboard,
            icon: <DashboardOutlined aria-hidden />,
            label: 'Tổng quan',
          },
        ]
      : []),
    ...(bookingItems.length
      ? [
          {
            key: 'bookings',
            icon: <BookOutlined aria-hidden />,
            label: 'Đặt phòng',
            children: bookingItems,
          },
        ]
      : []),
    ...(roomItems.length > 1
      ? [
          {
            key: 'room-operations',
            icon: <ApartmentOutlined aria-hidden />,
            label: 'Vận hành phòng',
            children: roomItems,
          },
        ]
      : roomItems.map((item) => ({ ...item, icon: <HomeOutlined aria-hidden /> }))),
    ...(canManage
      ? [
          {
            key: 'catalog-pricing',
            icon: <HomeOutlined aria-hidden />,
            label: 'Danh mục & giá',
            children: [
              { key: '/management/rooms', label: 'Danh sách phòng' },
              { key: '/management/room-types', label: 'Hạng phòng' },
              { key: ROUTE_PATHS.addOnServices, label: 'Dịch vụ bổ sung' },
              { key: ROUTE_PATHS.priceRules, label: 'Quy tắc giá' },
              { key: ROUTE_PATHS.floorPlans, label: 'Cấu hình sơ đồ tầng' },
            ],
          },
        ]
      : []),
    ...(canManage
      ? [
          {
            key: 'quality-management',
            icon: <AuditOutlined aria-hidden />,
            label: 'Chất lượng',
            children: [
              ...(qualityEntry ? [qualityEntry] : []),
              { key: ROUTE_PATHS.reviews, label: 'Đánh giá khách' },
            ],
          },
        ]
      : qualityEntry
        ? [
            {
              ...qualityEntry,
              icon: <AuditOutlined aria-hidden />,
              label: qualityEntry.key === ROUTE_PATHS.quality ? 'Chất lượng' : qualityEntry.label,
            },
          ]
        : []),
    ...(canManage
      ? [
          {
            key: 'payment-monitoring',
            icon: <BankOutlined aria-hidden />,
            label: 'Thanh toán',
            children: [
              { key: ROUTE_PATHS.payments, label: 'Giao dịch' },
              { key: ROUTE_PATHS.refunds, label: 'Yêu cầu hoàn tiền' },
              { key: ROUTE_PATHS.webhookEvents, label: 'Nhật ký webhook' },
            ],
          },
        ]
      : []),
  ];

  const selectedKey = menuItems
    .flatMap((item) => item.children ?? [item])
    .filter(
      (item) => location.pathname === item.key || location.pathname.startsWith(`${item.key}/`),
    )
    .sort((first, second) => second.key.length - first.key.length)[0]?.key;
  const activeGroup = menuItems.find((item) =>
    item.children?.some((child) => child.key === selectedKey),
  )?.key;

  const userMenu: MenuProps['items'] = [
    {
      key: 'profile',
      icon: <UserOutlined aria-hidden />,
      label: <Link to={ROUTE_PATHS.profile}>Thông tin cá nhân</Link>,
    },
    {
      key: 'logout',
      icon: <LogoutOutlined aria-hidden />,
      label: 'Đăng xuất',
      onClick: () => {
        logout();
        navigate('/login');
      },
    },
  ];

  return (
    <Layout className="dashboard-shell">
      <Sider
        width={canManage ? 260 : 248}
        breakpoint="lg"
        collapsedWidth={72}
        collapsible
        collapsed={collapsed}
        trigger={null}
        onBreakpoint={setCollapsed}
        theme="dark"
        className="dashboard-shell__sider"
      >
        <div className="dashboard-shell__brand">
          <BankOutlined />
          {!collapsed && <span>HANBAY</span>}
        </div>
        {canCreateBooking && (
          <div className="dashboard-shell__quick-action">
            <Link
              to="/rooms/search"
              className="dashboard-shell__create-booking"
              aria-label="Tạo đặt phòng"
              title={collapsed ? 'Tạo đặt phòng' : undefined}
            >
              <PlusOutlined aria-hidden />
              {!collapsed && <span>Tạo đặt phòng</span>}
            </Link>
          </div>
        )}
        <nav className="dashboard-shell__navigation" aria-label="Điều hướng quản lý">
          <DashboardNavigation
            key={`${location.key}:${location.pathname}:${collapsed}:${activeGroup ?? ''}:${session?.user?.id ?? ''}:${roles.join(',')}`}
            items={menuItems}
            selectedKey={selectedKey}
            activeGroup={activeGroup}
            collapsed={collapsed}
            storageKey={`hanbay:dashboard-open-groups:${session?.user?.id ?? 'staff'}:${[...roles].sort().join(',')}`}
            onNavigate={navigate}
          />
        </nav>
      </Sider>

      <Layout>
        <Header className="dashboard-shell__header">
          <Button
            type="text"
            aria-label={collapsed ? 'Mở menu' : 'Thu gọn menu'}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={() => setCollapsed((value) => !value)}
          />
          <Space size="middle">
            {!isAdmin && (
              <Button type="text" aria-label="Thông báo" icon={<NotificationOutlined />} />
            )}
            <Dropdown menu={{ items: userMenu }} trigger={['click']}>
              <Button type="text" className="dashboard-shell__account">
                <Avatar size="small" icon={<UserOutlined />} />
                <span className="dashboard-shell__user">
                  <Text strong>{session?.user?.fullName ?? 'Tài khoản'}</Text>
                  <Text type="secondary">
                    {roles.includes(USER_ROLES.admin) ? 'System Admin' : roles[0]}
                  </Text>
                </span>
              </Button>
            </Dropdown>
          </Space>
        </Header>

        <Content className="dashboard-shell__content">
          <div className="dashboard-shell__page">
            <Outlet />
          </div>
        </Content>
      </Layout>
    </Layout>
  );
}
