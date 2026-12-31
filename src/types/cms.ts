export type UserRole = 'admin' | 'manager' | 'associate' | 'finance' | 'viewer';

export type CaseStage = 'stage_1' | 'stage_2' | 'stage_3' | 'stage_4' | 'completed' | 'stopped';

export type CaseSubStage =
  | 'application_filed'
  | 'examination'
  | 'acknowledgement'
  | 'assigned'
  | 'hearing'
  | 'accepted'
  | 'published'
  | 'demand_note_received'
  | 'demand_note_submitted'
  | 'cer_acknowledgement'
  | 'certificate_received'
  | 'certificate_dispatched'
  | 'certificate_delivered'
  | 'completed'
  | 'stopped';

export type MarkType = 'Word' | 'Device' | 'Combined' | 'Copyright' | 'Unknown';
export type CasePriority = 'Normal' | 'High' | 'Urgent';
export type CaseSeries = 'A' | 'N' | 'X';
export type ServiceGroup = 'Trademark' | 'Copyright' | 'NTN/Tax' | 'Company/SECP' | 'Other';

export type LedgerType = 'client';
export type LedgerCategory =
  | 'S1'
  | 'S2'
  | 'S3'
  | 'S4'
  | 'DELIVERY'
  | 'OTHER';
export type LedgerEntryKind = 'request' | 'receipt' | 'disbursement' | 'adjustment';
export type LedgerStatus = 'pending' | 'partial' | 'cleared' | 'void';

export type OppositionStatus =
  | 'active'
  | 'response_filed'
  | 'evidence_stage'
  | 'extension_requested'
  | 'hearing_scheduled'
  | 'dismissed'
  | 'sustained'
  | 'settled';

