// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  within,
  configure,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ConfigProvider } from 'antd';
import { RefundRequestsPage } from './refund-requests-page';
import { getPendingRefunds, confirmRefund, supplyRefundDestination } from '../api/refund-api';
import type { RefundRequest } from '../types/refund';
vi.mock('../api/refund-api', () => ({
  getPendingRefunds: vi.fn(),
  confirmRefund: vi.fn(),
  supplyRefundDestination: vi.fn(),
}));
vi.setConfig({ testTimeout: 20000 });
configure({ defaultHidden: true });
let client: QueryClient;
const record: RefundRequest = {
  refundId: 'refund-1',
  bookingCode: 'ORD-ONE',
  paymentCode: 'PAY-1',
  amount: 200000,
  currency: 'VND',
  reason: 'Trả phòng sớm',
  status: 'PENDING',
  bankReference: null,
  requestedAt: '2026-09-08T03:00:00Z',
  refundedAt: null,
  bankName: 'Vietcombank',
  accountHolderName: 'NGUYEN VAN A',
  accountNumber: '00123456789',
  refundMethod: 'BANK_TRANSFER',
};
const paged = (content: RefundRequest[]) => ({
  content,
  page: 0,
  size: 10,
  totalElements: content.length,
  totalPages: 1,
  first: true,
  last: true,
});
beforeEach(() => {
  vi.clearAllMocks();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  vi.mocked(getPendingRefunds).mockResolvedValue(paged([record]));
  vi.mocked(confirmRefund).mockResolvedValue({ ...record, status: 'SUCCESS' });
});
afterEach(() => {
  cleanup();
  client.clear();
});
function mount() {
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <RefundRequestsPage />
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}
it('shows the exact recipient and requires reference, reconciliation and final review for a single refund', async () => {
  mount();
  expect(await screen.findByText('00123456789')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xử lý' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Vietcombank')).toBeVisible();
  expect(within(drawer).getByText('NGUYEN VAN A')).toBeVisible();
  expect(within(drawer).getByText('00123456789')).toBeVisible();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Xác nhận đã chuyển tiền' }));
  expect(await within(drawer).findByText('Vui lòng nhập mã tham chiếu ngân hàng')).toBeVisible();
  expect(confirmRefund).not.toHaveBeenCalled();
  fireEvent.change(within(drawer).getByLabelText('Mã tham chiếu ngân hàng'), {
    target: { value: '  BANK-REF-01  ' },
  });
  fireEvent.click(within(drawer).getByRole('checkbox'));
  fireEvent.click(within(drawer).getByRole('button', { name: 'Xác nhận đã chuyển tiền' }));
  const review = await screen.findByText('Xác nhận đã chuyển tiền?', {
    selector: '.ant-modal-confirm-title',
  });
  const dialog = review.closest('.ant-modal-confirm')!;
  expect(within(dialog as HTMLElement).getByText('00123456789')).toBeInTheDocument();
  expect(within(dialog as HTMLElement).getByText('200.000 ₫')).toBeInTheDocument();
  expect(confirmRefund).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog as HTMLElement).getByRole('button', {
      name: 'Xác nhận đã chuyển tiền',
      hidden: true,
    }),
  );
  await waitFor(() =>
    expect(confirmRefund).toHaveBeenCalledExactlyOnceWith('refund-1', 'BANK-REF-01'),
  );
});
it('groups only the displayed page and counts pending amounts separately from successful refunds', async () => {
  vi.mocked(getPendingRefunds).mockResolvedValue(
    paged([
      record,
      { ...record, refundId: 'refund-2', amount: 350000 },
      { ...record, refundId: 'refund-3', amount: 900000, status: 'SUCCESS' },
    ]),
  );
  mount();
  const region = await screen.findByLabelText('Nhóm hoàn ORD-ONE', { selector: 'section' });
  expect(within(region).getAllByText('Xử lý', { selector: 'button span' })).toHaveLength(2);
  expect(within(region).getByText('Chi tiết', { selector: 'button span' })).toBeVisible();
  const scope = region.querySelector('.refund-group__header')!;
  expect(scope).toHaveTextContent('3 khoản trên trang');
  expect(scope).toHaveTextContent('550.000 ₫');
  fireEvent.click(within(region).getByText('Chi tiết', { selector: 'button span' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).queryByRole('button', { name: 'Xác nhận đã chuyển tiền' })).toBeNull();
});
it('offers destination capture only when missing and prevents confirming without full bank information', async () => {
  vi.mocked(getPendingRefunds).mockResolvedValue(
    paged([
      {
        ...record,
        bankName: null,
        accountHolderName: null,
        accountNumber: null,
        refundMethod: null,
      },
    ]),
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Xử lý' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Chưa đủ thông tin người nhận')).toBeVisible();
  expect(within(drawer).getByRole('button', { name: 'Lưu tài khoản nhận hoàn' })).toBeDisabled();
  expect(within(drawer).queryByRole('button', { name: 'Xác nhận đã chuyển tiền' })).toBeNull();
  expect(supplyRefundDestination).not.toHaveBeenCalled();
});
it('sends refund filters to the server with pending as default', async () => {
  mount();
  await screen.findByRole('button', { name: 'Xử lý' });
  expect(getPendingRefunds).toHaveBeenCalledWith(
    0,
    10,
    undefined,
    expect.objectContaining({ status: 'PENDING' }),
  );
  fireEvent.change(screen.getByPlaceholderText('Mã đơn, giao dịch hoặc người nhận'), {
    target: { value: 'ORD-ONE' },
  });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Lọc trạng thái hoàn tiền' }));
  fireEvent.click(
    await screen.findByText('Tất cả trạng thái', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(getPendingRefunds).toHaveBeenLastCalledWith(
      0,
      10,
      undefined,
      expect.objectContaining({ status: 'ALL', keyword: 'ORD-ONE' }),
    ),
  );
});
