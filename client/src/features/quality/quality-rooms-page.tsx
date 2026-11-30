import { useQuery } from '@tanstack/react-query';
import { Empty, Skeleton, Tag } from 'antd';

import { qualityOperations, qualityScoreLabel, type RoomScore } from './quality-data';
import { QualityPeriodControl } from './quality-period';
import { useQualitySearch } from './quality-search';
import { QualityLoadError } from './quality-shell';

export function QualityRoomsPage() {
  const { period, update } = useQualitySearch();
  const scores = useQuery({
    queryKey: ['quality', 'rooms', period],
    queryFn: ({ signal }) => qualityOperations.rooms(period, signal),
  });
  const byFloor = new Map<number, RoomScore[]>();
  for (const score of scores.data ?? []) {
    const rooms = byFloor.get(score.floor) ?? [];
    rooms.push(score);
    byFloor.set(score.floor, rooms);
  }
  return (
    <>
      <header className="qm-page-header">
        <div>
          <h1>Chất lượng theo phòng</h1>
          <p>Điểm theo kỳ. Cờ kiểm tra dựa trên số review phàn nàn trong 30 ngày gần nhất.</p>
        </div>
      </header>
      <QualityPeriodControl period={period} onChange={(next) => update({ ...next })} />
      {scores.isPending && (
        <Skeleton active paragraph={{ rows: 8 }} aria-label="Đang tải điểm theo phòng" />
      )}
      {scores.isError && <QualityLoadError error={scores.error} retry={scores.refetch} />}
      {scores.isSuccess && !byFloor.size && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có phòng vật lý." />
      )}
      {scores.isSuccess &&
        [...byFloor]
          .sort(([a], [b]) => a - b)
          .map(([floor, rooms]) => (
            <section className="qm-panel qm-operation-content" key={floor}>
              <h2>Tầng {floor}</h2>
              <ul className="qm-room-grid">
                {rooms.map((room) => {
                  const tone =
                    room.score === null || room.score === 0
                      ? 'neutral'
                      : room.score > 0
                        ? 'positive'
                        : 'negative';
                  return (
                    <li key={room.roomId} className={`qm-${tone}`}>
                      <strong>Phòng {room.roomNo}</strong>
                      <span>
                        {room.score === null
                          ? 'Chưa có điểm'
                          : `Điểm ${qualityScoreLabel(room.score)}`}
                      </span>
                      <small>{room.complaints30Days} review phàn nàn / 30 ngày</small>
                      {room.needsInspection && <Tag className="qm-negative">Cần kiểm tra</Tag>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
    </>
  );
}
