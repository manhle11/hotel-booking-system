// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QualityAspectPage } from './quality-aspect-page';
import {
  qualityApi,
  qualityOperations,
  type AspectSummary,
  type TicketRecord,
} from './quality-data';

const period = { from: '2026-11-18', to: '2026-12-17' };
const clean: AspectSummary = {
  code: 'ROOMS#CLEANLINESS',
  label: 'Vệ sinh – Phòng',
  departmentId: 'housekeeping',
  departmentName: 'Buồng phòng',
  critical: true,
  pos: 2,
  neg: 5,
  neu: 0,
  score: -3 / 7,
  openTickets: 2,
  inProgressTickets: 1,
  overdueTickets: 1,
};
const service: AspectSummary = {
  ...clean,
  code: 'SERVICE#GENERAL',
  label: 'Chung – Dịch vụ',
  departmentId: 'frontdesk',
  departmentName: 'Lễ tân',
  neg: 9,
  openTickets: 0,
  inProgressTickets: 0,
  overdueTickets: 0,
};
const food: AspectSummary = {
  ...clean,
  code: 'FOOD&DRINKS#STYLE&OPTIONS',
  label: 'Đa dạng món – Ăn uống',
  neg: 0,
  pos: 0,
  score: null,
  openTickets: 0,
  inProgressTickets: 0,
  overdueTickets: 0,
};
const rows = [clean, food, service];
const ticket: TicketRecord = {
  id: 'ticket-1',
  code: 'QM-001',
  title: 'Vệ sinh lại nhà tắm tầng 3',
  reviewId: null,
  departmentId: clean.departmentId,
  aspectCode: clean.code,
  status: 'IN_PROGRESS',
  severity: 'HIGH',
  assigneeId: null,
  createdAt: '2026-10-01T00:00:00Z',
  slaDueAt: '2026-10-02T00:00:00Z',
  version: 0,
  contactNote: 'Trưởng ca buồng phòng',
  verificationNote: null,
  actionTaken: null,
  rootCause: null,
  guestReply: null,
  resolvedAt: null,
  dismissalReason: null,
};

