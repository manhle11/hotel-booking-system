import { formatHotelDateTime } from '../../../utils/hotel-time';
export const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
export const formatTime = (value?: string | null) => (value ? formatHotelDateTime(value) : '—');
