import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Segmented, Skeleton } from 'antd';
import { useState } from 'react';

import { qualityOperations, type RoomCategoryScore } from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

const count = new Intl.NumberFormat('vi-VN');
const percent = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1, style: 'percent' });
const positiveThreshold = 80;

type CategoryFilter = 'all' | 'belowThreshold' | 'unrated';
type CategorySort = 'lowest' | 'highest' | 'mostReviewed' | 'name';

const needsAttention = ({ positivePercent }: RoomCategoryScore) =>
  positivePercent !== null && positivePercent < positiveThreshold;

const byName = (a: RoomCategoryScore, b: RoomCategoryScore) => a.name.localeCompare(b.name, 'vi');
const comparators: Record<CategorySort, (a: RoomCategoryScore, b: RoomCategoryScore) => number> = {
  lowest: (a, b) => (a.positivePercent ?? 101) - (b.positivePercent ?? 101),
  highest: (a, b) => (b.positivePercent ?? -1) - (a.positivePercent ?? -1),
  mostReviewed: (a, b) => b.reviews - a.reviews,
  name: byName,
};

export function QualityRoomCategoriesPage() {
  const { period, update } = useQualitySearch();
  const categories = useQuery({
    queryKey: ['quality', 'room-categories', period],
    queryFn: ({ signal }) => qualityOperations.roomCategories(period, signal),
  });

  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Chất lượng theo hạng phòng</h1>
          <p>Tỷ lệ tích cực được tính trên các khía cạnh đã phân tích trong kỳ.</p>
        </div>
      </header>
      <QualityPeriodControl period={period} onChange={(next) => update({ ...next })} />
      {categories.isPending && (
        <Skeleton active paragraph={{ rows: 6 }} aria-label="Đang tải thống kê theo hạng phòng" />
      )}
      {categories.isError && (
        <QualityLoadError error={categories.error} retry={categories.refetch} />
      )}
      <CategoryComparison categories={categories.isSuccess ? categories.data : undefined} />
    </>
  );
}

function CategoryComparison({ categories }: { categories: RoomCategoryScore[] | undefined }) {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [sort, setSort] = useState<CategorySort>('lowest');
  if (!categories) return null;

  const belowThreshold = categories.filter(needsAttention);
  const filteredCategories =
    filter === 'belowThreshold'
      ? belowThreshold
      : filter === 'unrated'
        ? categories.filter(({ positivePercent }) => positivePercent === null)
        : categories;
  const visibleCategories = [...filteredCategories].sort(
    (a, b) => comparators[sort](a, b) || byName(a, b),
  );

  return (
    <>
      <dl className="qm-category-metrics" aria-label="Tổng hợp trong kỳ">
        <div className="qm-tile">
          <dt>Hạng phòng</dt>
          <dd>{count.format(categories.length)}</dd>
        </div>
        <div className="qm-tile">
          <dt>Lượt đánh giá</dt>
          <dd>{count.format(categories.reduce((sum, category) => sum + category.reviews, 0))}</dd>
        </div>
        <div className="qm-tile qm-category-attention">
          <dt>Hạng dưới {positiveThreshold}% tích cực</dt>
          <dd>{count.format(belowThreshold.length)}</dd>
        </div>
      </dl>
      <section className="qm-panel qm-category-comparison" aria-label="So sánh hạng phòng">
        <div className="qm-category-toolbar">
          <Segmented<CategoryFilter>
            aria-label="Lọc hạng phòng"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Tất cả' },
              { value: 'belowThreshold', label: `Dưới ${positiveThreshold}%` },
              { value: 'unrated', label: 'Chưa có dữ liệu' },
            ]}
          />
          <label className="qm-category-sort">
            Sắp xếp
            <select value={sort} onChange={(event) => setSort(event.target.value as CategorySort)}>
              <option value="lowest">Tỷ lệ tích cực thấp nhất</option>
              <option value="highest">Tỷ lệ tích cực cao nhất</option>
              <option value="mostReviewed">Nhiều đánh giá nhất</option>
              <option value="name">Tên hạng phòng</option>
            </select>
          </label>
        </div>
        {visibleCategories.length ? (
          <div
            className="qm-category-scroll"
            role="region"
            aria-label="Kết quả theo hạng phòng"
            tabIndex={0}
          >
            <table className="qm-category-table" aria-label="Thống kê theo hạng phòng">
              <thead>
                <tr>
                  <th scope="col">Hạng phòng</th>
                  <th scope="col">Tỷ lệ tích cực</th>
                  <th scope="col">Lượt đánh giá</th>
                  <th scope="col">Vấn đề nổi bật</th>
                </tr>
              </thead>
              <tbody>
                {visibleCategories.map((category) => {
                  const { categoryId, name, reviews, positivePercent, topIssue } = category;
                  return (
                    <tr key={categoryId ?? 'uncategorized'}>
                      <th scope="row">{name}</th>
                      <td>
                        {positivePercent === null ? (
                          <span className="qm-category-muted">Chưa có dữ liệu cảm xúc</span>
                        ) : (
                          <div
                            className="qm-category-score"
                            data-tone={needsAttention(category) ? 'fair' : 'good'}
                          >
                            <strong>{percent.format(positivePercent / 100)}</strong>
                            <progress
                              max={100}
                              value={positivePercent}
                              aria-label={`Tỷ lệ tích cực của ${name}`}
                            />
                          </div>
                        )}
                      </td>
                      <td>{count.format(reviews)}</td>
                      <td>{topIssue ?? <span className="qm-category-muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              categories.length
                ? 'Không có hạng phòng phù hợp với bộ lọc.'
                : 'Chưa có hạng phòng để thống kê.'
            }
          >
            {categories.length > 0 && <Button onClick={() => setFilter('all')}>Xem tất cả</Button>}
          </Empty>
        )}
      </section>
    </>
  );
}
