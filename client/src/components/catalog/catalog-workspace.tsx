import { MoreOutlined, PlusOutlined } from '@ant-design/icons';
import {
  Button,
  ConfigProvider,
  Drawer,
  Dropdown,
  Typography,
  Select,
  type ButtonProps,
  type MenuProps,
  type ThemeConfig,
} from 'antd';
import type { ReactNode } from 'react';
import './catalog-workspace.css';

const catalogTheme: ThemeConfig = {
  token: { fontSize: 14, controlHeight: 36, borderRadius: 7, colorPrimary: '#244765' },
  components: {
    Table: {
      rowSelectedBg: '#eff6ff',
      rowSelectedHoverBg: '#e1efff',
      rowHoverBg: '#f7faff',
      headerBg: '#f5f7fa',
    },
    Button: { borderRadius: 7 },
  },
};
export function CatalogWorkspace({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider theme={catalogTheme}>
      <main className="catalog-workspace">{children}</main>
    </ConfigProvider>
  );
}
export function CatalogHeader({
  title,
  description,
  createLabel,
  onCreate,
  extra,
}: {
  title: string;
  description: string;
  createLabel: string;
  onCreate: () => void;
  extra?: ReactNode;
}) {
  return (
    <header className="catalog-header">
      <div>
        <span className="catalog-eyebrow">DANH MỤC & GIÁ</span>
        <Typography.Title level={2}>{title}</Typography.Title>
        <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>
      </div>
      <div className="catalog-header__actions">
        {extra}
        <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} onClick={onCreate}>
          {createLabel}
        </Button>
      </div>
    </header>
  );
}
export function CatalogStatus({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span className={`catalog-status catalog-status--${tone}`}>
      <span aria-hidden="true" />
      {children}
    </span>
  );
}
export function CatalogRowActions({
  name,
  onEdit,
  editLabel = 'Chỉnh sửa',
  items,
  busy = false,
}: {
  name: string;
  onEdit: () => void;
  editLabel?: string;
  items: MenuProps['items'];
  busy?: boolean;
}) {
  return (
    <div className="catalog-row-actions">
      <Button size="small" disabled={busy} onClick={onEdit}>
        {editLabel}
      </Button>
      <Dropdown trigger={['click']} menu={{ items }}>
        <Button
          size="small"
          disabled={busy}
          aria-label={`Thao tác khác cho ${name}`}
          icon={<MoreOutlined aria-hidden="true" />}
        />
      </Dropdown>
    </div>
  );
}
export function CatalogEditorDrawer({
  open,
  title,
  children,
  onCancel,
  onOk,
  confirmLoading = false,
  okText = 'Lưu thay đổi',
  cancelText = 'Hủy',
  okButtonProps,
  forceRender,
  destroyOnHidden,
  width = 720,
}: {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  onCancel: () => void;
  onOk: () => void;
  confirmLoading?: boolean;
  okText?: string;
  cancelText?: string;
  okButtonProps?: ButtonProps;
  forceRender?: boolean;
  destroyOnHidden?: boolean;
  width?: number;
}) {
  return (
    <Drawer
      className="catalog-editor"
      open={open}
      title={title}
      size={width}
      forceRender={forceRender}
      destroyOnHidden={destroyOnHidden}
      onClose={() => {
        if (!confirmLoading) onCancel();
      }}
      closable={!confirmLoading}
      keyboard={!confirmLoading}
      mask={{ closable: !confirmLoading }}
      footer={
        <div className="catalog-editor__footer">
          <Button disabled={confirmLoading} onClick={onCancel}>
            {cancelText}
          </Button>
          <Button
            type="primary"
            {...okButtonProps}
            loading={confirmLoading}
            disabled={confirmLoading || okButtonProps?.disabled}
            onClick={onOk}
          >
            {okText}
          </Button>
        </div>
      }
    >
      {children}
    </Drawer>
  );
}

export function CatalogSort({
  value,
  onChange,
  fields,
}: {
  value: string;
  onChange: (value: string) => void;
  fields: [string, string][];
}) {
  return (
    <Select
      aria-label="Sắp xếp danh sách"
      showSearch
      optionFilterProp="label"
      value={value}
      style={{ minWidth: 190, marginLeft: 'auto' }}
      onChange={onChange}
      options={fields.flatMap(([key, label]) => [
        { value: `${key},asc`, label: `${label}: tăng dần` },
        { value: `${key},desc`, label: `${label}: giảm dần` },
      ])}
    />
  );
}

export function CatalogTableHint() {
  return <p className="catalog-scroll-hint">Vuốt ngang để xem đầy đủ các cột.</p>;
}
