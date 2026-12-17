import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Form, Input, Modal, Pagination, Select, Tag } from 'antd';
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
  due: string;
  reviewIds: string[];
};

function titleSuggestions(code?: string) {
  const [entity, attribute] = code?.split('#') ?? [];
  if (attribute === 'CLEANLINESS')
    return [
      'Kiểm tra vệ sinh nhà tắm',
      'Kiểm tra vệ sinh khăn, ga và vật dụng',
      'Rà soát việc vệ sinh trước khi bàn giao phòng',
    ];
  if (attribute === 'PRICES')
    return [
      'Đối chiếu khoản thu bị phản ánh',
      'Kiểm tra thông tin giá và phụ phí',
      'Rà soát cách thông báo giá cho khách',
    ];
  if (attribute === 'COMFORT')
    return [
      'Kiểm tra tiếng ồn tại khu vực được phản ánh',
      'Kiểm tra nhiệt độ và thông gió',
      'Kiểm tra mức độ thoải mái khi sử dụng tiện nghi',
    ];
  if (code === 'ROOM_AMENITIES#DESIGN&FEATURES')
    return [
      'Kiểm tra tình trạng thoát nước nhà tắm',
      'Kiểm tra cửa và thiết bị nhà tắm',
      'Rà soát cách bố trí tiện nghi phòng',
    ];
  if (entity === 'SERVICE')
    return [
      'Xác minh thái độ phục vụ của nhân viên',
      'Rà soát việc tiếp nhận và hỗ trợ yêu cầu của khách',
      'Kiểm tra thời gian phản hồi và bàn giao giữa các ca',
    ];
  if (entity === 'FOOD&DRINKS')
    return attribute === 'STYLE&OPTIONS'
      ? [
          'Rà soát độ đa dạng của thực đơn',
          'Kiểm tra khẩu phần và lựa chọn món ăn',
          'Rà soát món ăn theo nhu cầu của khách',
        ]
      : [
          'Kiểm tra chất lượng món ăn được phản ánh',
          'Rà soát thời gian phục vụ bữa ăn',
          'Kiểm tra chất lượng đồ uống',
        ];
  if (entity === 'ROOM_AMENITIES')
    return [
      'Kiểm tra tình trạng thiết bị và tiện nghi phòng',
      'Kiểm tra điều hòa và nước nóng',
      'Rà soát vật dụng cần bổ sung cho phòng',
    ];
  if (entity === 'ROOMS')
    return [
      'Kiểm tra tình trạng phòng được phản ánh',
      'Rà soát bố trí và không gian phòng',
      'Kiểm tra phòng trước khi bàn giao cho khách',
    ];
  return [
    'Kiểm tra hạng mục khách phản ánh',
    'Xác minh tình trạng tại khu vực được phản ánh',
    'Rà soát quy trình phục vụ liên quan',
  ];
}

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
  const title = Form.useWatch('title', form) ?? '';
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
  const totalReviews = reviews.data?.totalElements ?? 0;
  const selectionLimit = Math.min(totalReviews, 50);
  const allSelected = selectionLimit > 0 && selectedReviews.length >= selectionLimit;
  const selectAll = useMutation({
    mutationFn: async () => {
      const aspectCode = form.getFieldValue('aspectCode');
      const current: string[] = form.getFieldValue('reviewIds') ?? [];
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(selectionLimit / 15) }, (_, index) =>
          index === page - 1 && reviews.data
            ? Promise.resolve(reviews.data)
            : qualityApi.inbox({
                ...period,
                aspect: aspectCode,
                sentiment: 'NEGATIVE',
                page: index,
              }),
        ),
      );
      return {
        aspectCode,
        ids: [
          ...new Set([
            ...current,
            ...pages.flatMap((result) => result.content.map(({ review }) => review.id)),
          ]),
        ].slice(0, 50),
      };
    },
    onSuccess: ({ aspectCode, ids }) => {
      if (form.getFieldValue('aspectCode') === aspectCode) form.setFieldValue('reviewIds', ids);
    },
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
      okButtonProps={{ disabled: selectAll.isPending }}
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
          extra="Ghi việc cần kiểm tra, hạng mục và phạm vi nếu biết. Ví dụ: Kiểm tra thoát nước nhà tắm tầng 3."
          rules={[{ required: true, whitespace: true, message: 'Nhập vấn đề cụ thể cần xử lý.' }]}
        >
          <Input maxLength={200} />
        </Form.Item>
        <section className="qm-ticket-title-suggestions" aria-label="Gợi ý tên việc">
          <p>
            Chọn nhanh một tên việc phù hợp với phản ánh, sau đó sửa hoặc thêm phòng/tầng nếu cần.
          </p>
          <div>
            {titleSuggestions(selectedAspect).map((suggestion) => (
              <Button
                key={suggestion}
                size="small"
                type={title === suggestion ? 'primary' : 'default'}
                onClick={() => form.setFieldValue('title', suggestion)}
              >
                {suggestion}
              </Button>
            ))}
          </div>
        </section>
        <Form.Item label="Khía cạnh" name="aspectCode">
          <Select
            allowClear
            loading={catalog.isPending}
            disabled={selectAll.isPending}
            placeholder="Chọn khía cạnh để xem các phản ánh"
            options={catalog.data
              ?.filter((item) => item.active)
              .map((item) => ({ value: item.code, label: item.label }))}
            onChange={() => {
              form.setFieldValue('reviewIds', []);
              selectAll.reset();
              setPage(1);
            }}
          />
        </Form.Item>
        {!selectedAspect && (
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
          <Form.Item label="Mức độ ưu tiên" name="severity">
            <Select
              options={Object.entries(severityLabels).map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
        </div>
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
            {selectAll.isError && (
              <Alert showIcon type="error" title={qualityError(selectAll.error)} />
            )}
            {reviews.data && (
              <>
                {reviews.data.content.length === 0 && (
                  <p>Chưa có phản ánh tiêu cực trong kỳ này.</p>
                )}
                {totalReviews > 0 && (
                  <div className="qm-operation-toolbar">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={selectedReviews.length > 0 && !allSelected}
                      disabled={selectAll.isPending || reviews.isFetching || create.isPending}
                      onChange={({ target }) => {
                        if (target.checked) selectAll.mutate();
                        else form.setFieldValue('reviewIds', []);
                      }}
                    >
                      {totalReviews > 50 ? 'Chọn tối đa 50 phản ánh' : 'Chọn tất cả phản ánh'}
                    </Checkbox>
                    {selectAll.isPending && <span role="status">Đang chọn phản ánh…</span>}
                    {selectedReviews.length > 0 && (
                      <Button
                        size="small"
                        type="link"
                        disabled={selectAll.isPending || create.isPending}
                        onClick={() => {
                          form.setFieldValue('reviewIds', []);
                          selectAll.reset();
                        }}
                      >
                        Bỏ chọn tất cả
                      </Button>
                    )}
                  </div>
                )}
                <ul className="qm-feed qm-ticket-review-picker">
                  {reviews.data.content.map(({ review, ticketStatuses }) => (
                    <li key={review.id}>
                      <Checkbox
                        checked={selectedReviews.includes(review.id)}
                        disabled={
                          selectAll.isPending ||
                          (!selectedReviews.includes(review.id) && selectedReviews.length >= 50)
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
                    disabled={selectAll.isPending}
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
