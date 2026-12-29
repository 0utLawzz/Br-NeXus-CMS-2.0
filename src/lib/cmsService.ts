import { seedPortfolio } from './seedPortfolio';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from './firebase';
import {
  AgentRecord,
  AuditLog,
  CaseDocument,
  CaseRecord,
  CaseStage,
  CaseSubStage,
  ClientRecord,
  JournalEntry,
  LedgerEntry,
  NotificationItem,
  OppositionEvent,
  SavedView,
  SystemSettings,
  UserProfile,
} from '../types/cms';
import {
  checkAgentAssignmentGate,
  checkStageTransitionGate,
  computeCaseFinancialsFromLedger,
  getDefaultSubStage,
  isValidHttpUrl,
  slugifyId,
} from './workflow';

function nowIso(): string {
  return new Date().toISOString();
}

function actorMeta(profile?: UserProfile | null) {
  return {
    actorUid: auth.currentUser?.uid || 'unknown',
    actorName: profile?.displayName || auth.currentUser?.displayName || 'Staff User',
    actorEmail: profile?.email || auth.currentUser?.email || '',
  };
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  photoURL?: string
): Promise<UserProfile> {
  const userRef = doc(db, 'users', uid);
  const ts = nowIso();
  const isBootstrap = email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data() as Omit<UserProfile, 'id'>;
      if (isBootstrap && data.role !== 'admin') {
        const updated = { ...data, role: 'admin' as const, active: true, updatedAt: ts };
        await setDoc(userRef, updated);
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email,
          displayName: data.displayName || displayName,
          role: 'admin',
          active: true,
          createdAt: data.createdAt || ts,
          updatedAt: ts,
        });
        return { id: uid, ...updated };
      }
      return { id: uid, ...data };
    }

    const newProfile: Omit<UserProfile, 'id'> = {
      uid,
      email,
      displayName: displayName || email.split('@')[0] || 'Brandex User',
      title: isBootstrap ? 'Managing Partner & System Admin' : 'Team Member',
      role: isBootstrap ? 'admin' : 'viewer',
      active: true,
      ...(photoURL ? { photoURL } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    await setDoc(userRef, newProfile);
    if (isBootstrap) {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        email,
        displayName: newProfile.displayName,
        role: 'admin',
        active: true,
        createdAt: ts,
        updatedAt: ts,
      });
      // Ensure baseline settings doc exists for admin
      const settingsRef = doc(db, 'settings', 'workspace');
      const sSnap = await getDoc(settingsRef);
      if (!sSnap.exists()) {
        await setDoc(settingsRef, {
          firmName: 'Brandex Law Associates',
          currency: 'PKR',
          defaultS1Fee: 18000,
          defaultS2Fee: 22000,
          defaultS3Fee: 30000,
          defaultS4Fee: 25000,
          defaultDeliveryFee: 2500,
          deadlineWarningDays: 14,
          demoSeeded: false,
          updatedBy: newProfile.displayName,
          updatedAt: ts,
        });
      }
    }
    return { id: uid, ...newProfile };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export interface PortfolioSnapshot {
  cases: CaseRecord[];
  clients: ClientRecord[];
  agents: AgentRecord[];
  ledger: LedgerEntry[];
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
  firmName: 'Brandex Law Associates',
  currency: 'PKR',
  defaultS1Fee: 18000,
  defaultS2Fee: 22000,
  defaultS3Fee: 30000,
  defaultS4Fee: 25000,
  defaultDeliveryFee: 2500,
  deadlineWarningDays: 14,
  demoSeeded: false,
  updatedAt: nowIso(),
};

