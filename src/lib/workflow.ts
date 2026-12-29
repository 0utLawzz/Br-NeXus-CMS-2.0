import { CaseFilters, CaseRecord, CaseStage, CaseSubStage, LedgerEntry } from '../types/cms';

export interface SubStageMeta {
  key: CaseSubStage;
  label: string;
  shortLabel: string;
  optional?: boolean;
  altPath?: boolean;
  description: string;
}

export interface StageMeta {
  key: CaseStage;
  number: string;
  title: string;
  shortTitle: string;
  color: string;
  subStages: SubStageMeta[];
  exitGateLabel: string;
}

export const WORKFLOW_STAGES: StageMeta[] = [
  {
    key: 'stage_1',
    number: '01',
    title: 'Stage 1 — Application',
    shortTitle: 'Application',
    color: '#351354',
    exitGateLabel: 'S1 payment cleared required to enter Stage 2',
    subStages: [
      {
        key: 'application_filed',
        label: 'Application Filed',
        shortLabel: 'Filed',
        description: 'TM/CPR application formally lodged with the registry.',
      },
      {
        key: 'examination',
        label: 'Examination (optional)',
        shortLabel: 'Examination',
        optional: true,
        description: 'Optional preliminary examination or objection review.',
      },
      {
        key: 'acknowledgement',
        label: 'Acknowledgement',
        shortLabel: 'Acknowledgement',
        description: 'Official filing receipt and acknowledgement issued.',
      },
    ],
  },
  {
    key: 'stage_2',
    number: '02',
    title: 'Stage 2 — Processing',
    shortTitle: 'Processing',
    color: '#6D28D9',
    exitGateLabel: 'S2 payment cleared required for Agent Assignment & Stage 3',
    subStages: [
      {
        key: 'assigned',
        label: 'Assigned',
        shortLabel: 'Assigned',
        description: 'Case assigned to counsel/agent (requires S2 cleared).',
      },
      {
        key: 'hearing',
        label: 'Hearing',
        shortLabel: 'Hearing',
        altPath: true,
        description: 'Alternative hearing path before registry officer.',
      },
      {
        key: 'accepted',
        label: 'Accepted',
        shortLabel: 'Accepted',
        altPath: true,
        description: 'Application accepted for publication (direct or post-hearing).',
      },
    ],
  },
  {
    key: 'stage_3',
    number: '03',
    title: 'Stage 3 — Publication',
    shortTitle: 'Publication',
    color: '#FF6418',
    exitGateLabel: 'S3 payment cleared required to enter Stage 4',
    subStages: [
      {
        key: 'published',
        label: 'Published',
        shortLabel: 'Published',
        description: 'Published in Trade Marks Journal; opposition window monitored.',
      },
      {
        key: 'demand_note_received',
        label: 'Demand Note Received',
        shortLabel: 'DN Received',
        description: 'Official registration fee demand note issued.',
      },
      {
        key: 'demand_note_submitted',
        label: 'Demand Note Submitted',
        shortLabel: 'DN Submitted',
        description: 'Demand note receipt paid and submitted to registry.',
      },
    ],
  },
  {
    key: 'stage_4',
    number: '04',
    title: 'Stage 4 — Registration',
    shortTitle: 'Registration',
    color: '#C5A568',
    exitGateLabel: 'S4 + Delivery charges cleared & delivery confirmation required',
    subStages: [
      {
        key: 'cer_acknowledgement',
        label: 'CER Acknowledgement',
        shortLabel: 'CER Ack.',
        description: 'Certificate request acknowledgement confirmed.',
      },
      {
        key: 'certificate_received',
        label: 'Certificate Received',
        shortLabel: 'Cert. Received',
        description: 'Original registration certificate received at office.',
      },
      {
        key: 'certificate_dispatched',
        label: 'Certificate Dispatched',
        shortLabel: 'Dispatched',
        description: 'Certificate dispatched via courier with tracking number.',
      },
      {
        key: 'certificate_delivered',
        label: 'Certificate Delivered',
        shortLabel: 'Delivered',
        description: 'Client confirmed physical receipt of certificate.',
      },
    ],
  },
];

export const STAGE_LABELS: Record<CaseStage, string> = {
  stage_1: 'Stage 1 — Application',
  stage_2: 'Stage 2 — Processing',
  stage_3: 'Stage 3 — Publication',
  stage_4: 'Stage 4 — Registration',
  completed: 'Completed',
  stopped: 'Stopped',
};

export const STAGE_SHORT_LABELS: Record<CaseStage, string> = {
  stage_1: 'Application',
  stage_2: 'Processing',
  stage_3: 'Publication',
  stage_4: 'Registration',
  completed: 'Completed',
  stopped: 'Stopped',
};

