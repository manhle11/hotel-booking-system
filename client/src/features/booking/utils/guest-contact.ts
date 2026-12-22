export const VIETNAM_MOBILE_PATTERN = /^0[35789][0-9]{8}$/;
export const CCCD_PATTERN = /^[0-9]{12}$/;

export function digitsOnly(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

export function normalizeBookingPhone(value: string | null | undefined): string {
  const compact = (value ?? '').replace(/[\s().-]/g, '');
  return digitsOnly(compact.replace(/^(?:\+84|0084)/, '0'));
}
