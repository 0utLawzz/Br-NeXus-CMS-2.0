import type {
  AuditLog,
  CaseDocument,
  CaseRecord,
  CaseSeries,
  CaseStage,
  ClientPayment,
  ClientRecord,
  JournalEntry,
  LedgerCategory,
  LedgerEntry,
  LedgerEntryKind,
  LedgerStatus,
  NotificationItem,
  OppositionEvent,
  SavedView,
  ServiceGroup,
  SystemSettings,
  UserProfile,
  UserRole,
} from '../types/cms';

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AuthConfigResponse {
  googleClientId: string;
  storageConfigured: boolean;
  maxUploadBytes: number;
}

export interface CasePlanData {
  caseId?: string;
  caseRef?: string;
  task?: string;
  disposition?: string;
  pendingWith?: string;
  applicantType?: string;
  nextAction?: string;
  actionDate?: string;
  followUpDate?: string;
  legalDeadlineDate?: string;
  checklist?: Record<string, boolean>;
  ownerId?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface DashboardSummary {
  totalCases: number;
  activeCases: number;
  completedCases: number;
  blockedCases: number;
  clientPaid: number;
  clientOutstanding: number;
  unreconciledCases: number;
  activeOppositions: number;
  suggestedMatches: number;
  stageCounts: Array<{ stage: string; count: number }>;
  upcomingDeadlines: Array<{
    caseId: string;
    caseRef: string;
    markName: string;
    kind: string;
    date: string;
  }>;
}

// Held strictly in JS memory — never stored in localStorage or sessionStorage.
let inMemoryBearerToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setApiBearerToken(token: string | null): void {
  inMemoryBearerToken = token;
}

export function getApiBearerToken(): string | null {
  return inMemoryBearerToken;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

function apiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  return configured.replace(/\/+$/, '');
}

async function apiFetch<T>(path: string, init: RequestInit = {}, skipAuthCallback = false): Promise<T> {
  const headers = new Headers(init.headers);
  if (inMemoryBearerToken) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  const targetUrl = `${apiBase()}${path}`;
  try {
    res = await fetch(targetUrl, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
  } catch (err) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const isNetwork = err instanceof TypeError;
    if (isNetwork) {
      throw new Error(
        `Network/CORS error reaching ${targetUrl} from ${origin || 'this browser'}. ` +
          `Verify that the backend API is running, VITE_API_BASE_URL is configured for cross-origin preview, ` +
          `and this origin is listed in server ALLOWED_ORIGINS.`
      );
    }
    throw err;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    const preview = await res.text().catch(() => '');
    const isHtml = contentType.includes('text/html') || /^\s*<!doctype html/i.test(preview);
    if (isHtml) {
      throw new Error(
        `API route ${path} returned HTML instead of JSON. This runtime does not have /api/* mounted ` +
          `(set VITE_API_BASE_URL to your isolated preview API origin).`
      );
    }
    if (!res.ok) {
      throw new Error(`Request to ${path} failed (${res.status}).`);
    }
    return {} as T;
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 401 && !skipAuthCallback && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      sp.set(k, String(v));
    }
  });
  const built = sp.toString();
  return built ? `?${built}` : '';
}

export async function fetchAllPages<T>(
  fetcher: (page: number, limit: number) => Promise<PaginatedResult<T>>,
  pageSize = 200
): Promise<T[]> {
  const first = await fetcher(1, pageSize);
  const items = [...first.items];
  for (let page = 2; page <= first.totalPages; page += 1) {
    const next = await fetcher(page, pageSize);
    items.push(...next.items);
  }
  return items;
}