export const SUB_STAGE_LABELS: Record<string, string> = {
  application_filed: 'Application Filed',
  examination: 'Examination',
  acknowledgement: 'Acknowledgement',
  assigned: 'Assigned',
  hearing: 'Hearing',
  accepted: 'Accepted',
  published: 'Published',
  demand_note_received: 'Demand Note Received',
  demand_note_submitted: 'Demand Note Submitted',
  cer_acknowledgement: 'CER Acknowledgement',
  certificate_received: 'Certificate Received',
  certificate_dispatched: 'Certificate Dispatched',
  certificate_delivered: 'Certificate Delivered',
  completed: 'Completed',
  stopped: 'Stopped',
};

export const STAGE_ORDER: CaseStage[] = ['stage_1', 'stage_2', 'stage_3', 'stage_4', 'completed'];

export function getStageProgressPercent(caseItem: CaseRecord): number {
  if (caseItem.stage === 'completed') return 100;
  if (caseItem.stage === 'stopped') {
    const subIdx = Object.keys(SUB_STAGE_LABELS).indexOf(caseItem.subStage);
    return Math.min(85, Math.max(12, Math.round((subIdx / 13) * 100)));
  }
  const map: Record<string, number> = {
    application_filed: 10,
    examination: 18,
    acknowledgement: 25,
    assigned: 36,
    hearing: 43,
    accepted: 50,
    published: 60,
    demand_note_received: 68,
    demand_note_submitted: 75,
    cer_acknowledgement: 82,
    certificate_received: 88,
    certificate_dispatched: 94,
    certificate_delivered: 98,
    completed: 100,
  };
  return map[caseItem.subStage] ?? 10;
}

export interface GateCheckResult {
  allowed: boolean;
  reason?: string;
  requiredFlag?: string;
}

export function checkStageTransitionGate(caseItem: CaseRecord, targetStage: CaseStage): GateCheckResult {
  if (caseItem.stage === 'completed') {
    return { allowed: false, reason: 'Case is completed and locked. Admin override required for corrections.' };
  }
  if (caseItem.stage === 'stopped') {
    return { allowed: false, reason: 'Case is stopped. Admin override required to reopen.' };
  }
  if (targetStage === 'stopped') {
    return { allowed: true };
  }

  const currentIdx = STAGE_ORDER.indexOf(caseItem.stage);
  const targetIdx = STAGE_ORDER.indexOf(targetStage);
  if (targetIdx !== currentIdx + 1) {
    return { allowed: false, reason: 'Strict forward progression enforced: complete each stage in sequence.' };
  }

  if (caseItem.stage === 'stage_1' && targetStage === 'stage_2') {
    if (!caseItem.s1Cleared) {
      return {
        allowed: false,
        requiredFlag: 'S1',
        reason: 'Payment gate locked: S1 payment must be cleared in the Ledger before entering Stage 2.',
      };
    }
    return { allowed: true };
  }

  if (caseItem.stage === 'stage_2' && targetStage === 'stage_3') {
    if (!caseItem.s2Cleared) {
      return {
        allowed: false,
        requiredFlag: 'S2',
        reason: 'Payment gate locked: S2 payment must be cleared in the Ledger before entering Stage 3.',
      };
    }
    return { allowed: true };
  }

  if (caseItem.stage === 'stage_3' && targetStage === 'stage_4') {
    if (!caseItem.s3Cleared) {
      return {
        allowed: false,
        requiredFlag: 'S3',
        reason: 'Payment gate locked: S3 payment must be cleared in the Ledger before entering Stage 4.',
      };
    }
    return { allowed: true };
  }

  if (caseItem.stage === 'stage_4' && targetStage === 'completed') {
    if (!caseItem.s4Cleared || !caseItem.deliveryCleared) {
      const missing = [
        !caseItem.s4Cleared ? 'S4 registration fee' : '',
        !caseItem.deliveryCleared ? 'delivery charges' : '',
      ]
        .filter(Boolean)
        .join(' and ');
      return {
        allowed: false,
        requiredFlag: 'S4_DELIVERY',
        reason: `Payment gate locked: ${missing} must be cleared in the Ledger before completion.`,
      };
    }
    if (!caseItem.deliveryConfirmed) {
      return {
        allowed: false,
        requiredFlag: 'DELIVERY_CONFIRM',
        reason: 'Delivery confirmation required before marking this case Completed.',
      };
    }
    return { allowed: true };
  }

  return { allowed: true };
}

export function checkAgentAssignmentGate(caseItem: CaseRecord): GateCheckResult {
  if (!caseItem.s2Cleared) {
    return {
      allowed: false,
      requiredFlag: 'S2',
      reason: 'Agent assignment locked: S2 payment must be cleared in the Ledger before assigning an agent.',
    };
  }
  return { allowed: true };
}

