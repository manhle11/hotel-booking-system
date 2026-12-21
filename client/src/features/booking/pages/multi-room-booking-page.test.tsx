// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBookingOrder } from '../api/booking-order-api';
import { getAddOns } from '../api/catalog-api';
import { MultiRoomBookingPage } from './multi-room-booking-page';

vi.mock('@components/layout/MainHeader', () => ({ MainHeader: () => null }));
vi.mock('@components/layout/MainFooter', () => ({ MainFooter: () => null }));
vi.mock('@components/booking/BookingSteps', () => ({ BookingSteps: () => null }));
let session: {
  user: { id: string; fullName: string; email: string; phone: string | null };
} | null = null;
vi.mock('@features/authentication/providers/auth-context', () => ({
  useAuth: () => ({ session }),
}));
vi.mock('../api/catalog-api', () => ({ getAddOns: vi.fn().mockResolvedValue([]) }));
vi.mock('../api/booking-order-api', () => ({ createBookingOrder: vi.fn() }));
vi.mock('@features/room', () => ({
  searchAvailableRoomTypes: vi.fn().mockResolvedValue({
    content: [
      {
        id: 'deluxe',
        name: 'Deluxe',
        roomTotal: 2000,
        totalNights: 2,
        adultCapacity: 2,
        childCapacity: 1,
        maxGuests: 3,
        availableRooms: 2,
      },
      {
        id: 'suite',
        name: 'Suite',
        roomTotal: 3000,
        totalNights: 2,
        adultCapacity: 3,
        childCapacity: 1,
        maxGuests: 3,
        availableRooms: 1,
      },
    ],
  }),
}));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});
beforeEach(() => {
  vi.clearAllMocks();
  session = null;
});
afterEach(cleanup);

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/bookings/new?checkIn=2026-11-10&checkOut=2026-11-12']}>
            <Routes>
              <Route path="/bookings/new" element={<MultiRoomBookingPage />} />
              <Route path="/booking-orders/:orderId" element={<div>Chi tiết đơn đã tạo</div>} />
            </Routes>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

