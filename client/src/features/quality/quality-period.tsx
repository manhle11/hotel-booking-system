import { Alert, Button, DatePicker } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';

import { hotelToday } from '../../utils/hotel-time';
import type { Period } from './quality-data';
import { periodIsValid } from './quality-search';

export function QualityPeriodControl({
  period,
  onChange,
}: {
  period: Period;
  onChange: (value: Period) => void;
}) {
  return <PeriodForm key={`${period.from}:${period.to}`} period={period} onChange={onChange} />;
}

function PeriodForm({ period, onChange }: { period: Period; onChange: (value: Period) => void }) {
  const [draft, setDraft] = useState(period);
  const [error, setError] = useState(false);
  const today = hotelToday();
  const max = today.format('YYYY-MM-DD');

  function choose(days: number) {
    const next = { from: today.subtract(days - 1, 'day').format('YYYY-MM-DD'), to: max };
    setDraft(next);
    setError(false);
    onChange(next);
  }

  return (
    <div className="qm-period">
      <div className="qm-presets" role="group" aria-label="Khoảng thời gian nhanh">
        {[30, 90, 180].map((days) => (
          <Button
            key={days}
            size="small"
            type={
              period.to === max && dayjs(period.to).diff(period.from, 'day') === days - 1
                ? 'primary'
                : 'default'
            }
            onClick={() => choose(days)}
          >
            {days} ngày
          </Button>
        ))}
      </div>
      <form
        className="qm-dates"
        aria-label="Khoảng ngày đánh giá"
        onSubmit={(event) => {
          event.preventDefault();
          const valid = periodIsValid(draft);
          setError(!valid);
          if (valid) onChange(draft);
        }}
      >
        <label>
          Từ ngày{' '}
          <DatePicker
            aria-label="Từ ngày"
            format="DD/MM/YYYY"
            minDate={dayjs('1901-01-01')}
            maxDate={today}
            value={draft.from ? dayjs(draft.from) : null}
            onChange={(value) => setDraft({ ...draft, from: value?.format('YYYY-MM-DD') ?? '' })}
          />
        </label>
        <label>
          Đến ngày{' '}
          <DatePicker
            aria-label="Đến ngày"
            format="DD/MM/YYYY"
            minDate={dayjs('1901-01-01')}
            maxDate={today}
            value={draft.to ? dayjs(draft.to) : null}
            onChange={(value) => setDraft({ ...draft, to: value?.format('YYYY-MM-DD') ?? '' })}
          />
        </label>
        <Button htmlType="submit">Áp dụng</Button>
      </form>
      {error && (
        <Alert type="error" showIcon title="Chọn khoảng ngày hợp lệ trong tối đa 366 ngày." />
      )}
    </div>
  );
}
