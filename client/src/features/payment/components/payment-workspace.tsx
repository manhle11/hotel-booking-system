import { ReloadOutlined } from '@ant-design/icons';
import { Button, DatePicker, Drawer, Select, Typography } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { CatalogWorkspace } from '../../../components/catalog/catalog-workspace';
import './payment-workspace.css';

export function PaymentWorkspace({
  title,
  description,
  loading,
  onRefresh,
  children,
}: {
  title: string;
  description: string;
  loading?: boolean;
  onRefresh: () => void;
  children: ReactNode;
}) {
  return (
    <CatalogWorkspace>
      <div className="payment-workspace">
        <header className="catalog-header">
          <div>
            <span className="catalog-eyebrow">THANH TOÁN</span>
            <Typography.Title level={2}>{title}</Typography.Title>
            <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>
          </div>
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={loading}
            onClick={onRefresh}
          >
            Làm mới
          </Button>
        </header>
        {children}
      </div>
    </CatalogWorkspace>
  );
}
export function PaymentCode({
  value,
  onOpen,
  label,
}: {
  value?: string | null;
  onOpen?: () => void;
  label?: string;
}) {
  if (!value) return <span className="catalog-secondary">Chưa liên kết</span>;
  const compact = value.length > 27 ? `${value.slice(0, 15)}…${value.slice(-7)}` : value;
  return (
    <span className="payment-code">
      {onOpen ? (
        <button className="catalog-name" title={value} aria-label={label ?? value} onClick={onOpen}>
          {compact}
        </button>
      ) : (
        <span title={value}>{compact}</span>
      )}
      <Typography.Text
        copyable={{ text: value, tooltips: ['Sao chép mã đầy đủ', 'Đã sao chép'] }}
      />
    </span>
  );
}
export function PaymentMetrics({
  items,
  scope,
}: {
  items: { label: string; value: ReactNode; tone?: string }[];
  scope: string;
}) {
  return (
    <div className="payment-metrics">
      <span className="payment-metrics__scope">{scope}</span>
      <div>
        {items.map((item) => (
          <div
            key={item.label}
            className={`payment-metric payment-metric--${item.tone ?? 'default'}`}
          >
            <span>{item.label}</span>
            <strong>{item.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
export function PaymentDateFilter({
  fromDate,
  toDate,
  onChange,
}: {
  fromDate?: string;
  toDate?: string;
  onChange: (from?: string, to?: string) => void;
}) {
  return (
    <DatePicker.RangePicker
      aria-label="Khoảng ngày"
      placeholder={['Từ ngày', 'Đến ngày']}
      format="DD/MM/YYYY"
      value={fromDate && toDate ? [dayjs(fromDate), dayjs(toDate)] : null}
      onChange={(dates) =>
        onChange(dates?.[0]?.format('YYYY-MM-DD'), dates?.[1]?.format('YYYY-MM-DD'))
      }
    />
  );
}
export function PaymentSort({
  value,
  onChange,
  fields,
}: {
  value?: string;
  onChange: (value?: string) => void;
  fields: [string, string][];
}) {
  return (
    <Select
      aria-label="Sắp xếp danh sách"
      showSearch
      optionFilterProp="label"
      value={value ?? ''}
      style={{ minWidth: 190, marginLeft: 'auto' }}
      options={[
        { value: '', label: 'Sắp xếp mặc định' },
        ...fields.flatMap(([key, label]) => [
          { value: `${key},asc`, label: `${label}: tăng dần` },
          { value: `${key},desc`, label: `${label}: giảm dần` },
        ]),
      ]}
      onChange={(value) => onChange(value || undefined)}
    />
  );
}
export function PaymentDrawer({
  title,
  open,
  onClose,
  children,
  footer,
  busy = false,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
}) {
  return (
    <Drawer
      className="catalog-editor payment-detail"
      title={title}
      open={open}
      size={700}
      onClose={() => {
        if (!busy) onClose();
      }}
      keyboard={!busy}
      closable={!busy}
      mask={{ closable: !busy }}
      destroyOnHidden
      footer={
        <div className="catalog-editor__footer">
          <Button disabled={busy} onClick={onClose}>
            Đóng
          </Button>
          {footer}
        </div>
      }
    >
      {children}
    </Drawer>
  );
}