export function computeCaseFinancialsFromLedger(caseItem: CaseRecord, entries: LedgerEntry[]) {
  const caseClientEntries = entries.filter(
    (e) => e.caseId === caseItem.id && e.ledgerType === 'client' && e.status !== 'void'
  );
  const sumCat = (cat: string, kind: 'request' | 'receipt') =>
    caseClientEntries
      .filter((e) => e.category === cat && e.entryKind === kind)
      .reduce((acc, cur) => acc + (Number(cur.amount) || 0), 0);

  const calc = (cat: string, fallbackFee: number) => {
    const requested = sumCat(cat, 'request');
    const fee = requested > 0 ? requested : fallbackFee;
    const paid = sumCat(cat, 'receipt');
    const cleared = fee > 0 ? paid >= fee : paid > 0;
    return { fee, paid, cleared };
  };

  const s1 = calc('S1', caseItem.s1Fee ?? 0);
  const s2 = calc('S2', caseItem.s2Fee ?? 0);
  const s3 = calc('S3', caseItem.s3Fee ?? 0);
  const s4 = calc('S4', caseItem.s4Fee ?? 0);
  const delivery = calc('DELIVERY', caseItem.deliveryFee ?? 0);

  const agentEntries = entries.filter(
    (e) => e.caseId === caseItem.id && e.ledgerType === 'agent' && e.status !== 'void'
  );
  const agentRequested = agentEntries
    .filter((e) => e.entryKind === 'request')
    .reduce((acc, cur) => acc + (Number(cur.amount) || 0), 0);
  const agentDisbursed = agentEntries
    .filter((e) => e.entryKind === 'disbursement' || e.entryKind === 'receipt')
    .reduce((acc, cur) => acc + (Number(cur.amount) || 0), 0);

  return {
    s1Fee: s1.fee,
    s1Paid: s1.paid,
    s1Cleared: s1.cleared,
    s2Fee: s2.fee,
    s2Paid: s2.paid,
    s2Cleared: s2.cleared,
    s3Fee: s3.fee,
    s3Paid: s3.paid,
    s3Cleared: s3.cleared,
    s4Fee: s4.fee,
    s4Paid: s4.paid,
    s4Cleared: s4.cleared,
    deliveryFee: delivery.fee,
    deliveryPaid: delivery.paid,
    deliveryCleared: delivery.cleared,
    totalDue: s1.fee + s2.fee + s3.fee + s4.fee + delivery.fee,
    totalPaid: s1.paid + s2.paid + s3.paid + s4.paid + delivery.paid,
    agentRequested,
    agentDisbursed,
  };
}

export function getDaysRemaining(dateStr?: string): number | null {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatCurrency(amount: number | undefined, currency = 'PKR'): string {
  const val = Number(amount ?? 0);
  return `${currency} ${val.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function formatShortDate(dateStr?: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function getPaymentSummaryStatus(c: CaseRecord): 'cleared' | 'pending' | 'blocked' {
  if (c.stage === 'completed') return 'cleared';
  if (c.stage === 'stage_1' && !c.s1Cleared) return 'blocked';
  if (c.stage === 'stage_2' && !c.s2Cleared) return 'blocked';
  if (c.stage === 'stage_3' && !c.s3Cleared) return 'blocked';
  if (c.stage === 'stage_4' && (!c.s4Cleared || !c.deliveryCleared)) return 'blocked';
  if (c.s1Cleared && c.s2Cleared && c.s3Cleared && c.s4Cleared && c.deliveryCleared) return 'cleared';
  return 'pending';
}

export function defaultFilters(): CaseFilters {
  return {
    search: '',
    stage: 'all',
    subStage: 'all',
    clientId: 'all',
    agentId: 'all',
    niceClass: '',
    city: '',
    journalNumber: '',
    paymentStatus: 'all',
    deadlineState: 'all',
    filingFrom: '',
    filingTo: '',
    tags: [],
  };
}

export function getDefaultSubStage(stage: CaseStage): CaseSubStage {
  switch (stage) {
    case 'stage_1':
      return 'application_filed';
    case 'stage_2':
      return 'assigned';
    case 'stage_3':
      return 'published';
    case 'stage_4':
      return 'cer_acknowledgement';
    case 'completed':
      return 'completed';
    case 'stopped':
      return 'stopped';
  }
}

export const DEFAULT_TAG_SUGGESTIONS = [
  'Priority',
  'Opposition',
  'Fast Track',
  'Renewal Due',
  'Corporate',
  'Hearing Set',
  'Courier Ready',
  'VIP Client',
  'Class 5',
  'International',
];

export const NICE_CLASSES = Array.from({ length: 45 }, (_, i) => String(i + 1));

export function isValidHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function slugifyId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return `${prefix}-${ts}-${rand}`;
}
