import { Drawer, Typography, type DrawerProps } from 'antd';
import type { ReactNode } from 'react';
import './front-desk-workspace.css';

export function FrontDeskWorkspaceHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="front-desk-workspace__header">
      <div>
        <span className="front-desk-workspace__eyebrow">VẬN HÀNH LỄ TÂN</span>
        <Typography.Title level={2}>{title}</Typography.Title>
        <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>
      </div>
      {action}
    </header>
  );
}

export function BookingReference({ code }: { code: string }) {
  const label = code.length > 24 ? `${code.slice(0, 10)}…${code.slice(-6)}` : code;
  return (
    <Typography.Text
      className="front-desk-reference"
      title={code}
      copyable={{ text: code, tooltips: ['Sao chép mã đầy đủ', 'Đã sao chép'] }}
    >
      {label}
    </Typography.Text>
  );
}

export function FrontDeskDetailDrawer({ children, className, ...props }: DrawerProps) {
  return (
    <Drawer
      size={760}
      placement="right"
      styles={{ footer: { padding: '12px 20px' } }}
      {...props}
      className={`front-desk-detail ${className ?? ''}`}
    >
      {children}
    </Drawer>
  );
}
