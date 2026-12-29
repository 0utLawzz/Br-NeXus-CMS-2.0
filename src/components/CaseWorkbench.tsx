import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Lock,
  Printer,
  ShieldAlert,
  StopCircle,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AgentRecord,
  AuditLog,
  CaseDocument,
  CaseRecord,
  CaseStage,
  CaseSubStage,
  LedgerCategory,
  LedgerEntry,
  LedgerEntryKind,
  LedgerType,
  OppositionEvent,
  OppositionStatus,
  SystemSettings,
  UserProfile,
} from '../types/cms';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  SUB_STAGE_LABELS,
  WORKFLOW_STAGES,
  checkAgentAssignmentGate,
  checkStageTransitionGate,
  formatCurrency,
  formatShortDate,
  getDefaultSubStage,
  getStageProgressPercent,
} from '../lib/workflow';
import {
  applyControlledCorrection,
  assignAgentToCase,
  createDocumentRecord,
  createOppositionEvent,
  deleteDocumentRecord,
  recordLedgerTransaction,
  transitionCaseStage,
  updateCaseSubStage,
  updateCertificateDetails,
  updateOppositionEvent,
} from '../lib/cmsService';

interface CaseWorkbenchProps {
  caseItem: CaseRecord;
  agents: AgentRecord[];
  ledger: LedgerEntry[];
  oppositions: OppositionEvent[];
  documents: CaseDocument[];
  auditLogs: AuditLog[];
  settings: SystemSettings;
  profile: UserProfile;
  onClose: () => void;
  onPrint: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

type WorkbenchTab = 'workflow' | 'ledger' | 'oppositions' | 'documents' | 'certificate' | 'audit';

export function CaseWorkbench({
  caseItem,
  agents,
  ledger,
  oppositions,
  documents,
  auditLogs,
  settings,
  profile,
  onClose,
  onPrint,
  onRefresh,
  notify,
}: CaseWorkbenchProps) {
  const [tab, setTab] = useState<WorkbenchTab>('workflow');
  const [busy, setBusy] = useState(false);

  // Stop case form
  const [showStopBox, setShowStopBox] = useState(false);
  const [stopReason, setStopReason] = useState('');

  // Quick ledger entry form
  const [ledgerType, setLedgerType] = useState<LedgerType>('client');
  const [ledgerCat, setLedgerCat] = useState<LedgerCategory>('S1');
  const [ledgerKind, setLedgerKind] = useState<LedgerEntryKind>('receipt');
  const [ledgerAmount, setLedgerAmount] = useState<string>('');
  const [ledgerReceipt, setLedgerReceipt] = useState('');
  const [ledgerMethod, setLedgerMethod] = useState('Bank Transfer');
  const [ledgerNote, setLedgerNote] = useState('');

  // Agent assignment
  const [selectedAgentId, setSelectedAgentId] = useState(caseItem.agentId || '');

  // Opposition form
  const [oppName, setOppName] = useState('');
  const [oppNotice, setOppNotice] = useState('');
  const [oppDeadline, setOppDeadline] = useState('');
  const [oppCounsel, setOppCounsel] = useState('');

  // Document form
  const [docCategory, setDocCategory] = useState('Filing Receipt');
  const [docFileName, setDocFileName] = useState('');
  const [docExternalUrl, setDocExternalUrl] = useState('');
  const [docNotes, setDocNotes] = useState('');
  const [docDataUrl, setDocDataUrl] = useState('');
  const [docMime, setDocMime] = useState('');
  const [docSize, setDocSize] = useState(0);

  // Certificate & Dispatch form
  const [certNo, setCertNo] = useState(caseItem.certificateNumber || '');
  const [certDate, setCertDate] = useState(caseItem.certificateDate || '');
  const [courier, setCourier] = useState(caseItem.courierName || '');
  const [trackingNo, setTrackingNo] = useState(caseItem.deliveryTrackingNo || '');
  const [deliveredTo, setDeliveredTo] = useState(caseItem.deliveredTo || caseItem.clientName || '');

  // Controlled Correction (Admin only)
  const [corrField, setCorrField] = useState<keyof CaseRecord>('tmNumber');
  const [corrValue, setCorrValue] = useState('');
  const [corrReason, setCorrReason] = useState('');

  const canEditCase = ['admin', 'manager', 'associate'].includes(profile.role);
  const canFinance = ['admin', 'manager', 'finance'].includes(profile.role);
  const isAdmin = profile.role === 'admin';
  const isTerminal = caseItem.stage === 'completed' || caseItem.stage === 'stopped';

  const progress = getStageProgressPercent(caseItem);
  const caseLedger = ledger.filter((l) => l.caseId === caseItem.id);
  const caseOpps = oppositions.filter((o) => o.caseId === caseItem.id);
  const caseDocs = documents.filter((d) => d.caseId === caseItem.id);
  const caseLogs = auditLogs.filter((a) => a.caseId === caseItem.id);

  const nextStageIdx = STAGE_ORDER.indexOf(caseItem.stage) + 1;
  const nextStage: CaseStage | null =
    nextStageIdx > 0 && nextStageIdx < STAGE_ORDER.length ? STAGE_ORDER[nextStageIdx] : null;
  const nextGate = nextStage ? checkStageTransitionGate(caseItem, nextStage) : null;
  const agentGate = checkAgentAssignmentGate(caseItem);

  const activeStageMeta = WORKFLOW_STAGES.find((s) => s.key === caseItem.stage);

  const runAction = async (fn: () => Promise<void>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      await onRefresh();
      notify(successMsg, 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Operation failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDocFileName(file.name);
    setDocMime(file.type || 'application/octet-stream');
    setDocSize(file.size);
    if (file.size <= 240 * 1024) {
      const reader = new FileReader();
      reader.onload = () => setDocDataUrl(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsDataURL(file);
    } else {
      setDocDataUrl('');
      notify('File exceeds 240KB inline preview limit — attach a Google Drive link or smaller scan.', 'err');
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-4xl h-full bg-[var(--surface)] text-[var(--ink)] border-l border-[var(--line)] shadow-2xl flex flex-col overflow-hidden">
        {/* Workbench Header */}
        <div className="px-6 py-4 bg-[#20132E] text-white flex items-start justify-between gap-4 border-b border-[#C5A568]/25">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#C5A568] font-mono">
              <span>{caseItem.caseRef}</span>
              <span>·</span>
              <span>{caseItem.tmNumber || 'TM Pending'}</span>
              <span>·</span>
              <span>Class {caseItem.niceClass || '—'}</span>
              <span>·</span>
              <span>{caseItem.clientName}</span>
            </div>
            <h2 className="font-display text-xl font-bold tracking-tight mt-1 truncate">
              {caseItem.markName}
            </h2>
            <div className="text-xs text-white/75 mt-0.5">
              {STAGE_LABELS[caseItem.stage]} · {SUB_STAGE_LABELS[caseItem.subStage] || caseItem.subStage}
              {caseItem.agentName ? ` · Agent: ${caseItem.agentName}` : ' · Unassigned'}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onPrint}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              A4 Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/10 text-white/80 cursor-pointer"
              aria-label="Close workbench"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Stage Progress Ribbon */}
        <div className="px-6 py-3.5 bg-[var(--surface-subtle)] border-b border-[var(--line)]">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-[var(--ink)]">Master Workflow Progress</span>
            <span className="font-mono font-semibold text-[#FF6418]">{progress}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--line)] overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${progress}%`,
                backgroundColor: caseItem.stage === 'stopped' ? '#DC2626' : '#FF6418',
              }}
            />
          </div>
          <div className="grid grid-cols-5 gap-2 mt-2.5 text-[11px]">
            {STAGE_ORDER.map((st, idx) => {
              const curIdx = STAGE_ORDER.indexOf(caseItem.stage);
              const done = caseItem.stage !== 'stopped' && idx < curIdx;
              const current = caseItem.stage === st;
              return (
                <div
                  key={st}
                  className={`truncate ${
                    current
                      ? 'font-bold text-[#351354] dark:text-[#FF6418]'
                      : done
                      ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {done ? '✓ ' : current ? '● ' : ''}
                  {st === 'completed' ? 'Completed' : `Stage ${idx + 1}`}
                </div>
              );
            })}
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="px-6 border-b border-[var(--line)] flex items-center gap-1 overflow-x-auto bg-[var(--surface)]">
          {(
            [
              { id: 'workflow', label: 'Workflow & Gates' },
              { id: 'ledger', label: `Ledger (${caseLedger.length})` },
              { id: 'oppositions', label: `Oppositions (${caseOpps.length})` },
              { id: 'documents', label: `Documents (${caseDocs.length})` },
              { id: 'certificate', label: 'Certificate & Dispatch' },
              { id: 'audit', label: `Audit (${caseLogs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-3 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                tab === t.id
                  ? 'border-[#FF6418] text-[#351354] dark:text-white'
                  : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: WORKFLOW & PAYMENT GATES */}
          {tab === 'workflow' && (
            <>
              {caseItem.stage === 'stopped' && (
                <div className="p-4 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-300">
                    <StopCircle className="w-4 h-4" />
                    Case Stopped · {formatShortDate(caseItem.stoppedAt)}
                  </div>
                  <p className="text-xs text-red-800 dark:text-red-200 mt-1.5">{caseItem.stoppedReason}</p>
                </div>
              )}

              {/* Payment Gate Matrix */}
              <div>
                <h3 className="font-display text-sm font-bold mb-3">Mandatory Payment Gates</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[
                    { title: 'S1 Payment Gate', rule: 'Stage 1 → Stage 2', cleared: caseItem.s1Cleared, fee: caseItem.s1Fee, paid: caseItem.s1Paid },
                    { title: 'S2 Payment Gate', rule: 'Agent Assign & Stage 2 → Stage 3', cleared: caseItem.s2Cleared, fee: caseItem.s2Fee, paid: caseItem.s2Paid },
                    { title: 'S3 Payment Gate', rule: 'Stage 3 → Stage 4', cleared: caseItem.s3Cleared, fee: caseItem.s3Fee, paid: caseItem.s3Paid },
                    { title: 'S4 Registration Gate', rule: 'Stage 4 → Complete', cleared: caseItem.s4Cleared, fee: caseItem.s4Fee, paid: caseItem.s4Paid },
                    { title: 'Delivery Charges Gate', rule: 'Stage 4 → Complete', cleared: caseItem.deliveryCleared, fee: caseItem.deliveryFee, paid: caseItem.deliveryPaid },
                    { title: 'REC / Opening Policy', rule: 'Zero charge enforced', cleared: true, fee: 0, paid: 0 },
                  ].map((g) => (
                    <div
                      key={g.title}
                      className={`p-3.5 rounded-xl border ${
                        g.cleared
                          ? 'border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-[#FF6418]/40 bg-[#FF6418]/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{g.title}</span>
                        {g.cleared ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <Lock className="w-4 h-4 text-[#FF6418] shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--ink-muted)] mt-1">{g.rule}</div>
                      <div className="font-mono text-xs mt-2 font-medium">
                        {formatCurrency(g.paid, settings.currency)} / {formatCurrency(g.fee, settings.currency)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Stage Sub-Stage Controls */}
              {activeStageMeta && !isTerminal && (
                <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--canvas)]">
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <div>
                      <h3 className="font-display text-sm font-bold">{activeStageMeta.title}</h3>
                      <p className="text-xs text-[var(--ink-muted)] mt-0.5">{activeStageMeta.exitGateLabel}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {activeStageMeta.subStages.map((sub) => {
                      const active = caseItem.subStage === sub.key;
                      return (
                        <button
                          key={sub.key}
                          type="button"
                          disabled={!canEditCase || busy}
                          onClick={() =>
                            runAction(
                              () => updateCaseSubStage(caseItem, sub.key as CaseSubStage, profile),
                              `Sub-stage set to ${sub.label}.`
                            )
                          }
                          className={`text-left p-3 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                            active
                              ? 'border-[#351354] bg-[#351354] text-white dark:border-[#FF6418] dark:bg-[#FF6418]'
                              : 'border-[var(--line)] bg-[var(--surface)] hover:border-[#351354]/40'
                          }`}
                        >
                          <div className="text-xs font-semibold">{sub.label}</div>
                          <div className={`text-[11px] mt-1 ${active ? 'text-white/80' : 'text-[var(--ink-muted)]'}`}>
                            {sub.optional ? 'Optional step' : sub.altPath ? 'Alternative path' : sub.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Advance Stage CTA */}
                  {nextStage && (
                    <div className="mt-5 pt-4 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs">
                        {nextGate?.allowed ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4" />
                            All prerequisites satisfied for {STAGE_LABELS[nextStage]}.
                          </span>
                        ) : (
                          <span className="text-[#FF6418] font-medium inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                            {nextGate?.reason}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!canEditCase || busy || !nextGate?.allowed}
                        onClick={() =>
                          runAction(
                            () =>
                              transitionCaseStage(
                                caseItem,
                                nextStage,
                                getDefaultSubStage(nextStage),
                                profile
                              ),
                            `Advanced to ${STAGE_LABELS[nextStage]}.`
                          )
                        }
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        Advance to {nextStage === 'completed' ? 'Completed' : STAGE_LABELS[nextStage].split(' — ')[0]}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Agent Assignment (Strictly gated by S2 payment cleared) */}
              {!isTerminal && (
                <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <h3 className="font-display text-sm font-bold flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-[#C5A568]" />
                      Agent Assignment
                    </h3>
                    <span className="text-xs text-[var(--ink-muted)]">
                      {agentGate.allowed ? 'S2 Gate Open' : 'Locked until S2 Cleared'}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 mt-3">
                    <select
                      value={selectedAgentId}
                      onChange={(e) => setSelectedAgentId(e.target.value)}
                      disabled={!agentGate.allowed || !canEditCase}
                      className="flex-1 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-sm disabled:opacity-50"
                    >
                      <option value="">Select external agent...</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} — {a.city} ({a.agentCode})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!agentGate.allowed || !selectedAgentId || !canEditCase || busy}
                      onClick={() => {
                        const agent = agents.find((a) => a.id === selectedAgentId);
                        if (!agent) return;
                        runAction(
                          () => assignAgentToCase(caseItem, agent, profile),
                          `Assigned ${agent.name} to ${caseItem.caseRef}.`
                        );
                      }}
                      className="px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#44196b] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      Assign Agent
                    </button>
                  </div>
                </div>
              )}

              {/* Stop Case Control */}
              {!isTerminal && canEditCase && (
                <div className="pt-2">
                  {!showStopBox ? (
                    <button
                      type="button"
                      onClick={() => setShowStopBox(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      Stop / Withdraw Case
                    </button>
                  ) : (
                    <div className="p-4 rounded-xl border border-red-300 dark:border-red-900 bg-red-50/50 dark:bg-red-950/30 space-y-3">
                      <div className="text-xs font-semibold text-red-700 dark:text-red-300">
                        Stop Case (Mandatory reason &amp; preserved history)
                      </div>
                      <textarea
                        rows={2}
                        value={stopReason}
                        onChange={(e) => setStopReason(e.target.value)}
                        placeholder="State mandatory legal or client reason for stopping this case..."
                        className="w-full px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 bg-[var(--surface)] text-xs"
                      />
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => setShowStopBox(false)}
                          className="px-3 py-1.5 rounded-lg border border-[var(--line)] text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy || stopReason.trim().length < 5}
                          onClick={() =>
                            runAction(async () => {
                              await transitionCaseStage(caseItem, 'stopped', 'stopped', profile, {
                                stoppedReason: stopReason,
                              });
                              setShowStopBox(false);
                              setStopReason('');
                            }, 'Case stopped with timestamped reason.')
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          Confirm Stop
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Controlled Admin Correction */}
              {isAdmin && (
                <div className="p-5 rounded-xl border border-[#C5A568]/40 bg-[#C5A568]/5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#351354] dark:text-[#C5A568]">
                    <ShieldAlert className="w-4 h-4" />
                    Controlled Case-Data Correction (Admin Audited Override)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <select
                      value={String(corrField)}
                      onChange={(e) => setCorrField(e.target.value as keyof CaseRecord)}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      <option value="tmNumber">TM / CPR Number</option>
                      <option value="markName">Mark Name</option>
                      <option value="niceClass">Nice Class</option>
                      <option value="city">Registry City</option>
                      <option value="filingDate">Filing Date</option>
                      <option value="statutoryDeadline">Statutory Deadline</option>
                      <option value="journalNumber">Journal Number</option>
                      <option value="notes">Notes</option>
                    </select>
                    <input
                      value={corrValue}
                      onChange={(e) => setCorrValue(e.target.value)}
                      placeholder="New corrected value"
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    />
                    <input
                      value={corrReason}
                      onChange={(e) => setCorrReason(e.target.value)}
                      placeholder="Mandatory audit reason (min 8 chars)"
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy || corrReason.trim().length < 8 || !corrValue.trim()}
                      onClick={() =>
                        runAction(async () => {
                          await applyControlledCorrection(caseItem, corrField, corrValue, corrReason, profile);
                          setCorrValue('');
                          setCorrReason('');
                        }, 'Controlled correction applied and permanently logged.')
                      }
                      className="px-3.5 py-1.5 rounded-lg bg-[#351354] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Apply Correction
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 2: CASE LEDGER */}
          {tab === 'ledger' && (
            <div className="space-y-6">
              {canFinance && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const amt = Number(ledgerAmount);
                    if (!amt || amt <= 0) return notify('Enter a positive amount.', 'err');
                    runAction(async () => {
                      await recordLedgerTransaction(
                        {
                          caseItem,
                          ledgerType,
                          category: ledgerCat,
                          entryKind: ledgerKind,
                          amount: amt,
                          status: ledgerKind === 'receipt' || ledgerKind === 'disbursement' ? 'cleared' : 'pending',
                          receiptNumber: ledgerReceipt,
                          paymentMethod: ledgerMethod,
                          referenceNote: ledgerNote,
                        },
                        ledger,
                        profile
                      );
                      setLedgerAmount('');
                      setLedgerReceipt('');
                      setLedgerNote('');
                    }, 'Ledger entry saved and payment gates synchronized.');
                  }}
                  className="p-5 rounded-xl border border-[var(--line)] bg-[var(--canvas)] space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold">Record Ledger Entry</h3>
                    <span className="text-[11px] text-[var(--ink-muted)] font-mono">
                      Ledger is the financial source of truth
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <select
                      value={ledgerType}
                      onChange={(e) => {
                        const t = e.target.value as LedgerType;
                        setLedgerType(t);
                        setLedgerCat(t === 'client' ? 'S1' : 'AGENT_FEE');
                        setLedgerKind(t === 'client' ? 'receipt' : 'disbursement');
                      }}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      <option value="client">Client Ledger</option>
                      <option value="agent">Agent Ledger</option>
                    </select>
                    <select
                      value={ledgerCat}
                      onChange={(e) => setLedgerCat(e.target.value as LedgerCategory)}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      {ledgerType === 'client' ? (
                        <>
                          <option value="S1">S1 — Application</option>
                          <option value="S2">S2 — Processing / Agent</option>
                          <option value="S3">S3 — Publication / DN</option>
                          <option value="S4">S4 — Registration</option>
                          <option value="DELIVERY">Delivery Charges</option>
                        </>
                      ) : (
                        <>
                          <option value="AGENT_FEE">Agent Fee</option>
                          <option value="AGENT_EXPENSE">Agent Expense</option>
                          <option value="OTHER">Other</option>
                        </>
                      )}
                    </select>
                    <select
                      value={ledgerKind}
                      onChange={(e) => setLedgerKind(e.target.value as LedgerEntryKind)}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      <option value="receipt">Receipt (Paid)</option>
                      <option value="request">Payment Request</option>
                      <option value="disbursement">Disbursement</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      required
                      value={ledgerAmount}
                      onChange={(e) => setLedgerAmount(e.target.value)}
                      placeholder={`Amount (${settings.currency})`}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      value={ledgerReceipt}
                      onChange={(e) => setLedgerReceipt(e.target.value)}
                      placeholder="Receipt / Voucher No."
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-xs"
                    />
                    <select
                      value={ledgerMethod}
                      onChange={(e) => setLedgerMethod(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      <option>Bank Transfer</option>
                      <option>IBFT</option>
                      <option>Cheque</option>
                      <option>Cash</option>
                      <option>Online Portal</option>
                    </select>
                    <input
                      value={ledgerNote}
                      onChange={(e) => setLedgerNote(e.target.value)}
                      placeholder="Reference note"
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Post Entry &amp; Sync Gates
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto border border-[var(--line)] rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)]">
                    <tr>
                      <th className="text-left px-3 py-2.5 font-medium">Date</th>
                      <th className="text-left px-3 py-2.5 font-medium">Ledger</th>
                      <th className="text-left px-3 py-2.5 font-medium">Category / Kind</th>
                      <th className="text-left px-3 py-2.5 font-medium">Receipt</th>
                      <th className="text-right px-3 py-2.5 font-medium">Amount</th>
                      <th className="text-left px-3 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {caseLedger.map((e) => (
                      <tr key={e.id} className="hover:bg-[var(--surface-subtle)]/50">
                        <td className="px-3 py-2.5 font-mono">{formatShortDate(e.entryDate || e.createdAt)}</td>
                        <td className="px-3 py-2.5 capitalize font-medium">{e.ledgerType}</td>
                        <td className="px-3 py-2.5">{e.category} · {e.entryKind}</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--ink-muted)]">{e.receiptNumber || '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">{formatCurrency(e.amount, settings.currency)}</td>
                        <td className="px-3 py-2.5 capitalize">{e.status}</td>
                      </tr>
                    ))}
                    {caseLedger.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-[var(--ink-muted)]">
                          No ledger entries recorded for this case yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: OPPOSITIONS */}
          {tab === 'oppositions' && (
            <div className="space-y-5">
              {canEditCase && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!oppName.trim()) return;
                    runAction(async () => {
                      await createOppositionEvent(
                        {
                          caseId: caseItem.id,
                          caseRef: caseItem.caseRef,
                          opponentName: oppName,
                          opponentCounsel: oppCounsel,
                          noticeNumber: oppNotice,
                          noticeDate: new Date().toISOString().slice(0, 10),
                          statutoryDeadline: oppDeadline,
                          status: 'active',
                        },
                        profile
                      );
                      setOppName('');
                      setOppNotice('');
                      setOppDeadline('');
                      setOppCounsel('');
                    }, 'Opposition proceeding logged.');
                  }}
                  className="p-4 rounded-xl border border-[var(--line)] bg-[var(--canvas)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
                >
                  <input
                    required
                    value={oppName}
                    onChange={(e) => setOppName(e.target.value)}
                    placeholder="Opponent party name *"
                    className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                  />
                  <input
                    value={oppCounsel}
                    onChange={(e) => setOppCounsel(e.target.value)}
                    placeholder="Opponent counsel"
                    className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                  />
                  <input
                    value={oppNotice}
                    onChange={(e) => setOppNotice(e.target.value)}
                    placeholder="Notice number"
                    className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-xs"
                  />
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={oppDeadline}
                      onChange={(e) => setOppDeadline(e.target.value)}
                      className="flex-1 px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3 py-2 rounded-lg bg-[#351354] text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Add
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {caseOpps.map((o) => (
                  <div key={o.id} className="p-4 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold">{o.opponentName}</div>
                        <div className="text-xs text-[var(--ink-muted)]">
                          Notice {o.noticeNumber || '—'} · Counsel: {o.opponentCounsel || '—'} · Statutory Due: {formatShortDate(o.statutoryDeadline)}
                        </div>
                      </div>
                      <select
                        value={o.status}
                        disabled={!canEditCase || busy}
                        onChange={(e) =>
                          runAction(
                            () => updateOppositionEvent(o, { status: e.target.value as OppositionStatus }, profile),
                            'Opposition status updated.'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-xs font-medium"
                      >
                        <option value="active">Active</option>
                        <option value="response_filed">Response Filed</option>
                        <option value="evidence_stage">Evidence Stage</option>
                        <option value="extension_requested">Extension Requested</option>
                        <option value="hearing_scheduled">Hearing Scheduled</option>
                        <option value="dismissed">Dismissed</option>
                        <option value="sustained">Sustained</option>
                        <option value="settled">Settled</option>
                      </select>
                    </div>
                    {o.responseSummary && (
                      <p className="text-xs text-[var(--ink-muted)]">{o.responseSummary}</p>
                    )}
                  </div>
                ))}
                {caseOpps.length === 0 && (
                  <p className="text-xs text-[var(--ink-muted)] py-6 text-center">
                    No opposition proceedings recorded for this case.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: DOCUMENTS */}
          {tab === 'documents' && (
            <div className="space-y-5">
              {canEditCase && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!docFileName.trim()) return notify('Select a file or enter document name.', 'err');
                    runAction(async () => {
                      await createDocumentRecord(
                        {
                          caseItem,
                          stage: caseItem.stage,
                          subStage: caseItem.subStage,
                          category: docCategory,
                          fileName: docFileName,
                          mimeType: docMime,
                          fileSize: docSize,
                          externalUrl: docExternalUrl,
                          contentDataUrl: docDataUrl,
                          notes: docNotes,
                        },
                        profile
                      );
                      setDocFileName('');
                      setDocExternalUrl('');
                      setDocNotes('');
                      setDocDataUrl('');
                      setDocSize(0);
                    }, 'Document stored in stage vault.');
                  }}
                  className="p-4 rounded-xl border border-[var(--line)] bg-[var(--canvas)] space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <select
                      value={docCategory}
                      onChange={(e) => setDocCategory(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    >
                      <option>Filing Receipt</option>
                      <option>TM Application Form</option>
                      <option>Power of Attorney</option>
                      <option>Examination Report</option>
                      <option>Hearing Notice</option>
                      <option>Journal Extract</option>
                      <option>Demand Note</option>
                      <option>Opposition Brief</option>
                      <option>Registration Certificate</option>
                      <option>Courier Receipt</option>
                    </select>
                    <input
                      value={docFileName}
                      onChange={(e) => setDocFileName(e.target.value)}
                      placeholder="Document title / filename *"
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    />
                    <input
                      value={docExternalUrl}
                      onChange={(e) => setDocExternalUrl(e.target.value)}
                      placeholder="Optional Google Drive URL (https://...)"
                      className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs font-medium cursor-pointer hover:bg-[var(--surface-subtle)]">
                      <Upload className="w-3.5 h-3.5 text-[#FF6418]" />
                      Choose Local File (&le;240KB preview)
                      <input type="file" onChange={handleFilePick} className="hidden" />
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-[#351354] text-white text-xs font-semibold cursor-pointer"
                    >
                      Save to Vault
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl overflow-hidden">
                {caseDocs.map((d) => (
                  <div key={d.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--surface-subtle)]/50">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-[#351354] dark:text-[#C5A568] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{d.fileName}</div>
                        <div className="text-[11px] text-[var(--ink-muted)]">
                          {d.category} · {STAGE_LABELS[d.stage as CaseStage] || d.stage} · {formatShortDate(d.createdAt)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {d.contentDataUrl && (
                        <a
                          href={d.contentDataUrl}
                          download={d.fileName}
                          className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[var(--ink-muted)]"
                          title="Download"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      )}
                      {d.externalUrl && (
                        <a
                          href={d.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg hover:bg-[var(--surface-subtle)] text-[#FF6418]"
                          title="Open Drive Link"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      {['admin', 'manager'].includes(profile.role) && (
                        <button
                          type="button"
                          onClick={() => runAction(() => deleteDocumentRecord(d, profile), 'Document removed.')}
                          className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                          title="Remove"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {caseDocs.length === 0 && (
                  <p className="p-6 text-xs text-center text-[var(--ink-muted)]">
                    No stage documents uploaded yet.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: CERTIFICATE & DISPATCH */}
          {tab === 'certificate' && (
            <div className="space-y-5">
              <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--canvas)] space-y-4">
                <h3 className="font-display text-sm font-bold">Registration Certificate &amp; Courier Dispatch</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-xs text-[var(--ink-muted)]">Certificate Number</span>
                    <input
                      value={certNo}
                      onChange={(e) => setCertNo(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--ink-muted)]">Certificate Issue Date</span>
                    <input
                      type="date"
                      value={certDate}
                      onChange={(e) => setCertDate(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--ink-muted)]">Courier Service</span>
                    <input
                      value={courier}
                      onChange={(e) => setCourier(e.target.value)}
                      placeholder="TCS / DHL / Hand Delivery"
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[var(--ink-muted)]">Tracking Number</span>
                    <input
                      value={trackingNo}
                      onChange={(e) => setTrackingNo(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="text-xs text-[var(--ink-muted)]">Delivered To (Recipient)</span>
                    <input
                      value={deliveredTo}
                      onChange={(e) => setDeliveredTo(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-sm"
                    />
                  </label>
                </div>

                {canEditCase && !isTerminal && (
                  <div className="flex flex-wrap justify-end gap-3 pt-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () =>
                            updateCertificateDetails(
                              caseItem,
                              { certificateNumber: certNo, certificateDate: certDate, courierName: courier, deliveryTrackingNo: trackingNo, deliveredTo },
                              profile
                            ),
                          'Certificate & dispatch info saved.'
                        )
                      }
                      className="px-4 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-xs font-semibold cursor-pointer"
                    >
                      Save Details
                    </button>
                    <button
                      type="button"
                      disabled={busy || caseItem.deliveryConfirmed}
                      onClick={() =>
                        runAction(
                          () =>
                            updateCertificateDetails(
                              caseItem,
                              {
                                certificateNumber: certNo,
                                certificateDate: certDate,
                                courierName: courier,
                                deliveryTrackingNo: trackingNo,
                                deliveredTo,
                                deliveryConfirmed: true,
                                subStage: caseItem.stage === 'stage_4' ? 'certificate_delivered' : caseItem.subStage,
                              },
                              profile
                            ),
                          'Delivery confirmed!'
                        )
                      }
                      className="px-4 py-2 rounded-lg bg-[#C5A568] hover:bg-[#b59457] text-[#20132E] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {caseItem.deliveryConfirmed ? 'Delivery Confirmed ✓' : 'Confirm Physical Delivery'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: AUDIT TRAIL */}
          {tab === 'audit' && (
            <div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl overflow-hidden">
              {caseLogs.map((a) => (
                <div key={a.id} className="p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#351354] dark:text-[#C5A568]">{a.action.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-[11px] text-[var(--ink-muted)]">{formatShortDate(a.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-[var(--ink)]">{a.summary}</p>
                  {a.correctionReason && (
                    <p className="mt-1 text-[11px] text-[#FF6418]">Reason: {a.correctionReason}</p>
                  )}
                  <div className="text-[11px] text-[var(--ink-muted)] mt-1">
                    {a.actorName || a.actorEmail} · {a.module}
                  </div>
                </div>
              ))}
              {caseLogs.length === 0 && (
                <p className="p-6 text-center text-xs text-[var(--ink-muted)]">No immutable audit entries yet.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
