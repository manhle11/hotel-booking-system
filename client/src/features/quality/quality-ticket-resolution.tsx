import { useMutation } from '@tanstack/react-query';
import { Alert, Form, Input, Modal, Select } from 'antd';

import {
  effectiveSentiment,
  qualityError,
  qualityOperations,
  sentiments,
  type TicketDetail,
  type TicketDismissal,
} from './quality-data';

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