export async function loadPortfolio(profile: UserProfile): Promise<PortfolioSnapshot> {
  const canListUsers = profile.role === 'admin' || profile.role === 'manager';
  const uid = profile.uid;

  const safeFetch = async <T extends { id: string }>(
    colName: string,
    q: ReturnType<typeof query>
  ): Promise<T[]> => {
    try {
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as T));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colName);
    }
  };

  const [cases, clients, agents, ledger, oppositions, journals, documents, auditLogs, savedViews, notifications] =
    await Promise.all([
      safeFetch<CaseRecord>('cases', query(collection(db, 'cases'), orderBy('updatedAt', 'desc'), limit(200))),
      safeFetch<ClientRecord>('clients', query(collection(db, 'clients'), orderBy('name', 'asc'), limit(200))),
      safeFetch<AgentRecord>('agents', query(collection(db, 'agents'), orderBy('name', 'asc'), limit(100))),
      safeFetch<LedgerEntry>('ledger', query(collection(db, 'ledger'), orderBy('createdAt', 'desc'), limit(400))),
      safeFetch<OppositionEvent>('oppositions', query(collection(db, 'oppositions'), orderBy('createdAt', 'desc'), limit(200))),
      safeFetch<JournalEntry>('journals', query(collection(db, 'journals'), orderBy('createdAt', 'desc'), limit(200))),
      safeFetch<CaseDocument>('documents', query(collection(db, 'documents'), orderBy('createdAt', 'desc'), limit(250))),
      safeFetch<AuditLog>('auditLogs', query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(250))),
      safeFetch<SavedView>(
        'savedViews',
        profile.role === 'admin'
          ? query(collection(db, 'savedViews'), limit(50))
          : query(collection(db, 'savedViews'), where('userId', '==', uid), limit(50))
      ),
      safeFetch<NotificationItem>(
        'notifications',
        profile.role === 'admin'
          ? query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(100))
          : query(collection(db, 'notifications'), where('userId', '==', uid), limit(100))
      ),
    ]);

  let users: UserProfile[] = [profile];
  if (canListUsers) {
    users = await safeFetch<UserProfile>('users', query(collection(db, 'users'), limit(100)));
  }

  let settings: SystemSettings = DEFAULT_SETTINGS;
  try {
    const sSnap = await getDoc(doc(db, 'settings', 'workspace'));
    if (sSnap.exists()) {
      settings = { id: sSnap.id, ...(sSnap.data() as Omit<SystemSettings, 'id'>) };
    }
  } catch {
    settings = DEFAULT_SETTINGS;
  }

  return {
    cases,
    clients,
    agents,
    ledger,
    oppositions,
    journals,
    documents,
    auditLogs,
    savedViews,
    notifications,
    users,
    settings,
  };
}

export async function createClientRecord(
  input: Omit<ClientRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  profile: UserProfile
): Promise<ClientRecord> {
  const id = slugifyId('CLI');
  const ts = nowIso();
  const payload = {
    clientCode: input.clientCode.trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase(),
    name: input.name.trim(),
    companyName: (input.companyName || '').trim(),
    email: (input.email || '').trim(),
    phone: (input.phone || '').trim(),
    city: (input.city || '').trim(),
    country: (input.country || '').trim(),
    address: (input.address || '').trim(),
    notes: (input.notes || '').trim(),
    ownerId: profile.uid,
    createdAt: ts,
    updatedAt: ts,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'clients', id), payload);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    module: 'clients',
    action: 'CLIENT_CREATED',
    summary: `Created client ${payload.name} (${payload.clientCode}).`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `clients/${id}`);
  }
}

