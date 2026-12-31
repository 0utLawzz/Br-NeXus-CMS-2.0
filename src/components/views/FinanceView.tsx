import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  CaseRecord,
  LedgerCategory,
  LedgerEntry,
  LedgerEntryKind,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import { formatCurrency, formatShortDate } from '../../lib/workflow';
import { recordLedgerTransaction, createDocumentRecord } from '../../lib/cmsService';
import { EMPTY_UPLOAD, FileUploadField, PendingUploadValue } from '../FileUploadField';
import { playSfx } from '../../lib/sfx';

interface FinanceViewProps {
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  settings: SystemSettings;
  profile: UserProfile;
  onRefresh: () => Promise<void>;
  onOpenCase: (id: string) => void;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function FinanceView({
  cases,
  ledger,
  settings,
  profile,
  onRefresh,
  onOpenCase,
  notify,
}: FinanceViewProps) {
  const [ledgerTab, setLedgerTab] = useState<'all' | 'client' | 'outstanding'>('all');
  const [caseId, setCaseId] = useState(cases[0]?.id || '');
  const [category, setCategory] = useState<LedgerCategory>('S1');
  const [kind, setKind] = useState<LedgerEntryKind>('receipt');
  const [amount, setAmount] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [method, setMethod] = useState('Bank Transfer');
  const [note, setNote] = useState('');
  const [receiptUpload, setReceiptUpload] = useState<PendingUploadValue>(EMPTY_UPLOAD);
  const [busy, setBusy] = useState(false);

  const canFinance = ['admin', 'manager', 'finance'].includes(profile.role);
  const canUpload = ['admin', 'manager', 'associate'].includes(profile.role);

  const clientReceipts = ledger
    .filter((l) => l.ledgerType === 'client' && l.entryKind === 'receipt' && l.status === 'cleared')
    .reduce((s, l) => s + l.amount, 0);

  const unreconciledCases = cases.filter(c => c.financialsVerified === false).length;
  const outstandingCases = cases
    .filter((c) => c.stage !== 'stopped' && c.financialsVerified !== false)
    .map((c) => {
      const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
      const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
      return { caseItem: c, due, paid, balance: Math.max(0, due - paid) };
    })
    .filter((r) => r.balance > 0)
    .sort((a, b) => b.balance - a.balance);

  const totalOutstanding = outstandingCases.reduce((s, r) => s + r.balance, 0);

  const visibleEntries =
    ledgerTab === 'client'
      ? ledger.filter((l) => l.ledgerType === 'client')
      : ledger;

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = cases.find((c) => c.id === caseId);
    const amt = Number(amount);
    if (!target) return notify('Select a case.', 'err');
    if (target.financialsVerified === false) return notify('Imported case ledger reconciliation pending.', 'err');
    if (!amt || amt <= 0) return notify('Enter a positive amount.', 'err');
    setBusy(true);
    try {
      await recordLedgerTransaction(
        {
          caseItem: target,
          ledgerType: 'client',
          category,
          entryKind: kind,
          amount: amt,
          status: kind === 'receipt' || kind === 'disbursement' ? 'cleared' : 'pending',
          receiptNumber,
          paymentMethod: method,
          referenceNote: note,
        },
        ledger,
        profile
      );
      if (canUpload && (receiptUpload.rawFile || receiptUpload.externalUrl)) {
        await createDocumentRecord(
          {
            caseItem: target,
            stage: target.stage,
            subStage: target.subStage,
            category: 'Payment Receipt',
            fileName: receiptUpload.fileName || `${target.caseRef}-${category}-receipt`,
            mimeType: receiptUpload.mimeType,
            fileSize: receiptUpload.fileSize,
            rawFile: receiptUpload.rawFile,
            externalUrl: receiptUpload.externalUrl,
            notes: `Ledger ${category} ${kind} (${receiptNumber || 'no ref'}).`,
          },
          profile
        );
      }
      playSfx('success');
      setAmount('');
      setReceiptNumber('');
      setNote('');
      setReceiptUpload(EMPTY_UPLOAD);
      await onRefresh();
      notify('Ledger entry posted & case payment gates synchronized.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to post entry.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] card-lift">
          <div className="text-xs text-[var(--ink-muted)]">Client Receipts (Cleared)</div>
          <div className="font-mono text-2xl font-bold mt-1.5 text-emerald-700 dark:text-emerald-400">
            {formatCurrency(clientReceipts, settings.currency)}
          </div>
        </div>
        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] card-lift">
          <div className="text-xs text-[var(--ink-muted)]">Client Outstanding Balance</div>
          <div className="font-mono text-2xl font-bold mt-1.5 text-[#FF6418]">
            {formatCurrency(totalOutstanding, settings.currency)}
          </div>
        </div>
      </div>

      {unreconciledCases > 0 && <div className="rounded-lg p-3 text-xs bg-amber-50 text-amber-800">{unreconciledCases} imported cases have unverified fees or balances and are excluded from outstanding totals.</div>}
      {/* Policy Banner */}
      <div className="px-4 py-3 rounded-lg border border-[#C5A568]/40 bg-[#C5A568]/10 text-xs flex items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#C5A568] shrink-0" />
        <span>
          <strong>Revised Payment Policy:</strong> REC and case opening fees are strictly {formatCurrency(0, settings.currency)}. The ledger is the single financial source of truth.
        </span>
      </div>

      {/* Post New Entry */}
      {canFinance && cases.length > 0 && (
        <form onSubmit={handlePost} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-4">
          <h3 className="font-display text-sm font-bold">Post Ledger Entry (Request / Receipt / Disbursement)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <select
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id} disabled={c.financialsVerified === false}>
                  {c.caseRef} — {c.markName}{c.financialsVerified === false ? ' (reconcile first)' : ''}
                </option>
              ))}
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as LedgerCategory)}
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
            >
              <option value="S1">S1 — Stage 1</option>
              <option value="S2">S2 — Stage 2</option>
              <option value="S3">S3 — Stage 3 / DN</option>
              <option value="S4">S4 — Registration</option>
              <option value="DELIVERY">Delivery Charges</option>
              <option value="OTHER">Other</option>
            </select>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as LedgerEntryKind)}
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
            >
              <option value="receipt">Receipt</option>
              <option value="request">Payment Request</option>
              <option value="disbursement">Disbursement</option>
            </select>
            <input
              type="number"
              required
              min={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={`Amount (${settings.currency})`}
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input
              value={receiptNumber}
              onChange={(e) => setReceiptNumber(e.target.value)}
              placeholder="Receipt / Voucher No."
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
            />
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
            >
              <option>Bank Transfer</option>
              <option>IBFT</option>
              <option>Cheque</option>
              <option>Cash</option>
            </select>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note / bank reference"
              className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] active:scale-[0.98] text-white font-semibold cursor-pointer disabled:opacity-50 transition-all"
            >
              {busy ? 'Posting...' : 'Record Entry'}
            </button>
          </div>
          {canUpload && (
            <div className="pt-2 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--ink-muted)]">Attach payment slip / receipt scan (optional):</span>
              <FileUploadField
                compact
                value={receiptUpload}
                onChange={setReceiptUpload}
                label="Attach Receipt / Slip"
                onWarn={(msg) => notify(msg, 'err')}
              />
            </div>
          )}
        </form>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] w-fit">
        {[
          { id: 'all', label: `All Entries (${ledger.length})` },
          { id: 'client', label: 'Client Ledger' },
          { id: 'outstanding', label: `Outstanding (${outstandingCases.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setLedgerTab(t.id as typeof ledgerTab)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              ledgerTab === t.id
                ? 'bg-[var(--surface)] text-[#351354] dark:text-white shadow-sm'
                : 'text-[var(--ink-muted)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
        {ledgerTab === 'outstanding' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Case</th>
                  <th className="text-left px-4 py-3 font-medium">Client</th>
                  <th className="text-right px-4 py-3 font-medium">Scheduled</th>
                  <th className="text-right px-4 py-3 font-medium">Cleared</th>
                  <th className="text-right px-4 py-3 font-medium">Balance Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {outstandingCases.map(({ caseItem: c, due, paid, balance }) => (
                  <tr key={c.id} onClick={() => onOpenCase(c.id)} className="hover:bg-[var(--surface-subtle)]/60 cursor-pointer">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-[#351354] dark:text-[#C5A568]">{c.caseRef}</div>
                      <div className="text-[11px] text-[var(--ink-muted)]">{c.markName}</div>
                    </td>
                    <td className="px-4 py-3">{c.clientName || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatCurrency(due, settings.currency)}</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-700 dark:text-emerald-400">{formatCurrency(paid, settings.currency)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-[#FF6418]">{formatCurrency(balance, settings.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Case Ref</th>
                  <th className="text-left px-4 py-3 font-medium">Ledger</th>
                  <th className="text-left px-4 py-3 font-medium">Party</th>
                  <th className="text-left px-4 py-3 font-medium">Category / Kind</th>
                  <th className="text-left px-4 py-3 font-medium">Receipt</th>
                  <th className="text-right px-4 py-3 font-medium">Amount</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {visibleEntries.map((l) => (
                  <tr key={l.id} onClick={() => onOpenCase(l.caseId)} className="hover:bg-[var(--surface-subtle)]/60 cursor-pointer">
                    <td className="px-4 py-3 font-mono whitespace-nowrap">{formatShortDate(l.entryDate || l.createdAt)}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#351354] dark:text-[#C5A568]">{l.caseRef}</td>
                    <td className="px-4 py-3 capitalize font-medium">{l.ledgerType}</td>
                    <td className="px-4 py-3 text-[var(--ink-muted)]">{l.partyName || '—'}</td>
                    <td className="px-4 py-3">{l.category} · {l.entryKind}</td>
                    <td className="px-4 py-3 font-mono text-[var(--ink-muted)]">{l.receiptNumber || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatCurrency(l.amount, settings.currency)}</td>
                    <td className="px-4 py-3 capitalize">{l.status}</td>
                  </tr>
                ))}
                {visibleEntries.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[var(--ink-muted)]">
                      No ledger entries recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
