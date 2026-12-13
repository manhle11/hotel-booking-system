import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Skeleton,
  Switch,
  Tag,
} from 'antd';
import { useState } from 'react';

import {
  qualityApi,
  qualityDateLabel,
  qualityError,
  qualityOperations,
  queryKeys,
  severityLabels,
  type CatalogAspect,
  type Department,
  type NotificationPreferences,
  type Rule,
  type RuleInput,
  type RuleType,
  type Severity,
} from './quality-data';
import { QualityLoadError } from './quality-shell';

const ruleTypes: Record<RuleType, string> = {
  LOW_RATING: 'Điểm sao thấp',
  CRITICAL_NEGATIVE: 'Khía cạnh quan trọng tiêu cực',
  MULTI_NEGATIVE: 'Nhiều khía cạnh tiêu cực',
  FREQUENCY: 'Phàn nàn lặp lại',
  SCORE_DROP: 'Điểm giảm',
};

const keys = {
  aspects: ['quality', 'settings', 'aspects'] as const,
  rules: ['quality', 'settings', 'rules'] as const,
  notifications: ['quality', 'settings', 'notifications'] as const,
  health: ['quality', 'settings', 'health'] as const,
};

export function QualitySettingsPage() {
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Cài đặt chất lượng</h1>
          <p>Quản lý khía cạnh, luật cảnh báo và kênh thông báo.</p>
        </div>
      </header>
      <div className="qm-detail-grid">
        <ModelHealth />
        <Notifications />
      </div>
      <AspectSettings />
      <RuleSettings />
    </>
  );
}

