import type { CaseStage } from '../src/types/cms';
import { HttpError } from './env';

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

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB private R2 object limit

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

export function assertStageTransitionAllowed(
  prev: {
    stage: string;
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

export function mapDocumentRow(r: Record<string, unknown>) {
  const id = String(r.id);
  const storageBackend = String(r.storage_backend || 'r2');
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
    storageBackend,
    downloadUrl: storageBackend === 'r2' ? `/api/documents/${encodeURIComponent(id)}/download` : '',
    externalUrl: String(r.external_url || ''),
    notes: String(r.notes || ''),
    uploadedBy: String(r.uploaded_by || ''),
    ownerId: String(r.owner_id),
    createdAt: iso(r.created_at),
  };
}
