import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Plus,
  Trash2,
  Upload,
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
  createDocumentRecord,
  createJournalEntry,
  createOppositionEvent,
  deleteDocumentRecord,
  findBestJournalMatch,
  updateOppositionEvent,
} from '../../lib/cmsService';
import { normalizeTmDigits, parseCsv, parseFlexibleDate } from '../../lib/brandexUtils';
import {
  AuthenticatedDocThumb,
  DocumentPreviewModal,
  EMPTY_UPLOAD,
  FileUploadField,
  PendingUploadValue,
  isStoredPdf,
  isStoredRasterImage,
  triggerAuthenticatedDownload,
} from '../FileUploadField';
import { DOC_CATEGORIES, formatBytes } from '../../lib/uploadUtils';
import { playSfx } from '../../lib/sfx';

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
  const [oUpload, setOUpload] = useState<PendingUploadValue>(EMPTY_UPLOAD);
  const [busy, setBusy] = useState(false);

  // Global Document Vault upload form
  const [dCaseId, setDCaseId] = useState(cases[0]?.id || '');
  const [dCategory, setDCategory] = useState<string>('Mark Artwork / Logo');
  const [dTitle, setDTitle] = useState('');
  const [dNotes, setDNotes] = useState('');
  const [dUpload, setDUpload] = useState<PendingUploadValue>(EMPTY_UPLOAD);
  const [previewDoc, setPreviewDoc] = useState<CaseDocument | null>(null);

  // Inline Certificates quick upload
  const [certUploadCaseId, setCertUploadCaseId] = useState<string>('');
  const [certUploadCat, setCertUploadCat] = useState<'Registration Certificate' | 'Courier Receipt'>('Registration Certificate');
  const [certUploadFile, setCertUploadFile] = useState<PendingUploadValue>(EMPTY_UPLOAD);

  // Dry-run Journal CSV import state
  const [csvPreview, setCsvPreview] = useState<
    Array<{
      journalNumber: string;
      publishDate: string;
      tmNumber: string;
      markName: string;
      niceClass: string;
      applicantName: string;
      pageNumber: string;
      matchedRef: string;
      confidence: number;
      duplicate: boolean;
    }>
  >([]);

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
        playSfx('success');
        notify(
          created.matchedCaseRef
            ? `Journal entry logged — auto-matched with ${created.matchedCaseRef} (${created.matchConfidence}%).`
            : 'Journal entry logged (no matching case found).'
        );
      } catch (err) {
        playSfx('error');
        notify(err instanceof Error ? err.message : 'Unable to save journal.', 'err');
      } finally {
        setBusy(false);
      }
    };

    const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const { rows } = parseCsv(text);
        const existingKeys = new Set(
          journals.map((j) => `${j.journalNumber.trim()}::${normalizeTmDigits(j.tmNumber) || j.markName.trim().toLowerCase()}`)
        );
        const preview = rows
          .map((r) => {
            const journalNumber = r['journal no'] || r['journal number'] || r['journal'] || '';
            const tmNumber = r['tm number'] || r['application no'] || r['tm no'] || r['tm'] || '';
            const markName = r['mark name'] || r['mark'] || r['application name'] || tmNumber || '';
            const niceClass = r['nice class'] || r['class'] || '';
            const applicantName = r['applicant'] || r['applicant name'] || '';
            const pageNumber = r['page'] || r['page number'] || '';
            const rawDate = r['journal date'] || r['publish date'] || r['date'] || '';
            const publishDate = parseFlexibleDate(rawDate) || new Date().toISOString().slice(0, 10);
            if (!journalNumber || !markName) return null;
            const dupKey = `${journalNumber.trim()}::${normalizeTmDigits(tmNumber) || markName.trim().toLowerCase()}`;
            const match = findBestJournalMatch({ tmNumber, markName, niceClass, applicantName }, cases);
            return {
              journalNumber,
              publishDate,
              tmNumber,
              markName,
              niceClass,
              applicantName,
              pageNumber,
              matchedRef: match.caseItem?.caseRef || '',
              confidence: match.confidence,
              duplicate: existingKeys.has(dupKey),
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
        setCsvPreview(preview);
        playSfx('upload');
        notify(`Dry-run parsed ${preview.length} journal rows (${preview.filter((p) => !p.duplicate).length} new).`);
      };
      reader.readAsText(file);
      e.target.value = '';
    };

    const handleCommitCsv = async () => {
      const toInsert = csvPreview.filter((r) => !r.duplicate);
      if (toInsert.length === 0) return;
      setBusy(true);
      try {
        for (const r of toInsert) {
          await createJournalEntry(
            {
              journalNumber: r.journalNumber,
              publishDate: r.publishDate,
              tmNumber: r.tmNumber,
              markName: r.markName,
              niceClass: r.niceClass,
              applicantName: r.applicantName,
              pageNumber: r.pageNumber,
            },
            cases,
            profile
          );
        }
        setCsvPreview([]);
        await onRefresh();
        playSfx('success');
        notify(`Imported ${toInsert.length} journal entries with automatic matching.`);
      } catch (err) {
        playSfx('error');
        notify(err instanceof Error ? err.message : 'Bulk import failed.', 'err');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold tracking-wide text-[#351354] dark:text-[#C5A568]">
              MONITORING — EXACT TM NUMBER &amp; CLASS MATCH
            </h2>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Matches only existing Nexus cases against the independent read-only journal / IPO source using exact TM number and class. No fuzzy name guessing.
            </p>
          </div>
          {canEdit && (
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-xs font-medium cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#FF6418]" />
              Dry-Run CSV Import
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="sr-only" />
            </label>
          )}
        </div>

        {csvPreview.length > 0 && (
          <div className="p-4 rounded-xl border border-[#C5A568]/50 bg-[#C5A568]/5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                Dry-Run Preview: {csvPreview.filter((p) => !p.duplicate).length} new, {csvPreview.filter((p) => p.duplicate).length} duplicate skipped
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCsvPreview([])}
                  className="px-2.5 py-1 rounded border border-[var(--line)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || csvPreview.every((p) => p.duplicate)}
                  onClick={handleCommitCsv}
                  className="px-3 py-1 rounded bg-[#351354] text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Commit New Rows
                </button>
              </div>
            </div>
            <div className="max-h-48 overflow-y-auto border border-[var(--line)] rounded-lg bg-[var(--surface)]">
              <table className="w-full text-[11px]">
                <thead className="bg-[var(--surface-subtle)] border-b border-[var(--line)] text-[var(--ink-muted)]">
                  <tr>
                    <th className="text-left px-3 py-2">Journal</th>
                    <th className="text-left px-3 py-2">TM / Mark</th>
                    <th className="text-left px-3 py-2">Date</th>
                    <th className="text-left px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {csvPreview.map((row, idx) => (
                    <tr key={`${row.journalNumber}-${idx}`}>
                      <td className="px-3 py-1.5 font-mono">#{row.journalNumber}</td>
                      <td className="px-3 py-1.5">{row.markName} <span className="font-mono text-[var(--ink-muted)]">{row.tmNumber}</span></td>
                      <td className="px-3 py-1.5 font-mono">{row.publishDate}</td>
                      <td className="px-3 py-1.5">
                        {row.duplicate
                          ? <span className="text-amber-600 dark:text-amber-400">Skip duplicate</span>
                          : row.matchedRef
                          ? <span className="text-emerald-700 dark:text-emerald-400">Match {row.matchedRef} ({row.confidence}%)</span>
                          : <span className="text-[var(--ink-muted)]">New (unmatched)</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {canEdit && (
          <form onSubmit={handleAddJournal} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3 text-xs">
            <h3 className="font-display text-sm font-bold">Add Monitoring Entry (Exact TM / Class Match)</h3>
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
                            playSfx('success');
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
        if (oUpload.rawFile || oUpload.externalUrl) {
          await createDocumentRecord(
            {
              caseItem: target,
              stage: target.stage,
              subStage: target.subStage,
              category: 'Opposition Brief',
              fileName: oUpload.fileName || `Opposition Notice - ${oOpponent}`,
              mimeType: oUpload.mimeType,
              fileSize: oUpload.fileSize,
              rawFile: oUpload.rawFile,
              externalUrl: oUpload.externalUrl,
              notes: `Opponent: ${oOpponent}${oNotice ? ` · Notice ${oNotice}` : ''}`,
            },
            profile
          );
        }
        setOOpponent(''); setOCounsel(''); setONotice(''); setODeadline('');
        setOUpload(EMPTY_UPLOAD);
        await onRefresh();
        playSfx('success');
        notify('Opposition proceeding added.');
      } catch (err) {
        playSfx('error');
        notify(err instanceof Error ? err.message : 'Save failed.', 'err');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        {canEdit && cases.length > 0 && (
          <form onSubmit={handleAddOpp} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <select value={oCaseId || cases[0]?.id || ''} onChange={(e) => setOCaseId(e.target.value)} className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
                {cases.map((c) => <option key={c.id} value={c.id}>{c.caseRef} — {c.markName}</option>)}
              </select>
              <input required value={oOpponent} onChange={(e) => setOOpponent(e.target.value)} placeholder="Opponent Name *" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
              <input value={oCounsel} onChange={(e) => setOCounsel(e.target.value)} placeholder="Opponent Counsel" className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]" />
              <input value={oNotice} onChange={(e) => setONotice(e.target.value)} placeholder="Notice No." className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
              <input type="date" value={oDeadline} onChange={(e) => setODeadline(e.target.value)} className="px-2 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <FileUploadField
                compact
                value={oUpload}
                onChange={setOUpload}
                label="Attach Notice / Brief / Evidence"
                onWarn={(m) => notify(m, 'err')}
              />
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#4b1f75] text-white font-semibold cursor-pointer inline-flex items-center gap-1 shrink-0">
                <Plus className="w-3.5 h-3.5" /> Log Opposition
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
    const selectedDocCaseId = dCaseId || cases[0]?.id || '';

    const handleGlobalDocUpload = async (e: React.FormEvent) => {
      e.preventDefault();
      const target = cases.find((c) => c.id === selectedDocCaseId);
      if (!target) return notify('Create or select a case first.', 'err');
      const finalName = dTitle.trim() || dUpload.fileName.trim();
      if (!dUpload.rawFile && !dUpload.externalUrl.trim()) {
        return notify('Drop a file or paste a Google Drive URL.', 'err');
      }
      setBusy(true);
      try {
        await createDocumentRecord(
          {
            caseItem: target,
            stage: target.stage,
            subStage: target.subStage,
            category: dCategory,
            fileName: finalName || dCategory,
            mimeType: dUpload.mimeType,
            fileSize: dUpload.fileSize,
            rawFile: dUpload.rawFile,
            externalUrl: dUpload.externalUrl,
            notes: dNotes,
          },
          profile
        );
        setDTitle('');
        setDNotes('');
        setDUpload(EMPTY_UPLOAD);
        await onRefresh();
        playSfx('upload');
        notify(`Uploaded ${dCategory} to ${target.caseRef}.`);
      } catch (err) {
        playSfx('error');
        notify(err instanceof Error ? err.message : 'Upload failed.', 'err');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        {canEdit && cases.length > 0 && (
          <form
            onSubmit={handleGlobalDocUpload}
            className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold">Upload Document or Mark Artwork</h3>
              <span className="text-[11px] text-[var(--ink-muted)]">
                Auto-compresses large logo images for instant preview
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                value={selectedDocCaseId}
                onChange={(e) => setDCaseId(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseRef} — {c.markName}
                  </option>
                ))}
              </select>
              <select
                value={dCategory}
                onChange={(e) => setDCategory(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              >
                {DOC_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <input
                value={dTitle}
                onChange={(e) => setDTitle(e.target.value)}
                placeholder="Custom title (optional)"
                className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              />
              <input
                value={dNotes}
                onChange={(e) => setDNotes(e.target.value)}
                placeholder="Notes / ref (optional)"
                className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              />
            </div>
            <FileUploadField
              value={dUpload}
              onChange={(next) => {
                setDUpload(next);
                if (!dTitle && next.fileName && next.fileName !== 'External Link') {
                  setDTitle(next.fileName);
                }
              }}
              imageOnly={dCategory === 'Mark Artwork / Logo'}
              label={
                dCategory === 'Mark Artwork / Logo'
                  ? 'Drop Mark Logo / Design Image Here'
                  : 'Drop Document, Receipt, Notice or Artwork Here'
              }
              onWarn={(m) => notify(m, 'err')}
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Save to Vault
              </button>
            </div>
          </form>
        )}

        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-bold">Stage-Specific Document Vault</h3>
              <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                {documents.length} files indexed across all cases and stages
              </p>
            </div>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {documents.map((d) => {
              const isImg = isStoredRasterImage(d);
              const canPreview = isImg || isStoredPdf(d);
              const canDownload = Boolean(d.contentDataUrl || d.storageBackend === 'storage');
              return (
                <div key={d.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[var(--surface-subtle)]/50 transition-colors">
                  <div className="flex items-center gap-3 min-w-0">
                    {isImg ? (
                      <button
                        type="button"
                        onClick={() => {
                          playSfx('click');
                          setPreviewDoc(d);
                        }}
                        className="w-10 h-10 rounded-lg border border-[var(--line)] bg-white p-0.5 shrink-0 overflow-hidden cursor-pointer hover:scale-105 transition-transform flex items-center justify-center"
                        title="Preview image"
                      >
                        <AuthenticatedDocThumb doc={d} className="w-full h-full object-contain" />
                      </button>
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-[#351354]/8 dark:bg-[#C5A568]/12 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4 text-[#351354] dark:text-[#C5A568]" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{d.fileName}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        <button type="button" onClick={() => onOpenCase(d.caseId)} className="font-mono hover:underline cursor-pointer text-[#351354] dark:text-[#C5A568]">
                          {d.caseRef}
                        </button>
                        {' · '}
                        {d.category} · {STAGE_LABELS[d.stage as CaseStage] || d.stage}
                        {d.fileSize ? ` · ${formatBytes(d.fileSize)}` : ''} · {formatShortDate(d.createdAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canPreview && (
                      <button
                        type="button"
                        onClick={() => {
                          playSfx('click');
                          setPreviewDoc(d);
                        }}
                        className="p-1.5 rounded hover:bg-[var(--surface-subtle)] text-[#351354] dark:text-[#C5A568] cursor-pointer"
                        title="Preview"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    )}
                    {canDownload && (
                      <button
                        type="button"
                        onClick={() => triggerAuthenticatedDownload(d, (msg) => notify(msg, 'err'))}
                        className="p-1.5 rounded hover:bg-[var(--surface-subtle)] cursor-pointer"
                        title="Download"
                      >
                        <Download className="w-4 h-4" />
                      </button>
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
                          playSfx('click');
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
              );
            })}
            {documents.length === 0 && (
              <div className="p-8 text-center text-xs text-[var(--ink-muted)]">
                No documents indexed yet. Use the upload box above or open any case.
              </div>
            )}
          </div>
        </div>

        <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
      </div>
    );
  }

  // Certificates & Dispatch
  const certCases = cases.filter(
    (c) => c.stage === 'stage_4' || c.stage === 'completed' || c.certificateNumber
  );
  const selectedCertCase = cases.find((c) => c.id === certUploadCaseId);

  const handleCertQuickUpload = async () => {
    if (!selectedCertCase) return;
    if (!certUploadFile.rawFile && !certUploadFile.externalUrl) {
      return notify('Choose a scan or paste a Drive link first.', 'err');
    }
    setBusy(true);
    try {
      await createDocumentRecord(
        {
          caseItem: selectedCertCase,
          stage: selectedCertCase.stage,
          subStage: selectedCertCase.subStage,
          category: certUploadCat,
          fileName: certUploadFile.fileName || `${selectedCertCase.caseRef} ${certUploadCat}`,
          mimeType: certUploadFile.mimeType,
          fileSize: certUploadFile.fileSize,
          rawFile: certUploadFile.rawFile,
          externalUrl: certUploadFile.externalUrl,
          notes: selectedCertCase.certificateNumber
            ? `Cert #${selectedCertCase.certificateNumber}`
            : 'Uploaded from Certificates & Dispatch console.',
        },
        profile
      );
      setCertUploadFile(EMPTY_UPLOAD);
      setCertUploadCaseId('');
      await onRefresh();
      playSfx('upload');
      notify(`${certUploadCat} saved to ${selectedCertCase.caseRef}.`);
    } catch (err) {
      playSfx('error');
      notify(err instanceof Error ? err.message : 'Upload failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {canEdit && selectedCertCase && (
        <div className="p-4 rounded-xl border border-[#C5A568]/60 bg-[var(--surface)] space-y-3 text-xs animate-fade-up">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">
              Upload scan for{' '}
              <span className="font-mono text-[#351354] dark:text-[#C5A568]">
                {selectedCertCase.caseRef}
              </span>{' '}
              — {selectedCertCase.markName}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={certUploadCat}
                onChange={(e) =>
                  setCertUploadCat(e.target.value as 'Registration Certificate' | 'Courier Receipt')
                }
                className="px-2.5 py-1 rounded border border-[var(--line)] bg-[var(--canvas)] text-xs"
              >
                <option value="Registration Certificate">Registration Certificate</option>
                <option value="Courier Receipt">Courier Receipt</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setCertUploadCaseId('');
                  setCertUploadFile(EMPTY_UPLOAD);
                }}
                className="px-2.5 py-1 rounded border border-[var(--line)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
          <FileUploadField
            value={certUploadFile}
            onChange={setCertUploadFile}
            label={`Drop ${certUploadCat} Scan or PDF`}
            onWarn={(m) => notify(m, 'err')}
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={handleCertQuickUpload}
              className="px-4 py-2 rounded-lg bg-[#351354] hover:bg-[#4b1f75] text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              Save {certUploadCat}
            </button>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden overflow-x-auto">
        <div className="px-5 py-4 border-b border-[var(--line)]">
          <h3 className="font-display text-sm font-bold">Delivery &amp; Courier Dispatch</h3>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            Completion requires S4 + delivery charges cleared and real courier/tracking delivery evidence. Completed cases leave the active register and remain in history here.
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
              {canEdit && <th className="text-right px-4 py-3 font-medium">Scan / Proof</th>}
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
                {canEdit && (
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playSfx('click');
                        setCertUploadCaseId(c.id);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:border-[#FF6418] text-[11px] font-medium cursor-pointer"
                    >
                      <Upload className="w-3 h-3 text-[#FF6418]" />
                      Upload Scan
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {certCases.length === 0 && (
              <tr><td colSpan={canEdit ? 6 : 5} className="px-4 py-8 text-center text-[var(--ink-muted)]">No cases have reached Stage 4 — Registration yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