function ModelHealth() {
  const health = useQuery({
    queryKey: keys.health,
    queryFn: ({ signal }) => qualityOperations.modelHealth(signal),
    refetchInterval: 60_000,
  });
  return (
    <section className="qm-panel qm-operation-content">
      <div className="qm-drawer-heading">
        <h2>Phân tích ABSA</h2>
        <Button size="small" onClick={() => void health.refetch()} loading={health.isFetching}>
          Kiểm tra lại
        </Button>
      </div>
      {health.isPending && (
        <Skeleton active paragraph={{ rows: 2 }} aria-label="Đang kiểm tra ABSA" />
      )}
      {health.isError && <QualityLoadError error={health.error} retry={health.refetch} />}
      {health.isSuccess && (
        <dl className="qm-booking-meta">
          <div>
            <dt>Trạng thái</dt>
            <dd>{health.data.available ? 'Sẵn sàng' : 'Chưa sẵn sàng'}</dd>
          </div>
          <div>
            <dt>Phiên bản model</dt>
            <dd>{health.data.modelVersion}</dd>
          </div>
          <div>
            <dt>Circuit breaker</dt>
            <dd>
              {(
                { OPEN: 'Đang ngắt', HALF_OPEN: 'Đang thử lại', CLOSED: 'Bình thường' } as Record<
                  string,
                  string
                >
              )[health.data.circuit] ?? health.data.circuit}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function Notifications() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keys.notifications,
    queryFn: ({ signal }) => qualityOperations.notifications(signal),
  });
  const update = useMutation({
    mutationFn: qualityOperations.updateNotifications,
    onSuccess: (value) => client.setQueryData<NotificationPreferences>(keys.notifications, value),
  });
  return (
    <section className="qm-panel qm-operation-content">
      <h2>Kênh thông báo ticket</h2>
      {query.isPending && (
        <Skeleton active paragraph={{ rows: 2 }} aria-label="Đang tải kênh thông báo" />
      )}
      {query.isError && <QualityLoadError error={query.error} retry={query.refetch} />}
      {query.isSuccess && (
        <>
          <div className="qm-drawer-heading">
            <div>
              <strong>Email</strong>
              <div className="qm-muted">
                {query.data.emailConfigured
                  ? 'Kênh SMTP đã được bật ở máy chủ.'
                  : 'Kênh SMTP chưa bật ở máy chủ.'}
              </div>
            </div>
            <Switch
              aria-label="Bật gửi email ticket"
              checked={query.data.emailEnabled}
              loading={update.isPending}
              onChange={(enabled) => update.mutate(enabled)}
            />
          </div>
          <p className="qm-muted">Tắt email sẽ tạm dừng gửi. Thông báo vẫn nằm trong hàng đợi.</p>
          <div className="qm-drawer-heading">
            <strong>Zalo OA</strong>
            <Tag>Chưa kết nối</Tag>
          </div>
        </>
      )}
      {update.isError && <Alert type="error" showIcon title={qualityError(update.error)} />}
    </section>
  );
}

function AspectSettings() {
  const [selected, setSelected] = useState<CatalogAspect>();
  const aspects = useQuery({
    queryKey: keys.aspects,
    queryFn: ({ signal }) => qualityOperations.settingsAspects(signal),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const names = new Map(departments.data?.map(({ id, name }) => [id, name]));
  return (
    <section className="qm-panel qm-operation-content">
      <h2>Danh mục khía cạnh</h2>
      {aspects.isPending && (
        <Skeleton active paragraph={{ rows: 5 }} aria-label="Đang tải danh mục" />
      )}
      {aspects.isError && <QualityLoadError error={aspects.error} retry={aspects.refetch} />}
      {departments.isError && (
        <QualityLoadError error={departments.error} retry={departments.refetch} />
      )}
      {aspects.isSuccess && (
        <div
          className="qm-inbox-scroll qm-settings-table"
          role="region"
          tabIndex={0}
          aria-label="Danh mục khía cạnh"
        >
          <table className="qm-inbox-table">
            <thead>
              <tr>
                <th scope="col">Khía cạnh</th>
                <th scope="col">Bộ phận</th>
                <th scope="col">Quan trọng</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {aspects.data.map((item) => (
                <tr key={item.code}>
                  <td>
                    <strong>{item.label}</strong>
                    <small>{item.code}</small>
                  </td>
                  <td>{names.get(item.departmentId) ?? '—'}</td>
                  <td>{item.critical ? 'Quan trọng' : 'Thông thường'}</td>
                  <td>{item.active ? 'Đang dùng' : 'Đã tắt'}</td>
                  <td>
                    <Button
                      aria-label={`Sửa khía cạnh ${item.label}`}
                      disabled={!departments.isSuccess}
                      onClick={() => setSelected(item)}
                    >
                      Sửa
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && (
        <AspectEditor
          initial={selected}
          departments={departments.data ?? []}
          close={() => setSelected(undefined)}
        />
      )}
    </section>
  );
}

function AspectEditor({
  initial,
  departments,
  close,
}: {
  initial: CatalogAspect;
  departments: Department[];
  close: () => void;
}) {
  const [form] = Form.useForm<CatalogAspect>();
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (values: CatalogAspect) =>
      qualityOperations.updateAspect({ ...initial, ...values }),
    onSuccess: (value) => {
      client.setQueryData(keys.aspects, value);
      void Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.catalog }),
        client.invalidateQueries({ queryKey: ['quality', 'dashboard'] }),
        client.invalidateQueries({ queryKey: ['quality', 'inbox'] }),
        client.invalidateQueries({ queryKey: ['quality', 'aspect'] }),
      ]);
      close();
    },
  });
  return (
    <Modal
      open
      title="Sửa khía cạnh"
      okText="Lưu khía cạnh"
      cancelText="Hủy"
      onCancel={close}
      onOk={() => form.submit()}
      confirmLoading={mutation.isPending}
    >
      {mutation.isError && <Alert showIcon type="error" title={qualityError(mutation.error)} />}
      <Form
        form={form}
        layout="vertical"
        initialValues={initial}
        onFinish={(values) => mutation.mutate(values)}
      >
        <Form.Item
          name="label"
          label="Tên tiếng Việt"
          rules={[{ required: true, whitespace: true, message: 'Nhập tên khía cạnh.' }]}
        >
          <Input maxLength={150} />
        </Form.Item>
        <Form.Item
          name="departmentId"
          label="Bộ phận phụ trách"
          rules={[{ required: true, message: 'Chọn bộ phận.' }]}
        >
          <Select
            options={departments
              .filter((dept) => dept.active)
              .map(({ id, name }) => ({ value: id, label: name }))}
          />
        </Form.Item>
        <Form.Item name="critical" valuePropName="checked" label="Khía cạnh quan trọng">
          <Switch aria-label="Khía cạnh quan trọng" />
        </Form.Item>
        <Form.Item name="active" valuePropName="checked" label="Đang sử dụng">
          <Switch aria-label="Đang sử dụng" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function RuleSettings() {
  const [editing, setEditing] = useState<Rule | 'new'>();
  const rules = useQuery({
    queryKey: keys.rules,
    queryFn: ({ signal }) => qualityOperations.rules(signal),
  });
  return (
    <section className="qm-panel qm-operation-content">
      <div className="qm-drawer-heading">
        <h2>Luật cảnh báo</h2>
        <Button type="primary" onClick={() => setEditing('new')}>
          Thêm luật
        </Button>
      </div>
      {rules.isPending && (
        <Skeleton active paragraph={{ rows: 4 }} aria-label="Đang tải luật cảnh báo" />
      )}
      {rules.isError && <QualityLoadError error={rules.error} retry={rules.refetch} />}
      {rules.isSuccess &&
        (rules.data.length ? (
          <ul className="qm-feed">
            {rules.data.map((rule) => (
              <li key={rule.id}>
                <div className="qm-feed-heading">
                  <div>
                    <strong>{rule.name}</strong>
                    <div className="qm-muted">
                      {ruleTypes[rule.type]} · {severityLabels[rule.severity]} ·{' '}
                      {rule.enabled ? 'Đang bật' : 'Đã tắt'}
                    </div>
                  </div>
                  <Button aria-label={`Sửa luật ${rule.name}`} onClick={() => setEditing(rule)}>
                    Sửa
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có luật cảnh báo." />
        ))}
      {editing && (
        <RuleEditor
          initial={editing === 'new' ? undefined : editing}
          close={() => setEditing(undefined)}
        />
      )}
    </section>
  );
}

type RuleFields = Omit<RuleInput, 'params'> & {
  minimum: number;
  days: number;
  count: number;
  drop: number;
};

function ruleInput(values: RuleFields): RuleInput {
  const { code, name, type, enabled, severity, minimum, days, count, drop } = values;
  const params: Record<RuleType, Record<string, number>> = {
    LOW_RATING: { max_rating: 3 },
    CRITICAL_NEGATIVE: { sla_hours: 24 },
    MULTI_NEGATIVE: { min_count: minimum },
    FREQUENCY: { count, days },
    SCORE_DROP: { drop, days },
  };
  return {
    code: code.trim().toUpperCase(),
    name: name.trim(),
    type,
    enabled,
    severity: type === 'CRITICAL_NEGATIVE' ? 'HIGH' : severity,
    params: params[type],
  };
}

function RuleEditor({ initial, close }: { initial?: Rule; close: () => void }) {
  const [form] = Form.useForm<RuleFields>();
  const client = useQueryClient();
  const type = Form.useWatch('type', form) ?? initial?.type ?? 'FREQUENCY';
  const locked = initial?.code === 'LOW_RATING';
  const preview = useMutation({ mutationFn: qualityOperations.previewRule });
  const save = useMutation({
    mutationFn: (rule: RuleInput) => qualityOperations.saveRule(initial?.id, rule),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.rules });
      close();
    },
  });
  const integer = [{ required: true, type: 'integer' as const, message: 'Nhập số nguyên hợp lệ.' }];
  return (
    <Modal
      open
      title={initial ? 'Sửa luật cảnh báo' : 'Thêm luật cảnh báo'}
      okText="Lưu luật"
      cancelText="Hủy"
      confirmLoading={save.isPending}
      onCancel={close}
      onOk={() => form.submit()}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          code: initial?.code,
          name: initial?.name,
          type: initial?.type ?? 'FREQUENCY',
          severity: initial?.severity ?? 'MEDIUM',
          enabled: initial?.enabled ?? true,
          minimum: initial?.params.min_count ?? 2,
          days: initial?.params.days ?? 7,
          count: initial?.params.count ?? 3,
          drop: initial?.params.drop ?? 0.3,
        }}
        onValuesChange={() => preview.reset()}
        onFinish={(values) => save.mutate(ruleInput(values))}
      >
        <Form.Item
          label="Mã luật"
          name="code"
          rules={[
            {
              required: true,
              pattern: /^[A-Za-z][A-Za-z0-9_]{0,49}$/,
              message: 'Dùng chữ cái, chữ số và dấu gạch dưới.',
            },
          ]}
        >
          <Input disabled={locked} maxLength={50} />
        </Form.Item>
        <Form.Item
          label="Tên luật"
          name="name"
          rules={[{ required: true, whitespace: true, message: 'Nhập tên luật.' }]}
        >
          <Input maxLength={150} />
        </Form.Item>
        <Form.Item label="Loại luật" name="type">
          <Select
            disabled={locked}
            options={Object.entries(ruleTypes).map(([value, label]) => ({ value, label }))}
          />
        </Form.Item>
        {type === 'LOW_RATING' && <p className="qm-muted">Khớp review có từ 3 sao trở xuống.</p>}
        {type === 'CRITICAL_NEGATIVE' && (
          <p className="qm-muted">Khía cạnh quan trọng dùng mức Cao và SLA 24 giờ.</p>
        )}
        {type === 'MULTI_NEGATIVE' && (
          <Form.Item label="Số khía cạnh tiêu cực tối thiểu" name="minimum" rules={integer}>
            <InputNumber min={2} max={34} />
          </Form.Item>
        )}
        {type === 'FREQUENCY' && (
          <Form.Item label="Số phàn nàn tối thiểu" name="count" rules={integer}>
            <InputNumber min={1} max={1000} />
          </Form.Item>
        )}
        {(type === 'FREQUENCY' || type === 'SCORE_DROP') && (
          <Form.Item label="Số ngày quan sát" name="days" rules={integer}>
            <InputNumber min={1} max={365} />
          </Form.Item>
        )}
        {type === 'SCORE_DROP' && (
          <Form.Item
            label="Mức giảm điểm tối thiểu"
            name="drop"
            rules={[{ required: true, message: 'Nhập mức giảm.' }]}
          >
            <InputNumber min={0.01} max={2} step={0.05} />
          </Form.Item>
        )}
        {type !== 'CRITICAL_NEGATIVE' && (
          <Form.Item label="Mức độ" name="severity">
            <Select<Severity>
              options={Object.entries(severityLabels).map(([value, label]) => ({
                value: value as Severity,
                label,
              }))}
            />
          </Form.Item>
        )}
        <Form.Item label="Bật luật" valuePropName="checked" name="enabled">
          <Switch aria-label="Bật luật" disabled={locked} />
        </Form.Item>
        <Button
          loading={preview.isPending}
          onClick={() =>
            void form
              .validateFields()
              .then((values) => preview.mutate(ruleInput(values)))
              .catch(() => {})
          }
        >
          Xem số lần khớp
        </Button>
        {preview.isSuccess && (
          <Alert
            type="info"
            showIcon
            title={`${preview.data.matches} lần khớp trong 30 ngày qua`}
            description={`${qualityDateLabel(preview.data.from)} – ${qualityDateLabel(preview.data.to)}. Số lần khớp trước khi gộp cảnh báo trùng.`}
          />
        )}
        {preview.isError && <Alert type="error" showIcon title={qualityError(preview.error)} />}
        {save.isError && <Alert type="error" showIcon title={qualityError(save.error)} />}
      </Form>
    </Modal>
  );
}
