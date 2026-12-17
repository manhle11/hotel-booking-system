import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Checkbox, Form, Input, Modal, Pagination, Select, Tag } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTE_PATHS } from '../../routes/routePaths';
import { formatHotelDateTime, HOTEL_TIME_ZONE } from '../../utils/hotel-time';
import {
  qualityApi,
  qualityError,
  queryKeys,
  severityLabels,
  type Period,
  type Severity,
} from './quality-data';
import { qualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

type Values = {
  title: string;
  aspectCode?: string;
  departmentId: string;
  severity: Severity;
  contactNote?: string;
  due: string;
  reviewIds: string[];
};

export function CreateQualityTicketDialog({
  period,
  aspectCode,
  initialReviewIds = [],
  close,
}: {
  period: Period;
  aspectCode?: string;
  initialReviewIds?: string[];
  close: () => void;
}) {
  const [form] = Form.useForm<Values>();
  const selectedAspect = Form.useWatch('aspectCode', form);
  const selectedReviews = Form.useWatch('reviewIds', form) ?? [];
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const navigate = useNavigate();
  const catalog = useQuery({
    queryKey: queryKeys.catalog,
    queryFn: ({ signal }) => qualityApi.catalog(signal),
  });
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
  });
  const aspect = catalog.data?.find((item) => item.code === selectedAspect);
  const reviews = useQuery({
    queryKey: ['quality', 'inbox', 'ticket-create', selectedAspect, period, page],
    queryFn: ({ signal }) =>
      qualityApi.inbox(
        { ...period, aspect: selectedAspect, sentiment: 'NEGATIVE', page: page - 1 },
        signal,
      ),
    enabled: Boolean(selectedAspect),
  });
  const create = useMutation({
    mutationFn: ({ due, ...values }: Values) =>
      qualityApi.createTicket({
        ...values,
        departmentId: aspect?.departmentId ?? values.departmentId,
        slaDueAt: dayjs.tz(due, HOTEL_TIME_ZONE).toISOString(),
      }),
    onSuccess: async (ticket) => {
      await client.invalidateQueries({ queryKey: ['quality'] });
      close();
      navigate(
        `${ROUTE_PATHS.qualityTickets}/${ticket.id}?${qualitySearch(period, selectedAspect ? { aspect: selectedAspect } : {})}`,
      );
    },
  });
  return (
    <Modal
      open
      title="Tạo ticket cho vấn đề cần xử lý"
      width={720}
      onCancel={close}
      okText="Tạo ticket"
      cancelText="Hủy"
      onOk={() => form.submit()}
      confirmLoading={create.isPending}
    >
      <p>
        Gom các phản ánh cùng một vấn đề. Quản lý liên hệ nhân viên và cập nhật kết quả trên web.
      </p>
      {create.isError && <Alert showIcon type="error" title={qualityError(create.error)} />}
      {catalog.isError && <QualityLoadError error={catalog.error} retry={catalog.refetch} />}
      {departments.isError && (
        <QualityLoadError error={departments.error} retry={departments.refetch} />
      )}
      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => create.mutate(values)}
        initialValues={{
          aspectCode,
          severity: 'MEDIUM',
          reviewIds: initialReviewIds,
          due: dayjs().tz(HOTEL_TIME_ZONE).add(1, 'day').format('YYYY-MM-DDTHH:mm'),
        }}
      >
        <Form.Item
          label="Vấn đề cần xử lý"
          name="title"
          extra="Ví dụ: Nhà tắm tầng 3 chưa được vệ sinh kỹ."
          rules={[{ required: true, whitespace: true, message: 'Nhập vấn đề cụ thể cần xử lý.' }]}
        >
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item label="Khía cạnh" name="aspectCode">
          <Select
            allowClear
            loading={catalog.isPending}
            placeholder="Chọn khía cạnh để xem các phản ánh"
            options={catalog.data
              ?.filter((item) => item.active)
              .map((item) => ({ value: item.code, label: item.label }))}
            onChange={() => {
              form.setFieldValue('reviewIds', []);
              setPage(1);
            }}
          />
        </Form.Item>
        {aspect ? (
          <p>
            Bộ phận phụ trách:{' '}
            <strong>
              {departments.data?.find((item) => item.id === aspect.departmentId)?.name ??
                'Đang tải…'}
            </strong>
          </p>
        ) : (
          <Form.Item
            label="Bộ phận phụ trách"
            name="departmentId"
            rules={[{ required: true, message: 'Chọn bộ phận phụ trách.' }]}
          >
            <Select
              loading={departments.isPending}
              options={departments.data
                ?.filter((item) => item.active)
                .map(({ id, name }) => ({ value: id, label: name }))}
            />
          </Form.Item>
        )}
        <div className="qm-ticket-fields">
          <Form.Item
            label="Đầu mối liên hệ (tùy chọn)"
            name="contactNote"
            extra="Ví dụ: trưởng ca buồng phòng tầng 3. Không cần tài khoản trên web."
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            label="Hạn xử lý (giờ Việt Nam)"
            name="due"
            rules={[
              { required: true, message: 'Chọn hạn xử lý.' },
              {
                validator: (_, value) =>
                  !value || dayjs.tz(value, HOTEL_TIME_ZONE).isAfter(dayjs())
                    ? Promise.resolve()
                    : Promise.reject(new Error('Hạn xử lý phải ở tương lai.')),
              },
            ]}
          >
            <Input type="datetime-local" />
          </Form.Item>
        </div>
        <Form.Item label="Mức độ ưu tiên" name="severity">
          <Select
            options={Object.entries(severityLabels).map(([value, label]) => ({ value, label }))}
          />
        </Form.Item>
        <Form.Item name="reviewIds" hidden>
          <Checkbox.Group />
        </Form.Item>
        {selectedAspect && (
          <section aria-label="Chọn review liên quan">
            <p>
              <strong>Phản ánh tiêu cực trong kỳ</strong> · Đã chọn {selectedReviews.length}/50
            </p>
            <p>Chỉ chọn những review cùng vấn đề sau khi đọc nội dung.</p>
            {reviews.isError && <QualityLoadError error={reviews.error} retry={reviews.refetch} />}
            {reviews.isPending && <p>Đang tải phản ánh…</p>}
            {reviews.data && (
              <>
                {reviews.data.content.length === 0 && (
                  <p>Chưa có phản ánh tiêu cực trong kỳ này.</p>
                )}
                <ul className="qm-feed qm-ticket-review-picker">
                  {reviews.data.content.map(({ review, ticketStatuses }) => (
                    <li key={review.id}>
                      <Checkbox
                        checked={selectedReviews.includes(review.id)}
                        disabled={
                          !selectedReviews.includes(review.id) && selectedReviews.length >= 50
                        }
                        onChange={({ target }) => {
                          const current: string[] = form.getFieldValue('reviewIds') ?? [];
                          form.setFieldValue(
                            'reviewIds',
                            target.checked
                              ? [...new Set([...current, review.id])]
                              : current.filter((id) => id !== review.id),
                          );
                        }}
                      >
                        {review.roomNo && `Phòng ${review.roomNo} · `}
                        {formatHotelDateTime(review.createdAt)}
                        <p className="qm-full-review">{review.text || 'Review chỉ có số sao.'}</p>
                      </Checkbox>
                      {ticketStatuses.length > 0 && <Tag>Đã có ticket liên quan</Tag>}
                    </li>
                  ))}
                </ul>
                {reviews.data.totalElements > 15 && (
                  <Pagination
                    simple
                    current={page}
                    pageSize={15}
                    total={reviews.data.totalElements}
                    showSizeChanger={false}
                    onChange={setPage}
                  />
                )}
              </>
            )}
          </section>
        )}
      </Form>
    </Modal>
  );
}
