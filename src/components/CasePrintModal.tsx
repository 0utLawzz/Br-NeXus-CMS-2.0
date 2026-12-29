import { Printer, X } from 'lucide-react';
import {
  AuditLog,
  CaseDocument,
  CaseRecord,
  LedgerEntry,
  OppositionEvent,
  SystemSettings,
} from '../types/cms';
import {
  STAGE_LABELS,
  SUB_STAGE_LABELS,
  formatCurrency,
  formatShortDate,
  getStageProgressPercent,
} from '../lib/workflow';
import { BrandMark } from './BrandMark';

interface CasePrintModalProps {
  caseItem: CaseRecord;
  ledger: LedgerEntry[];
  oppositions: OppositionEvent[];
  documents: CaseDocument[];
  auditLogs: AuditLog[];
  settings: SystemSettings;
  onClose: () => void;
}

export function CasePrintModal({
  caseItem,
  ledger,
  oppositions,
  documents,
  auditLogs,
  settings,
  onClose,
}: CasePrintModalProps) {
  const caseLedger = ledger.filter((l) => l.caseId === caseItem.id);
  const clientEntries = caseLedger.filter((l) => l.ledgerType === 'client');
  const agentEntries = caseLedger.filter((l) => l.ledgerType === 'agent');
  const caseOpps = oppositions.filter((o) => o.caseId === caseItem.id);
  const caseDocs = documents.filter((d) => d.caseId === caseItem.id);
  const caseLogs = auditLogs.filter((a) => a.caseId === caseItem.id).slice(0, 12);
  const progress = getStageProgressPercent(caseItem);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm overflow-y-auto p-4 sm:p-8 flex justify-center items-start">
      <div className="print-sheet bg-white text-[#1B1126] w-full max-w-[210mm] rounded-xl shadow-2xl border border-[#E0DAE8] overflow-hidden">
        {/* Toolbar hidden in print */}
        <div className="no-print flex items-center justify-between gap-4 px-6 py-4 bg-[#20132E] text-white">
          <div>
            <div className="text-sm font-semibold font-display">A4 Case Datasheet Preview</div>
            <div className="text-xs text-white/70">
              {caseItem.caseRef} · Optimized for 2-page A4 print &amp; PDF export
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/10 text-white/80 transition-colors cursor-pointer"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* PAGE 1 */}
        <div className="p-8 sm:p-10 space-y-6">
          <div className="flex items-start justify-between gap-6 pb-5 border-b-2 border-[#351354]">
            <BrandMark dark={false} size="lg" showWordmark showTagline />
            <div className="text-right">
              <div className="font-mono text-lg font-bold text-[#351354]">{caseItem.caseRef}</div>
              <div className="text-xs text-[#5C4F6B]">
                TM/CPR: {caseItem.tmNumber || 'Pending'} · Class {caseItem.niceClass || '—'}
              </div>
              <div className="text-[11px] text-[#5C4F6B] mt-1">
                Generated {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-5">
            <div className="col-span-2">
              <div className="text-[11px] font-medium text-[#5C4F6B]">Mark / Matter Title</div>
              <h1 className="font-display text-2xl font-bold text-[#1B1126] mt-0.5">
                {caseItem.markName}
              </h1>
              <div className="text-xs text-[#5C4F6B] mt-1">
                {caseItem.markType || 'Word'} Mark · {caseItem.jurisdiction || 'Pakistan IPO'} · {caseItem.city || '—'}
              </div>
            </div>
            <div className="bg-[#F5F4F8] rounded-lg p-3.5 border border-[#E0DAE8]">
              <div className="text-[11px] font-medium text-[#5C4F6B]">Current Stage ({progress}%)</div>
              <div className="font-display text-sm font-bold text-[#351354] mt-0.5">
                {STAGE_LABELS[caseItem.stage]}
              </div>
              <div className="text-xs text-[#FF6418] font-medium mt-0.5">
                {SUB_STAGE_LABELS[caseItem.subStage] || caseItem.subStage}
              </div>
            </div>
          </div>

          {/* Core Case Profile */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-[#E0DAE8] text-xs">
            <div>
              <div className="text-[#5C4F6B]">Client</div>
              <div className="font-semibold text-[#1B1126] mt-0.5">{caseItem.clientName || '—'}</div>
              <div className="font-mono text-[11px] text-[#5C4F6B]">{caseItem.clientCode || ''}</div>
            </div>
            <div>
              <div className="text-[#5C4F6B]">Assigned Agent</div>
              <div className="font-semibold text-[#1B1126] mt-0.5">{caseItem.agentName || 'Unassigned'}</div>
              <div className="text-[11px] text-[#5C4F6B]">{caseItem.s2Cleared ? 'S2 Gate Cleared' : 'S2 Gate Pending'}</div>
            </div>
            <div>
              <div className="text-[#5C4F6B]">Filing Date</div>
              <div className="font-mono font-semibold text-[#1B1126] mt-0.5">{formatShortDate(caseItem.filingDate)}</div>
              <div className="text-[11px] text-[#5C4F6B]">Journal: {caseItem.journalNumber || 'Not published'}</div>
            </div>
            <div>
              <div className="text-[#5C4F6B]">Deadlines</div>
              <div className="font-mono text-[11px] text-[#1B1126] mt-0.5">
                Statutory: {formatShortDate(caseItem.statutoryDeadline)}
              </div>
              <div className="font-mono text-[11px] text-[#5C4F6B]">
                Internal: {formatShortDate(caseItem.internalDeadline)}
              </div>
            </div>
          </div>

          {/* Payment Gate Matrix */}
          <div>
            <h3 className="font-display text-sm font-bold text-[#351354] mb-2.5">
              Mandatory Payment Gates &amp; Fee Clearance (REC / Opening: {formatCurrency(0, settings.currency)})
            </h3>
            <table className="w-full text-xs border-collapse border border-[#E0DAE8]">
              <thead>
                <tr className="bg-[#F5F4F8] text-[#5C4F6B]">
                  <th className="text-left p-2 border border-[#E0DAE8] font-medium">Gate</th>
                  <th className="text-right p-2 border border-[#E0DAE8] font-medium">Scheduled</th>
                  <th className="text-right p-2 border border-[#E0DAE8] font-medium">Cleared</th>
                  <th className="text-left p-2 border border-[#E0DAE8] font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: 'S1 — Stage 1 → Stage 2', fee: caseItem.s1Fee, paid: caseItem.s1Paid, ok: caseItem.s1Cleared },
                  { label: 'S2 — Agent Assign & Stage 2 → Stage 3', fee: caseItem.s2Fee, paid: caseItem.s2Paid, ok: caseItem.s2Cleared },
                  { label: 'S3 — Stage 3 → Stage 4', fee: caseItem.s3Fee, paid: caseItem.s3Paid, ok: caseItem.s3Cleared },
                  { label: 'S4 — Registration Clearance', fee: caseItem.s4Fee, paid: caseItem.s4Paid, ok: caseItem.s4Cleared },
                  { label: 'Delivery — Dispatch & Courier', fee: caseItem.deliveryFee, paid: caseItem.deliveryPaid, ok: caseItem.deliveryCleared },
                ].map((row) => (
                  <tr key={row.label}>
                    <td className="p-2 border border-[#E0DAE8]">{row.label}</td>
                    <td className="p-2 border border-[#E0DAE8] text-right font-mono">{formatCurrency(row.fee, settings.currency)}</td>
                    <td className="p-2 border border-[#E0DAE8] text-right font-mono">{formatCurrency(row.paid, settings.currency)}</td>
                    <td className={`p-2 border border-[#E0DAE8] font-semibold ${row.ok ? 'text-emerald-700' : 'text-[#FF6418]'}`}>
                      {row.ok ? 'CLEARED' : 'PENDING'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {caseItem.stage === 'stopped' && (
            <div className="p-3.5 rounded-lg border border-red-300 bg-red-50 text-xs text-red-900">
              <div className="font-bold">Case Stopped — {formatShortDate(caseItem.stoppedAt)}</div>
              <p className="mt-1">{caseItem.stoppedReason}</p>
            </div>
          )}

          {/* Certificate & Dispatch */}
          <div className="grid grid-cols-2 gap-4 text-xs pt-2">
            <div className="p-3.5 rounded-lg border border-[#E0DAE8]">
              <div className="font-semibold text-[#351354] mb-1.5">Certificate Details</div>
              <div>Number: <span className="font-mono">{caseItem.certificateNumber || '—'}</span></div>
              <div>Issue Date: <span className="font-mono">{formatShortDate(caseItem.certificateDate)}</span></div>
            </div>
            <div className="p-3.5 rounded-lg border border-[#E0DAE8]">
              <div className="font-semibold text-[#351354] mb-1.5">Dispatch &amp; Delivery Confirmation</div>
              <div>Courier: {caseItem.courierName || '—'} · Tracking: <span className="font-mono">{caseItem.deliveryTrackingNo || '—'}</span></div>
              <div>Confirmed: {caseItem.deliveryConfirmed ? `Yes (${formatShortDate(caseItem.deliveryConfirmedAt)}) to ${caseItem.deliveredTo || 'Client'}` : 'Not confirmed'}</div>
            </div>
          </div>
        </div>

        {/* PAGE 2 */}
        <div className="print-page-break p-8 sm:p-10 space-y-6 border-t border-dashed border-[#E0DAE8]">
          <div className="flex items-center justify-between pb-3 border-b border-[#351354]">
            <div className="font-display font-bold text-sm text-[#351354]">
              {caseItem.caseRef} — Financial Ledger, Oppositions &amp; Audit History
            </div>
            <div className="text-xs text-[#5C4F6B]">Page 2 of 2</div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <h4 className="font-display text-xs font-bold text-[#351354] mb-2">Client Ledger ({clientEntries.length})</h4>
              {clientEntries.length === 0 ? (
                <p className="text-xs text-[#5C4F6B]">No client ledger entries recorded.</p>
              ) : (
                <table className="w-full text-[11px] border-collapse border border-[#E0DAE8]">
                  <thead>
                    <tr className="bg-[#F5F4F8] text-[#5C4F6B]">
                      <th className="text-left p-1.5 border border-[#E0DAE8]">Date</th>
                      <th className="text-left p-1.5 border border-[#E0DAE8]">Item</th>
                      <th className="text-right p-1.5 border border-[#E0DAE8]">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clientEntries.map((e) => (
                      <tr key={e.id}>
                        <td className="p-1.5 border border-[#E0DAE8] font-mono">{formatShortDate(e.entryDate || e.createdAt)}</td>
                        <td className="p-1.5 border border-[#E0DAE8]">{e.category} · {e.entryKind}</td>
                        <td className="p-1.5 border border-[#E0DAE8] text-right font-mono">{formatCurrency(e.amount, settings.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div>
              <h4 className="font-display text-xs font-bold text-[#351354] mb-2">Agent Ledger ({agentEntries.length})</h4>
              {agentEntries.length === 0 ? (
                <p className="text-xs text-[#5C4F6B]">No agent ledger entries recorded.</p>
              ) : (
                <table className="w-full text-[11px] border-collapse border border-[#E0DAE8]">
                  <thead>
                    <tr className="bg-[#F5F4F8] text-[#5C4F6B]">
                      <th className="text-left p-1.5 border border-[#E0DAE8]">Date</th>
                      <th className="text-left p-1.5 border border-[#E0DAE8]">Item</th>
                      <th className="text-right p-1.5 border border-[#E0DAE8]">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agentEntries.map((e) => (
                      <tr key={e.id}>
                        <td className="p-1.5 border border-[#E0DAE8] font-mono">{formatShortDate(e.entryDate || e.createdAt)}</td>
                        <td className="p-1.5 border border-[#E0DAE8]">{e.category} · {e.entryKind}</td>
                        <td className="p-1.5 border border-[#E0DAE8] text-right font-mono">{formatCurrency(e.amount, settings.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Oppositions & Documents */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
            <div>
              <h4 className="font-display text-xs font-bold text-[#351354] mb-2">Opposition Proceedings ({caseOpps.length})</h4>
              {caseOpps.length === 0 ? (
                <p className="text-[#5C4F6B]">No opposition proceedings on record.</p>
              ) : (
                <ul className="space-y-2">
                  {caseOpps.map((o) => (
                    <li key={o.id} className="p-2.5 rounded border border-[#E0DAE8]">
                      <div className="font-semibold">{o.opponentName} · {o.status.replace(/_/g, ' ')}</div>
                      <div className="text-[11px] text-[#5C4F6B]">
                        Notice: {o.noticeNumber || '—'} · Statutory Due: {formatShortDate(o.statutoryDeadline)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="font-display text-xs font-bold text-[#351354] mb-2">Document Vault Index ({caseDocs.length})</h4>
              {caseDocs.length === 0 ? (
                <p className="text-[#5C4F6B]">No documents attached.</p>
              ) : (
                <ul className="space-y-1.5">
                  {caseDocs.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2 pb-1 border-b border-[#E0DAE8]">
                      <span className="truncate">{d.fileName}</span>
                      <span className="text-[11px] text-[#5C4F6B] shrink-0">{d.category}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Recent Audit Trail */}
          <div>
            <h4 className="font-display text-xs font-bold text-[#351354] mb-2">Immutable Case Audit Log</h4>
            <table className="w-full text-[11px] border-collapse border border-[#E0DAE8]">
              <thead>
                <tr className="bg-[#F5F4F8] text-[#5C4F6B]">
                  <th className="text-left p-1.5 border border-[#E0DAE8]">Timestamp</th>
                  <th className="text-left p-1.5 border border-[#E0DAE8]">Action</th>
                  <th className="text-left p-1.5 border border-[#E0DAE8]">Actor</th>
                </tr>
              </thead>
              <tbody>
                {caseLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="p-1.5 border border-[#E0DAE8] font-mono whitespace-nowrap">{formatShortDate(a.createdAt)}</td>
                    <td className="p-1.5 border border-[#E0DAE8]">{a.summary}</td>
                    <td className="p-1.5 border border-[#E0DAE8] whitespace-nowrap">{a.actorName || a.actorEmail}</td>
                  </tr>
                ))}
                {caseLogs.length === 0 && (
                  <tr>
                    <td colSpan={3} className="p-2 text-[#5C4F6B]">No audit entries logged yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Official Executive Attestation Block */}
          <div className="pt-8 mt-6 border-t-2 border-[#C5A568] flex items-end justify-between gap-8 text-xs">
            <div className="max-w-sm">
              <div className="font-display font-bold text-[#351354]">Official Case Verification</div>
              <p className="text-[11px] text-[#5C4F6B] mt-1 leading-relaxed">
                Certified extract issued from {settings.firmName} ({'BRANDEX NEXUS CMS 2.0'}). Financial clearance reflects verified ledger entries.
              </p>
            </div>
            <div className="text-center min-w-[200px]">
              <div className="h-10 border-b border-[#1B1126]" />
              <div className="font-semibold text-[#1B1126] mt-1.5">Chief Executive Officer</div>
              <div className="text-[11px] text-[#5C4F6B]">{settings.firmName}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
