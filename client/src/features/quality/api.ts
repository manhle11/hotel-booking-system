import { apiClient, publicApiClient } from '../../lib/axios';
import type { ApiResponse } from '../../types/api';

export interface SurveyForm {
  available: boolean;
  topics: string[];
}

export const verifySurvey = async (token: string, signal: AbortSignal) => {
  const response = await publicApiClient.get<ApiResponse<SurveyForm>>('/quality/public/surveys', {
    headers: { 'X-Quality-Survey-Token': token },
    signal,
  });
  return response.data.data;
};

export const submitSurvey = async (
  token: string,
  values: { rating: number; text?: string; lang: 'vi' | 'en' },
) => {
  await publicApiClient.post('/quality/public/surveys', values, {
    headers: { 'X-Quality-Survey-Token': token },
  });
};

export type ImportMapping = Partial<Record<string, number>>;

interface ImportPreview {
  columns: string[];
  rows: number;
  suggestedMapping: ImportMapping;
}

const multipart = { headers: { 'Content-Type': 'multipart/form-data' } };

export const previewQualityImport = async (file: File) => {
  const body = new FormData();
  body.append('file', file);
  const result = await apiClient.post<ApiResponse<ImportPreview>>(
    '/quality/reviews/import/preview',
    body,
    multipart,
  );
  return result.data.data;
};

export const importQualityReviews = async (file: File, mapping: ImportMapping) => {
  const body = new FormData();
  body.append('file', file);
  body.append('mapping', new Blob([JSON.stringify(mapping)], { type: 'application/json' }));
  const result = await apiClient.post<ApiResponse<{ processed: number }>>(
    '/quality/reviews/import',
    body,
    multipart,
  );
  return result.data.data.processed;
};
