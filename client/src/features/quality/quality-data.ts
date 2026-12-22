import { useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '../../lib/axios';
import { ApiClientError, type ApiResponse, type PageResponse } from '../../types/api';

export type QualityScope = {
  userId: string;
  role: 'QM_ADMIN' | 'QM_MANAGER' | 'QM_DEPT_HEAD' | 'QM_STAFF';
  departmentId: string | null;
};

export const canViewQuality = (scope?: QualityScope) => !!scope && scope.role !== 'QM_STAFF';

export const canManageQuality = (scope?: QualityScope) =>
  scope?.role === 'QM_ADMIN' || scope?.role === 'QM_MANAGER';

export const sources = {
  OTA_BOOKING: 'Booking.com',
  AGODA: 'Agoda',
  GOOGLE: 'Google',
  SURVEY: 'Khảo sát',
  FACEBOOK: 'Facebook',
  ZALO: 'Zalo',
  MANUAL: 'Nhập thủ công',
  CSV: 'Nhập từ tệp',
  PMS_REVIEW: 'Đánh giá PMS',
} as const;

export type Source = keyof typeof sources;
export type Sentiment = 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'NONE';

export const sentiments: Record<Sentiment, string> = {
  POSITIVE: 'Tích cực',
  NEGATIVE: 'Tiêu cực',
  NEUTRAL: 'Trung tính',
  NONE: 'Không liên quan',
};

export const ticketStatuses = {
  OPEN: 'Mới',
  IN_PROGRESS: 'Đang xử lý',
  RESOLVED: 'Đã xử lý',
  CLOSED: 'Đã xử lý',
} as const;
export type TicketStatus = keyof typeof ticketStatuses;
export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Period {
  from: string;
  to: string;
}

export interface ReviewFilters extends Period {
  page: number;
  roomId?: string;
  source?: string;
  sentiment?: string;
  aspect?: string;
  department?: string;
  rating?: string;
  q?: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

export interface CatalogAspect {
  code: string;
  label: string;
  departmentId: string;
  active: boolean;
  critical: boolean;
}

export interface Review {
  id: string;
  source: Source;
  text: string;
  createdAt: string;
  rating: number | null;
  status: 'PENDING' | 'ANALYZED' | 'FAILED' | 'SKIPPED';
  roomNo: string | null;
  stayDate: string | null;
  bookingId: string | null;
}

export interface Aspect {
  id: string;
  code: string;
  label: string;
  departmentId: string;
  sentiment: Sentiment;
  correctedSentiment: Sentiment | null;
  confidence: number;
}

export interface Ticket {
  id: string;
  code: string;
  title: string;
  reviewId: string | null;
  status: TicketStatus;
  severity: Severity;
  departmentId: string;
  slaDueAt: string;
  createdAt: string;
}

export interface ReviewSummary {
  review: Review;
  aspects: Aspect[];
  ticketStatuses: TicketStatus[];
}

export interface ReplyDraft {
  text: string | null;
  savedAt: string | null;
  version: number;
}

export interface ReviewDetail {
  review: Review;
  aspects: Aspect[];
  tickets: Ticket[];
  bookingCode: string | null;
  replyDraft: ReplyDraft | null;
}

export interface Score {
  day: string;
  aspect: string;
  label: string;
  departmentId: string;
  pos: number;
  neg: number;
  neu: number;
  score: number | null;
}

export interface Overview {
  score: number | null;
  reviews: number;
  negativePercent: number;
  openTickets: number;
  overdueTickets: number;
}

export interface TrendPoint {
  week: string;
  reviews: number;
  score: number | null;
}

export interface DashboardData {
  current: Overview;
  previous: Overview;
  heatmap: Score[];
  trend: TrendPoint[];
  complaints: { score: Score; reviewId: string | null; excerpt: string | null }[];
  alerts: Ticket[];
}

export const queryKeys = {
  me: (id?: string) => ['quality', 'me', id] as const,
  dashboard: (period: Period) => ['quality', 'dashboard', period] as const,
  inbox: (filters: ReviewFilters) => ['quality', 'inbox', filters] as const,
  review: (id: string) => ['quality', 'review', id] as const,
  catalog: ['quality', 'catalog'] as const,
  departments: ['quality', 'departments'] as const,
};

const get = async <T>(path: string, params?: object, signal?: AbortSignal) =>
  (await apiClient.get<ApiResponse<T>>(`/quality${path}`, { params, signal })).data.data;

export function useQualityScope(enabled: boolean, id?: string) {
  return useQuery({
    queryKey: queryKeys.me(id),
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => get<QualityScope>('/me', undefined, signal),
  });
}

export const qualityApi = {
  dashboard: (period: Period, signal?: AbortSignal) =>
    get<DashboardData>('/dashboard', period, signal),
  catalog: (signal?: AbortSignal) => get<CatalogAspect[]>('/aspects/catalog', undefined, signal),
  departments: (signal?: AbortSignal) => get<Department[]>('/departments', undefined, signal),
  inbox: (filters: ReviewFilters, signal?: AbortSignal) =>
    get<PageResponse<ReviewSummary>>(
      '/reviews',
      { ...filters, includeSummary: true, size: 15 },
      signal,
    ),
  detail: (id: string, signal?: AbortSignal) =>
    get<ReviewDetail>(`/reviews/${encodeURIComponent(id)}`, undefined, signal),
  createReview: async (values: { text?: string; rating?: number; roomNo?: string }) =>
    (await apiClient.post<ApiResponse<Review>>('/quality/reviews', values)).data.data,
  correct: async (id: string, sentiment: Sentiment) =>
    (await apiClient.patch<ApiResponse<Aspect>>(`/quality/review-aspects/${id}`, { sentiment }))
      .data.data,
  reanalyze: async (id: string) =>
    (await apiClient.post<ApiResponse<Review>>(`/quality/reviews/${id}/reanalyze`)).data.data,
  createTicket: async (values: {
    title: string;
    reviewId?: string;
    reviewIds?: string[];
    aspectCode?: string;
    departmentId?: string;
    severity: Severity;
    contactNote?: string;
    slaDueAt?: string;
  }) => (await apiClient.post<ApiResponse<Ticket>>('/quality/tickets', values)).data.data,
  saveReplyDraft: async (id: string, text: string, version: number) =>
    (
      await apiClient.put<ApiResponse<ReplyDraft>>(`/quality/reviews/${id}/reply-draft`, {
        text,
        version,
      })
    ).data.data,
};

export const qualityError = (error: unknown) =>
  error instanceof ApiClientError ? error.message : 'Không thể tải dữ liệu. Vui lòng thử lại.';

export const effectiveSentiment = (aspect: Aspect) => aspect.correctedSentiment ?? aspect.sentiment;

export const reviewStatuses: Record<Review['status'], string> = {
  PENDING: 'Đang chờ phân tích',
  ANALYZED: 'Đã phân tích',
  FAILED: 'Phân tích chưa thành công',
  SKIPPED: 'Bỏ qua phân tích',
};

export const severityLabels: Record<Severity, string> = {
  LOW: 'Thấp',
  MEDIUM: 'Trung bình',
  HIGH: 'Cao',
  CRITICAL: 'Khẩn cấp',
};

export function useRefreshQuality() {
  const queryClient = useQueryClient();
  return async (id: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.review(id) }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'inbox'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'tickets'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'aspect'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'rooms'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'room-categories'] }),
      queryClient.invalidateQueries({ queryKey: ['quality', 'report'] }),
    ]);
  };
}

