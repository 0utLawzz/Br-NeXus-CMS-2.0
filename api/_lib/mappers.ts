import crypto from 'node:crypto';
import type { CaseStage } from '../../src/types/cms.js';
import { HttpError } from './http.js';

export const STAGE_ORDER: CaseStage[] = ['stage_1', 'stage_2', 'stage_3', 'stage_4', 'completed'];

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'application/pdf',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

// Vercel Node serverless functions enforce a 4.5 MB request body ceiling.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function isSafeHttpUrl(val: unknown): val is string {
  if (typeof val !== 'string' || !val.trim()) return false;
  try {
    const parsed = new URL(val.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function asNonNegNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return fallback;
  return Math.round(n * 100) / 100;
}

export function asNullableDate(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const trimmed = val.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return trimmed;
}

export function generateId(prefix: string): string {
  const uuid = crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${uuid}`;
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[^\w.\- ()]/g, '_').slice(0, 180) || 'document';
}

export function safeExtFromMime(mimeType: string, fileName: string): string {
  const fromMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'application/pdf': 'pdf',
    'text/csv': 'csv',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  };
  if (fromMap[mimeType]) return fromMap[mimeType];
  const m = fileName.match(/\.([a-zA-Z0-9]{1,8})$/);
  return m ? m[1].toLowerCase() : 'bin';
}

export function normalizeTmDigits(val?: string | null): string {
  return (val || '').replace(/\D/g, '');
}

export const SERVICE_GROUPS = ['Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'] as const;
export const CASE_SERIES = ['A', 'N', 'X'] as const;

export function normalizeServiceGroup(val: unknown): string {
  const s = String(val || '').trim();
  return (SERVICE_GROUPS as readonly string[]).includes(s) ? s : 'Trademark';
}

export function normalizeCaseSeries(val: unknown): 'A' | 'N' | 'X' {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'A' || s === 'N' || s === 'X') return s;
  return 'N';
}

export function extractDriveFolderId(input: unknown): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const urlMatch = raw.match(/\/folders\/([A-Za-z0-9_-]{10,120})/);
  if (urlMatch) return urlMatch[1];
  const idMatch = raw.match(/[?&]id=([A-Za-z0-9_-]{10,120})/);
  if (idMatch) return idMatch[1];
  return /^[A-Za-z0-9_-]{4,120}$/.test(raw) ? raw : '';
}

export function asNullableNonNegNumber(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return Math.round(n * 100) / 100;
}

export function sanitizeCustomRates(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().slice(0, 80);
    const num = Number(v);
    if (key && Number.isFinite(num) && num >= 0 && num <= 100_000_000) {
      out[key] = Math.round(num * 100) / 100;
    }
  }
  return out;
}

export function normalizeNiceClass(val?: string | null): string {
  const digits = (val || '').replace(/\D/g, '');
  if (!digits) return '';
  return String(Number(digits));
}

/**
 * Exact TM number + Nice class matching against existing cases ONLY.
 * No fuzzy mark-name guessing is permitted.
 */
export function findExactTmClassMatch<T extends { tm_number?: unknown; nice_class?: unknown }>(
  entry: { tmNumber?: string; niceClass?: string },
  rows: T[]
): { matchedCase: T | null; confidence: number } {
  const entryDigits = normalizeTmDigits(entry.tmNumber);
  if (entryDigits.length < 4) {
    return { matchedCase: null, confidence: 0 };
  }
  const entryClass = normalizeNiceClass(entry.niceClass);
  for (const c of rows) {
    const cDigits = normalizeTmDigits(String(c.tm_number || ''));
    if (!cDigits || cDigits !== entryDigits) continue;
    const cClass = normalizeNiceClass(String(c.nice_class || ''));
    if (entryClass && cClass && entryClass !== cClass) continue;
    return { matchedCase: c, confidence: 100 };
  }
  return { matchedCase: null, confidence: 0 };
}

export function formatCaseSeriesRef(series: 'A' | 'N' | 'X', year: number, seq: number): string {
  return `${series}-${year}-${String(Math.max(1, seq)).padStart(4, '0')}`;
}

const STAGE_SUBSTAGES: Record<CaseStage, readonly string[]> = {
  stage_1: ['application_filed', 'examination', 'acknowledgement'],
  stage_2: ['assigned', 'hearing', 'accepted'],
  stage_3: ['published', 'demand_note_received', 'demand_note_submitted'],
  stage_4: ['cer_acknowledgement', 'certificate_received', 'certificate_dispatched', 'certificate_delivered'],
  completed: ['completed'],
  stopped: ['stopped'],
};

export function resolveStageSubStage(stage: CaseStage, value = '', deliveryConfirmed = false): string {
  const allowed = STAGE_SUBSTAGES[stage];
  if (!allowed) throw new HttpError(422, 'Invalid case stage.');
  const next = value || allowed[0];
  if (!allowed.includes(next)) {
    throw new HttpError(422, 'Sub-stage does not belong to the current case stage.');
  }
  if (next === 'certificate_delivered' && !deliveryConfirmed) {
    throw new HttpError(422, 'Confirm physical delivery before marking the certificate delivered.');
  }
  return next;
}

export function assertStageTransitionAllowed(
  prev: {
    stage: string;
    financials_verified?: boolean;
    s1_cleared: boolean;
    s2_cleared: boolean;
    s3_cleared: boolean;
    s4_cleared: boolean;
    delivery_cleared: boolean;
    delivery_confirmed: boolean;
  },
  targetStage: CaseStage,
  stoppedReason?: string
): void {
  if (prev.stage === 'completed' || prev.stage === 'stopped') {
    throw new HttpError(409, 'Case is in a locked terminal state. Admin override is required.');
  }
  if (targetStage === 'stopped') {
    if (!stoppedReason || stoppedReason.trim().length < 5) {
      throw new HttpError(422, 'Stopping a case requires a reason of at least 5 characters.');
    }
    return;
  }
  if (prev.financials_verified === false) {
    throw new HttpError(422, 'Imported case has unreconciled ledger balances and fees. Verify finances before advancing.');
  }
  const curIdx = STAGE_ORDER.indexOf(prev.stage as CaseStage);
  const nextIdx = STAGE_ORDER.indexOf(targetStage);
  if (nextIdx !== curIdx + 1) {
    throw new HttpError(422, 'Strict forward stage progression enforced: stages cannot be skipped.');
  }
  if (prev.stage === 'stage_1' && targetStage === 'stage_2' && !prev.s1_cleared) {
    throw new HttpError(422, 'Payment gate locked: S1 payment must be cleared before Stage 2.');
  }
  if (prev.stage === 'stage_2' && targetStage === 'stage_3' && !prev.s2_cleared) {
    throw new HttpError(422, 'Payment gate locked: S2 payment must be cleared before Stage 3.');
  }
  if (prev.stage === 'stage_3' && targetStage === 'stage_4' && !prev.s3_cleared) {
    throw new HttpError(422, 'Payment gate locked: S3 payment must be cleared before Stage 4.');
  }
  if (prev.stage === 'stage_4' && targetStage === 'completed') {
    if (!prev.s4_cleared || !prev.delivery_cleared) {
      throw new HttpError(
        422,
        'Payment gate locked: S4 registration and delivery charges must be cleared before completion.'
      );
    }
    if (!prev.delivery_confirmed) {
      throw new HttpError(422, 'Physical delivery confirmation is required before completion.');
    }
  }
}

export function iso(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function dateStr(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

export function mapUserRow(r: Record<string, unknown>) {
  const uid = String(r.uid);
  return {
    id: uid,
    uid,
    email: String(r.email),
    displayName: String(r.display_name),
    title: String(r.title || ''),
    role: String(r.role),
    active: Boolean(r.active),
    photoURL: String(r.photo_url || ''),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapCaseRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    caseRef: String(r.case_ref),
    tmNumber: String(r.tm_number || ''),
    markName: String(r.mark_name),
    markType: String(r.mark_type || 'Word'),
    niceClass: String(r.nice_class || ''),
    city: String(r.city || ''),
    jurisdiction: String(r.jurisdiction || 'Pakistan IPO'),
    clientId: String(r.client_id),
    clientName: String(r.client_name || ''),
    clientCode: String(r.client_code || ''),
    stage: String(r.stage),
    subStage: String(r.sub_stage),
    priority: String(r.priority || 'Normal'),
    filingDate: dateStr(r.filing_date),
    internalDeadline: dateStr(r.internal_deadline),
    statutoryDeadline: dateStr(r.statutory_deadline),
    journalNumber: String(r.journal_number || ''),
    journalDate: dateStr(r.journal_date),
    journalPage: String(r.journal_page || ''),
    tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
    driveFolderId: String(r.drive_folder_id || ''),
    serviceGroup: normalizeServiceGroup(r.service_group),
    caseSeries: normalizeCaseSeries(r.case_series),
    financialsVerified: r.financials_verified !== false,
    s1Fee: Number(r.s1_fee || 0),
    s1Paid: Number(r.s1_paid || 0),
    s1Cleared: Boolean(r.s1_cleared),
    s2Fee: Number(r.s2_fee || 0),
    s2Paid: Number(r.s2_paid || 0),
    s2Cleared: Boolean(r.s2_cleared),
    s3Fee: Number(r.s3_fee || 0),
    s3Paid: Number(r.s3_paid || 0),
    s3Cleared: Boolean(r.s3_cleared),
    s4Fee: Number(r.s4_fee || 0),
    s4Paid: Number(r.s4_paid || 0),
    s4Cleared: Boolean(r.s4_cleared),
    deliveryFee: Number(r.delivery_fee || 0),
    deliveryPaid: Number(r.delivery_paid || 0),
    deliveryCleared: Boolean(r.delivery_cleared),
    recFee: 0,
    caseOpeningFee: 0,
    deliveryConfirmed: Boolean(r.delivery_confirmed),
    deliveryConfirmedAt: iso(r.delivery_confirmed_at),
    courierName: String(r.courier_name || ''),
    deliveryTrackingNo: String(r.delivery_tracking_no || ''),
    deliveredTo: String(r.delivered_to || ''),
    certificateNumber: String(r.certificate_number || ''),
    certificateDate: dateStr(r.certificate_date),
    stoppedReason: String(r.stopped_reason || ''),
    stoppedAt: iso(r.stopped_at),
    stoppedBy: String(r.stopped_by || ''),
    notes: String(r.notes || ''),
    ownerId: String(r.owner_id),
    createdBy: String(r.created_by || ''),
    updatedBy: String(r.updated_by || ''),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapClientRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    clientCode: String(r.client_code),
    name: String(r.name),
    companyName: String(r.company_name || ''),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    city: String(r.city || ''),
    country: String(r.country || ''),
    address: String(r.address || ''),
    driveFolderId: String(r.drive_folder_id || ''),
    defaultS1Fee: r.default_s1_fee === null || r.default_s1_fee === undefined ? null : Number(r.default_s1_fee),
    defaultS2Fee: r.default_s2_fee === null || r.default_s2_fee === undefined ? null : Number(r.default_s2_fee),
    defaultS3Fee: r.default_s3_fee === null || r.default_s3_fee === undefined ? null : Number(r.default_s3_fee),
    defaultS4Fee: r.default_s4_fee === null || r.default_s4_fee === undefined ? null : Number(r.default_s4_fee),
    defaultDeliveryFee: r.default_delivery_fee === null || r.default_delivery_fee === undefined ? null : Number(r.default_delivery_fee),
    customServiceRates: sanitizeCustomRates(r.custom_service_rates),
    notes: String(r.notes || ''),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapLedgerRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    caseId: String(r.case_id),
    caseRef: String(r.case_ref),
    ledgerType: String(r.ledger_type || 'client'),
    category: String(r.category),
    serviceGroup: normalizeServiceGroup(r.service_group),
    entryKind: String(r.entry_kind),
    amount: Number(r.amount || 0),
    status: String(r.status),
    receiptNumber: String(r.receipt_number || ''),
    paymentMethod: String(r.payment_method || ''),
    partyId: String(r.party_id || ''),
    partyName: String(r.party_name || ''),
    referenceNote: String(r.reference_note || ''),
    recordedBy: String(r.recorded_by || ''),
    entryDate: dateStr(r.entry_date),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapPaymentAllocationRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    paymentId: String(r.payment_id),
    caseId: String(r.case_id),
    caseRef: String(r.case_ref),
    category: String(r.category),
    serviceGroup: normalizeServiceGroup(r.service_group),
    amount: Number(r.amount || 0),
    ledgerEntryId: r.ledger_entry_id ? String(r.ledger_entry_id) : undefined,
    createdAt: iso(r.created_at),
  };
}

export function mapClientPaymentRow(
  r: Record<string, unknown>,
  allocations: Array<Record<string, unknown>> = []
) {
  return {
    id: String(r.id),
    clientId: String(r.client_id),
    clientName: String(r.client_name || ''),
    receiptNumber: String(r.receipt_number || ''),
    amount: Number(r.amount || 0),
    allocatedAmount: Number(r.allocated_amount || 0),
    unappliedAmount: Number(r.unapplied_amount || 0),
    paymentMethod: String(r.payment_method || ''),
    paymentDate: dateStr(r.payment_date),
    referenceNote: String(r.reference_note || ''),
    status: String(r.status || 'cleared'),
    recordedBy: String(r.recorded_by || ''),
    ownerId: String(r.owner_id),
    allocations: allocations.map(mapPaymentAllocationRow),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapOppositionRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    caseId: String(r.case_id),
    caseRef: String(r.case_ref),
    opponentName: String(r.opponent_name),
    opponentCounsel: String(r.opponent_counsel || ''),
    noticeNumber: String(r.notice_number || ''),
    noticeDate: dateStr(r.notice_date),
    statutoryDeadline: dateStr(r.statutory_deadline),
    hearingDate: dateStr(r.hearing_date),
    extensionUntil: dateStr(r.extension_until),
    status: String(r.status),
    responseSummary: String(r.response_summary || ''),
    evidenceNotes: String(r.evidence_notes || ''),
    outcomeNotes: String(r.outcome_notes || ''),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapJournalRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    journalNumber: String(r.journal_number),
    publishDate: dateStr(r.publish_date),
    tmNumber: String(r.tm_number || ''),
    markName: String(r.mark_name),
    niceClass: String(r.nice_class || ''),
    applicantName: String(r.applicant_name || ''),
    pageNumber: String(r.page_number || ''),
    matchedCaseId: r.matched_case_id ? String(r.matched_case_id) : '',
    matchedCaseRef: String(r.matched_case_ref || ''),
    matchConfidence: Number(r.match_confidence || 0),
    matchStatus: String(r.match_status),
    notes: String(r.notes || ''),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapDocumentRow(r: Record<string, unknown>) {
  const id = String(r.id);
  const rawBackend = String(r.storage_backend || 'external');
  const isStoredFile = rawBackend !== 'external' && Boolean(r.object_key);
  return {
    id,
    caseId: String(r.case_id),
    caseRef: String(r.case_ref),
    stage: String(r.stage),
    subStage: String(r.sub_stage || ''),
    category: String(r.category),
    fileName: String(r.file_name),
    mimeType: String(r.mime_type || ''),
    fileSize: Number(r.file_size || 0),
    storageBackend: isStoredFile ? 'storage' : 'external',
    downloadUrl: isStoredFile ? `/api/documents/${encodeURIComponent(id)}/download` : '',
    externalUrl: String(r.external_url || ''),
    templateCode: r.template_code === 'TM-1' || r.template_code === 'TM-48' ? r.template_code : '',
    notes: String(r.notes || ''),
    uploadedBy: String(r.uploaded_by || ''),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
  };
}

export function mapAuditRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    caseId: r.case_id ? String(r.case_id) : undefined,
    caseRef: String(r.case_ref || ''),
    module: String(r.module),
    action: String(r.action),
    summary: String(r.summary),
    fieldChanged: String(r.field_changed || ''),
    previousValue: String(r.previous_value || ''),
    newValue: String(r.new_value || ''),
    correctionReason: String(r.correction_reason || ''),
    actorUid: String(r.actor_uid),
    actorName: String(r.actor_name || ''),
    actorEmail: String(r.actor_email || ''),
    createdAt: iso(r.created_at),
  };
}

export function mapCasePlanRow(r: Record<string, unknown>) {
  return {
    caseId: String(r.case_id),
    caseRef: String(r.case_ref),
    task: String(r.task || ''),
    disposition: String(r.disposition || 'Active'),
    pendingWith: String(r.pending_with || ''),
    applicantType: String(r.applicant_type || ''),
    nextAction: String(r.next_action || ''),
    actionDate: dateStr(r.action_date),
    followUpDate: dateStr(r.follow_up_date),
    legalDeadlineDate: dateStr(r.legal_deadline_date),
    checklist:
      r.checklist && typeof r.checklist === 'object' && !Array.isArray(r.checklist)
        ? (r.checklist as Record<string, boolean>)
        : {},
    ownerId: String(r.owner_id),
    updatedBy: String(r.updated_by || ''),
    updatedAt: iso(r.updated_at),
  };
}

export function mapSavedViewRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name),
    userId: String(r.user_id),
    isShared: Boolean(r.is_shared),
    filters: r.filters && typeof r.filters === 'object' ? r.filters : {},
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function mapNotificationRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    caseId: r.case_id ? String(r.case_id) : undefined,
    caseRef: String(r.case_ref || ''),
    category: String(r.category),
    severity: String(r.severity),
    title: String(r.title),
    message: String(r.message),
    isStatutory: Boolean(r.is_statutory),
    read: Boolean(r.read),
    createdAt: iso(r.created_at),
  };
}

export function mapSettingsRow(r: Record<string, unknown>) {
  return {
    id: 'workspace',
    firmName: String(r.firm_name || 'BRANDEX LAW ASSOCIATE'),
    currency: String(r.currency || 'PKR'),
    defaultS1Fee: Number(r.default_s1_fee || 0),
    defaultS2Fee: Number(r.default_s2_fee || 0),
    defaultS3Fee: Number(r.default_s3_fee || 0),
    defaultS4Fee: Number(r.default_s4_fee || 0),
    defaultDeliveryFee: Number(r.default_delivery_fee || 0),
    deadlineWarningDays: Number(r.deadline_warning_days || 14),
    googleSheetsUrl: String(r.google_sheets_url || ''),
    driveFolderUrl: String(r.drive_folder_url || ''),
    updatedBy: String(r.updated_by || ''),
    updatedAt: iso(r.updated_at),
  };
}
