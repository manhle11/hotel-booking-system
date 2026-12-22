// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '../../../lib/axios';
import { PaymentMonitoringPage } from './payment-monitoring-page';
vi.mock('../../../lib/axios', () => ({ apiClient: { get: vi.fn() } }));
vi.mock('../../authentication/providers/auth-context', () => ({
  useAuth: () => ({ roles: ['MANAGER'] }),
}));
vi.setConfig({ testTimeout: 15000 });
let client: QueryClient;
const payment = {
  id: 'p1',
  bookingCode: 'ORD-01B647C27D3D4C7A9DC49F200001606E',
  paymentCode: 'PAY-20261118054709-697E1FD81934491996C83FB98C31D374',
  amount: 7200000,
  currency: 'VND',
  status: 'PENDING',
  createdAt: '2026-12-20T03:00:00Z',
  paidAt: null,
};
const event = {
  id: 'e1',
  eventId: '56104',
  gateway: 'MB',
  transferAmount: 7200000,
  paymentCode: payment.paymentCode,
  status: 'PROCESSED',
  attempts: 1,
  receivedAt: '2026-12-20T03:00:00Z',
  lastError: null,
};
const paged = (content: unknown[]) => ({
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
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  vi.mocked(apiClient.get).mockImplementation(async (url) => {
    let data: unknown;
    if (url === '/payment-monitoring/summary')
      data = {
        totalPayments: 25,
        successfulPayments: 20,
        totalWebhookEvents: 13,
        failedWebhookEvents: 0,
      };
    else if (url === '/payment-monitoring/payments') data = paged([payment]);
    else if (url === '/payment-monitoring/webhook-events') data = paged([event]);
    else if (url === '/payment-monitoring/webhook-events/e1')
      data = {
        ...event,
        eventType: 'TRANSFER',
        deduplicationKey: 'EVENT-56104',
        deduplicationStrategy: 'EVENT_ID',
        signatureValid: true,
        processedAt: event.receivedAt,
        payload: { gateway: 'MB' },
        safeHeaders: {},
      };
    else throw new Error('Unexpected request: ' + url);
    return { data: { data } } as never;
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});
function mount(path: string) {
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <MemoryRouter initialEntries={[path]}>
            <PaymentMonitoringPage />
          </MemoryRouter>
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}
it('keeps processed webhook and pending payment outcomes distinct and loads technical details by event id', async () => {
  mount('/payment-monitoring/webhook-events');
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  const drawer = await screen.findByRole('dialog');
  expect(await within(drawer).findByText('Chờ thanh toán')).toBeVisible();
  expect(within(drawer).getAllByText('Đã xử lý').length).toBeGreaterThan(0);
  expect(within(drawer).getByText(payment.paymentCode)).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledWith(
    '/payment-monitoring/payments',
    expect.objectContaining({ params: expect.objectContaining({ keyword: payment.paymentCode }) }),
  );
  expect(apiClient.get).toHaveBeenCalledWith('/payment-monitoring/webhook-events/e1');
  expect(screen.queryByRole('tab')).toBeNull();
});
it('looks up webhook events using the selected full payment code and opens the related route', async () => {
  mount('/payment-monitoring/payments');
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText(payment.paymentCode)).toBeVisible();
  await waitFor(() =>
    expect(apiClient.get).toHaveBeenCalledWith(
      '/payment-monitoring/webhook-events',
      expect.objectContaining({
        params: expect.objectContaining({ keyword: payment.paymentCode }),
      }),
    ),
  );
  fireEvent.click(within(drawer).getByRole('button', { name: 'Xem nhật ký liên quan' }));
  expect(await screen.findByRole('heading', { name: 'Nhật ký webhook' })).toBeVisible();
  expect(screen.getByPlaceholderText('Event hoặc mã thanh toán')).toHaveValue(payment.paymentCode);
});
