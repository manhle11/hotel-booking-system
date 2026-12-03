import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Select } from 'antd';

import {
  effectiveSentiment,
  qualityError,
  qualityOperations,
  sentiments,
  type TicketDetail,
  type TicketDismissal,
} from './quality-data';

const suggestedSteps: Record<string, string[]> = {
  CLEANLINESS: [
    'Kiểm tra khu vực khách phản ánh.',
    'Vệ sinh lại khu vực khách phản ánh.',
    'Kiểm tra lại khu vực trước khi bàn giao.',
  ],
  PRICES: [
    'Đối chiếu khoản thu với đặt phòng hoặc hóa đơn.',
    'Xác nhận với khách khoản chênh lệch và cách xử lý.',
  ],
  SERVICE: [
    'Xác minh tình huống với ca trực liên quan.',
    'Hỗ trợ khách và bàn giao việc cần theo dõi cho ca tiếp theo.',
  ],
  'FOOD&DRINKS': [
    'Kiểm tra món ăn hoặc dịch vụ được nhắc với bộ phận Ăn uống.',
    'Thống nhất cách xử lý và xác nhận lại với khách nếu còn lưu trú.',
  ],
  FACILITIES: [
    'Kiểm tra cơ sở vật chất tại vị trí được phản ánh.',
    'Báo Kỹ thuật kiểm tra hạng mục được phản ánh.',
  ],
  ROOM_AMENITIES: [
    'Kiểm tra tiện nghi khách nhắc đến và xác định tình trạng.',
    'Kiểm tra lại tiện nghi sau khi xử lý.',
  ],
  ROOMS: [
    'Kiểm tra phòng và xác nhận vấn đề khách nêu.',
    'Xử lý tại phòng và kiểm tra lại trước khi bàn giao.',
  ],
};

export function TicketHandlingSuggestions({
  aspectCode,
  result,
  onAdd,
}: {
  aspectCode: string | null;
  result: string;
  onAdd: (value: string) => void;
}) {
  const [entity, attribute] = aspectCode?.split('#') ?? [];
  const steps = suggestedSteps[attribute] ??
    suggestedSteps[entity] ?? [
      'Đối chiếu nội dung review với thông tin từ bộ phận phụ trách.',
      'Xác nhận với bộ phận hoặc với khách sau khi có kết quả.',
    ];
  return (
    <details className="qm-ticket-suggestions">
      <summary>Gợi ý các bước xử lý</summary>
      <p>Chỉ thêm các bước đã thực hiện.</p>
      <ul>
        {steps.map((step) => {
          const completed = `Đã ${step[0].toLocaleLowerCase('vi')}${step.slice(1)}`;
          const next = [result.trim(), completed].filter(Boolean).join('\n');
          return (
            <li key={step}>
              <span>{step}</span>
              <Button
                size="small"
                aria-label={`Ghi đã thực hiện: ${step}`}
                disabled={result.includes(completed) || next.length > 4000}
                onClick={() => onAdd(next)}
              >
                Ghi đã thực hiện
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

type Values = {
  reason: string;
  sentiment?: NonNullable<TicketDismissal['correction']>['sentiment'];
};
const correctionOptions = ['POSITIVE', 'NEUTRAL', 'NONE'] as const;

export function DismissTicketDialog({
  data,
  close,
  saved,
}: {
  data: TicketDetail;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [form] = Form.useForm<Values>();
  const { ticket, reviewAspect } = data;
  const canCorrect = reviewAspect && effectiveSentiment(reviewAspect) === 'NEGATIVE';
  const dismiss = useMutation({
    mutationFn: ({ reason, sentiment }: Values) =>
      qualityOperations.dismissTicket(ticket.id, {
        version: ticket.version,
        reason: reason.trim(),
        correction: canCorrect && sentiment ? { aspectId: reviewAspect.id, sentiment } : undefined,
      }),
    onSuccess: async () => {
      close();
      await saved();
    },
  });

  return (
    <Modal
      open
      title="Đóng do nhãn sai"
      okText="Xác nhận đóng"
      cancelText="Hủy"
      onCancel={close}
      onOk={() => form.submit()}
      confirmLoading={dismiss.isPending}
    >
      {dismiss.isError && <Alert showIcon type="error" title={qualityError(dismiss.error)} />}
      <Form form={form} layout="vertical" onFinish={(values) => dismiss.mutate(values)}>
        <Form.Item
          name="reason"
          label="Lý do đóng"
          rules={[{ required: true, whitespace: true, message: 'Nhập lý do xác nhận nhãn sai.' }]}
        >
          <Input.TextArea
            rows={3}
            maxLength={1000}
            placeholder="Ví dụ, khách khen phòng tắm sạch."
          />
        </Form.Item>
        {canCorrect && (
          <Form.Item
            name="sentiment"
            label="Sửa nhãn (tùy chọn)"
            extra={`${reviewAspect.label} đang được gắn nhãn tiêu cực.`}
          >
            <Select
              allowClear
              placeholder="Giữ nguyên nhãn"
              options={correctionOptions.map((value) => ({ value, label: sentiments[value] }))}
            />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
