import dayjs from 'dayjs';
import { useSearchParams } from 'react-router-dom';

import { hotelToday } from '../../utils/hotel-time';
import type { Period } from './quality-data';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (value: string) =>
  datePattern.test(value) && dayjs(value).format('YYYY-MM-DD') === value;

export const periodIsValid = ({ from, to }: Period) =>
  validDay(from) &&
  validDay(to) &&
  from <= to &&
  from >= '1901-01-01' &&
  to <= hotelToday().format('YYYY-MM-DD') &&
  dayjs(to).diff(dayjs(from), 'day') < 366;

export function readQualityPeriod(params: URLSearchParams): Period {
  const today = hotelToday();
  const rawTo = params.get('to') ?? today.format('YYYY-MM-DD');
  const to = validDay(rawTo) ? rawTo : today.format('YYYY-MM-DD');
  const fallback = {
    from: today.subtract(29, 'day').format('YYYY-MM-DD'),
    to: today.format('YYYY-MM-DD'),
  };
  const candidate = {
    from: params.get('from') ?? dayjs(to).subtract(29, 'day').format('YYYY-MM-DD'),
    to,
  };
  return periodIsValid(candidate) ? candidate : fallback;
}

export function qualitySearch(period: Period, extra: Record<string, string> = {}) {
  return new URLSearchParams({ ...period, ...extra }).toString();
}

export function useQualitySearch() {
  const [params, setParams] = useSearchParams();
  const period = readQualityPeriod(params);
  const update = (changes: Record<string, string | undefined>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      return next;
    });
  return { params, period, update };
}
