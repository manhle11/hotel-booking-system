import { ReloadOutlined } from '@ant-design/icons';
import type { TableProps } from 'antd';
import {
  App,
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Pagination,
  Select,
  Table,
  Typography,
  type FormInstance,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';

import type { ApiClientError } from '../../../types/api';
import { AddOnFormModal } from '../components/addon-form-modal';
import { useAddOnMutations, useManagedAddOns } from '../hooks/use-addon-management';
import type { AddOnFormValues, AddOnManagementItem } from '../types/addon-management';
import { getAddOnErrorMessage, getAddOnFieldErrors } from '../utils/addon-error-mapper';
import {
  CatalogWorkspace,
  CatalogHeader,
  CatalogStatus,
  CatalogRowActions,
  CatalogTableHint,
  CatalogSort,
} from '../../../components/catalog/catalog-workspace';
import { addOnUnitLabel } from '../../booking/types/addon-unit';

const PAGE_SIZE = 10;
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function AddOnManagementPage() {
  const { message, modal } = App.useApp();
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<boolean | undefined>();
  const [sort, setSort] = useState('name,asc');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AddOnManagementItem | null>(null);
  const params = useMemo(
    () => ({ page, size: PAGE_SIZE, search, active, sort }),
    [active, page, search, sort],
  );
  const addOnsQuery = useManagedAddOns(params);
  const { createMutation, updateMutation, statusMutation } = useAddOnMutations();

  useEffect(() => {
    const totalPages = addOnsQuery.data?.totalPages;
    let nextPage: number | undefined;

    if (totalPages !== undefined && totalPages > 0 && page >= totalPages) {
      nextPage = totalPages - 1;
    } else if (totalPages === 0 && page !== 0) {
      nextPage = 0;
    }

    if (nextPage === undefined) return;

    const timeoutId = window.setTimeout(() => setPage(nextPage), 0);
    return () => window.clearTimeout(timeoutId);
  }, [addOnsQuery.data?.totalPages, page]);

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
  };

  const submitForm = (values: AddOnFormValues, form: FormInstance<AddOnFormValues>) => {
    const description = values.description?.trim() || null;
    const onError = (error: unknown) => {
      const fieldErrors = getAddOnFieldErrors(error);
      if (fieldErrors.length) form.setFields(fieldErrors as never);
      void message.error(getAddOnErrorMessage(error));
    };
    if (editing) {
      updateMutation.mutate(
        {
          id: editing.id,
          payload: {
            name: values.name.trim(),
            description,
            price: values.price,
            quantityUnit: values.quantityUnit,
          },
        },
        {
          onSuccess: () => {
            void message.success('Cập nhật dịch vụ bổ sung thành công.');
            closeForm();
          },
          onError,
        },
      );
      return;
    }
    createMutation.mutate(
      {
        code: values.code.trim(),
        name: values.name.trim(),
        description,
        price: values.price,
        quantityUnit: values.quantityUnit,
      },
      {
        onSuccess: () => {
          void message.success('Tạo dịch vụ bổ sung thành công.');
          setPage(0);
          closeForm();
        },
        onError,
      },
    );
  };

  const confirmStatus = (item: AddOnManagementItem) => {
    const nextActive = !item.active;
    modal.confirm({
      title: nextActive ? 'Kích hoạt dịch vụ?' : 'Ngừng cung cấp dịch vụ?',
      content: nextActive
        ? `${item.name} sẽ xuất hiện trở lại trong quy trình đặt phòng.`
        : `${item.name} sẽ không thể được chọn cho lượt đặt phòng mới. Các lượt đặt phòng cũ không bị thay đổi.`,
      okText: nextActive ? 'Kích hoạt' : 'Ngừng cung cấp',
      okButtonProps: { danger: !nextActive },
      cancelText: 'Hủy',
      onOk: () =>
        statusMutation.mutateAsync({ id: item.id, active: nextActive }).then(
          () => void message.success('Cập nhật trạng thái dịch vụ thành công.'),
          (error: unknown) => void message.error(getAddOnErrorMessage(error)),
        ),
    });
  };

  const columns: TableProps<AddOnManagementItem>['columns'] = [
    {
      title: 'Dịch vụ',
      dataIndex: 'name',
      sorter: true,
      sortOrder: sort === 'name,asc' ? 'ascend' : sort === 'name,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      width: 270,
      render: (_, item) => (
        <div className="catalog-cell">
          <button
            className="catalog-name"
            onClick={() => {
              setEditing(item);
              setFormOpen(true);
            }}
          >
            {item.name}
          </button>
          <Typography.Text type="secondary">{item.code}</Typography.Text>
        </div>
      ),
    },
    {
      title: 'Mô tả',
      dataIndex: 'description',
      render: (value) => (
        <Typography.Paragraph style={{ margin: 0 }} ellipsis={{ rows: 2, tooltip: value }}>
          {value || '—'}
        </Typography.Paragraph>
      ),
    },
    {
      title: 'Giá / đơn vị',
      dataIndex: 'price',
      sorter: true,
      sortOrder: sort === 'price,asc' ? 'ascend' : sort === 'price,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      align: 'right',
      width: 190,
      render: (value, item) => (
        <span className="catalog-money">
          {money.format(value)} / {addOnUnitLabel(item.quantityUnit)}
        </span>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'active',
      sorter: true,
      sortOrder: sort === 'active,asc' ? 'ascend' : sort === 'active,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      width: 165,
      render: (value) => (
        <CatalogStatus tone={value ? 'active' : 'paused'}>
          {value ? 'Đang hoạt động' : 'Ngừng hoạt động'}
        </CatalogStatus>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      fixed: 'right',
      width: 150,
      render: (_, item) => (
        <CatalogRowActions
          name={item.name}
          busy={statusMutation.isPending}
          onEdit={() => {
            setEditing(item);
            setFormOpen(true);
          }}
          items={[
            {
              key: 'status',
              danger: item.active,
              label: item.active ? 'Ngừng cung cấp' : 'Kích hoạt dịch vụ',
              onClick: () => confirmStatus(item),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <CatalogWorkspace>
      <CatalogHeader
        title="Dịch vụ bổ sung"
        description="Quản lý dịch vụ khách có thể chọn thêm khi đặt phòng."
        createLabel="Thêm dịch vụ"
        onCreate={() => {
          setEditing(null);
          setFormOpen(true);
        }}
      />

      <Card>
        <div className="catalog-toolbar">
          <Input.Search
            aria-label="Tìm dịch vụ bổ sung"
            allowClear
            placeholder="Tìm theo mã hoặc tên dịch vụ"
            maxLength={150}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onSearch={(value) => {
              setSearch(value.trim());
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc trạng thái dịch vụ"
            value={active === undefined ? 'all' : String(active)}
            options={[
              { value: 'all', label: 'Tất cả trạng thái' },
              { value: 'true', label: 'Đang hoạt động' },
              { value: 'false', label: 'Ngừng hoạt động' },
            ]}
            onChange={(value) => {
              setActive(value === 'all' ? undefined : value === 'true');
              setPage(0);
            }}
          />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={addOnsQuery.isFetching}
            onClick={() => void addOnsQuery.refetch()}
          >
            Làm mới
          </Button>
        </div>

        {!addOnsQuery.isError && (
          <div className="catalog-summary">
            <strong>{addOnsQuery.data?.totalElements ?? 0}</strong> dịch vụ phù hợp
            <CatalogSort
              value={sort}
              onChange={(value) => {
                setSort(value);
                setPage(0);
              }}
              fields={[
                ['name', 'Tên'],
                ['code', 'Mã'],
                ['price', 'Giá'],
                ['active', 'Trạng thái'],
              ]}
            />
          </div>
        )}
        {addOnsQuery.isError ? (
          <Alert
            type="error"
            showIcon
            title="Không tải được danh mục dịch vụ"
            description={getAddOnErrorMessage(addOnsQuery.error as ApiClientError)}
            action={
              <Button size="small" onClick={() => void addOnsQuery.refetch()}>
                Thử lại
              </Button>
            }
          />
        ) : (
          <>
            <CatalogTableHint />
            <Table<AddOnManagementItem>
              rowKey="id"
              loading={addOnsQuery.isLoading}
              dataSource={addOnsQuery.data?.content ?? []}
              columns={columns}
              pagination={false}
              tableLayout="fixed"
              scroll={{ x: 1010 }}
              locale={{
                emptyText: (
                  <Empty
                    description={
                      search ? 'Không tìm thấy dịch vụ phù hợp' : 'Chưa có dịch vụ bổ sung'
                    }
                  />
                ),
              }}
              onChange={(_, __, sorter) => {
                const selected = Array.isArray(sorter) ? sorter[0] : sorter;
                if (!selected?.field || !selected.order) return;
                setSort(
                  `${String(selected.field)},${selected.order === 'ascend' ? 'asc' : 'desc'}`,
                );
                setPage(0);
              }}
            />
            {(addOnsQuery.data?.totalElements ?? 0) > 0 && (
              <Pagination
                align="end"
                current={(addOnsQuery.data?.page ?? 0) + 1}
                pageSize={PAGE_SIZE}
                total={addOnsQuery.data?.totalElements ?? 0}
                showSizeChanger={false}
                showTotal={(total) => `${total} dịch vụ`}
                onChange={(nextPage) => setPage(nextPage - 1)}
              />
            )}
          </>
        )}
      </Card>

      <AddOnFormModal
        open={formOpen}
        editing={editing}
        loading={createMutation.isPending || updateMutation.isPending}
        onCancel={closeForm}
        onSubmit={submitForm}
      />
    </CatalogWorkspace>
  );
}
