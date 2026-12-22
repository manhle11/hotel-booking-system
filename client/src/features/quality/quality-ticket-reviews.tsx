import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Input, Pagination, Select, Tag } from 'antd';
import { useState } from 'react';

import { formatHotelDateTime } from '../../utils/hotel-time';
import {
  effectiveSentiment,
  qualityApi,
  queryKeys,
  sentiments,
  sources,
  type Aspect,
  type QualityScope,
  type Review,
} from './quality-data';
import { QualityReviewDrawer } from './quality-review-drawer';

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('vi')
    .replace(/đ/g, 'd');

export function TicketRelatedReviews({
  reviews,
  scope,
  aspect,
  primaryReviewId,
}: {
  reviews: Review[];
  scope: QualityScope;
  aspect: Aspect | null;
  primaryReviewId?: string;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<string>();
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: ({ signal }) => qualityApi.departments(signal),
    enabled: Boolean(opened),
  });
  const filtered = reviews.filter((review) =>
    normalize(`${review.roomNo ?? ''} ${review.text} ${sources[review.source]}`).includes(
      normalize(search),
    ),
  );
  const current = Math.min(page, filtered.length || 1);
  const review = filtered[current - 1];
  const label = (item: Review) =>
    `${item.roomNo ? `Phòng ${item.roomNo}` : 'Chưa xác định phòng'} · ${formatHotelDateTime(item.createdAt)}`;
  return (
    <section
      className="qm-panel qm-operation-content qm-ticket-reviews"
      aria-label="Review liên quan"
    >
      <div className="qm-ticket-reviews-heading">
        <h2>Review liên quan</h2>
        <Tag>{reviews.length} review</Tag>
      </div>
      <Input
        prefix={<SearchOutlined />}
        aria-label="Tìm review liên quan"
        placeholder="Tìm nội dung hoặc số phòng…"
        allowClear
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      {review ? (
        <>
          <Select
            aria-label="Chọn review liên quan"
            value={review.id}
            showSearch={{ optionFilterProp: 'label' }}
            options={filtered.map((item, index) => ({
              value: item.id,
              label: `${index + 1}. ${label(item)}`,
            }))}
            onChange={(id) => setPage(filtered.findIndex((item) => item.id === id) + 1)}
          />
          <article
            className="qm-ticket-review-reader"
            aria-label={`Review ${current} trong ${filtered.length}`}
          >
            <strong>{review.roomNo ? `Phòng ${review.roomNo}` : 'Chưa xác định phòng'}</strong>
            <small>
              {sources[review.source]} · {formatHotelDateTime(review.createdAt)}
              {review.rating != null && ` · ${review.rating}/5 sao`}
            </small>
            <p className="qm-full-review" tabIndex={0} role="region" aria-label="Nội dung review">
              {review.text || 'Review chỉ có số sao.'}
            </p>
            {aspect && review.id === primaryReviewId && (
              <Tag>
                {aspect.label} · {sentiments[effectiveSentiment(aspect)]}
              </Tag>
            )}
          </article>
          <div className="qm-ticket-reviews-navigation">
            <span>
              {current}/{filtered.length}
              {search && ` · Lọc từ ${reviews.length} review`}
            </span>
            <Pagination
              simple
              current={current}
              total={filtered.length}
              pageSize={1}
              showSizeChanger={false}
              onChange={setPage}
            />
          </div>
          {scope?.role !== 'QM_STAFF' && (
            <Button onClick={() => setOpened(review.id)}>Xem nhãn và phản hồi của review</Button>
          )}
        </>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={search ? 'Không tìm thấy review phù hợp.' : 'Chưa có review liên quan.'}
        />
      )}
      {opened && (
        <QualityReviewDrawer
          id={opened}
          scope={scope}
          departments={departments.data ?? []}
          close={() => setOpened(undefined)}
        />
      )}
    </section>
  );
}