export async function updateClientRecord(
  id: string,
  updates: Partial<ClientRecord>,
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const clean = {
    name: (updates.name || '').trim(),
    companyName: (updates.companyName || '').trim(),
    email: (updates.email || '').trim(),
    phone: (updates.phone || '').trim(),
    city: (updates.city || '').trim(),
    country: (updates.country || '').trim(),
    address: (updates.address || '').trim(),
    notes: (updates.notes || '').trim(),
    updatedAt: ts,
  };
  try {
    await updateDoc(doc(db, 'clients', id), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${id}`);
  }
}

export async function createAgentRecord(
  input: Omit<AgentRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  profile: UserProfile
): Promise<AgentRecord> {
  const id = slugifyId('AGT');
  const ts = nowIso();
  const payload = {
    agentCode: input.agentCode.trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase(),
    name: input.name.trim(),
    firmName: (input.firmName || '').trim(),
    email: (input.email || '').trim(),
    phone: (input.phone || '').trim(),
    city: (input.city || '').trim(),
    specialty: (input.specialty || '').trim(),
    active: input.active ?? true,
    notes: (input.notes || '').trim(),
    ownerId: profile.uid,
    createdAt: ts,
    updatedAt: ts,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'agents', id), payload);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    module: 'agents',
    action: 'AGENT_CREATED',
    summary: `Added external agent ${payload.name} (${payload.agentCode}).`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `agents/${id}`);
  }
}

export async function createCaseRecord(
  input: {
    caseRef: string;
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
  profile: UserProfile
): Promise<CaseRecord> {
  const id = slugifyId('CASE');
  const ts = nowIso();
  const safeRef = input.caseRef.trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase();
  const cleanTags = (input.tags || []).slice(0, 10).map((t) => t.trim().slice(0, 40)).filter(Boolean);

  const payload = {
    caseRef: safeRef,
    tmNumber: (input.tmNumber || '').trim(),
    markName: input.markName.trim(),
    markType: input.markType || 'Word',
    niceClass: (input.niceClass || '').trim(),
    city: (input.city || '').trim(),
    jurisdiction: (input.jurisdiction || 'Pakistan IPO').trim(),
    clientId: input.clientId,
    clientName: (input.clientName || '').trim(),
    clientCode: (input.clientCode || '').trim(),
    agentId: '',
    agentName: '',
    stage: 'stage_1' as const,
    subStage: 'application_filed' as const,
    priority: input.priority || 'Normal',
    filingDate: input.filingDate || ts.slice(0, 10),
    internalDeadline: input.internalDeadline || '',
    statutoryDeadline: input.statutoryDeadline || '',
    journalNumber: '',
    journalDate: '',
    journalPage: '',
    tags: cleanTags,
    s1Fee: Math.max(0, Number(input.s1Fee) || 0),
    s1Paid: 0,
    s1Cleared: false,
    s2Fee: Math.max(0, Number(input.s2Fee) || 0),
    s2Paid: 0,
    s2Cleared: false,
    s3Fee: Math.max(0, Number(input.s3Fee) || 0),
    s3Paid: 0,
    s3Cleared: false,
    s4Fee: Math.max(0, Number(input.s4Fee) || 0),
    s4Paid: 0,
    s4Cleared: false,
    deliveryFee: Math.max(0, Number(input.deliveryFee) || 0),
    deliveryPaid: 0,
    deliveryCleared: false,
    // Revised policy: never charge REC or case opening
    recFee: 0,
    caseOpeningFee: 0,
    deliveryConfirmed: false,
    deliveryConfirmedAt: '',
    courierName: '',
    deliveryTrackingNo: '',
    deliveredTo: '',
    certificateNumber: '',
    certificateDate: '',
    stoppedReason: '',
    stoppedAt: '',
    stoppedBy: '',
    notes: (input.notes || '').trim(),
    ownerId: profile.uid,
    createdBy: profile.displayName,
    updatedBy: profile.displayName,
    createdAt: ts,
    updatedAt: ts,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'cases', id), payload);

  // Create initial S1 fee request in Ledger (source of truth) when fee > 0
  if (payload.s1Fee > 0) {
    batch.set(doc(db, 'ledger', slugifyId('LED')), {
      caseId: id,
      caseRef: safeRef,
      ledgerType: 'client',
      category: 'S1',
      entryKind: 'request',
      amount: payload.s1Fee,
      status: 'pending',
      partyId: payload.clientId,
      partyName: payload.clientName,
      referenceNote: 'Stage 1 — Application filing fee request (no REC/opening fee charged).',
      recordedBy: profile.displayName,
      entryDate: payload.filingDate,
      ownerId: profile.uid,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: id,
    caseRef: safeRef,
    module: 'cases',
    action: 'CASE_CREATED',
    summary: `Opened case ${safeRef} for "${payload.markName}" at Stage 1 (Application Filed). REC/Opening fee: 0.`,
    ...actorMeta(profile),
    createdAt: ts,
  });

  try {
    await batch.commit();
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `cases/${id}`);
  }
}

export async function transitionCaseStage(
  caseItem: CaseRecord,
  targetStage: CaseStage,
  targetSubStage: CaseSubStage | undefined,
  profile: UserProfile,
  options?: { stoppedReason?: string; deliveryConfirmed?: boolean; deliveryMeta?: { courierName?: string; deliveryTrackingNo?: string; deliveredTo?: string } }
): Promise<void> {
  const gate = checkStageTransitionGate(
    options?.deliveryConfirmed !== undefined
      ? { ...caseItem, deliveryConfirmed: options.deliveryConfirmed }
      : caseItem,
    targetStage
  );
  if (!gate.allowed) {
    throw new Error(gate.reason || 'Transition blocked by workflow rule.');
  }

  if (targetStage === 'stopped') {
    const reason = (options?.stoppedReason || '').trim();
    if (reason.length < 5) {
      throw new Error('A mandatory reason (at least 5 characters) is required to stop a case.');
    }
  }

  const ts = nowIso();
  const nextSub = targetSubStage || getDefaultSubStage(targetStage);
  const patch: Record<string, unknown> = {
    stage: targetStage,
    subStage: nextSub,
    updatedBy: profile.displayName,
    updatedAt: ts,
  };

  if (targetStage === 'stopped') {
    patch.stoppedReason = (options?.stoppedReason || '').trim();
    patch.stoppedAt = ts;
    patch.stoppedBy = profile.displayName;
  }

  if (targetStage === 'completed') {
    patch.deliveryConfirmed = true;
    patch.deliveryConfirmedAt = ts;
    if (options?.deliveryMeta?.courierName) patch.courierName = options.deliveryMeta.courierName;
    if (options?.deliveryMeta?.deliveryTrackingNo) patch.deliveryTrackingNo = options.deliveryMeta.deliveryTrackingNo;
    if (options?.deliveryMeta?.deliveredTo) patch.deliveredTo = options.deliveryMeta.deliveredTo;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'cases', caseItem.id), patch);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'workflow',
    action: targetStage === 'stopped' ? 'CASE_STOPPED' : targetStage === 'completed' ? 'CASE_COMPLETED' : 'STAGE_ADVANCED',
    summary:
      targetStage === 'stopped'
        ? `Case stopped from ${caseItem.stage}. Reason: ${patch.stoppedReason}`
        : `Transitioned ${caseItem.stage} (${caseItem.subStage}) → ${targetStage} (${nextSub}).`,
    fieldChanged: 'stage',
    previousValue: `${caseItem.stage}/${caseItem.subStage}`,
    newValue: `${targetStage}/${nextSub}`,
    ...(targetStage === 'stopped' ? { correctionReason: String(patch.stoppedReason) } : {}),
    ...actorMeta(profile),
    createdAt: ts,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cases/${caseItem.id}`);
  }
}