export interface TicketRecord extends Ticket {
  assigneeId: string | null;
  aspectCode: string | null;
  rootCause: string | null;
  actionTaken: string | null;
  dismissalReason: string | null;
  guestReply: string | null;
  resolvedAt: string | null;
  version: number;
  contactNote?: string | null;
  verificationNote?: string | null;
}

export type TicketEvent = {
  id: string;
  actorId: string | null;
  type: string;
  payload: {
    text?: string;
    from?: TicketStatus;
    to?: TicketStatus;
    rule?: string;
    previousAssignee?: string | null;
    assignee?: string | null;
    department?: string;
    previousDepartment?: string;
    dismissalReason?: string;
    correctedAspect?: string;
    correctedSentiment?: Sentiment;
    title?: string;
    contactNote?: string;
    previousDueAt?: string;
    slaDueAt?: string;
    actionTaken?: string;
    verificationNote?: string;
  };
  createdAt: string;
};

export type TicketDetail = {
  ticket: TicketRecord;
  review: Review | null;
  events: TicketEvent[];
  allowedStatuses: TicketStatus[];
  staffNames: Record<string, string>;
  departmentName: string;
  suggestedDepartment: { id: string; name: string } | null;
  reviewAspect: Aspect | null;
  canDismiss: boolean;
  relatedReviews?: Review[];
};

export type TicketDismissal = {
  version: number;
  reason: string;
  correction?: { aspectId: string; sentiment: Exclude<Sentiment, 'NEGATIVE'> };
};

export type TicketPatch = {
  version: number;
  status?: TicketStatus;
  assigneeId?: string;
  clearAssignee?: boolean;
  routeDepartmentId?: string;
  rootCause?: string;
  actionTaken?: string;
  title?: string;
  contactNote?: string;
  slaDueAt?: string;
  verificationNote?: string;
};

export type TicketFilters = Partial<Period> & {
  status?: TicketStatus;
  department?: string;
  aspect?: string;
  activeOnly?: boolean;
  page: number;
  size: number;
};

export type RoomScore = {
  roomId: string;
  roomNo: string;
  floor: number;
  pos: number;
  neg: number;
  neu: number;
  score: number | null;
  complaints30Days: number;
  needsInspection: boolean;
};

export type RoomCategoryScore = {
  categoryId: string | null;
  name: string;
  reviews: number;
  positivePercent: number | null;
  topIssue: string | null;
};

