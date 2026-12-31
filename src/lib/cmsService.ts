import {
  AuditLog,
  CaseDocument,
  CaseRecord,
  CaseSeries,
  CaseStage,
  CaseSubStage,
  ClientPayment,
  ClientRecord,
  JournalEntry,
  LedgerCategory,
  LedgerEntry,
  NotificationItem,
  OppositionEvent,
  SavedView,
  ServiceGroup,
  SystemSettings,
  UserProfile,
} from '../types/cms';
import { getDefaultSubStage } from './workflow';
import { normalizeTmDigits } from './brandexUtils';
import { fetchAllPages, nexusApi } from './apiClient';

export interface PortfolioSnapshot {
  cases: CaseRecord[];
  clients: ClientRecord[];
  ledger: LedgerEntry[];
  clientPayments: ClientPayment[];
  oppositions: OppositionEvent[];
  journals: JournalEntry[];
  documents: CaseDocument[];
  auditLogs: AuditLog[];
  savedViews: SavedView[];
  notifications: NotificationItem[];
  users: UserProfile[];
  settings: SystemSettings;
}

export const DEFAULT_SETTINGS: SystemSettings = {
  id: 'workspace',
  firmName: 'BRANDEX LAW ASSOCIATE',
  currency: 'PKR',
  defaultS1Fee: 18000,
  defaultS2Fee: 22000,
  defaultS3Fee: 30000,
  defaultS4Fee: 25000,
  defaultDeliveryFee: 2500,
  deadlineWarningDays: 14,
  updatedAt: new Date().toISOString(),
};

/**
 * Loads the complete portfolio across paginated API endpoints.
 * Removes the legacy 200-client/case and 400-ledger Firestore limits.
 */
export async function loadPortfolio(profile: UserProfile): Promise<PortfolioSnapshot> {
  const canListUsers = profile.role === 'admin' || profile.role === 'manager';

  const [
    cases,
    clients,
    ledger,
    oppositions,
    journals,
    documents,
    auditRes,
    savedViewsRes,
    notificationsRes,
    settingsRes,
    usersRes,
    paymentsRes,
  ] = await Promise.all([
    fetchAllPages((page, limit) => nexusApi.listCases({ page, limit }), 200),
    fetchAllPages((page, limit) => nexusApi.listClients({ page, limit }), 200),
    fetchAllPages((page, limit) => nexusApi.listLedger({ page, limit }), 200),
    fetchAllPages((page, limit) => nexusApi.listOppositions({ page, limit }), 200),
    fetchAllPages((page, limit) => nexusApi.listJournals({ page, limit }), 200),
    fetchAllPages((page, limit) => nexusApi.listDocuments({ page, limit }), 200),
    nexusApi.listAuditLogs({ page: 1, limit: 200 }),
    nexusApi.listSavedViews(),
    nexusApi.listNotifications(),
    nexusApi.getSettings().catch(() => null),
    canListUsers ? nexusApi.listUsers() : Promise.resolve({ items: [profile] }),
    fetchAllPages((page, limit) => nexusApi.listPayments({ page, limit }), 200).catch(() => [] as ClientPayment[]),
  ]);

  return {
    cases,
    clients,
    ledger,
    clientPayments: paymentsRes,
    oppositions,
    journals,
    documents,
    auditLogs: auditRes.items,
    savedViews: savedViewsRes.items,
    notifications: notificationsRes.items,
    users: usersRes.items.length > 0 ? usersRes.items : [profile],
    settings: settingsRes || DEFAULT_SETTINGS,
  };
}

export async function createClientRecord(
  input: Omit<ClientRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  _profile: UserProfile
): Promise<ClientRecord> {
  return nexusApi.createClient(input);
}

export async function updateClientRecord(
  id: string,
  updates: Partial<ClientRecord>,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.updateClient(id, updates);
}

export async function createCaseRecord(
  input: {
    caseRef: string;
    caseSeries?: CaseSeries;
    serviceGroup?: ServiceGroup;
    driveFolderId?: string;
    tmNumber?: string;
    markName: string;
    markType: CaseRecord['markType'];
    niceClass?: string;
    city?: string;
    jurisdiction?: string;
    clientId: string;
    clientName?: string;
    clientCode?: string;
    priority: CaseRecord['priority'];
    filingDate?: string;
    internalDeadline?: string;
    statutoryDeadline?: string;
    tags?: string[];
    s1Fee: number;
    s2Fee: number;
    s3Fee: number;
    s4Fee: number;
    deliveryFee: number;
    notes?: string;
  },
  _profile: UserProfile,
  idempotencyKey?: string
): Promise<CaseRecord> {
  return nexusApi.createCase(input, idempotencyKey);
}

