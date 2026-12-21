// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  qualityApi,
  qualityOperations,
  type Aspect,
  type QualityScope,
  type Review,
  type TicketDetail,
} from './quality-data';
import { QualityOverviewPage } from './quality-overview-page';
import { QualityReviewsPage } from './quality-reviews-page';
import { QualityRoomCategoriesPage } from './quality-room-categories-page';
import { QualityRoomsPage } from './quality-rooms-page';
import { readQualityPeriod } from './quality-search';
import { QualityTicketDetailPage } from './quality-ticket-detail-page';
import { CreateQualityTicketDialog } from './quality-ticket-create';
import { QualityTicketsPage, TicketSla } from './quality-tickets-page';

const range = { from: '2026-01-01', to: '2026-01-31' };
const id = '10000000-0000-4000-8000-000000000001';
const departmentId = '20000000-0000-4000-8000-000000000001';
const scope: QualityScope = { userId: id, role: 'QM_MANAGER', departmentId: null };
const roomAspect: Aspect = {
  id,
  code: 'ROOMS#CLEANLINESS',
  label: 'Vệ sinh – Phòng',
  departmentId,
  sentiment: 'NEGATIVE',
  correctedSentiment: null,
  confidence: 0.62,
};
const review: Review = {
  id,
  source: 'MANUAL',
  text: 'Phòng còn bụi.',
  createdAt: '2026-01-18T02:00:00Z',
  rating: 2,
  status: 'ANALYZED',
  roomNo: '406',
  stayDate: '2026-01-17',
  bookingId: id,
};
const ticketDetail: TicketDetail = {
  ticket: {
    id,
    code: 'QM-337',
    title: 'Kiểm tra phòng',
    departmentId,
    status: 'OPEN',
    severity: 'HIGH',
    reviewId: id,
    aspectCode: roomAspect.code,
    createdAt: review.createdAt,
    slaDueAt: review.createdAt,
    version: 2,
    assigneeId: null,
    rootCause: null,
    actionTaken: null,
    dismissalReason: null,
    guestReply: null,
    resolvedAt: null,
  },
  review,
  events: [],
  allowedStatuses: ['IN_PROGRESS'],
  staffNames: {},
  departmentName: 'Lễ tân',
  suggestedDepartment: { id: 'housekeeping', name: 'Buồng phòng' },
  reviewAspect: roomAspect,
  canDismiss: true,
};

function CurrentLocation() {
  const { search } = useLocation();
  return <output aria-label="Bộ lọc URL">{search}</output>;
}

