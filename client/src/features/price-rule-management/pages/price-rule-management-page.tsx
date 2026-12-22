import { ReloadOutlined } from '@ant-design/icons';
import type { TableProps } from 'antd';
import {
  Alert,
  App,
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
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';

import { useManagedRoomTypeOptions } from '../../inventory/use-room-type-options';
import {
  CatalogWorkspace,
  CatalogHeader,
  CatalogStatus,
  CatalogRowActions,
  CatalogTableHint,
  CatalogSort,
} from '../../../components/catalog/catalog-workspace';
import type { ApiClientError } from '../../../types/api';
import { HolidayCalendarManager } from '../components/holiday-calendar-manager';
import { PriceRuleFormModal } from '../components/price-rule-form-modal';
import { useManagedPriceRules, usePriceRuleMutations } from '../hooks/use-price-rule-management';
import type {
  PriceRuleFormValues,
  PriceRuleManagementItem,
  RuleType,
} from '../types/price-rule-management';
import {
  getPriceRuleErrorMessage,
  getPriceRuleFieldErrors,
} from '../utils/price-rule-error-mapper';

const PAGE_SIZE = 10;
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

const ruleTypeLabels: Record<RuleType, string> = {
  WEEKEND: 'Cuối tuần',
  HOLIDAY: 'Ngày lễ',
  SEASONAL: 'Mùa cao/thấp điểm',
  PROMOTION: 'Khuyến mãi công khai',
};

const ruleTypeOptions = [
  { value: 'all', label: 'Tất cả loại quy tắc' },
  { value: 'WEEKEND', label: 'Cuối tuần' },
  { value: 'HOLIDAY', label: 'Ngày lễ' },
  { value: 'SEASONAL', label: 'Mùa cao/thấp điểm' },
  { value: 'PROMOTION', label: 'Khuyến mãi công khai' },
];

function formatAdjustment(item: PriceRuleManagementItem) {
  const value =
    item.adjustmentType === 'PERCENTAGE'
      ? `${item.adjustmentValue}%`
      : money.format(item.adjustmentValue);
  return `${item.adjustmentDirection === 'DISCOUNT' ? '-' : '+'}${value}`;
}

export function PriceRuleManagementPage() {
  const { message, modal } = App.useApp();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [roomTypeId, setRoomTypeId] = useState<string | undefined>();
  const [ruleType, setRuleType] = useState<RuleType | undefined>();
  const [active, setActive] = useState<boolean | undefined>();
  const [sort, setSort] = useState('startDate,desc');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PriceRuleManagementItem | null>(null);

  const params = useMemo(
    () => ({ page, size: PAGE_SIZE, search, roomTypeId, ruleType, active, sort }),
    [active, page, roomTypeId, ruleType, search, sort],
  );
  const priceRulesQuery = useManagedPriceRules(params);
  const roomTypesQuery = useManagedRoomTypeOptions();
  const { createMutation, updateMutation, statusMutation } = usePriceRuleMutations();

  useEffect(() => {
    const totalPages = priceRulesQuery.data?.totalPages;
    let nextPage: number | undefined;

    if (totalPages !== undefined && totalPages > 0 && page >= totalPages) {
      nextPage = totalPages - 1;
    } else if (totalPages === 0 && page !== 0) {
      nextPage = 0;
    }

    if (nextPage === undefined) return;

    const timeoutId = window.setTimeout(() => setPage(nextPage), 0);
    return () => window.clearTimeout(timeoutId);
  }, [page, priceRulesQuery.data?.totalPages]);

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
  };

  const submitForm = (values: PriceRuleFormValues, form: FormInstance<PriceRuleFormValues>) => {
    const payload = {
      roomTypeId: values.roomTypeId,
      name: values.name.trim(),
      ruleType: values.ruleType,
      adjustmentType: values.adjustmentType,
      adjustmentValue: values.adjustmentValue,
      adjustmentDirection: values.adjustmentDirection,
      startDate: values.startDate.format('YYYY-MM-DD'),
      endDate: values.endDate.format('YYYY-MM-DD'),
      priority: values.priority,
    };
    const onError = (error: unknown) => {
      const fieldErrors = getPriceRuleFieldErrors(error);
      if (fieldErrors.length) form.setFields(fieldErrors as never);
      void message.error(getPriceRuleErrorMessage(error));
    };

    if (editing) {
      updateMutation.mutate(
        { id: editing.id, payload },
        {
          onSuccess: () => {
            void message.success('Cập nhật quy tắc giá thành công.');
            closeForm();
          },
          onError,
        },
      );
      return;
    }

    createMutation.mutate(payload, {
      onSuccess: () => {
        void message.success('Tạo quy tắc giá thành công.');
        setPage(0);
        closeForm();
      },
      onError,
    });
  };

  const confirmStatus = (item: PriceRuleManagementItem) => {
    const nextActive = !item.active;
    modal.confirm({
      title: nextActive ? 'Kích hoạt quy tắc giá?' : 'Ngừng kích hoạt quy tắc giá?',
      content: nextActive
        ? `${item.name} sẽ được xét trong các lần tính giá mới theo thời gian và điều kiện áp dụng.`
        : `${item.name} sẽ không được áp dụng cho các lần tính giá mới. Booking đã tạo không bị thay đổi.`,
      okText: nextActive ? 'Kích hoạt' : 'Ngừng kích hoạt',
      okButtonProps: { danger: !nextActive },
      cancelText: 'Hủy',
      onOk: () =>
        statusMutation.mutateAsync({ id: item.id, active: nextActive }).then(
          () => void message.success('Cập nhật trạng thái quy tắc giá thành công.'),
          (error: unknown) => void message.error(getPriceRuleErrorMessage(error)),
        ),
    });
  };

  const columns: TableProps<PriceRuleManagementItem>['columns'] = [
    {
      title: 'Quy tắc',
      dataIndex: 'name',
      sorter: true,
      sortOrder: sort === 'name,asc' ? 'ascend' : sort === 'name,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      width: 250,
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
          <Typography.Text type="secondary">
            {ruleTypeLabels[item.ruleType]} · Ưu tiên {item.priority}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: 'Hạng phòng áp dụng',
      dataIndex: ['roomType', 'name'],
      width: 190,
      render: (_, item) => (
        <div className="catalog-cell">
          <span>{item.roomType.name}</span>
          <Typography.Text type="secondary">{item.roomType.code}</Typography.Text>
        </div>
      ),
    },
    {
      title: 'Mức điều chỉnh',
      dataIndex: 'adjustmentValue',
      sorter: true,
      sortOrder:
        sort === 'adjustmentValue,asc'
          ? 'ascend'
          : sort === 'adjustmentValue,desc'
            ? 'descend'
            : null,
      sortDirections: ['ascend', 'descend'],
      width: 170,
      render: (_, item) => (
        <div className="catalog-cell">
          <strong
            className={
              item.adjustmentDirection === 'DISCOUNT'
                ? 'catalog-adjustment--discount'
                : 'catalog-adjustment--increase'
            }
          >
            {formatAdjustment(item)}
          </strong>
          <Typography.Text type="secondary">
            {item.adjustmentDirection === 'DISCOUNT' ? 'Giảm giá' : 'Tăng giá'} ·{' '}
            {item.adjustmentType === 'PERCENTAGE' ? 'Phần trăm' : 'Số tiền cố định'}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: 'Thời gian áp dụng',
      dataIndex: 'startDate',
      sorter: true,
      sortOrder: sort === 'startDate,asc' ? 'ascend' : sort === 'startDate,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      width: 220,
      render: (_, item) => (
        <div className="catalog-cell">
          <span>
            {dayjs(item.startDate).format('DD/MM/YYYY')} →{' '}
            {dayjs(item.endDate).format('DD/MM/YYYY')}
          </span>
          <Typography.Text type="secondary">
            {item.ruleType === 'WEEKEND'
              ? 'Theo ngày cuối tuần'
              : item.ruleType === 'HOLIDAY'
                ? 'Theo lịch ngày lễ'
                : 'Trong khoảng ngày đã chọn'}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: 'Bật / tắt',
      dataIndex: 'active',
      sorter: true,
      sortOrder: sort === 'active,asc' ? 'ascend' : sort === 'active,desc' ? 'descend' : null,
      sortDirections: ['ascend', 'descend'],
      width: 130,
      render: (value) => (
        <CatalogStatus tone={value ? 'active' : 'paused'}>
          {value ? 'Đã bật' : 'Tạm tắt'}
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
              label: item.active ? 'Tạm tắt quy tắc' : 'Bật quy tắc',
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
        title="Quy tắc giá"
        description="Cấu hình mức tăng hoặc giảm giá theo hạng phòng và thời gian áp dụng."
        createLabel="Thêm quy tắc"
        onCreate={() => {
          setEditing(null);
          setFormOpen(true);
        }}
        extra={<Button onClick={() => setCalendarOpen(true)}>Lịch ngày lễ</Button>}
      />
      {calendarOpen && <HolidayCalendarManager onClose={() => setCalendarOpen(false)} />}
      <Card>
        <div className="catalog-toolbar">
          <Input.Search
            aria-label="Tìm quy tắc giá"
            allowClear
            placeholder="Tìm theo tên quy tắc"
            maxLength={150}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onSearch={(value) => {
              setSearch(value.trim());
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc hạng phòng"
            allowClear
            placeholder="Tất cả hạng phòng"
            loading={roomTypesQuery.isLoading}
            value={roomTypeId}
            options={(roomTypesQuery.data ?? []).map((roomType) => ({
              value: roomType.id,
              label: roomType.name,
            }))}
            onChange={(value) => {
              setRoomTypeId(value);
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc loại quy tắc"
            value={ruleType ?? 'all'}
            options={ruleTypeOptions}
            onChange={(value) => {
              setRuleType(value === 'all' ? undefined : (value as RuleType));
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc trạng thái quy tắc giá"
            value={active === undefined ? 'all' : String(active)}
            options={[
              { value: 'all', label: 'Tất cả trạng thái' },
              { value: 'true', label: 'Đã bật' },
              { value: 'false', label: 'Tạm tắt' },
            ]}
            onChange={(value) => {
              setActive(value === 'all' ? undefined : value === 'true');
              setPage(0);
            }}
          />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={priceRulesQuery.isFetching}
            onClick={() => void priceRulesQuery.refetch()}
          >
            Làm mới
          </Button>
        </div>

        {!priceRulesQuery.isError && (
          <div className="catalog-summary">
            <strong>{priceRulesQuery.data?.totalElements ?? 0}</strong> quy tắc phù hợp · Trạng thái
            bật/tắt được xét cùng khoảng thời gian áp dụng.
            <CatalogSort
              value={sort}
              onChange={(value) => {
                setSort(value);
                setPage(0);
              }}
              fields={[
                ['name', 'Tên'],
                ['ruleType', 'Loại'],
                ['adjustmentValue', 'Mức điều chỉnh'],
                ['startDate', 'Ngày bắt đầu'],
                ['endDate', 'Ngày kết thúc'],
                ['priority', 'Ưu tiên'],
                ['active', 'Bật/tắt'],
              ]}
            />
          </div>
        )}
        {priceRulesQuery.isError ? (
          <Alert
            type="error"
            showIcon
            message="Không tải được danh mục quy tắc giá"
            description={getPriceRuleErrorMessage(priceRulesQuery.error as ApiClientError)}
            action={
              <Button size="small" onClick={() => void priceRulesQuery.refetch()}>
                Thử lại
              </Button>
            }
          />
        ) : (
          <>
            <CatalogTableHint />
            <Table<PriceRuleManagementItem>
              rowKey="id"
              loading={priceRulesQuery.isLoading}
              dataSource={priceRulesQuery.data?.content ?? []}
              columns={columns}
              pagination={false}
              tableLayout="fixed"
              scroll={{ x: 1110 }}
              locale={{
                emptyText: (
                  <Empty
                    description={search ? 'Không tìm thấy quy tắc phù hợp' : 'Chưa có quy tắc giá'}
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
            {(priceRulesQuery.data?.totalElements ?? 0) > 0 && (
              <Pagination
                align="end"
                current={(priceRulesQuery.data?.page ?? 0) + 1}
                pageSize={PAGE_SIZE}
                total={priceRulesQuery.data?.totalElements ?? 0}
                showSizeChanger={false}
                showTotal={(total) => `${total} quy tắc`}
                onChange={(nextPage) => setPage(nextPage - 1)}
              />
            )}
          </>
        )}
      </Card>

      <PriceRuleFormModal
        open={formOpen}
        editing={editing}
        loading={createMutation.isPending || updateMutation.isPending}
        roomTypes={roomTypesQuery.data ?? []}
        roomTypesLoading={roomTypesQuery.isLoading}
        onManageHolidays={() => setCalendarOpen(true)}
        onCancel={closeForm}
        onSubmit={submitForm}
      />
    </CatalogWorkspace>
  );
}