export async function transitionCaseStage(
  caseItem: CaseRecord,
  targetStage: CaseStage,
  targetSubStage: CaseSubStage | undefined,
  _profile: UserProfile,
  options?: {
    stoppedReason?: string;
    deliveryConfirmed?: boolean;
    deliveryMeta?: { courierName?: string; deliveryTrackingNo?: string; deliveredTo?: string };
  }
): Promise<void> {
  if (
    targetStage === 'completed' &&
    options?.deliveryMeta &&
    (options.deliveryMeta.courierName ||
      options.deliveryMeta.deliveryTrackingNo ||
      options.deliveryMeta.deliveredTo)
  ) {
    await nexusApi.updateCertificate(caseItem.id, {
      ...options.deliveryMeta,
      deliveryConfirmed: true,
    });
  }
  await nexusApi.transitionStage(caseItem.id, {
    targetStage,
    targetSubStage: targetSubStage || getDefaultSubStage(targetStage),
    stoppedReason: options?.stoppedReason,
    deliveryConfirmed: options?.deliveryConfirmed,
  });
}

export async function updateCaseSubStage(
  caseItem: CaseRecord,
  subStage: CaseSubStage,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.updateSubStage(caseItem.id, subStage);
}

export async function recordLedgerTransaction(
  input: {
    caseItem: CaseRecord;
    ledgerType: LedgerEntry['ledgerType'];
    category: LedgerEntry['category'];
    entryKind: LedgerEntry['entryKind'];
    amount: number;
    status: LedgerEntry['status'];
    receiptNumber?: string;
    paymentMethod?: string;
    partyId?: string;
    partyName?: string;
    referenceNote?: string;
    entryDate?: string;
  },
  _existingLedger: LedgerEntry[],
  _profile: UserProfile
): Promise<LedgerEntry> {
  const idemKey =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
  const res = await nexusApi.postLedger(
    {
      caseId: input.caseItem.id,
      category: input.category,
      entryKind: input.entryKind,
      amount: input.amount,
      status: input.status,
      receiptNumber: input.receiptNumber,
      paymentMethod: input.paymentMethod,
      partyId: input.partyId,
      partyName: input.partyName,
      referenceNote: input.referenceNote,
      entryDate: input.entryDate,
    },
    idemKey
  );
  return res.entry;
}

export async function recordMultiCaseClientPayment(input: {
  clientId: string;
  amount: number;
  receiptNumber?: string;
  paymentMethod?: string;
  paymentDate?: string;
  referenceNote?: string;
  allocations: Array<{ caseId: string; category: LedgerCategory; amount: number }>;
}): Promise<ClientPayment> {
  const idemKey =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
  const res = await nexusApi.allocatePayment(input, idemKey);
  return res.payment;
}

export async function updateCertificateDetails(
  caseItem: CaseRecord,
  details: {
    certificateNumber?: string;
    certificateDate?: string;
    courierName?: string;
    deliveryTrackingNo?: string;
    deliveredTo?: string;
    deliveryConfirmed?: boolean;
    subStage?: CaseSubStage;
  },
  _profile: UserProfile
): Promise<void> {
  await nexusApi.updateCertificate(caseItem.id, details);
}

export async function applyControlledCorrection(
  caseItem: CaseRecord,
  field: keyof CaseRecord,
  newValue: string,
  reason: string,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.applyCorrection(caseItem.id, {
    field: String(field),
    value: newValue,
    reason,
  });
}

export async function createOppositionEvent(
  input: Omit<OppositionEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  _profile: UserProfile
): Promise<OppositionEvent> {
  return nexusApi.createOpposition(input);
}

export async function updateOppositionEvent(
  opp: OppositionEvent,
  patch: Partial<OppositionEvent>,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.updateOpposition(opp.id, patch);
}

