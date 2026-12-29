import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  CaseDocument,
  CaseRecord,
  CaseStage,
  JournalEntry,
  OppositionEvent,
  OppositionStatus,
  UserProfile,
} from '../../types/cms';
import { STAGE_LABELS, SUB_STAGE_LABELS, formatShortDate } from '../../lib/workflow';
import {
  confirmJournalMatch,
  createJournalEntry,
  createOppositionEvent,
  deleteDocumentRecord,
  updateOppositionEvent,
} from '../../lib/cmsService';

interface LegalOpsViewProps {
  mode: 'journals' | 'oppositions' | 'documents' | 'certificates';
  cases: CaseRecord[];
  journals: JournalEntry[];
  oppositions: OppositionEvent[];
  documents: CaseDocument[];
  profile: UserProfile;
  onOpenCase: (id: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function LegalOpsView({
  mode,
  cases,
  journals,
  oppositions,
  documents,
  profile,
  onOpenCase,
  onRefresh,
  notify,
}: LegalOpsViewProps) {
  const canEdit = ['admin', 'manager', 'associate'].includes(profile.role);

  // Journal entry form
  const [jNo, setJNo] = useState('');
  const [jTm, setJTm] = useState('');
  const [jMark, setJMark] = useState('');
  const [jClass, setJClass] = useState('');
  const [jApplicant, setJApplicant] = useState('');
  const [jPage, setJPage] = useState('');

  // Opposition form
  const [oCaseId, setOCaseId] = useState(cases[0]?.id || '');
  const [oOpponent, setOOpponent] = useState('');
  const [oCounsel, setOCounsel] = useState('');
  const [oNotice, setONotice] = useState('');
  const [oDeadline, setODeadline] = useState('');
  const [busy, setBusy] = useState(false);

  if (mode === 'journals') {
    const handleAddJournal = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!jNo.trim() || !jMark.trim()) return;
      setBusy(true);
      try {
        const created = await createJournalEntry(
          { journalNumber: jNo, tmNumber: jTm, markName: jMark, niceClass: jClass, applicantName: jApplicant, pageNumber: jPage },
          cases,
          profile
        );
        setJNo(''); setJTm(''); setJMark(''); setJClass(''); setJApplicant(''); setJPage('');
        await onRefresh();
        notify(
          created.matchedCaseRef
            ? `Journal entry logged — auto-matched with ${created.matchedCaseRef} (${created.matchConfidence}%).`
            : 'Journal entry logged (no matching case found).'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to save journal.', 'err');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        {canEdit && (
          <form onSubmit={handleAddJournal} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3 text-xs">
            <h3 className="font-display text-sm font-bold">Add Trade Marks Journal Entry (Auto-Matching)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
              <input required value={jNo} onChange={(e) => setJNo(e.target.value)} placeholder="Journal No. *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
              <input value={jTm} onChange={(e) => setJTm(e.target.value)} placeholder="TM Number" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
              <input required value={jMark} onChange={(e) => setJMark(e.target.value)} placeholder="Mark Name *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
              <input value={jClass} onChange={(e) => setJClass(e.target.value)} placeholder="Class" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
              <input value={jApplicant} onChange={(e) => setJApplicant(e.target.value)} placeholder="Applicant" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
              <div className="flex gap-2">
                <input value={jPage} onChange={(e) => setJPage(e.target.value)} placeholder="Page" className="w-16 px-2 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
                <button type="submit" disabled={busy} className="flex-1 px-3 py-2 rounded-lg bg-[#FF6418] text-white font-semibold cursor-pointer">
                  Match
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Journal</th>
                <th className="text-left px-4 py-3 font-medium">TM / Mark</th>
                <th className="text-left px-4 py-3 font-medium">Applicant</th>
                <th className="text-left px-4 py-3 font-medium">Auto-Match</th>
                <th className="text-left px-4 py-3 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {journals.map((j) => {
                const matchedCase = cases.find((c) => c.id === j.matchedCaseId);
                return (
                  <tr key={j.id} className="hover:bg-[var(--surface-subtle)]/50">
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      #{j.journalNumber} {j.pageNumber ? `· p.${j.pageNumber}` : ''}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{j.markName}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-muted)]">{j.tmNumber || '—'} · Cl. {j.niceClass || '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-muted)]">{j.applicantName || '—'}</td>
                    <td className="px-4 py-3">
                      {j.matchedCaseRef ? (
                        <button
                          type="button"
                          onClick={() => matchedCase && onOpenCase(matchedCase.id)}
                          className="font-mono font-semibold text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
                        >
                          {j.matchedCaseRef} ({j.matchConfidence}%)
                        </button>
                      ) : (
                        <span className="text-[var(--ink-muted)]">Unmatched</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {j.matchStatus === 'suggested' && matchedCase && canEdit ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await confirmJournalMatch(j, matchedCase, profile);
                            await onRefresh();
                            notify(`Journal match confirmed for ${matchedCase.caseRef}.`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#351354] text-white font-medium cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Confirm
                        </button>
                      ) : (
                        <span className="capitalize text-[var(--ink-muted)]">{j.matchStatus}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {journals.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-[var(--ink-muted)]">No journal entries logged yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'oppositions') {
    const handleAddOpp = async (e: React.FormEvent) => {
      e.preventDefault();
      const target = cases.find((c) => c.id === oCaseId);
      if (!target || !oOpponent.trim()) return;
      setBusy(true);
      try {
        await createOppositionEvent(
          {
            caseId: target.id,
            caseRef: target.caseRef,
            opponentName: oOpponent,
            opponentCounsel: oCounsel,
            noticeNumber: oNotice,
            noticeDate: new Date().toISOString().slice(0, 10),
            statutoryDeadline: oDeadline,
            status: 'active',
          },
          profile
        );
        setOOpponent(''); setOCounsel(''); setONotice(''); setODeadline('');
        await onRefresh();
        notify('Opposition proceeding added.');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Save failed.', 'err');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        {canEdit && cases.length > 0 && (
          <form onSubmit={handleAddOpp} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <select value={oCaseId} onChange={(e) => setOCaseId(e.target.value)} className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
              {cases.map((c) => <option key={c.id} value={c.id}>{c.caseRef} — {c.markName}</option>)}
            </select>
            <input required value={oOpponent} onChange={(e) => setOOpponent(e.target.value)} placeholder="Opponent Name *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
            <input value={oCounsel} onChange={(e) => setOCounsel(e.target.value)} placeholder="Opponent Counsel" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
            <input value={oNotice} onChange={(e) => setONotice(e.target.value)} placeholder="Notice No." className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
            <div className="flex gap-2">
              <input type="date" value={oDeadline} onChange={(e) => setODeadline(e.target.value)} className="flex-1 px-2 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
              <button type="submit" disabled={busy} className="px-3 py-2 rounded-lg bg-[#351354] text-white font-semibold cursor-pointer inline-flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3">
          {oppositions.map((o) => (
            <div key={o.id} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onOpenCase(o.caseId)}
                    className="font-mono font-bold text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
                  >
                    {o.caseRef}
                  </button>
                  <span className="text-[var(--ink-muted)]">· Notice {o.noticeNumber || '—'}</span>
                </div>
                <div className="font-display font-bold text-sm">{o.opponentName}</div>
                <div className="text-xs text-[var(--ink-muted)]">
                  Counsel: {o.opponentCounsel || '—'} · Statutory Due: {formatShortDate(o.statutoryDeadline)}
                  {o.hearingDate ? ` · Hearing: ${formatShortDate(o.hearingDate)}` : ''}
                  {o.extensionUntil ? ` · Ext. Until: ${formatShortDate(o.extensionUntil)}` : ''}
                </div>
                {o.responseSummary && <p className="text-xs text-[var(--ink-muted)] pt-1">{o.responseSummary}</p>}
              </div>

              <select
                value={o.status}
                disabled={!canEdit}
                onChange={async (e) => {
                  await updateOppositionEvent(o, { status: e.target.value as OppositionStatus }, profile);
                  await onRefresh();
                  notify('Opposition status updated.');
                }}
                className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-xs font-medium shrink-0"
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
          ))}
          {oppositions.length === 0 && (
            <div className="p-8 rounded-xl border border-[var(--line)] bg-[var(--surface)] text-center text-xs text-[var(--ink-muted)]">
              No opposition proceedings logged.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'documents') {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-bold">Stage-Specific Document Vault</h3>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Upload new stage documents inside any Case Workbench ({documents.length} files indexed)
            </p>
          </div>
        </div>
        <div className="divide-y divide-[var(--line)]">
          {documents.map((d) => (
            <div key={d.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[var(--surface-subtle)]/50">
              <div className="flex items-center gap-3 min-w-0">
                <FileText className="w-4 h-4 text-[#351354] dark:text-[#C5A568] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{d.fileName}</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    <button type="button" onClick={() => onOpenCase(d.caseId)} className="font-mono hover:underline cursor-pointer text-[#351354] dark:text-[#C5A568]">
                      {d.caseRef}
                    </button>
                    {' · '}
                    {d.category} · {STAGE_LABELS[d.stage as CaseStage] || d.stage} · {formatShortDate(d.createdAt)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {d.contentDataUrl && (
                  <a href={d.contentDataUrl} download={d.fileName} className="p-1.5 rounded hover:bg-[var(--surface-subtle)]" title="Download">
                    <Download className="w-4 h-4" />
                  </a>
                )}
                {d.externalUrl && (
                  <a href={d.externalUrl} target="_blank" rel="noopener noreferrer" className="p-1.5 rounded hover:bg-[var(--surface-subtle)] text-[#FF6418]" title="Open link">
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
                {['admin', 'manager'].includes(profile.role) && (
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteDocumentRecord(d, profile);
                      await onRefresh();
                      notify('Document deleted.');
                    }}
                    className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {documents.length === 0 && (
            <div className="p-8 text-center text-xs text-[var(--ink-muted)]">
              No documents indexed yet. Open a case to upload files or attach Google Drive links.
            </div>
          )}
        </div>
      </div>
    );
  }

  // Certificates & Dispatch
  const certCases = cases.filter(
    (c) => c.stage === 'stage_4' || c.stage === 'completed' || c.certificateNumber
  );

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden overflow-x-auto">
      <div className="px-5 py-4 border-b border-[var(--line)]">
        <h3 className="font-display text-sm font-bold">Certificates &amp; Courier Dispatch</h3>
        <p className="text-xs text-[var(--ink-muted)] mt-0.5">
          Completion requires S4 + delivery charges cleared and physical delivery confirmed
        </p>
      </div>
      <table className="w-full text-xs">
        <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
          <tr>
            <th className="text-left px-4 py-3 font-medium">Case / Mark</th>
            <th className="text-left px-4 py-3 font-medium">Certificate No.</th>
            <th className="text-left px-4 py-3 font-medium">Status</th>
            <th className="text-left px-4 py-3 font-medium">Courier / Tracking</th>
            <th className="text-left px-4 py-3 font-medium">Delivery Confirmed</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--line)]">
          {certCases.map((c) => (
            <tr key={c.id} onClick={() => onOpenCase(c.id)} className="hover:bg-[var(--surface-subtle)]/50 cursor-pointer">
              <td className="px-4 py-3">
                <div className="font-mono font-semibold text-[#351354] dark:text-[#C5A568]">{c.caseRef}</div>
                <div className="text-[11px] text-[var(--ink-muted)]">{c.markName}</div>
              </td>
              <td className="px-4 py-3 font-mono">{c.certificateNumber || 'Pending'}</td>
              <td className="px-4 py-3">{SUB_STAGE_LABELS[c.subStage] || c.subStage}</td>
              <td className="px-4 py-3 font-mono text-[var(--ink-muted)]">
                {c.courierName || '—'} {c.deliveryTrackingNo ? `· ${c.deliveryTrackingNo}` : ''}
              </td>
              <td className="px-4 py-3 font-medium">
                {c.deliveryConfirmed ? (
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Confirmed {formatShortDate(c.deliveryConfirmedAt)}
                  </span>
                ) : (
                  <span className="text-[#FF6418]">Awaiting confirmation</span>
                )}
              </td>
            </tr>
          ))}
          {certCases.length === 0 && (
            <tr><td colSpan={5} className="px-4 py-8 text-center text-[var(--ink-muted)]">No cases have reached Stage 4 — Registration yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
