import type {
  CaseDocument,
  CaseRecord,
  CaseStage,
  ClientRecord,
  LedgerCategory,
  LedgerEntry,
  LedgerEntryKind,
  SystemSettings,
  UserProfile,
} from '../types/cms';

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DashboardSummary {
  totalCases: number;
  activeCases: number;
  completedCases: number;
  blockedCases: number;
  clientPaid: number;
  clientOutstanding: number;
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

// Held strictly in memory — never written to localStorage or sessionStorage.
let inMemoryBearerToken: string | null = null;

export function setApiBearerToken(token: string | null): void {
  inMemoryBearerToken = token;
}

function apiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  return configured.replace(/\/+$/, '');
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (inMemoryBearerToken) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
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

export const nexusApi = {
  health: () => apiFetch<{ ok: boolean; runtime: string; db: string }>('/api/health'),
  me: () => apiFetch<UserProfile>('/api/me'),
  dashboardSummary: () => apiFetch<DashboardSummary>('/api/dashboard/summary'),

  listClients: (opts: { page?: number; limit?: number; search?: string } = {}) =>
    apiFetch<PaginatedResult<ClientRecord>>(`/api/clients${qs(opts)}`),
  createClient: (payload: Omit<ClientRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) =>
    apiFetch<ClientRecord>('/api/clients', { method: 'POST', body: JSON.stringify(payload) }),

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
      documents: Array<CaseDocument & { downloadUrl?: string }>;
      oppositions: unknown[];
      auditLogs: unknown[];
      plan: unknown;
    }>(`/api/cases/${encodeURIComponent(id)}`),
  createCase: (payload: Record<string, unknown>) =>
    apiFetch<CaseRecord>('/api/cases', { method: 'POST', body: JSON.stringify(payload) }),
  updateSubStage: (caseId: string, subStage: string) =>
    apiFetch<CaseRecord>(`/api/cases/${encodeURIComponent(caseId)}/substage`, {
      method: 'PATCH',
      body: JSON.stringify({ subStage }),
    }),
  transitionStage: (
    caseId: string,
    payload: { targetStage: CaseStage; targetSubStage?: string; stoppedReason?: string }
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

  listLedger: (opts: { page?: number; limit?: number; caseId?: string; category?: string; status?: string } = {}) =>
    apiFetch<PaginatedResult<LedgerEntry>>(`/api/ledger${qs(opts)}`),
  postLedger: (
    payload: {
      caseId: string;
      category: LedgerCategory;
      entryKind: LedgerEntryKind;
      amount: number;
      receiptNumber?: string;
      paymentMethod?: string;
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

  listDocuments: (opts: { page?: number; limit?: number; caseId?: string } = {}) =>
    apiFetch<PaginatedResult<CaseDocument & { downloadUrl?: string }>>(`/api/documents${qs(opts)}`),
  uploadDocument: (params: {
    caseId: string;
    category: string;
    file: File;
    fileName?: string;
    notes?: string;
  }) => {
    const form = new FormData();
    form.set('caseId', params.caseId);
    form.set('category', params.category);
    form.set('file', params.file);
    if (params.fileName) form.set('fileName', params.fileName);
    if (params.notes) form.set('notes', params.notes);
    return apiFetch<CaseDocument & { downloadUrl?: string }>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },
  linkDocument: (payload: {
    caseId: string;
    category: string;
    fileName: string;
    externalUrl: string;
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
      { headers, credentials: 'include' }
    );
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    return res.blob();
  },

  getSettings: () => apiFetch<SystemSettings>('/api/settings'),
  saveSettings: (payload: SystemSettings) =>
    apiFetch<SystemSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
};