export async function updateCaseSubStage(
  caseItem: CaseRecord,
  subStage: CaseSubStage,
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.update(doc(db, 'cases', caseItem.id), {
    subStage,
    updatedBy: profile.displayName,
    updatedAt: ts,
  });
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'workflow',
    action: 'SUBSTAGE_UPDATED',
    summary: `Updated sub-stage from ${caseItem.subStage} to ${subStage}.`,
    fieldChanged: 'subStage',
    previousValue: caseItem.subStage,
    newValue: subStage,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cases/${caseItem.id}`);
  }
}

export async function assignAgentToCase(
  caseItem: CaseRecord,
  agent: AgentRecord,
  profile: UserProfile
): Promise<void> {
  const gate = checkAgentAssignmentGate(caseItem);
  if (!gate.allowed) {
    throw new Error(gate.reason);
  }
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.update(doc(db, 'cases', caseItem.id), {
    agentId: agent.id,
    agentName: agent.name,
    subStage: caseItem.stage === 'stage_2' ? 'assigned' : caseItem.subStage,
    updatedBy: profile.displayName,
    updatedAt: ts,
  });
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'agents',
    action: 'AGENT_ASSIGNED',
    summary: `Assigned agent ${agent.name} (${agent.agentCode}) to case ${caseItem.caseRef} (S2 cleared verified).`,
    fieldChanged: 'agentId',
    previousValue: caseItem.agentName || 'Unassigned',
    newValue: agent.name,
    ...actorMeta(profile),
    createdAt: ts,
  });
  batch.set(doc(db, 'notifications', slugifyId('NTF')), {
    userId: profile.uid,
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    category: 'agent_assignment',
    severity: 'info',
    title: `Agent assigned: ${caseItem.caseRef}`,
    message: `${agent.name} assigned to handle ${caseItem.markName}.`,
    isStatutory: false,
    read: false,
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cases/${caseItem.id}`);
  }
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
  existingLedger: LedgerEntry[],
  profile: UserProfile
): Promise<LedgerEntry> {
  const id = slugifyId('LED');
  const ts = nowIso();
  const payload = {
    caseId: input.caseItem.id,
    caseRef: input.caseItem.caseRef,
    ledgerType: input.ledgerType,
    category: input.category,
    entryKind: input.entryKind,
    amount: Math.max(0, Number(input.amount) || 0),
    status: input.status,
    receiptNumber: (input.receiptNumber || '').trim(),
    paymentMethod: (input.paymentMethod || '').trim(),
    partyId: input.partyId || (input.ledgerType === 'client' ? input.caseItem.clientId : input.caseItem.agentId || ''),
    partyName: input.partyName || (input.ledgerType === 'client' ? input.caseItem.clientName || '' : input.caseItem.agentName || ''),
    referenceNote: (input.referenceNote || '').trim(),
    recordedBy: profile.displayName,
    entryDate: input.entryDate || ts.slice(0, 10),
    ownerId: profile.uid,
    createdAt: ts,
    updatedAt: ts,
  };

  const newEntry: LedgerEntry = { id, ...payload };
  const batch = writeBatch(db);
  batch.set(doc(db, 'ledger', id), payload);

  // Recompute case financial clearance flags atomically from Ledger (single source of truth)
  if (input.ledgerType === 'client' && ['S1', 'S2', 'S3', 'S4', 'DELIVERY'].includes(input.category)) {
    const fin = computeCaseFinancialsFromLedger(input.caseItem, [newEntry, ...existingLedger]);
    batch.update(doc(db, 'cases', input.caseItem.id), {
      s1Fee: fin.s1Fee,
      s1Paid: fin.s1Paid,
      s1Cleared: fin.s1Cleared,
      s2Fee: fin.s2Fee,
      s2Paid: fin.s2Paid,
      s2Cleared: fin.s2Cleared,
      s3Fee: fin.s3Fee,
      s3Paid: fin.s3Paid,
      s3Cleared: fin.s3Cleared,
      s4Fee: fin.s4Fee,
      s4Paid: fin.s4Paid,
      s4Cleared: fin.s4Cleared,
      deliveryFee: fin.deliveryFee,
      deliveryPaid: fin.deliveryPaid,
      deliveryCleared: fin.deliveryCleared,
      updatedBy: profile.displayName,
      updatedAt: ts,
    });
  }

  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: input.caseItem.id,
    caseRef: input.caseItem.caseRef,
    module: 'ledger',
    action: `${input.ledgerType.toUpperCase()}_${input.entryKind.toUpperCase()}`,
    summary: `Recorded ${input.ledgerType} ${input.entryKind} (${input.category}) of ${payload.amount.toLocaleString()} for ${input.caseItem.caseRef}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });

  try {
    await batch.commit();
    return newEntry;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `ledger/${id}`);
  }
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
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const patch: Record<string, unknown> = {
    certificateNumber: (details.certificateNumber ?? caseItem.certificateNumber ?? '').trim(),
    certificateDate: (details.certificateDate ?? caseItem.certificateDate ?? '').trim(),
    courierName: (details.courierName ?? caseItem.courierName ?? '').trim(),
    deliveryTrackingNo: (details.deliveryTrackingNo ?? caseItem.deliveryTrackingNo ?? '').trim(),
    deliveredTo: (details.deliveredTo ?? caseItem.deliveredTo ?? '').trim(),
    deliveryConfirmed: details.deliveryConfirmed ?? caseItem.deliveryConfirmed,
    ...(details.deliveryConfirmed ? { deliveryConfirmedAt: ts } : {}),
    ...(details.subStage ? { subStage: details.subStage } : {}),
    updatedBy: profile.displayName,
    updatedAt: ts,
  };
  const batch = writeBatch(db);
  batch.update(doc(db, 'cases', caseItem.id), patch);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'certificates',
    action: details.deliveryConfirmed ? 'DELIVERY_CONFIRMED' : 'CERTIFICATE_UPDATED',
    summary: details.deliveryConfirmed
      ? `Confirmed certificate delivery for ${caseItem.caseRef} to ${patch.deliveredTo || 'client'}.`
      : `Updated certificate/dispatch details for ${caseItem.caseRef}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cases/${caseItem.id}`);
  }
}

export async function applyControlledCorrection(
  caseItem: CaseRecord,
  field: keyof CaseRecord,
  newValue: string,
  reason: string,
  profile: UserProfile
): Promise<void> {
  if (reason.trim().length < 8) {
    throw new Error('Controlled correction requires a detailed reason (minimum 8 characters).');
  }
  const ts = nowIso();
  const prevVal = String(caseItem[field] ?? '');
  const batch = writeBatch(db);
  const updateValue =
    field === 'tags'
      ? newValue.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10)
      : newValue.trim();

  batch.update(doc(db, 'cases', caseItem.id), {
    [field]: updateValue,
    updatedBy: profile.displayName,
    updatedAt: ts,
  });
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'correction',
    action: 'CONTROLLED_CORRECTION',
    summary: `Audited correction on ${String(field)} for ${caseItem.caseRef}.`,
    fieldChanged: String(field),
    previousValue: prevVal.slice(0, 500),
    newValue: String(Array.isArray(updateValue) ? updateValue.join(', ') : updateValue).slice(0, 500),
    correctionReason: reason.trim().slice(0, 600),
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cases/${caseItem.id}`);
  }
}