export function findBestJournalMatch(
  entry: { tmNumber?: string; markName: string; niceClass?: string; applicantName?: string },
  cases: CaseRecord[]
): { caseItem: CaseRecord | null; confidence: number } {
  const normTmDigits = normalizeTmDigits(entry.tmNumber);
  if (normTmDigits.length < 4) {
    return { caseItem: null, confidence: 0 };
  }
  const normalizeClass = (val?: string) => {
    const d = (val || '').replace(/\D/g, '');
    return d ? String(Number(d)) : '';
  };
  const entryClass = normalizeClass(entry.niceClass);
  for (const c of cases) {
    const cTmDigits = normalizeTmDigits(c.tmNumber);
    if (!cTmDigits || cTmDigits !== normTmDigits) continue;
    const cClass = normalizeClass(c.niceClass);
    if (entryClass && cClass && entryClass !== cClass) continue;
    return { caseItem: c, confidence: 100 };
  }
  return { caseItem: null, confidence: 0 };
}

export async function createJournalEntry(
  input: {
    journalNumber: string;
    publishDate?: string;
    tmNumber?: string;
    markName: string;
    niceClass?: string;
    applicantName?: string;
    pageNumber?: string;
    notes?: string;
  },
  _cases: CaseRecord[],
  _profile: UserProfile
): Promise<JournalEntry> {
  return nexusApi.createJournal(input);
}

export async function confirmJournalMatch(
  entry: JournalEntry,
  caseItem: CaseRecord,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.confirmJournalMatch(entry.id, caseItem.id);
}

export async function createDocumentRecord(
  input: {
    caseItem: CaseRecord;
    stage: string;
    subStage?: string;
    category: string;
    fileName: string;
    mimeType?: string;
    fileSize?: number;
    rawFile?: File | null;
    externalUrl?: string;
    contentDataUrl?: string;
    notes?: string;
  },
  _profile: UserProfile
): Promise<CaseDocument> {
  // Primary: upload raw binary to private Neon Object Storage (never stores base64 in PostgreSQL)
  if (input.rawFile instanceof File) {
    try {
      return await nexusApi.uploadDocument({
        caseId: input.caseItem.id,
        stage: input.stage,
        subStage: input.subStage || input.caseItem.subStage,
        category: input.category,
        file: input.rawFile,
        fileName: input.fileName || input.rawFile.name,
        notes: input.notes,
      });
    } catch (err) {
      // If user also provided a Google Drive / cloud fallback URL, persist the link instead
      if (input.externalUrl?.trim()) {
        return nexusApi.linkDocument({
          caseId: input.caseItem.id,
          stage: input.stage,
          subStage: input.subStage || input.caseItem.subStage,
          category: input.category,
          fileName: input.fileName || input.rawFile.name,
          externalUrl: input.externalUrl.trim(),
          mimeType: input.mimeType || input.rawFile.type,
          fileSize: input.fileSize || input.rawFile.size,
          notes: input.notes,
        });
      }
      throw err;
    }
  }

  // Fallback: Google Drive / external https:// link
  if (input.externalUrl?.trim()) {
    return nexusApi.linkDocument({
      caseId: input.caseItem.id,
      stage: input.stage,
      subStage: input.subStage || input.caseItem.subStage,
      category: input.category,
      fileName: input.fileName || input.category,
      externalUrl: input.externalUrl.trim(),
      mimeType: input.mimeType,
      fileSize: input.fileSize,
      notes: input.notes,
    });
  }

  throw new Error(
    'Attach a file (requires private Neon Object Storage) or paste a Google Drive / cloud link.'
  );
}

export async function deleteDocumentRecord(
  docItem: CaseDocument,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.deleteDocument(docItem.id);
}

export async function saveFilterView(
  name: string,
  filters: SavedView['filters'],
  isShared: boolean,
  _profile: UserProfile
): Promise<SavedView> {
  return nexusApi.createSavedView({ name, filters, isShared });
}

export async function deleteSavedView(id: string): Promise<void> {
  await nexusApi.deleteSavedView(id);
}

export async function saveSystemSettings(
  next: Omit<SystemSettings, 'id' | 'updatedAt' | 'updatedBy'>,
  _profile: UserProfile
): Promise<SystemSettings> {
  return nexusApi.saveSettings(next);
}

export async function updateUserRole(
  targetUser: UserProfile,
  newRole: UserProfile['role'],
  active: boolean,
  _profile: UserProfile
): Promise<void> {
  await nexusApi.updateUserRole(targetUser.uid, newRole, active);
}

export async function markNotificationRead(id: string): Promise<void> {
  await nexusApi.markNotificationRead(id);
}

export async function removeLegacySampleData(_profile: UserProfile): Promise<number> {
  const res = await nexusApi.removeLegacySampleData();
  return res.removedCount;
}