describe('multi-room checkout', () => {
  it('automatically prices meal quantities, blocks invalid days and sends only booking data', async () => {
    vi.mocked(getAddOns).mockResolvedValueOnce([
      {
        id: 'breakfast',
        code: 'BREAKFAST_BUFFET',
        name: 'Buffet sáng',
        price: 250000,
        quantityUnit: 'SERVING',
      },
    ]);
    vi.mocked(createBookingOrder).mockResolvedValue({ orderId: 'meal-order' } as Awaited<
      ReturnType<typeof createBookingOrder>
    >);
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '1' },
    });
    await screen.findByText('Dịch vụ bổ sung cho phòng 1');
    fireEvent.click(screen.getByText('Dịch vụ bổ sung cho phòng 1'));
    const total = screen.getByRole('spinbutton', { name: 'Buffet sáng phòng 1' });
    expect(total).toHaveValue('0');
    expect(total).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Áp dụng số suất' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số người dùng bữa' }), {
      target: { value: '2' },
    });
    expect(total).toHaveValue('4');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số ngày dùng bữa' }), {
      target: { value: '4' },
    });
    expect(total).toHaveValue('0');
    expect(screen.getByRole('button', { name: 'Giữ 1 phòng và tiếp tục' })).toBeDisabled();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số ngày dùng bữa' }), {
      target: { value: '3' },
    });
    expect(total).toHaveValue('6');
    expect(screen.getByRole('heading', { name: /1\.502\.000/ })).toBeInTheDocument();
    // Reordering room groups must preserve each room's meal inputs and quantity.
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số phòng Suite' }), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByText('Dịch vụ bổ sung cho phòng 1'));
    fireEvent.click(screen.getByText('Dịch vụ bổ sung cho phòng 2'));
    expect(screen.getByRole('spinbutton', { name: 'Buffet sáng phòng 1' })).toHaveValue('0');
    expect(screen.getByRole('spinbutton', { name: 'Buffet sáng phòng 2' })).toHaveValue('6');
    expect(screen.getAllByRole('spinbutton', { name: 'Số người dùng bữa' })[1]).toHaveValue('2');
    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Khách UAT' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'uat@example.test' } });
    fireEvent.change(screen.getByLabelText('Số CCCD'), {
      target: { value: '012345678901' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 2 phòng và tiếp tục' }));
    await waitFor(() => expect(createBookingOrder).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createBookingOrder).mock.calls[0][0].rooms).toEqual([
      { roomTypeId: 'suite', adults: 1, children: 0, addOns: [] },
      {
        roomTypeId: 'deluxe',
        adults: 1,
        children: 0,
        addOns: [{ addOnServiceId: 'breakfast', quantity: 6 }],
      },
    ]);
  });

  it('submits two Deluxe rooms and one Suite with one contact and individual occupancies', async () => {
    vi.mocked(createBookingOrder).mockResolvedValue({ orderId: 'created-order' } as Awaited<
      ReturnType<typeof createBookingOrder>
    >);
    mount();
    const deluxe = await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' });
    fireEvent.change(deluxe, { target: { value: '2' } });
    fireEvent.blur(deluxe);
    const suite = screen.getByRole('spinbutton', { name: 'Số phòng Suite' });
    fireEvent.change(suite, { target: { value: '1' } });
    fireEvent.blur(suite);
    await screen.findByText('Phòng 3 · Suite');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Người lớn phòng 2' }), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Nguyễn Văn A' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'guest@example.test' } });
    fireEvent.change(screen.getByLabelText('Số CCCD'), {
      target: { value: '012345678901' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 3 phòng và tiếp tục' }));
    await waitFor(() => expect(createBookingOrder).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createBookingOrder).mock.calls[0][0]).toEqual({
      checkInDate: '2026-11-10',
      checkOutDate: '2026-11-12',
      guestInfo: {
        fullName: 'Nguyễn Văn A',
        email: 'guest@example.test',
        identityNumber: '012345678901',
        phone: undefined,
      },
      rooms: [
        { roomTypeId: 'deluxe', adults: 1, children: 0, addOns: [] },
        { roomTypeId: 'deluxe', adults: 2, children: 0, addOns: [] },
        { roomTypeId: 'suite', adults: 1, children: 0, addOns: [] },
      ],
    });
    expect(await screen.findByText('Chi tiết đơn đã tạo')).toBeInTheDocument();
  });

  it('filters letters from phone and CCCD, blocks short values, and preserves leading zeroes', async () => {
    vi.mocked(createBookingOrder).mockResolvedValue({ orderId: 'validated-order' } as Awaited<
      ReturnType<typeof createBookingOrder>
    >);
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Khách kiểm tra' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'guest@example.test' } });
    const phone = screen.getByLabelText('Số điện thoại');
    const identity = screen.getByLabelText('Số CCCD');
    fireEvent.change(phone, { target: { value: 'abc09def123' } });
    fireEvent.change(identity, { target: { value: 'abc001xyz234' } });
    expect(phone).toHaveValue('09123');
    expect(identity).toHaveValue('001234');
    expect(phone).toHaveAttribute('inputmode', 'numeric');
    expect(identity).toHaveAttribute('maxlength', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 1 phòng và tiếp tục' }));
    expect(await screen.findByText('Số CCCD phải gồm đúng 12 chữ số.')).toBeInTheDocument();
    expect(
      screen.getByText('Số di động cần đủ 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.'),
    ).toBeInTheDocument();
    expect(createBookingOrder).not.toHaveBeenCalled();
    fireEvent.change(phone, { target: { value: '0123456789' } });
    fireEvent.change(identity, { target: { value: '001234567890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 1 phòng và tiếp tục' }));
    await screen.findByText('Số di động cần đủ 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.');
    expect(createBookingOrder).not.toHaveBeenCalled();
    fireEvent.change(phone, { target: { value: '0912345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 1 phòng và tiếp tục' }));
    await waitFor(() => expect(createBookingOrder).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createBookingOrder).mock.calls[0][0].guestInfo).toMatchObject({
      phone: '0912345678',
      identityNumber: '001234567890',
    });
  });

  it('normalizes the profile phone without changing the profile, and allows editing before submission', async () => {
    session = {
      user: {
        id: 'guest-1',
        fullName: 'Khách hồ sơ',
        email: 'profile@example.test',
        phone: '+84 935 866 403',
      },
    };
    vi.mocked(createBookingOrder).mockResolvedValue({ orderId: 'profile-order' } as Awaited<
      ReturnType<typeof createBookingOrder>
    >);
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '1' },
    });
    const phone = screen.getByLabelText('Số điện thoại');
    expect(phone).toHaveValue('0935866403');
    fireEvent.change(phone, { target: { value: '0987654321' } });
    fireEvent.change(screen.getByLabelText('Số CCCD'), { target: { value: '001234567890' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giữ 1 phòng và tiếp tục' }));
    await waitFor(() => expect(createBookingOrder).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createBookingOrder).mock.calls[0][0].guestInfo.phone).toBe('0987654321');
    expect(session.user.phone).toBe('+84 935 866 403');
  });

  it('cleans pasted values before enforcing length limits and preserves the unselected digits', async () => {
    mount();
    const phone = screen.getByLabelText('Số điện thoại') as HTMLInputElement;
    const identity = screen.getByLabelText('Số CCCD') as HTMLInputElement;
    fireEvent.paste(phone, { clipboardData: { getData: () => '+84 935 866 403' } });
    fireEvent.paste(identity, { clipboardData: { getData: () => '001 234 abc 567 890' } });
    expect(phone).toHaveValue('0935866403');
    expect(identity).toHaveValue('001234567890');
    identity.setSelectionRange(3, 6);
    fireEvent.paste(identity, { clipboardData: { getData: () => '9999999999' } });
    expect(identity).toHaveValue('001999567890');
    fireEvent.change(phone, { target: { value: '0912345678901' } });
    fireEvent.change(identity, { target: { value: '00123456789012345' } });
    expect(phone).toHaveValue('0912345678');
    expect(identity).toHaveValue('001234567890');
  });

  it('requires an age per child and accepts age zero before allowing checkout', async () => {
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' }), {
      target: { value: '1' },
    });
    const childCount = screen.getByRole('spinbutton', { name: 'Trẻ em phòng 1' });
    fireEvent.change(childCount, { target: { value: '1' } });
    expect(screen.getByRole('button', { name: /Giữ 1 phòng/ })).toBeDisabled();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Tuổi trẻ em 1 phòng 1' }), {
      target: { value: '0' },
    });
    expect(screen.getByRole('button', { name: /Giữ 1 phòng/ })).toBeEnabled();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Tuổi trẻ em 1 phòng 1' }), {
      target: { value: '12' },
    });
    expect(screen.getByRole('button', { name: /Giữ 1 phòng/ })).toBeDisabled();
  });

  it('does not allow an order without any selected room', async () => {
    mount();
    await screen.findByRole('spinbutton', { name: 'Số phòng Deluxe' });
    expect(screen.getByRole('button', { name: /Giữ.*phòng và tiếp tục/ })).toBeDisabled();
    expect(createBookingOrder).not.toHaveBeenCalled();
  });
});
