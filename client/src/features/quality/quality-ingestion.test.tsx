// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { importQualityReviews, previewQualityImport, submitSurvey, verifySurvey } from './api';
import { PublicSurveyPage } from './public-survey-page';
import { QualityImportPage } from './quality-import-page';

vi.mock('./api', () => ({
  verifySurvey: vi.fn(),
  submitSurvey: vi.fn(),
  previewQualityImport: vi.fn(),
  importQualityReviews: vi.fn(),
}));

function showSurvey(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/s" element={<PublicSurveyPage />} />
        <Route path="/s/:token" element={<PublicSurveyPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('quality ingestion pages', () => {
  beforeEach(() => {
    vi.resetAllMocks();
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
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('reads the email fragment and submits feedback without authentication', async () => {
    const token = 'a'.repeat(43);
    vi.mocked(verifySurvey).mockResolvedValue({ available: true, topics: ['Vệ sinh'] });
    vi.mocked(submitSurvey).mockResolvedValue(undefined);
    showSurvey(`/s/#${token}`);

    fireEvent.click(await screen.findByRole('radio', { name: '5 sao' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vệ sinh' }));
    expect(screen.getByPlaceholderText('Chia sẻ về vệ sinh…')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Nhận xét'), { target: { value: 'Phòng sạch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đánh giá' }));

    expect(await screen.findByText('Cảm ơn bạn đã gửi đánh giá!')).toBeVisible();
    expect(verifySurvey).toHaveBeenCalledWith(token, expect.any(AbortSignal));
    expect(submitSurvey).toHaveBeenCalledWith(token, {
      rating: 5,
      text: 'Phòng sạch',
      lang: 'vi',
    });
  });

  it('does not call the API if the survey link has an invalid token', () => {
    showSurvey('/s/short');
    expect(screen.getByText('Liên kết đã hết hạn hoặc đã được sử dụng.')).toBeVisible();
    expect(verifySurvey).not.toHaveBeenCalled();
  });

  it('previews columns and saves the mapping only after confirmation', async () => {
    const queryClient = new QueryClient();
    const file = new File(['Nhận xét,Ngày\nSạch,2026-11-01\n'], 'reviews.csv', {
      type: 'text/csv',
    });
    vi.mocked(previewQualityImport).mockResolvedValue({
      columns: ['Nhận xét', 'Ngày'],
      rows: 1,
      suggestedMapping: { text: 0, review_date: 1 },
    });
    vi.mocked(importQualityReviews).mockResolvedValue(1);

    render(
      <QueryClientProvider client={queryClient}>
        <QualityImportPage />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Tệp CSV hoặc Excel'), { target: { files: [file] } });
    const confirm = await screen.findByRole('button', { name: 'Nhập đánh giá' });
    expect(vi.mocked(previewQualityImport).mock.calls[0]?.[0]).toBe(file);
    expect(importQualityReviews).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(importQualityReviews).toHaveBeenCalledWith(file, {
        text: 0,
        review_date: 1,
      }),
    );
    expect(await screen.findByText('Đã xử lý 1 bản ghi.')).toBeVisible();
  });
});