function Location() {
  const location = useLocation();
  return (
    <output aria-label="Địa chỉ hiện tại">
      {location.pathname}
      {location.search}
    </output>
  );
}
function show(path = '/quality/aspects') {
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[`${path}?${new URLSearchParams(period)}`]}>
          <Location />
          <div className="qm-workspace">
            <Routes>
              <Route
                element={
                  <Outlet context={{ role: 'QM_MANAGER', departmentId: null, userId: 'manager' }} />
                }
              >
                <Route path="/quality/aspects/:code?" element={<QualityAspectPage />} />
              </Route>
            </Routes>
          </div>
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  );
  vi.spyOn(qualityOperations, 'aspectSummary').mockResolvedValue(rows);
  vi.spyOn(qualityOperations, 'aspect').mockImplementation(async (code) => ({
    aspect: { ...rows.find((row) => row.code === code)!, active: true },
    trend: [],
    reviews: [],
    rooms: [],
    tickets: [],
    impact: [],
  }));
  vi.spyOn(qualityApi, 'departments').mockResolvedValue([
    { id: clean.departmentId, code: 'HOUSEKEEPING', name: clean.departmentName, active: true },
    { id: service.departmentId, code: 'FRONT_DESK', name: service.departmentName, active: true },
  ]);
  vi.spyOn(qualityApi, 'catalog').mockResolvedValue(rows.map((row) => ({ ...row, active: true })));
  vi.spyOn(qualityApi, 'inbox').mockImplementation(async ({ aspect, page }) => ({
    content: [1, 2].map((index) => ({
      review: {
        id: `review-${index}`,
        text: `Phản ánh ${index} về ${aspect}`,
        roomNo: `30${index}`,
        source: 'MANUAL' as const,
        rating: 2,
        status: 'ANALYZED' as const,
        bookingId: null,
        stayDate: null,
        createdAt: '2026-12-10T00:00:00Z',
      },
      aspects: [],
      ticketStatuses: [],
    })),
    page,
    size: 15,
    totalElements: 2,
    totalPages: 1,
    first: true,
    last: true,
  }));
  vi.spyOn(qualityOperations, 'tickets').mockResolvedValue({
    content: [ticket],
    page: 0,
    size: 10,
    totalElements: 1,
    totalPages: 1,
    first: true,
    last: true,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('management by aspect', () => {
  it('opens the most complained-about aspect without a dropdown or a blank starting screen', async () => {
    show();
    expect(await screen.findByRole('heading', { name: service.label })).toBeInTheDocument();
    const directory = screen.getByRole('complementary', { name: 'Danh sách khía cạnh' });
    const links = within(directory).getAllByRole('link');
    expect(links[0]).toHaveAttribute('aria-current', 'page');
    expect(links[0]).toHaveTextContent(service.label);
    expect(links[1]).toHaveTextContent(clean.label);
    expect(within(directory).queryByText(food.label)).not.toBeInTheDocument();
    expect(qualityApi.inbox).toHaveBeenCalledWith(
      expect.objectContaining({ aspect: service.code, sentiment: 'NEGATIVE', ...period }),
      expect.any(AbortSignal),
    );
  });

  it('filters without accents, preserves dates and opens the selected aspect', async () => {
    show();
    await screen.findByRole('heading', { name: service.label });
    fireEvent.change(screen.getByRole('textbox', { name: 'Tìm khía cạnh' }), {
      target: { value: 've sinh' },
    });
    expect(await screen.findByRole('heading', { name: clean.label })).toBeInTheDocument();
    expect(screen.getByLabelText('Địa chỉ hiện tại')).toHaveTextContent('from=2026-11-18');
    expect(screen.getByLabelText('Địa chỉ hiện tại')).toHaveTextContent('q=ve+sinh');
  });

  it('passes multiple selected comments directly into the create-ticket dialog', async () => {
    show(`/quality/aspects/${encodeURIComponent(clean.code)}`);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn phản ánh phòng 301' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn phản ánh phòng 302' }));
    expect(await screen.findByText('Đã chọn 2 phản ánh')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tạo ticket chung' }));
    // Ant Design uses a shared test ID for Tabs and Modal; check the title inside the dialog.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Tạo ticket cho vấn đề cần xử lý')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText(/Đã chọn 2\/50/)).toBeInTheDocument());
    expect(within(dialog).getByRole('checkbox', { name: /Phòng 301/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Phòng 302/ })).toBeChecked();
  });

  it('keeps older unfinished work visible and provides a path back to its aspect', async () => {
    show(`/quality/aspects/${encodeURIComponent(clean.code)}`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ticket cần xử lý (3)' }));
    const link = await screen.findByRole('link', { name: ticket.title });
    expect(link).toHaveAttribute('href', expect.stringContaining('aspect=ROOMS%23CLEANLINESS'));
    expect(screen.getByText('Trưởng ca buồng phòng')).toBeInTheDocument();
    expect(qualityOperations.tickets).toHaveBeenCalledWith(
      { aspect: clean.code, activeOnly: true, page: 0, size: 10 },
      expect.any(AbortSignal),
    );
  });

  it('lets managers reveal aspects with no feedback instead of assigning them a zero score', async () => {
    show();
    await screen.findByRole('heading', { name: service.label });
    fireEvent.click(screen.getByText('Tất cả', { exact: true }));
    const directory = screen.getByRole('complementary', { name: 'Danh sách khía cạnh' });
    expect(await within(directory).findByText(food.label)).toBeInTheDocument();
    fireEvent.click(within(directory).getByText(food.label));
    expect(await screen.findByRole('heading', { name: food.label })).toBeInTheDocument();
    expect(screen.getByText('Chưa có điểm')).toBeInTheDocument();
  });
});