export async function createOppositionEvent(
  input: Omit<OppositionEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  profile: UserProfile
): Promise<OppositionEvent> {
  const id = slugifyId('OPP');
  const ts = nowIso();
  const payload = {
    ...input,
    opponentName: input.opponentName.trim(),
    opponentCounsel: (input.opponentCounsel || '').trim(),
    noticeNumber: (input.noticeNumber || '').trim(),
    responseSummary: (input.responseSummary || '').trim(),
    evidenceNotes: (input.evidenceNotes || '').trim(),
    outcomeNotes: (input.outcomeNotes || '').trim(),
    ownerId: profile.uid,
    createdAt: ts,
    updatedAt: ts,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'oppositions', id), payload);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: input.caseId,
    caseRef: input.caseRef,
    module: 'oppositions',
    action: 'OPPOSITION_OPENED',
    summary: `Logged opposition proceeding against ${input.caseRef} by ${payload.opponentName}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `oppositions/${id}`);
  }
}

export async function updateOppositionEvent(
  opp: OppositionEvent,
  patch: Partial<OppositionEvent>,
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.update(doc(db, 'oppositions', opp.id), {
    ...patch,
    updatedAt: ts,
  });
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: opp.caseId,
    caseRef: opp.caseRef,
    module: 'oppositions',
    action: 'OPPOSITION_UPDATED',
    summary: `Updated opposition (${opp.opponentName}) status to ${patch.status || opp.status}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `oppositions/${opp.id}`);
  }
}