function show(path: string, currentScope = scope) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <CurrentLocation />
        <Routes>
          <Route element={<Outlet context={currentScope} />}>
            <Route path="/quality" element={<QualityOverviewPage />} />
            <Route path="/quality/reviews" element={<QualityReviewsPage />} />
            <Route path="/quality/rooms" element={<QualityRoomsPage />} />
            <Route path="/quality/room-categories" element={<QualityRoomCategoriesPage />} />
            <Route path="/quality/tickets/:id" element={<QualityTicketDetailPage />} />
            <Route path="/quality/tickets" element={<QualityTicketsPage />} />
            <Route
              path="/quality/create-ticket"
              element={
                <CreateQualityTicketDialog
                  period={range}
                  aspectCode={roomAspect.code}
                  close={() => {}}
                />
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('quality workspace', () => {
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
    vi.spyOn(qualityApi, 'catalog').mockResolvedValue([]);
    vi.spyOn(qualityApi, 'departments').mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('validates date pairs before requesting data and preserves shared dates', () => {
    expect(readQualityPeriod(new URLSearchParams(range))).toEqual(range);
    expect(
      readQualityPeriod(new URLSearchParams({ from: '2026-02-30', to: '2026-03-12' })).from,
    ).not.toBe('2026-02-30');
  });

  it('marks open tickets with less than four hours or an expired SLA', () => {
    const ticket = {
      id,
      departmentId,
      title: 'Kiểm tra phòng',
      code: 'QM-001',
      status: 'OPEN' as const,
      severity: 'HIGH' as const,
      slaDueAt: new Date(Date.now() + 3.5 * 3600_000).toISOString(),
      reviewId: null,
      aspectCode: null,
      createdAt: review.createdAt,
    };
    const { rerender } = render(<TicketSla ticket={ticket} />);
    expect(screen.getByText(/Còn 3 giờ/)).toHaveClass('qm-negative');
    rerender(
      <TicketSla ticket={{ ...ticket, slaDueAt: new Date(Date.now() - 60_000).toISOString() }} />,
    );
    expect(screen.getByText(/Quá hạn/)).toHaveClass('qm-negative');
    rerender(<TicketSla ticket={{ ...ticket, status: 'RESOLVED' }} />);
    expect(screen.getByText('Đã xử lý')).toBeVisible();
  });

  it('starts processing without requiring optional fields', async () => {
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue(ticketDetail);
    const patch = vi.spyOn(qualityOperations, 'patchTicket').mockResolvedValue(ticketDetail.ticket);
    show(`/quality/tickets/${id}`);
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Trạng thái xử lý' }));
    fireEvent.click(
      await screen.findByText('Đang xử lý', { selector: '.ant-select-item-option-content' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lưu xử lý' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(id, expect.objectContaining({ status: 'IN_PROGRESS' })),
    );
    expect(screen.queryByLabelText('Đầu mối liên hệ (tùy chọn)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nguyên nhân gốc (tùy chọn)')).not.toBeInTheDocument();
    expect(screen.queryByText('Gợi ý các bước xử lý')).not.toBeInTheDocument();
  });

  it('requires a handling result before completing a ticket', async () => {
    const detail = {
      ...ticketDetail,
      ticket: { ...ticketDetail.ticket, status: 'IN_PROGRESS' as const },
      allowedStatuses: ['RESOLVED' as const],
    };
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue(detail);
    vi.spyOn(qualityOperations, 'assignees').mockResolvedValue([]);
    const patch = vi.spyOn(qualityOperations, 'patchTicket').mockResolvedValue(detail.ticket);
    show(`/quality/tickets/${id}`);
    const status = await screen.findByRole('combobox', { name: 'Trạng thái xử lý' });
    fireEvent.mouseDown(status);
    fireEvent.click(
      await screen.findByText('Đã xử lý', { selector: '.ant-select-item-option-content' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lưu xử lý' }));
    expect(
      await screen.findByText('Nhập kết quả xử lý trước khi hoàn tất ticket.'),
    ).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Kết quả xử lý'), {
      target: { value: 'Đã kiểm tra thực tế, đạt yêu cầu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu xử lý' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          status: 'RESOLVED',
          actionTaken: 'Đã kiểm tra thực tế, đạt yêu cầu',
        }),
      ),
    );
    expect(screen.getByText(/không xóa đánh giá cũ và không tự tăng điểm/)).toBeVisible();
  });

  it('shows staff the result without requiring them to update the workflow', async () => {
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue(ticketDetail);
    const assignees = vi.spyOn(qualityOperations, 'assignees');
    show(`/quality/tickets/${id}`, { ...scope, role: 'QM_STAFF', departmentId });
    expect(
      await screen.findByText('Quản lý cập nhật tiến độ sau khi trao đổi với bộ phận phụ trách.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Lưu xử lý' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gửi bình luận' })).not.toBeInTheDocument();
    expect(assignees).not.toHaveBeenCalled();
  });

  it('shows completed work read-only and reopens through a dedicated action', async () => {
    const done: TicketDetail = {
      ...ticketDetail,
      ticket: {
        ...ticketDetail.ticket,
        status: 'RESOLVED',
        version: 5,
        actionTaken: 'Đã thông tắc và kiểm tra, nước thoát bình thường.',
        resolvedAt: '2026-12-18T04:00:00Z',
      },
      allowedStatuses: ['IN_PROGRESS'],
      canDismiss: false,
      events: [
        {
          id: 'event-done',
          actorId: id,
          type: 'STATUS_CHANGED',
          payload: { from: 'IN_PROGRESS', to: 'RESOLVED' },
          createdAt: '2026-12-18T04:00:00Z',
        },
      ],
      staffNames: { [id]: 'Quản lý kiểm thử' },
    };
    const progress: TicketDetail = {
      ...done,
      ticket: {
        ...done.ticket,
        status: 'IN_PROGRESS',
        version: 6,
        actionTaken: null,
        resolvedAt: null,
      },
      allowedStatuses: ['RESOLVED'],
    };
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValueOnce(done).mockResolvedValue(progress);
    const patch = vi.spyOn(qualityOperations, 'patchTicket').mockResolvedValue(progress.ticket);
    show(`/quality/tickets/${id}`);
    expect(await screen.findByText(done.ticket.actionTaken!)).toBeInTheDocument();
    expect(screen.getByText('Quản lý kiểm thử', { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText('18/12/2026 11:00', { exact: true, selector: 'dd' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Trạng thái xử lý' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu xử lý' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Bình luận')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mở lại xử lý' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(id, { version: 5, status: 'IN_PROGRESS' }),
    );
    expect(await screen.findByRole('button', { name: 'Lưu xử lý' })).toBeInTheDocument();
    expect(screen.getByLabelText('Kết quả xử lý')).toHaveValue('');
  });

  it('keeps completed tickets read-only for assigned staff', async () => {
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue({
      ...ticketDetail,
      ticket: { ...ticketDetail.ticket, status: 'RESOLVED', actionTaken: 'Đã khắc phục.' },
      allowedStatuses: [],
      canDismiss: false,
    });
    show(`/quality/tickets/${id}`, { ...scope, role: 'QM_STAFF', departmentId });
    expect(await screen.findByText('Đã khắc phục.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mở lại xử lý' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu xử lý' })).not.toBeInTheDocument();
  });

  it('groups selected complaints across pages in one concrete ticket', async () => {
    vi.spyOn(qualityApi, 'catalog').mockResolvedValue([
      { ...roomAspect, active: true, critical: true },
    ]);
    vi.spyOn(qualityApi, 'departments').mockResolvedValue([
      { id: departmentId, code: 'HOUSEKEEPING', name: 'Buồng phòng', active: true },
    ]);
    vi.spyOn(qualityApi, 'inbox').mockImplementation(async ({ page }) => ({
      content: [
        {
          review: page ? { ...review, id: departmentId, text: 'Nhà tắm chưa sạch.' } : review,
          aspects: [roomAspect],
          ticketStatuses: [],
        },
      ],
      totalElements: 16,
      totalPages: 2,
      size: 15,
      page,
      first: page === 0,
      last: page === 1,
    }));
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue(ticketDetail);
    vi.spyOn(qualityOperations, 'assignees').mockResolvedValue([]);
    const create = vi.spyOn(qualityApi, 'createTicket').mockResolvedValue(ticketDetail.ticket);
    show('/quality/create-ticket');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Kiểm tra vệ sinh nhà tắm' }),
    );
    expect(within(dialog).getByLabelText('Vấn đề cần xử lý')).toHaveValue(
      'Kiểm tra vệ sinh nhà tắm',
    );
    expect(within(dialog).queryByLabelText('Đầu mối liên hệ (tùy chọn)')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/^Bộ phận phụ trách:/)).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /Phòng còn bụi/ }));
    fireEvent.click(within(dialog).getByTitle('Next Page'));
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /Nhà tắm chưa sạch/ }));
    await waitFor(() => expect(within(dialog).getByText(/Đã chọn 2\/50/)).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo ticket' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Kiểm tra vệ sinh nhà tắm',
          aspectCode: roomAspect.code,
          departmentId,
          reviewIds: [id, departmentId],
          slaDueAt: expect.any(String),
        }),
      ),
    );
    expect(create.mock.calls[0][0]).not.toHaveProperty('contactNote');
    expect(await screen.findByRole('heading', { name: 'Xử lý ticket' })).toBeVisible();
  });

  it.each([16, 51])(
    'selects complaints across pages with the 50-review limit (%i reviews)',
    async (total) => {
      const content = Array.from({ length: total }, (_, index) => ({
        review: { ...review, id: `review-${index}`, text: `Phản ánh vệ sinh ${index}` },
        aspects: [roomAspect],
        ticketStatuses: [],
      }));
      vi.spyOn(qualityApi, 'catalog').mockResolvedValue([
        { ...roomAspect, active: true, critical: true },
      ]);
      vi.spyOn(qualityApi, 'inbox').mockImplementation(async ({ page }) => ({
        content: content.slice(page * 15, (page + 1) * 15),
        totalElements: total,
        totalPages: Math.ceil(total / 15),
        size: 15,
        page,
        first: page === 0,
        last: (page + 1) * 15 >= total,
      }));
      vi.spyOn(qualityOperations, 'ticket').mockResolvedValue(ticketDetail);
      vi.spyOn(qualityOperations, 'assignees').mockResolvedValue([]);
      const create = vi.spyOn(qualityApi, 'createTicket').mockResolvedValue(ticketDetail.ticket);
      show('/quality/create-ticket');
      const dialog = await screen.findByRole('dialog');
      const all = await within(dialog).findByRole('checkbox', {
        name: total > 50 ? 'Chọn tối đa 50 phản ánh' : 'Chọn tất cả phản ánh',
      });
      fireEvent.click(all);
      const limit = Math.min(total, 50);
      await waitFor(() =>
        expect(within(dialog).getByText(new RegExp(`Đã chọn ${limit}/50`))).toBeInTheDocument(),
      );
      expect(all).toBeChecked();
      fireEvent.click(within(dialog).getByRole('checkbox', { name: /Phản ánh vệ sinh 0/ }));
      await waitFor(() => expect(all).toBePartiallyChecked());
      fireEvent.click(within(dialog).getByRole('button', { name: 'Bỏ chọn tất cả' }));
      await waitFor(() => expect(within(dialog).getByText(/Đã chọn 0\/50/)).toBeInTheDocument());
      expect(all).not.toBeChecked();
      fireEvent.click(all);
      await waitFor(() => expect(all).toBeChecked());
      fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra vệ sinh nhà tắm' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo ticket' }));
      await waitFor(() => expect(create).toHaveBeenCalled());
      const ids = create.mock.calls[0][0].reviewIds!;
      expect(ids).toHaveLength(limit);
      expect(new Set(ids).size).toBe(limit);
      expect(ids).toContain(`review-${limit - 1}`);
      expect(ids).not.toContain('review-50');
      expect(await screen.findByRole('heading', { name: 'Xử lý ticket' })).toBeInTheDocument();
    },
  );

  it('browses and searches related reviews without losing an unsaved handling result', async () => {
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue({
      ...ticketDetail,
      ticket: { ...ticketDetail.ticket, status: 'IN_PROGRESS' },
      allowedStatuses: ['RESOLVED'],
      relatedReviews: [
        { ...review, id: 'r1', roomNo: '301', text: 'Nhà tắm đọng nước.' },
        { ...review, id: 'r2', roomNo: '302', text: 'Khăn còn bụi.' },
        { ...review, id: 'r3', roomNo: '303', text: 'Thiết bị hỏng.' },
      ],
    });
    show(`/quality/tickets/${id}`);
    const panel = await screen.findByRole('region', { name: 'Review liên quan' });
    expect(within(panel).getByText('Nhà tắm đọng nước.')).toBeInTheDocument();
    expect(within(panel).queryByText('Khăn còn bụi.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kết quả xử lý'), {
      target: { value: 'Đang kiểm tra' },
    });
    fireEvent.click(within(panel).getByTitle('Next Page'));
    expect(await within(panel).findByText('Khăn còn bụi.')).toBeInTheDocument();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Tìm review liên quan' }), {
      target: { value: 'thiet bi' },
    });
    expect(await within(panel).findByText('Thiết bị hỏng.')).toBeInTheDocument();
    expect(screen.getByLabelText('Kết quả xử lý')).toHaveValue('Đang kiểm tra');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Tìm review liên quan' }), {
      target: { value: 'không tồn tại' },
    });
    expect(await within(panel).findByText('Không tìm thấy review phù hợp.')).toBeInTheDocument();
    expect(screen.getByLabelText('Kết quả xử lý')).toHaveValue('Đang kiểm tra');
  });

  it('uses three board columns and requests completed tickets together', async () => {
    const tickets = vi.spyOn(qualityOperations, 'tickets').mockResolvedValue({
      content: [],
      totalElements: 0,
      totalPages: 0,
      page: 0,
      size: 12,
      first: true,
      last: true,
    });
    show('/quality/tickets');
    expect(await screen.findByRole('heading', { name: 'Mới 0' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Đang xử lý 0' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Đã xử lý 0' })).toBeVisible();
    expect(tickets).toHaveBeenCalledTimes(3);
    expect(tickets.mock.calls.map(([filter]) => filter.status)).toEqual([
      'OPEN',
      'IN_PROGRESS',
      'RESOLVED',
    ]);
  });

  it('confirms label errors without inventing a handling result', async () => {
    const reason = 'Khách khen vệ sinh phòng tắm.';
    const closed = { ...ticketDetail.ticket, status: 'CLOSED' as const, dismissalReason: reason };
    vi.spyOn(qualityOperations, 'ticket')
      .mockResolvedValueOnce(ticketDetail)
      .mockResolvedValue({
        ...ticketDetail,
        ticket: closed,
        allowedStatuses: ['IN_PROGRESS'],
        canDismiss: false,
      });
    vi.spyOn(qualityOperations, 'assignees').mockResolvedValue([]);
    const dismiss = vi.spyOn(qualityOperations, 'dismissTicket').mockResolvedValue(closed);
    show(`/quality/tickets/${id}`);

    expect(screen.queryByText('Gợi ý các bước xử lý')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Đóng do nhãn sai' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Đóng do nhãn sai')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đóng' }));
    expect(await within(dialog).findByText('Nhập lý do xác nhận nhãn sai.')).toBeInTheDocument();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Lý do đóng'), { target: { value: reason } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đóng' }));
    expect(await screen.findByText('Lý do đóng', { selector: '.ant-alert-title' })).toBeVisible();
    expect(screen.getByText(reason, { selector: '.ant-alert-description' })).toBeVisible();
    expect(dismiss).toHaveBeenCalledWith(id, { version: 2, reason, correction: undefined });
  });

  it('keeps the regular processing form for a low-rating ticket without offering label dismissal', async () => {
    vi.spyOn(qualityOperations, 'ticket').mockResolvedValue({
      ...ticketDetail,
      ticket: { ...ticketDetail.ticket, aspectCode: null },
      reviewAspect: null,
      canDismiss: false,
    });
    vi.spyOn(qualityOperations, 'assignees').mockResolvedValue([]);
    show(`/quality/tickets/${id}`);

    expect(await screen.findByRole('button', { name: 'Lưu xử lý' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Đóng do nhãn sai' })).not.toBeInTheDocument();
  });

  it('groups physical rooms by floor and flags only rooms that need inspection', async () => {
    const dirtyRoom = {
      roomId: id,
      roomNo: '405',
      floor: 4,
      pos: 0,
      neg: 3,
      neu: 0,
      score: -1,
      complaints30Days: 3,
      needsInspection: true,
    };
    vi.spyOn(qualityOperations, 'rooms').mockResolvedValue([
      dirtyRoom,
      {
        ...dirtyRoom,
        roomId: departmentId,
        roomNo: '101',
        floor: 1,
        score: null,
        complaints30Days: 0,
        needsInspection: false,
      },
    ]);
    show('/quality/rooms?from=2026-01-01&to=2026-01-31');
    expect(await screen.findByRole('heading', { name: 'Tầng 4' })).toBeVisible();
    const room = screen.getByText('Phòng 405').closest('li');
    expect(room).toHaveClass('qm-negative');
    expect(room).toHaveTextContent('Cần kiểm tra');
    expect(screen.getByText('Phòng 101').closest('li')).toHaveTextContent('Chưa có điểm');
    expect(screen.getAllByText('Cần kiểm tra', { exact: true })).toHaveLength(1);
  });

  it('shows category sentiment, review counts and the top issue for the selected period', async () => {
    const superior = {
      categoryId: id,
      name: 'Superior',
      reviews: 12,
      positivePercent: 82.5,
      topIssue: 'Vệ sinh – Phòng',
    };
    const categories = vi
      .spyOn(qualityOperations, 'roomCategories')
      .mockResolvedValueOnce([
        superior,
        {
          categoryId: departmentId,
          name: 'Suite',
          reviews: 0,
          positivePercent: null,
          topIssue: null,
        },
        {
          categoryId: 'standard',
          name: 'Standard',
          reviews: 5,
          positivePercent: 42.5,
          topIssue: 'Tiện nghi phòng',
        },
      ])
      .mockResolvedValueOnce([superior])
      .mockResolvedValueOnce([]);

    show('/quality/room-categories?from=2026-01-01&to=2026-01-31');
    const bar = await screen.findByRole('progressbar', { name: 'Tỷ lệ tích cực của Superior' });
    expect(bar).toHaveAttribute('value', '82.5');
    const rowNames = () => screen.getAllByRole('rowheader').map((row) => row.textContent);
    expect(rowNames()).toEqual(['Standard', 'Superior', 'Suite']);
    const row = screen.getByRole('row', { name: /Superior/ });
    expect(within(row).getByRole('cell', { name: '12' })).toBeVisible();
    expect(within(row).getByText('Vệ sinh – Phòng')).toBeVisible();
    expect(screen.getByText('Chưa có dữ liệu cảm xúc')).toBeVisible();
    expect(categories).toHaveBeenCalledWith(range, expect.any(AbortSignal));

    fireEvent.change(screen.getByRole('combobox', { name: 'Sắp xếp' }), {
      target: { value: 'highest' },
    });
    expect(rowNames()).toEqual(['Superior', 'Standard', 'Suite']);
    fireEvent.click(screen.getByRole('radio', { name: 'Dưới 80%' }));
    expect(rowNames()).toEqual(['Standard']);
    expect(categories).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '90 ngày' }));
    expect(await screen.findByText('Không có hạng phòng phù hợp với bộ lọc.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả' }));
    expect(rowNames()).toEqual(['Superior']);

    fireEvent.click(screen.getByRole('button', { name: '180 ngày' }));
    expect(await screen.findByText('Chưa có hạng phòng để thống kê.')).toBeVisible();
    expect(categories).toHaveBeenCalledTimes(3);
  });

  it('opens the room comments in place and keeps the room when reading review details', async () => {
    const room = {
      roomId: id,
      roomNo: '406',
      floor: 4,
      pos: 1,
      neg: 1,
      neu: 0,
      score: 0,
      complaints30Days: 1,
      needsInspection: false,
    };
    vi.spyOn(qualityOperations, 'rooms').mockResolvedValue([room]);
    const inbox = vi.spyOn(qualityApi, 'inbox').mockResolvedValue({
      content: [{ review, aspects: [roomAspect], ticketStatuses: ['OPEN'] }],
      page: 0,
      size: 15,
      totalElements: 1,
      totalPages: 1,
      first: true,
      last: true,
    });
    vi.spyOn(qualityApi, 'detail').mockResolvedValue({
      review,
      aspects: [roomAspect],
      tickets: [],
      bookingCode: 'BK-ROOM-406',
      replyDraft: { text: null, version: 0, savedAt: null },
    });
    show('/quality/rooms?from=2026-01-01&to=2026-01-31');
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bình luận phòng 406' }));
    const drawer = await screen.findByRole('dialog', { name: 'Bình luận phòng 406' });
    expect(await within(drawer).findByText(review.text)).toBeVisible();
    expect(within(drawer).getByText('Độ tin cậy 62%')).toBeVisible();
    expect(within(drawer).getByText(/Cần xác nhận/)).toBeVisible();
    expect(inbox).toHaveBeenLastCalledWith(
      { ...range, roomId: id, page: 0 },
      expect.any(AbortSignal),
    );
    expect(screen.getByLabelText('Bộ lọc URL')).toHaveTextContent(`room=${id}`);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Xem chi tiết và ticket' }));
    // Ant Design reuses its title ID in NODE_ENV=test, so locate the nested drawer by its content.
    const booking = await screen.findByText('BK-ROOM-406');
    const detail = booking.closest('[role="dialog"]') as HTMLElement;
    expect(booking).toBeVisible();
    fireEvent.click(within(detail).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByText('BK-ROOM-406')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Bình luận phòng 406' })).toBeVisible();
    expect(screen.getByLabelText('Bộ lọc URL')).toHaveTextContent(`room=${id}`);
  });

  it('paginates room comments and restores the selected room from the URL', async () => {
    vi.spyOn(qualityOperations, 'rooms').mockResolvedValue([
      {
        roomId: id,
        roomNo: '406',
        floor: 4,
        pos: 1,
        neg: 1,
        neu: 0,
        score: 0,
        complaints30Days: 1,
        needsInspection: false,
      },
    ]);
    const inbox = vi.spyOn(qualityApi, 'inbox').mockResolvedValue({
      content: [{ review, aspects: [], ticketStatuses: [] }],
      page: 0,
      size: 15,
      totalElements: 16,
      totalPages: 2,
      first: true,
      last: false,
    });
    show(`/quality/rooms?from=2026-01-01&to=2026-01-31&room=${id}`);
    const drawer = await screen.findByRole('dialog', { name: 'Bình luận phòng 406' });
    expect(await within(drawer).findByText('16 bình luận trong kỳ')).toBeVisible();
    fireEvent.click(within(drawer).getByTitle('2'));
    await waitFor(() =>
      expect(inbox).toHaveBeenLastCalledWith(
        { ...range, roomId: id, page: 1 },
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByLabelText('Bộ lọc URL')).toHaveTextContent('roomPage=2');
  });

  it('retries failed room comments and explains an empty selected period', async () => {
    vi.spyOn(qualityOperations, 'rooms').mockResolvedValue([
      {
        roomId: id,
        roomNo: '406',
        floor: 4,
        pos: 0,
        neg: 0,
        neu: 0,
        score: null,
        complaints30Days: 0,
        needsInspection: false,
      },
    ]);
    const inbox = vi
      .spyOn(qualityApi, 'inbox')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        content: [],
        page: 0,
        size: 15,
        totalElements: 0,
        totalPages: 0,
        first: true,
        last: true,
      });
    show(`/quality/rooms?from=2026-01-01&to=2026-01-31&room=${id}`);
    const drawer = await screen.findByRole('dialog', { name: 'Bình luận phòng 406' });
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Thử lại' }));
    expect(
      await within(drawer).findByText(/Chưa có bình luận của phòng này trong kỳ/),
    ).toBeVisible();
    expect(inbox).toHaveBeenCalledTimes(2);
  });

  it('opens a heatmap value and links to an aspect and dates in the inbox', async () => {
    const current = {
      score: null,
      reviews: 0,
      negativePercent: 0,
      openTickets: 0,
      overdueTickets: 0,
    };
    vi.spyOn(qualityApi, 'dashboard').mockResolvedValue({
      current: { ...current, openTickets: 1 },
      previous: current,
      heatmap: [
        {
          day: '2026-01-12',
          aspect: roomAspect.code,
          label: roomAspect.label,
          departmentId,
          pos: 0,
          neg: 1,
          neu: 0,
          score: -1,
        },
      ],
      trend: [{ week: '2026-01-12', reviews: 0, score: null }],
      complaints: [],
      alerts: [],
    });
    show('/quality?from=2026-01-01&to=2026-01-31');
    const cell = await screen.findByRole('button', { name: /Vệ sinh – Phòng.*12\/01/ });
    expect(screen.getByText('+1 so với kỳ trước')).toBeVisible();
    fireEvent.click(cell);
    expect(await screen.findByRole('link', { name: /Xem review trong tuần/ })).toHaveAttribute(
      'href',
      '/quality/reviews?from=2026-01-12&to=2026-01-18&aspect=ROOMS%23CLEANLINESS',
    );
  });

  it('shows low confidence, ticket status, review details, and saves the URL search', async () => {
    const list = vi.spyOn(qualityApi, 'inbox').mockResolvedValue({
      content: [{ review, aspects: [roomAspect], ticketStatuses: ['OPEN'] }],
      page: 0,
      size: 15,
      totalElements: 1,
      totalPages: 1,
      first: true,
      last: true,
    });
    vi.spyOn(qualityApi, 'detail').mockResolvedValue({
      review,
      aspects: [roomAspect],
      tickets: [],
      bookingCode: 'BK-001',
      replyDraft: { text: null, version: 0, savedAt: null },
    });
    show('/quality/reviews?from=2026-01-01&to=2026-01-31');
    expect((await screen.findByText(/Cần xác nhận/)).closest('.ant-tag')).toHaveClass(
      'qm-uncertain',
    );
    expect(screen.getByText('Mới')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Xem review/ }));
    expect(await screen.findByText('BK-001')).toBeVisible();
    expect(screen.getByText('Độ tin cậy 62%')).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: 'Tìm theo nội dung' }), {
      target: { value: 'bụi' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tìm' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'bụi', page: 0, ...range }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByLabelText('Bộ lọc URL')).toHaveTextContent('q=b%E1%BB%A5i');
  });
});
