import * as XLSX from 'xlsx';
import {
  AuditLog,
  CaseRecord,
  JournalEntry,
  LedgerEntry,
  OppositionEvent,
} from '../types/cms';
import { STAGE_LABELS, SUB_STAGE_LABELS } from './workflow';

export function exportPortfolioExcel(params: {
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  oppositions: OppositionEvent[];
  journals: JournalEntry[];
  auditLogs: AuditLog[];
  currency: string;
}) {
  const wb = XLSX.utils.book_new();

  const casesRows = params.cases.map((c) => ({
    'Case Ref': c.caseRef,
    'TM/CPR Number': c.tmNumber || '',
    'Mark Name': c.markName,
    Type: c.markType || '',
    Class: c.niceClass || '',
    Client: c.clientName || '',
    'Client Code': c.clientCode || '',
    Agent: c.agentName || '',
    City: c.city || '',
    Stage: STAGE_LABELS[c.stage],
    'Sub-Stage': SUB_STAGE_LABELS[c.subStage] || c.subStage,
    Priority: c.priority || 'Normal',
    'Filing Date': c.filingDate || '',
    'Internal Deadline': c.internalDeadline || '',
    'Statutory Deadline': c.statutoryDeadline || '',
    'Journal No.': c.journalNumber || '',
    'S1 Cleared': c.s1Cleared ? 'YES' : 'NO',
    'S2 Cleared': c.s2Cleared ? 'YES' : 'NO',
    'S3 Cleared': c.s3Cleared ? 'YES' : 'NO',
    'S4 Cleared': c.s4Cleared ? 'YES' : 'NO',
    'Delivery Cleared': c.deliveryCleared ? 'YES' : 'NO',
    'Delivery Confirmed': c.deliveryConfirmed ? 'YES' : 'NO',
    'REC Fee': 0,
    'Opening Fee': 0,
    'Certificate No.': c.certificateNumber || '',
    Tags: (c.tags || []).join(', '),
    'Stopped Reason': c.stoppedReason || '',
  }));

  const ledgerRows = params.ledger.map((l) => ({
    Date: l.entryDate || l.createdAt.slice(0, 10),
    'Case Ref': l.caseRef,
    'Ledger Type': l.ledgerType.toUpperCase(),
    Category: l.category,
    Kind: l.entryKind,
    Party: l.partyName || '',
    [`Amount (${params.currency})`]: l.amount,
    Status: l.status.toUpperCase(),
    'Receipt No.': l.receiptNumber || '',
    Method: l.paymentMethod || '',
    Note: l.referenceNote || '',
    'Recorded By': l.recordedBy || '',
  }));

  const oppRows = params.oppositions.map((o) => ({
    'Case Ref': o.caseRef,
    Opponent: o.opponentName,
    Counsel: o.opponentCounsel || '',
    'Notice No.': o.noticeNumber || '',
    'Notice Date': o.noticeDate || '',
    'Statutory Deadline': o.statutoryDeadline || '',
    'Hearing Date': o.hearingDate || '',
    'Extension Until': o.extensionUntil || '',
    Status: o.status,
    'Response Summary': o.responseSummary || '',
    'Outcome Notes': o.outcomeNotes || '',
  }));

  const journalRows = params.journals.map((j) => ({
    'Journal No.': j.journalNumber,
    'Publish Date': j.publishDate || '',
    'TM Number': j.tmNumber || '',
    'Mark Name': j.markName,
    Class: j.niceClass || '',
    Applicant: j.applicantName || '',
    Page: j.pageNumber || '',
    'Matched Case': j.matchedCaseRef || '',
    'Confidence %': j.matchConfidence ?? 0,
    Status: j.matchStatus,
  }));

  const auditRows = params.auditLogs.map((a) => ({
    Timestamp: a.createdAt,
    'Case Ref': a.caseRef || '',
    Module: a.module,
    Action: a.action,
    Summary: a.summary,
    Field: a.fieldChanged || '',
    Previous: a.previousValue || '',
    New: a.newValue || '',
    Reason: a.correctionReason || '',
    Actor: a.actorName || a.actorEmail || a.actorUid,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(casesRows), 'Cases');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows), 'Ledger');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(oppRows), 'Oppositions');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(journalRows), 'Journals');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows), 'Audit_Log');

  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `BRANDEX-NEXUS-CMS-Export-${dateStamp}.xlsx`);
}

export function exportCasesCsv(cases: CaseRecord[]) {
  const headers = [
    'Case Ref',
    'TM/CPR Number',
    'Mark Name',
    'Client',
    'Class',
    'City',
    'Agent',
    'Stage',
    'Sub-Stage',
    'Filing Date',
    'Statutory Deadline',
    'S1 Cleared',
    'S2 Cleared',
    'S3 Cleared',
    'S4 Cleared',
    'Delivery Cleared',
    'Tags',
  ];
  const escape = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const rows = cases.map((c) => [
    c.caseRef,
    c.tmNumber || '',
    c.markName,
    c.clientName || '',
    c.niceClass || '',
    c.city || '',
    c.agentName || '',
    STAGE_LABELS[c.stage],
    SUB_STAGE_LABELS[c.subStage] || c.subStage,
    c.filingDate || '',
    c.statutoryDeadline || '',
    c.s1Cleared ? 'YES' : 'NO',
    c.s2Cleared ? 'YES' : 'NO',
    c.s3Cleared ? 'YES' : 'NO',
    c.s4Cleared ? 'YES' : 'NO',
    c.deliveryCleared ? 'YES' : 'NO',
    (c.tags || []).join('; '),
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `brandex-cases-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