export function findBestJournalMatch(
  entry: { tmNumber?: string; markName: string; niceClass?: string; applicantName?: string },
  cases: CaseRecord[]
): { caseItem: CaseRecord | null; confidence: number } {
  let best: CaseRecord | null = null;
  let score = 0;

  const normTm = (entry.tmNumber || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const normMark = entry.markName.trim().toLowerCase();
  const normClass = (entry.niceClass || '').trim();
  const normApplicant = (entry.applicantName || '').trim().toLowerCase();

  for (const c of cases) {
    let cur = 0;
    const cTm = (c.tmNumber || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (normTm && cTm && normTm === cTm) {
      cur = 100;
    } else {
      if (normMark && c.markName.trim().toLowerCase() === normMark) cur += 65;
      else if (normMark && c.markName.trim().toLowerCase().includes(normMark)) cur += 35;
      if (normClass && c.niceClass === normClass) cur += 15;
      if (normApplicant && (c.clientName || '').toLowerCase().includes(normApplicant)) cur += 20;
    }
    if (cur > score) {
      score = cur;
      best = c;
    }
  }
  return score >= 50 ? { caseItem: best, confidence: Math.min(100, score) } : { caseItem: null, confidence: 0 };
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
  cases: CaseRecord[],
  profile: UserProfile
): Promise<JournalEntry> {
  const id = slugifyId('JRN');
  const ts = nowIso();
  const match = findBestJournalMatch(input, cases);
  const payload = {
    journalNumber: input.journalNumber.trim(),
    publishDate: input.publishDate || ts.slice(0, 10),
    tmNumber: (input.tmNumber || '').trim(),
    markName: input.markName.trim(),
    niceClass: (input.niceClass || '').trim(),
    applicantName: (input.applicantName || '').trim(),
    pageNumber: (input.pageNumber || '').trim(),
    matchedCaseId: match.caseItem?.id || '',
    matchedCaseRef: match.caseItem?.caseRef || '',
    matchConfidence: match.confidence,
    matchStatus: (match.caseItem ? 'suggested' : 'unmatched') as JournalEntry['matchStatus'],
    notes: (input.notes || '').trim(),
    ownerId: profile.uid,
    createdAt: ts,
    updatedAt: ts,
  };
  try {
    await setDoc(doc(db, 'journals', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `journals/${id}`);
  }
}

export async function confirmJournalMatch(
  entry: JournalEntry,
  caseItem: CaseRecord,
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.update(doc(db, 'journals', entry.id), {
    matchedCaseId: caseItem.id,
    matchedCaseRef: caseItem.caseRef,
    matchConfidence: 100,
    matchStatus: 'confirmed',
    updatedAt: ts,
  });
  batch.update(doc(db, 'cases', caseItem.id), {
    journalNumber: entry.journalNumber,
    journalDate: entry.publishDate || ts.slice(0, 10),
    journalPage: entry.pageNumber || '',
    updatedBy: profile.displayName,
    updatedAt: ts,
  });
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: caseItem.id,
    caseRef: caseItem.caseRef,
    module: 'journals',
    action: 'JOURNAL_MATCH_CONFIRMED',
    summary: `Confirmed Journal #${entry.journalNumber} publication match for ${caseItem.caseRef}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `journals/${entry.id}`);
  }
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
    externalUrl?: string;
    contentDataUrl?: string;
    notes?: string;
  },
  profile: UserProfile
): Promise<CaseDocument> {
  if (input.externalUrl && !isValidHttpUrl(input.externalUrl)) {
    throw new Error('External document link must start with https:// or http://');
  }
  const id = slugifyId('DOC');
  const ts = nowIso();
  const payload = {
    caseId: input.caseItem.id,
    caseRef: input.caseItem.caseRef,
    stage: input.stage,
    subStage: input.subStage || input.caseItem.subStage,
    category: input.category,
    fileName: input.fileName.trim().slice(0, 200),
    mimeType: input.mimeType || '',
    fileSize: Number(input.fileSize || 0),
    externalUrl: (input.externalUrl || '').trim(),
    contentDataUrl: (input.contentDataUrl || '').slice(0, 349000),
    notes: (input.notes || '').trim(),
    uploadedBy: profile.displayName,
    ownerId: profile.uid,
    createdAt: ts,
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'documents', id), payload);
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: input.caseItem.id,
    caseRef: input.caseItem.caseRef,
    module: 'documents',
    action: 'DOCUMENT_UPLOADED',
    summary: `Uploaded ${payload.category} file "${payload.fileName}" (${payload.stage}).`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `documents/${id}`);
  }
}

export async function deleteDocumentRecord(docItem: CaseDocument, profile: UserProfile): Promise<void> {
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'documents', docItem.id));
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    caseId: docItem.caseId,
    caseRef: docItem.caseRef,
    module: 'documents',
    action: 'DOCUMENT_REMOVED',
    summary: `Removed document "${docItem.fileName}" from ${docItem.caseRef}.`,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `documents/${docItem.id}`);
  }
}

export async function saveFilterView(
  name: string,
  filters: SavedView['filters'],
  isShared: boolean,
  profile: UserProfile
): Promise<SavedView> {
  const id = slugifyId('VW');
  const ts = nowIso();
  const payload = {
    name: name.trim().slice(0, 100),
    userId: profile.uid,
    isShared,
    filters,
    createdAt: ts,
    updatedAt: ts,
  };
  try {
    await setDoc(doc(db, 'savedViews', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `savedViews/${id}`);
  }
}

export async function deleteSavedView(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'savedViews', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `savedViews/${id}`);
  }
}

export async function saveSystemSettings(
  next: Omit<SystemSettings, 'id' | 'updatedAt' | 'updatedBy'>,
  profile: UserProfile
): Promise<SystemSettings> {
  if (next.googleSheetsUrl && !isValidHttpUrl(next.googleSheetsUrl)) {
    throw new Error('Google Sheets URL must start with https:// or http://');
  }
  if (next.driveFolderUrl && !isValidHttpUrl(next.driveFolderUrl)) {
    throw new Error('Google Drive URL must start with https:// or http://');
  }
  const ts = nowIso();
  const payload = {
    firmName: next.firmName.trim(),
    currency: next.currency.trim().toUpperCase(),
    defaultS1Fee: Math.max(0, Number(next.defaultS1Fee) || 0),
    defaultS2Fee: Math.max(0, Number(next.defaultS2Fee) || 0),
    defaultS3Fee: Math.max(0, Number(next.defaultS3Fee) || 0),
    defaultS4Fee: Math.max(0, Number(next.defaultS4Fee) || 0),
    defaultDeliveryFee: Math.max(0, Number(next.defaultDeliveryFee) || 0),
    deadlineWarningDays: Math.max(1, Math.min(365, Number(next.deadlineWarningDays) || 14)),
    googleSheetsUrl: (next.googleSheetsUrl || '').trim(),
    driveFolderUrl: (next.driveFolderUrl || '').trim(),
    demoSeeded: next.demoSeeded ?? false,
    updatedBy: profile.displayName,
    updatedAt: ts,
  };
  try {
    await setDoc(doc(db, 'settings', 'workspace'), payload);
    return { id: 'workspace', ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/workspace');
  }
}

export async function updateUserRole(
  targetUser: UserProfile,
  newRole: UserProfile['role'],
  active: boolean,
  profile: UserProfile
): Promise<void> {
  const ts = nowIso();
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', targetUser.uid), {
    role: newRole,
    active,
    updatedAt: ts,
  });
  if (newRole === 'admin' && active) {
    batch.set(doc(db, 'admins', targetUser.uid), {
      uid: targetUser.uid,
      email: targetUser.email,
      displayName: targetUser.displayName,
      role: 'admin',
      active: true,
      createdAt: targetUser.createdAt || ts,
      updatedAt: ts,
    });
  }
  batch.set(doc(db, 'auditLogs', slugifyId('AUD')), {
    module: 'settings',
    action: 'ROLE_UPDATED',
    summary: `Updated ${targetUser.email} role to ${newRole} (active: ${active}).`,
    fieldChanged: 'role',
    previousValue: targetUser.role,
    newValue: newRole,
    ...actorMeta(profile),
    createdAt: ts,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function seedSamplePortfolio(profile: UserProfile): Promise<void> {
  if (!auth.currentUser?.emailVerified || auth.currentUser.uid !== profile.uid || profile.role !== 'admin') {
    throw new Error('Sign in as a verified administrator to load the sample portfolio.');
  }
  await seedPortfolio(db, profile);
}