export const nexusApi = {
  health: () =>
    apiFetch<{
      ok: boolean;
      runtime: string;
      db: string;
      storageConfigured: boolean;
      googleAuthConfigured: boolean;
    }>('/api/health', {}, true),
  authConfig: () => apiFetch<AuthConfigResponse>('/api/auth/config', {}, true),
  me: () => apiFetch<UserProfile>('/api/me', {}, true),
  dashboardSummary: () => apiFetch<DashboardSummary>('/api/dashboard/summary'),

  listClients: (opts: { page?: number; limit?: number; search?: string } = {}) =>
    apiFetch<PaginatedResult<ClientRecord>>(`/api/clients${qs(opts)}`),
  createClient: (payload: Omit<ClientRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) =>
    apiFetch<ClientRecord>('/api/clients', { method: 'POST', body: JSON.stringify(payload) }),
  updateClient: (id: string, payload: Partial<ClientRecord>) =>
    apiFetch<ClientRecord>(`/api/clients/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listCases: (opts: {
    page?: number;
    limit?: number;
    search?: string;
    stage?: string;
    subStage?: string;
    clientId?: string;
    niceClass?: string;
    city?: string;
    journalNumber?: string;
    paymentStatus?: string;
    filingFrom?: string;
    filingTo?: string;
  } = {}) => apiFetch<PaginatedResult<CaseRecord>>(`/api/cases${qs(opts)}`),
  getCaseDetail: (id: string) =>
    apiFetch<{
      caseItem: CaseRecord;
      ledger: LedgerEntry[];
      documents: CaseDocument[];
      oppositions: OppositionEvent[];
      auditLogs: AuditLog[];
      plan: CasePlanData | null;
    }>(`/api/cases/${encodeURIComponent(id)}`),
  nextCaseRef: (series: CaseSeries) =>
    apiFetch<{ series: CaseSeries; year: number; caseRef: string }>(
      `/api/cases/next-ref${qs({ series })}`
    ),
  createCase: (payload: Record<string, unknown>, idempotencyKey?: string) =>
    apiFetch<CaseRecord>('/api/cases', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),
  updateSubStage: (caseId: string, subStage: string) =>
    apiFetch<CaseRecord>(`/api/cases/${encodeURIComponent(caseId)}/substage`, {
      method: 'PATCH',
      body: JSON.stringify({ subStage }),
    }),
  transitionStage: (
    caseId: string,
    payload: {
      targetStage: CaseStage;
      targetSubStage?: string;
      stoppedReason?: string;
      deliveryConfirmed?: boolean;
    }
  ) =>
    apiFetch<CaseRecord>(`/api/cases/${encodeURIComponent(caseId)}/transition`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCertificate: (caseId: string, payload: Record<string, unknown>) =>
    apiFetch<CaseRecord>(`/api/cases/${encodeURIComponent(caseId)}/certificate`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  applyCorrection: (caseId: string, payload: { field: string; value: string; reason: string }) =>
    apiFetch<CaseRecord>(`/api/cases/${encodeURIComponent(caseId)}/correction`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCasePlan: (caseId: string) =>
    apiFetch<CasePlanData | null>(`/api/cases/${encodeURIComponent(caseId)}/plan`),
  saveCasePlan: (caseId: string, payload: CasePlanData) =>
    apiFetch<CasePlanData>(`/api/cases/${encodeURIComponent(caseId)}/plan`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listLedger: (opts: { page?: number; limit?: number; caseId?: string; category?: string; status?: string } = {}) =>
    apiFetch<PaginatedResult<LedgerEntry>>(`/api/ledger${qs(opts)}`),
  postLedger: (
    payload: {
      caseId: string;
      category: LedgerCategory;
      serviceGroup?: ServiceGroup;
      entryKind: LedgerEntryKind;
      amount: number;
      status?: LedgerStatus;
      receiptNumber?: string;
      paymentMethod?: string;
      partyId?: string;
      partyName?: string;
      referenceNote?: string;
      entryDate?: string;
    },
    idempotencyKey?: string
  ) =>
    apiFetch<{ entry: LedgerEntry; caseItem: CaseRecord; replayed: boolean }>('/api/ledger', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),
  voidLedger: (entryId: string) =>
    apiFetch<{ entry: LedgerEntry; caseItem: CaseRecord }>(
      `/api/ledger/${encodeURIComponent(entryId)}/void`,
      { method: 'PATCH' }
    ),

  listPayments: (opts: { page?: number; limit?: number; clientId?: string } = {}) =>
    apiFetch<PaginatedResult<ClientPayment>>(`/api/payments${qs(opts)}`),
  allocatePayment: (
    payload: {
      clientId: string;
      amount: number;
      receiptNumber?: string;
      paymentMethod?: string;
      paymentDate?: string;
      referenceNote?: string;
      allocations: Array<{ caseId: string; category: LedgerCategory; amount: number }>;
    },
    idempotencyKey?: string
  ) =>
    apiFetch<{ payment: ClientPayment; replayed: boolean }>('/api/payments/allocate', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),

  listDocuments: (opts: { page?: number; limit?: number; caseId?: string } = {}) =>
    apiFetch<PaginatedResult<CaseDocument>>(`/api/documents${qs(opts)}`),
  uploadDocument: (params: {
    caseId: string;
    stage?: string;
    subStage?: string;
    category: string;
    file: File;
    fileName?: string;
    notes?: string;
  }) => {
    const form = new FormData();
    form.set('caseId', params.caseId);
    form.set('category', params.category);
    form.set('file', params.file);
    if (params.stage) form.set('stage', params.stage);
    if (params.subStage) form.set('subStage', params.subStage);
    if (params.fileName) form.set('fileName', params.fileName);
    if (params.notes) form.set('notes', params.notes);
    return apiFetch<CaseDocument>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },
  linkDocument: (payload: {
    caseId: string;
    stage?: string;
    subStage?: string;
    category: string;
    fileName: string;
    externalUrl: string;
    templateCode?: '' | 'TM-1' | 'TM-48';
    mimeType?: string;
    fileSize?: number;
    notes?: string;
  }) =>
    apiFetch<CaseDocument>('/api/documents/link', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteDocument: (docId: string) =>
    apiFetch<{ deleted: boolean; id: string }>(`/api/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    }),
  fetchDocumentBlob: async (docId: string, inline = false): Promise<Blob> => {
    const headers = new Headers();
    if (inMemoryBearerToken) {
      headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
    }
    const res = await fetch(
      `${apiBase()}/api/documents/${encodeURIComponent(docId)}/download${inline ? '?inline=1' : ''}`,
      { headers, credentials: 'same-origin' }
    );
    if (!res.ok) throw new Error(`Document download failed (${res.status})`);
    return res.blob();
  },

  listOppositions: (opts: { page?: number; limit?: number } = {}) =>
    apiFetch<PaginatedResult<OppositionEvent>>(`/api/oppositions${qs(opts)}`),
  createOpposition: (payload: Omit<OppositionEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) =>
    apiFetch<OppositionEvent>('/api/oppositions', { method: 'POST', body: JSON.stringify(payload) }),
  updateOpposition: (id: string, patch: Partial<OppositionEvent>) =>
    apiFetch<OppositionEvent>(`/api/oppositions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  listJournals: (opts: { page?: number; limit?: number } = {}) =>
    apiFetch<PaginatedResult<JournalEntry>>(`/api/journals${qs(opts)}`),
  createJournal: (payload: {
    journalNumber: string;
    publishDate?: string;
    tmNumber?: string;
    markName: string;
    niceClass?: string;
    applicantName?: string;
    pageNumber?: string;
    notes?: string;
  }) =>
    apiFetch<JournalEntry>('/api/journals', { method: 'POST', body: JSON.stringify(payload) }),
  confirmJournalMatch: (journalId: string, caseId: string) =>
    apiFetch<{ journal: JournalEntry; caseItem: CaseRecord }>(
      `/api/journals/${encodeURIComponent(journalId)}/confirm`,
      { method: 'POST', body: JSON.stringify({ caseId }) }
    ),

  listSavedViews: () => apiFetch<{ items: SavedView[] }>('/api/saved-views'),
  createSavedView: (payload: { name: string; filters: SavedView['filters']; isShared: boolean }) =>
    apiFetch<SavedView>('/api/saved-views', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSavedView: (id: string) =>
    apiFetch<{ deleted: boolean; id: string }>(`/api/saved-views/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listNotifications: () => apiFetch<{ items: NotificationItem[] }>('/api/notifications'),
  markNotificationRead: (id: string) =>
    apiFetch<NotificationItem>(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),

  listAuditLogs: (opts: { page?: number; limit?: number; caseId?: string } = {}) =>
    apiFetch<PaginatedResult<AuditLog>>(`/api/audit${qs(opts)}`),

  getSettings: () => apiFetch<SystemSettings | null>('/api/settings'),
  saveSettings: (payload: Omit<SystemSettings, 'id' | 'updatedAt' | 'updatedBy'>) =>
    apiFetch<SystemSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),

  listUsers: () => apiFetch<{ items: UserProfile[] }>('/api/users'),
  updateUserRole: (uid: string, role: UserRole, active: boolean) =>
    apiFetch<UserProfile>(`/api/users/${encodeURIComponent(uid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ role, active }),
    }),

  removeLegacySampleData: () =>
    apiFetch<{ removedCount: number }>('/api/admin/sample-data', { method: 'DELETE' }),
};