export type AspectDetail = {
  aspect: CatalogAspect;
  trend: Score[];
  reviews: Review[];
  rooms: RoomScore[];
  tickets: TicketRecord[];
  impact: { ticketId: string; before: number | null; after: number | null }[];
};

export type AspectSummary = {
  code: string;
  label: string;
  departmentId: string;
  departmentName: string;
  critical: boolean;
  pos: number;
  neg: number;
  neu: number;
  score: number | null;
  openTickets: number;
  inProgressTickets: number;
  overdueTickets: number;
};

export type ReportType = 'weekly' | 'monthly';
export type QualityReport = Period & { type: ReportType; overview: Overview; scores: Score[] };

export type RuleType =
  'LOW_RATING' | 'CRITICAL_NEGATIVE' | 'MULTI_NEGATIVE' | 'FREQUENCY' | 'SCORE_DROP';

export type RuleInput = {
  code: string;
  name: string;
  type: RuleType;
  params: Record<string, number>;
  severity: Severity;
  enabled: boolean;
};

export type Rule = RuleInput & { id: string };
export type NotificationPreferences = { emailEnabled: boolean; emailConfigured: boolean };

export const qualityOperations = {
  aspectSummary: (period: Period, signal?: AbortSignal) =>
    get<AspectSummary[]>('/aspects/summary', period, signal),
  tickets: (filters: TicketFilters, signal?: AbortSignal) =>
    get<PageResponse<TicketRecord>>('/tickets', filters, signal),
  ticket: (id: string, signal?: AbortSignal) =>
    get<TicketDetail>(`/tickets/${encodeURIComponent(id)}`, undefined, signal),
  assignees: (id: string, signal?: AbortSignal) =>
    get<{ id: string; name: string }[]>(
      `/tickets/${encodeURIComponent(id)}/assignees`,
      undefined,
      signal,
    ),
  patchTicket: async (id: string, patch: TicketPatch) =>
    (await apiClient.patch<ApiResponse<TicketRecord>>(`/quality/tickets/${id}`, patch)).data.data,
  dismissTicket: async (id: string, dismissal: TicketDismissal) =>
    (await apiClient.post<ApiResponse<TicketRecord>>(`/quality/tickets/${id}/dismiss`, dismissal))
      .data.data,
  comment: async (id: string, text: string) =>
    (await apiClient.post<ApiResponse<TicketEvent[]>>(`/quality/tickets/${id}/comments`, { text }))
      .data.data,
  aspect: (code: string, period: Period, signal?: AbortSignal) =>
    get<AspectDetail>(`/aspects/${encodeURIComponent(code)}`, period, signal),
  rooms: (period: Period, signal?: AbortSignal) =>
    get<RoomScore[]>('/rooms/scores', period, signal),
  roomCategories: (period: Period, signal?: AbortSignal) =>
    get<RoomCategoryScore[]>('/room-categories/scores', period, signal),
  report: (type: ReportType, period: Period, signal?: AbortSignal) =>
    get<QualityReport>('/reports', { type, ...period }, signal),
  exportReport: async (type: ReportType, period: Period, format: 'pdf' | 'xlsx') =>
    (
      await apiClient.get<Blob>('/quality/reports/export', {
        params: { type, ...period, format },
        responseType: 'blob',
      })
    ).data,
  settingsAspects: (signal?: AbortSignal) =>
    get<CatalogAspect[]>('/settings/aspects', undefined, signal),
  updateAspect: async (aspect: CatalogAspect) => {
    const { code, label, departmentId, active, critical } = aspect;
    return (
      await apiClient.put<ApiResponse<CatalogAspect[]>>('/quality/settings/aspects', [
        { code, label, departmentId, active, critical },
      ])
    ).data.data;
  },
  rules: (signal?: AbortSignal) => get<Rule[]>('/settings/alert-rules', undefined, signal),
  saveRule: async (id: string | undefined, rule: RuleInput) => {
    const path = '/quality/settings/alert-rules';
    const result = id
      ? await apiClient.put<ApiResponse<Rule>>(`${path}/${id}`, rule)
      : await apiClient.post<ApiResponse<Rule>>(path, rule);
    return result.data.data;
  },
  previewRule: async (rule: RuleInput) =>
    (
      await apiClient.post<ApiResponse<Period & { matches: number }>>(
        '/quality/settings/alert-rules/preview',
        rule,
      )
    ).data.data,
  notifications: (signal?: AbortSignal) =>
    get<NotificationPreferences>('/settings/notifications', undefined, signal),
  updateNotifications: async (emailEnabled: boolean) =>
    (
      await apiClient.put<ApiResponse<NotificationPreferences>>('/quality/settings/notifications', {
        emailEnabled,
      })
    ).data.data,
  modelHealth: (signal?: AbortSignal) =>
    get<{ available: boolean; modelVersion: string; circuit: string }>(
      '/settings/health',
      undefined,
      signal,
    ),
};

export const qualityScoreLabel = (score: number | null) =>
  score === null ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(score);

export const qualityDateLabel = (date: string) => date.split('-').reverse().join('/');