export type JournalMatchStatus = 'unmatched' | 'suggested' | 'confirmed' | 'dismissed';

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  title?: string;
  role: UserRole;
  active: boolean;
  photoURL?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClientRecord {
  id: string;
  clientCode: string;
  name: string;
  companyName?: string;
  email?: string;
  phone?: string;
  city?: string;
  country?: string;
  address?: string;
  driveFolderId?: string;
  defaultS1Fee?: number | null;
  defaultS2Fee?: number | null;
  defaultS3Fee?: number | null;
  defaultS4Fee?: number | null;
  defaultDeliveryFee?: number | null;
  customServiceRates?: Record<string, number>;
  notes?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CaseRecord {
  id: string;
  caseRef: string;
  tmNumber?: string;
  markName: string;
  markType?: MarkType;
  niceClass?: string;
  city?: string;
  jurisdiction?: string;
  clientId: string;
  clientName?: string;
  clientCode?: string;
  agentId?: string;
  agentName?: string;
  stage: CaseStage;
  subStage: CaseSubStage;
  priority?: CasePriority;
  filingDate?: string;
  internalDeadline?: string;
  statutoryDeadline?: string;
  journalNumber?: string;
  journalDate?: string;
  journalPage?: string;
  tags?: string[];
  driveFolderId?: string;
  serviceGroup?: ServiceGroup;
  caseSeries?: CaseSeries;
  financialsVerified?: boolean;
  s1Fee?: number;
  s1Paid?: number;
  s1Cleared: boolean;
  s2Fee?: number;
  s2Paid?: number;
  s2Cleared: boolean;
  s3Fee?: number;
  s3Paid?: number;
  s3Cleared: boolean;
  s4Fee?: number;
  s4Paid?: number;
  s4Cleared: boolean;
  deliveryFee?: number;
  deliveryPaid?: number;
  deliveryCleared: boolean;
  recFee: number; // Always 0
  caseOpeningFee: number; // Always 0
  deliveryConfirmed: boolean;
  deliveryConfirmedAt?: string;
  courierName?: string;
  deliveryTrackingNo?: string;
  deliveredTo?: string;
  certificateNumber?: string;
  certificateDate?: string;
  stoppedReason?: string;
  stoppedAt?: string;
  stoppedBy?: string;
  notes?: string;
  ownerId: string;
  createdBy?: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  caseId: string;
  caseRef: string;
  ledgerType: LedgerType;
  category: LedgerCategory;
  serviceGroup?: ServiceGroup;
  entryKind: LedgerEntryKind;
  amount: number;
  status: LedgerStatus;
  receiptNumber?: string;
  paymentMethod?: string;
  partyId?: string;
  partyName?: string;
  referenceNote?: string;
  recordedBy?: string;
  entryDate?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAllocation {
  id: string;
  paymentId: string;
  caseId: string;
  caseRef: string;
  category: LedgerCategory;
  serviceGroup: ServiceGroup;
  amount: number;
  ledgerEntryId?: string;
  createdAt: string;
}

export interface ClientPayment {
  id: string;
  clientId: string;
  clientName?: string;
  receiptNumber?: string;
  amount: number;
  allocatedAmount: number;
  unappliedAmount: number;
  paymentMethod?: string;
  paymentDate?: string;
  referenceNote?: string;
  status: 'cleared' | 'void';
  recordedBy?: string;
  ownerId: string;
  allocations: PaymentAllocation[];
  createdAt: string;
  updatedAt: string;
}

export interface OppositionEvent {
  id: string;
  caseId: string;
  caseRef: string;
  opponentName: string;
  opponentCounsel?: string;
  noticeNumber?: string;
  noticeDate?: string;
  statutoryDeadline?: string;
  hearingDate?: string;
  extensionUntil?: string;
  status: OppositionStatus;
  responseSummary?: string;
  evidenceNotes?: string;
  outcomeNotes?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface JournalEntry {
  id: string;
  journalNumber: string;
  publishDate?: string;
  tmNumber?: string;
  markName: string;
  niceClass?: string;
  applicantName?: string;
  pageNumber?: string;
  matchedCaseId?: string;
  matchedCaseRef?: string;
  matchConfidence?: number;
  matchStatus: JournalMatchStatus;
  notes?: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CaseDocument {
  id: string;
  caseId: string;
  caseRef: string;
  stage: string;
  subStage?: string;
  category: string;
  fileName: string;
  mimeType?: string;
  fileSize?: number;
  storageBackend?: 'storage' | 'external';
  downloadUrl?: string;
  externalUrl?: string;
  templateCode?: '' | 'TM-1' | 'TM-48';
  contentDataUrl?: string;
  notes?: string;
  uploadedBy?: string;
  ownerId: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  caseId?: string;
  caseRef?: string;
  module: string;
  action: string;
  summary: string;
  fieldChanged?: string;
  previousValue?: string;
  newValue?: string;
  correctionReason?: string;
  actorUid: string;
  actorName?: string;
  actorEmail?: string;
  createdAt: string;
}

export interface CaseFilters {
  search: string;
  stage: string;
  subStage: string;
  clientId: string;
  niceClass: string;
  city: string;
  journalNumber: string;
  paymentStatus: 'all' | 'cleared' | 'pending' | 'blocked';
  deadlineState: 'all' | 'overdue' | 'due_soon' | 'statutory';
  filingFrom: string;
  filingTo: string;
  tags: string[];
}

export interface SavedView {
  id: string;
  name: string;
  userId: string;
  isShared: boolean;
  filters: CaseFilters;
  createdAt: string;
  updatedAt: string;
}

export interface SystemSettings {
  id: string;
  firmName: string;
  currency: string;
  defaultS1Fee: number;
  defaultS2Fee: number;
  defaultS3Fee: number;
  defaultS4Fee: number;
  defaultDeliveryFee: number;
  deadlineWarningDays: number;
  googleSheetsUrl?: string;
  driveFolderUrl?: string;
  updatedBy?: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  caseId?: string;
  caseRef?: string;
  category: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  isStatutory?: boolean;
  read: boolean;
  createdAt: string;
}

export type ModuleKey =
  | 'dashboard'
  | 'cases'
  | 'clients'
  | 'ledger'
  | 'journals'
  | 'oppositions'
  | 'documents'
  | 'certificates'
  | 'notifications'
  | 'reports'
  | 'audit'
  | 'settings';
