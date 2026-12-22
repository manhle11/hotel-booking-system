import { useTableSorting } from '../../hooks/use-table-sorting';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Table,
  Typography,
} from 'antd';
import { apiClient } from '../../lib/axios';
import type { ApiResponse, PageResponse } from '../../types/api';
import { useManagedRoomTypeOptions } from './use-room-type-options';
import { InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  CatalogWorkspace,
  CatalogHeader,
  CatalogStatus,
  CatalogRowActions,
  CatalogTableHint,
  CatalogEditorDrawer,
} from '../../components/catalog/catalog-workspace';
import { invalidateRoomMaps } from '../room-map/api';
interface ManagedRoom {
  id: string;
  roomTypeId: string;
  roomTypeName: string;
  roomNumber: string;
  floor: number;
  status: string;
  note: string;
}
const endpoint = '/management/rooms';
const statusLabels: Record<string, string> = {
  AVAILABLE: 'Sẵn sàng',
  OCCUPIED: 'Có khách',
  DIRTY: 'Cần dọn',
  CLEANING: 'Đang dọn',
  MAINTENANCE: 'Bảo trì',
};
export function RoomManagementPage() {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [roomTypeId, setRoomTypeId] = useState<string>();
  const [floor, setFloor] = useState<number>();
  const [status, setStatus] = useState<string>();
  const sorting = useTableSorting<ManagedRoom>(() => setPage(0));
  const [editing, setEditing] = useState<ManagedRoom | null | undefined>();
  const [form] = Form.useForm<ManagedRoom>();
  const query = useQuery({
    queryKey: ['managed-rooms', page, sorting.sort, search, roomTypeId, floor, status],
    queryFn: async () =>
      (
        await apiClient.get<ApiResponse<PageResponse<ManagedRoom>>>(endpoint, {
          params: {
            page,
            size: 20,
            ...(sorting.sort ? { sort: sorting.sort } : {}),
            ...(search ? { search } : {}),
            ...(roomTypeId ? { roomTypeId } : {}),
            ...(floor !== undefined ? { floor } : {}),
            ...(status ? { status } : {}),
          },
        })
      ).data.data,
  });
  const types = useManagedRoomTypeOptions();
  const refresh = () => invalidateRoomMaps(queryClient);
  const save = useMutation({
    mutationFn: (values: ManagedRoom) =>
      editing
        ? apiClient.put(`${endpoint}/${editing.id}`, values)
        : apiClient.post(endpoint, values),
    onSuccess: async () => {
      setEditing(undefined);
      await refresh();
      message.success('Đã lưu phòng');
    },
    onError: (error) => message.error(error.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiClient.delete(`${endpoint}/${id}`),
    onSuccess: async () => {
      await refresh();
      message.success('Đã xóa phòng');
    },
    onError: (error) => message.error(error.message),
  });
  const open = (record: ManagedRoom | null) => {
    form.resetFields();
    form.setFieldsValue(record ?? { floor: 1, note: '' });
    setEditing(record);
  };
  const readOnly = !!editing && editing.status !== 'AVAILABLE';
  return (
    <CatalogWorkspace>
      <CatalogHeader
        title="Danh sách phòng"
        description="Quản lý phòng vật lý, hạng phòng và tình trạng vận hành."
        createLabel="Thêm phòng"
        onCreate={() => open(null)}
      />
      <Card>
        <p className="catalog-hint">
          <InfoCircleOutlined aria-hidden="true" />
          Trạng thái phòng được cập nhật qua nhận phòng, dọn phòng và bảo trì.
        </p>
        <div className="catalog-toolbar">
          <Input.Search
            aria-label="Tìm số phòng"
            placeholder="Tìm theo số phòng"
            value={searchInput}
            allowClear
            maxLength={150}
            onChange={(e) => setSearchInput(e.target.value)}
            onSearch={(value) => {
              setSearch(value.trim());
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc hạng phòng"
            placeholder="Tất cả hạng phòng"
            allowClear
            showSearch
            optionFilterProp="label"
            value={roomTypeId}
            loading={types.isLoading}
            options={types.data?.map((t) => ({ value: t.id, label: t.name }))}
            onChange={(value) => {
              setRoomTypeId(value);
              setPage(0);
            }}
          />
          <InputNumber
            aria-label="Lọc tầng"
            placeholder="Tất cả tầng"
            min={-10}
            max={200}
            precision={0}
            value={floor}
            onChange={(value) => {
              setFloor(value ?? undefined);
              setPage(0);
            }}
          />
          <Select
            aria-label="Lọc trạng thái phòng"
            placeholder="Tất cả trạng thái"
            allowClear
            value={status}
            options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))}
            onChange={(value) => {
              setStatus(value);
              setPage(0);
            }}
          />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Làm mới
          </Button>
        </div>
        {query.isError && (
          <Alert
            type="error"
            title={query.error.message}
            action={<Button onClick={() => query.refetch()}>Thử lại</Button>}
          />
        )}
        <div className="catalog-summary">
          {query.isError ? (
            'Chưa tải được danh sách'
          ) : (
            <>
              <strong>{query.data?.totalElements ?? 0}</strong> phòng phù hợp
            </>
          )}
        </div>
        <CatalogTableHint />
        <Table<ManagedRoom>
          onChange={sorting.onChange}
          rowKey="id"
          dataSource={query.data?.content}
          loading={query.isLoading}
          tableLayout="fixed"
          scroll={{ x: 920 }}
          pagination={{
            current: page + 1,
            pageSize: 20,
            total: query.data?.totalElements,
            showSizeChanger: false,
            onChange: (value) => setPage(value - 1),
          }}
          columns={[
            {
              title: 'Số phòng',
              ...sorting.column('roomNumber'),
              dataIndex: 'roomNumber',
              width: 120,
              render: (_, r) => (
                <button className="catalog-name" onClick={() => open(r)}>
                  {r.roomNumber}
                </button>
              ),
            },
            {
              title: 'Hạng phòng',
              ...sorting.column('roomTypeName'),
              dataIndex: 'roomTypeName',
              width: 220,
            },
            { title: 'Tầng', ...sorting.column('floor'), dataIndex: 'floor', width: 90 },
            {
              title: 'Trạng thái',
              ...sorting.column('status'),
              dataIndex: 'status',
              width: 150,
              render: (value) => (
                <CatalogStatus
                  tone={
                    value === 'AVAILABLE'
                      ? 'ready'
                      : value === 'OCCUPIED'
                        ? 'occupied'
                        : value.toLowerCase()
                  }
                >
                  {statusLabels[value] ?? value}
                </CatalogStatus>
              ),
            },
            {
              title: 'Ghi chú',
              ...sorting.column('note'),
              dataIndex: 'note',
              render: (value) => (
                <Typography.Paragraph ellipsis={{ rows: 2, tooltip: value }} style={{ margin: 0 }}>
                  {value || '—'}
                </Typography.Paragraph>
              ),
            },
            {
              title: 'Thao tác',
              fixed: 'right',
              width: 150,
              render: (_, r) => (
                <CatalogRowActions
                  name={`phòng ${r.roomNumber}`}
                  onEdit={() => open(r)}
                  editLabel={r.status === 'AVAILABLE' ? 'Chỉnh sửa' : 'Xem chi tiết'}
                  busy={remove.isPending}
                  items={[
                    {
                      key: 'delete',
                      danger: true,
                      disabled: r.status !== 'AVAILABLE',
                      label: (
                        <span className="catalog-menu-label">
                          Xóa phòng
                          {r.status !== 'AVAILABLE' && (
                            <small>Chỉ xóa được phòng đang sẵn sàng.</small>
                          )}
                        </span>
                      ),
                      onClick: () =>
                        modal.confirm({
                          title: `Xóa phòng ${r.roomNumber}?`,
                          content:
                            'Phòng có lịch sử sử dụng, đang nằm trên sơ đồ hoặc hạng phòng còn đặt phòng chưa hoàn tất sẽ không được xóa.',
                          okText: 'Xóa phòng',
                          cancelText: 'Hủy',
                          okButtonProps: { danger: true },
                          onOk: () => remove.mutateAsync(r.id),
                        }),
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>
      <CatalogEditorDrawer
        title={editing ? `Phòng ${editing.roomNumber}` : 'Thêm phòng'}
        open={editing !== undefined}
        onCancel={() => setEditing(undefined)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        okButtonProps={{ disabled: readOnly }}
        okText="Lưu"
        cancelText="Đóng"
        forceRender
      >
        {readOnly && <Alert type="info" title="Chỉ chỉnh sửa được phòng đang sẵn sàng." />}
        {types.isError && <Alert type="error" title={types.error.message} />}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => save.mutate(values)}
          disabled={readOnly || save.isPending}
        >
          <Form.Item
            name="roomNumber"
            label="Số phòng"
            rules={[
              {
                required: true,
                pattern: /^[A-Za-z0-9_-]{1,30}$/,
                message: 'Dùng chữ, số, gạch ngang hoặc gạch dưới (tối đa 30 ký tự)',
              },
            ]}
          >
            <Input maxLength={30} />
          </Form.Item>
          <Form.Item name="roomTypeId" label="Hạng phòng" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              loading={types.isLoading}
              options={types.data
                ?.filter((t) => t.status === 'ACTIVE' || t.id === editing?.roomTypeId)
                .map((t) => ({ value: t.id, label: t.name }))}
            />
          </Form.Item>
          <Form.Item name="floor" label="Tầng" rules={[{ required: true }]}>
            <InputNumber min={-10} max={200} precision={0} />
          </Form.Item>
          <Form.Item name="note" label="Ghi chú">
            <Input.TextArea maxLength={2000} rows={3} />
          </Form.Item>
        </Form>
      </CatalogEditorDrawer>
    </CatalogWorkspace>
  );
}
