import React, { useMemo, useState } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import {
  CaseRecord,
  ClientPayment,
  ClientRecord,
  LedgerCategory,
  LedgerEntry,
  LedgerEntryKind,
  ServiceGroup,
  SystemSettings,
  UserProfile,
} from '../../types/cms';
import { formatCurrency, formatShortDate } from '../../lib/workflow';
import {
  createDocumentRecord,
  recordLedgerTransaction,
  recordMultiCaseClientPayment,
} from '../../lib/cmsService';
import { EMPTY_UPLOAD, FileUploadField, PendingUploadValue } from '../FileUploadField';
import { playSfx } from '../../lib/sfx';

const SERVICE_GROUPS: ServiceGroup[] = ['Trademark', 'Copyright', 'NTN/Tax', 'Company/SECP', 'Other'];

interface FinanceViewProps {
  clients: ClientRecord[];
  cases: CaseRecord[];
  ledger: LedgerEntry[];
  clientPayments: ClientPayment[];
  settings: SystemSettings;
  profile: UserProfile;
  onRefresh: () => Promise<void>;
  onOpenCase: (id: string) => void;
  notify: (msg: string, tone?: 'ok' | 'err') => void;
}

export function FinanceView({
  clients,
  cases,
  ledger,
  clientPayments,
  settings,
  profile,
  onRefresh,
  onOpenCase,
  notify,
}: FinanceViewProps) {
  const [ledgerTab, setLedgerTab] = useState<'all' | 'outstanding' | 'allocations'>('all');
  const [groupFilter, setGroupFilter] = useState<'ALL' | ServiceGroup>('ALL');
  const [mode, setMode] = useState<'single' | 'multi'>('single');

  // Single-case ledger entry form
  const [caseId, setCaseId] = useState(cases[0]?.id || '');
  const [category, setCategory] = useState<LedgerCategory>('S1');
  const [kind, setKind] = useState<LedgerEntryKind>('receipt');
  const [amount, setAmount] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [method, setMethod] = useState('Bank Transfer');
  const [note, setNote] = useState('');
  const [receiptUpload, setReceiptUpload] = useState<PendingUploadValue>(EMPTY_UPLOAD);
  const [busy, setBusy] = useState(false);

  // Multi-case client payment allocation form
  const [allocClientId, setAllocClientId] = useState(clients[0]?.id || '');
  const [allocTotal, setAllocTotal] = useState('');
  const [allocReceipt, setAllocReceipt] = useState('');
  const [allocMethod, setAllocMethod] = useState('Bank Transfer');
  const [allocNote, setAllocNote] = useState('');
  const [allocRows, setAllocRows] = useState<
    Array<{ caseId: string; category: LedgerCategory; amount: string }>
  >([]);

  const canFinance = ['admin', 'manager', 'finance'].includes(profile.role);
  const canUpload = ['admin', 'manager', 'associate'].includes(profile.role);

  const clientReceipts = ledger
    .filter((l) => l.ledgerType === 'client' && l.entryKind === 'receipt' && l.status === 'cleared')
    .reduce((s, l) => s + l.amount, 0);

  const totalUnappliedCredit = clientPayments
    .filter((p) => p.status !== 'void')
    .reduce((s, p) => s + (p.unappliedAmount || 0), 0);

  const unreconciledCases = cases.filter((c) => c.financialsVerified === false).length;
  const outstandingCases = cases
    .filter((c) => c.stage !== 'stopped' && c.financialsVerified !== false)
    .map((c) => {
      const due = (c.s1Fee || 0) + (c.s2Fee || 0) + (c.s3Fee || 0) + (c.s4Fee || 0) + (c.deliveryFee || 0);
      const paid = (c.s1Paid || 0) + (c.s2Paid || 0) + (c.s3Paid || 0) + (c.s4Paid || 0) + (c.deliveryPaid || 0);
      return { caseItem: c, due, paid, balance: Math.max(0, due - paid) };
    })
    .filter((r) => r.balance > 0)
    .filter((r) => groupFilter === 'ALL' || (r.caseItem.serviceGroup || 'Trademark') === groupFilter)
    .sort((a, b) => b.balance - a.balance);

  const totalOutstanding = outstandingCases.reduce((s, r) => s + r.balance, 0);

  const visibleEntries = useMemo(() => {
    return ledger.filter(
      (l) => groupFilter === 'ALL' || (l.serviceGroup || 'Trademark') === groupFilter
    );
  }, [ledger, groupFilter]);

  const groupCounts = useMemo(() => {
    const map: Record<string, { count: number; total: number }> = {};
    for (const g of SERVICE_GROUPS) map[g] = { count: 0, total: 0 };
    for (const l of ledger) {
      if (l.status === 'void') continue;
      const g = l.serviceGroup || 'Trademark';
      if (!map[g]) map[g] = { count: 0, total: 0 };
      map[g].count += 1;
      if (l.entryKind === 'receipt' && l.status === 'cleared') map[g].total += l.amount;
    }
    return map;
  }, [ledger]);

  const allocClientCases = useMemo(
    () => cases.filter((c) => c.clientId === allocClientId && c.financialsVerified !== false),
    [cases, allocClientId]
  );

  const allocTotalNum = Number(allocTotal) || 0;
  const allocatedSum = allocRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const unappliedRemainder = Math.round((allocTotalNum - allocatedSum) * 100) / 100;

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

  const handleAllocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocClientId) return notify('Select a client.', 'err');
    if (allocTotalNum <= 0) return notify('Enter a positive payment amount.', 'err');
    if (unappliedRemainder < 0) return notify('Allocations exceed the total payment amount.', 'err');
    const allocations = allocRows
      .filter((r) => r.caseId && Number(r.amount) > 0)
      .map((r) => ({ caseId: r.caseId, category: r.category, amount: Number(r.amount) }));
    setBusy(true);
    try {
      const saved = await recordMultiCaseClientPayment({
        clientId: allocClientId,
        amount: allocTotalNum,
        receiptNumber: allocReceipt,
        paymentMethod: allocMethod,
        referenceNote: allocNote,
        allocations,
      });
      setAllocTotal('');
      setAllocReceipt('');
      setAllocNote('');
      setAllocRows([]);
      await onRefresh();
      playSfx('success');
      notify(
        `Payment saved (${allocations.length} allocation(s), unapplied credit ${formatCurrency(
          saved.unappliedAmount,
          settings.currency
        )}).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Allocation failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
        <div className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] card-lift">
          <div className="text-xs text-[var(--ink-muted)]">Unapplied Client Credit</div>
          <div className="font-mono text-2xl font-bold mt-1.5 text-[#351354] dark:text-[#C5A568]">
            {formatCurrency(totalUnappliedCredit, settings.currency)}
          </div>
        </div>
      </div>

      {unreconciledCases > 0 && (
        <div className="rounded-lg p-3 text-xs bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
          {unreconciledCases} imported cases have unverified fees or balances and are excluded from outstanding totals and payment allocation.
        </div>
      )}

      {/* Policy Banner */}
      <div className="px-4 py-3 rounded-lg border border-[#C5A568]/40 bg-[#C5A568]/10 text-xs flex items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#C5A568] shrink-0" />
        <span>
          <strong>Revised Payment Policy:</strong> REC and case opening fees are strictly{' '}
          {formatCurrency(0, settings.currency)}. Multi-case receipts record explicit allocations only — no guessed payments or duplicate receipts.
        </span>
      </div>

      {/* Mode Switch: Single Entry vs Multi-Case Client Payment Allocation */}
      {canFinance && cases.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] w-fit text-xs">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                mode === 'single' ? 'bg-[var(--surface)] text-[#351354] dark:text-white shadow-sm' : 'text-[var(--ink-muted)]'
              }`}
            >
              Single Case Entry
            </button>
            <button
              type="button"
              onClick={() => setMode('multi')}
              className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                mode === 'multi' ? 'bg-[var(--surface)] text-[#351354] dark:text-white shadow-sm' : 'text-[var(--ink-muted)]'
              }`}
            >
              Multi-Case Payment Allocation
            </button>
          </div>

          {mode === 'single' ? (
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
                      {c.caseRef} — {c.markName} ({c.serviceGroup || 'Trademark'})
                      {c.financialsVerified === false ? ' (reconcile first)' : ''}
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
          ) : (
            <form onSubmit={handleAllocateSubmit} className="p-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold">
                  Multi-Case Client Payment (One Receipt → Explicit Allocations / Unapplied Credit)
                </h3>
                <span className={`font-mono font-bold ${unappliedRemainder < 0 ? 'text-red-600' : 'text-[#351354] dark:text-[#C5A568]'}`}>
                  Remaining Unapplied: {formatCurrency(unappliedRemainder, settings.currency)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  required
                  value={allocClientId}
                  onChange={(e) => {
                    setAllocClientId(e.target.value);
                    setAllocRows([]);
                  }}
                  className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
                >
                  <option value="">Select client...</option>
                  {clients.map((cl) => (
                    <option key={cl.id} value={cl.id}>
                      {cl.companyName || cl.name} ({cl.clientCode})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  required
                  min={1}
                  value={allocTotal}
                  onChange={(e) => setAllocTotal(e.target.value)}
                  placeholder={`Total Received (${settings.currency})`}
                  className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
                />
                <input
                  value={allocReceipt}
                  onChange={(e) => setAllocReceipt(e.target.value)}
                  placeholder="Single Receipt No."
                  className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
                />
                <select
                  value={allocMethod}
                  onChange={(e) => setAllocMethod(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
                >
                  <option>Bank Transfer</option>
                  <option>IBFT</option>
                  <option>Cheque</option>
                  <option>Cash</option>
                </select>
              </div>
              <input
                value={allocNote}
                onChange={(e) => setAllocNote(e.target.value)}
                placeholder="Payment note / bank reference"
                className="w-full px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--ink-muted)]">
                    Explicit Case Allocations (leave unallocated to retain as client credit)
                  </span>
                  <button
                    type="button"
                    disabled={allocClientCases.length === 0}
                    onClick={() =>
                      setAllocRows((prev) => [
                        ...prev,
                        { caseId: allocClientCases[0]?.id || '', category: 'S1', amount: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--line)] bg-[var(--canvas)] hover:border-[#FF6418] font-medium disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#FF6418]" /> Add Case Line
                  </button>
                </div>
                {allocRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={row.caseId}
                      onChange={(e) =>
                        setAllocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, caseId: e.target.value } : r)))
                      }
                      className="col-span-6 px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
                    >
                      {allocClientCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.caseRef} — {c.markName}
                        </option>
                      ))}
                    </select>
                    <select
                      value={row.category}
                      onChange={(e) =>
                        setAllocRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, category: e.target.value as LedgerCategory } : r))
                        )
                      }
                      className="col-span-2 px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)]"
                    >
                      <option value="S1">S1</option>
                      <option value="S2">S2</option>
                      <option value="S3">S3</option>
                      <option value="S4">S4</option>
                      <option value="DELIVERY">Delivery</option>
                      <option value="OTHER">Other</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={row.amount}
                      onChange={(e) =>
                        setAllocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))
                      }
                      placeholder="Amount"
                      className="col-span-3 px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--canvas)] font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setAllocRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy || unappliedRemainder < 0}
                  className="px-5 py-2 rounded-lg bg-[#351354] hover:bg-[#4b1f75] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Saving Payment...' : 'Record Payment & Allocations'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Service Group Grouping Strip */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setGroupFilter('ALL')}
          className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
            groupFilter === 'ALL'
              ? 'bg-[#351354] text-white border-[#351354] dark:bg-[#FF6418] dark:border-[#FF6418]'
              : 'border-[var(--line)] bg-[var(--surface)]'
          }`}
        >
          All Groups ({ledger.length})
        </button>
        {SERVICE_GROUPS.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGroupFilter(g)}
            className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
              groupFilter === g
                ? 'bg-[#351354] text-white border-[#351354] dark:bg-[#FF6418] dark:border-[#FF6418]'
                : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            {g} ({groupCounts[g]?.count || 0})
          </button>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] w-fit">
        {[
          { id: 'all', label: `Ledger (${visibleEntries.length})` },
          { id: 'outstanding', label: `Outstanding (${outstandingCases.length})` },
          { id: 'allocations', label: `Multi-Case Receipts (${clientPayments.length})` },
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
        {ledgerTab === 'allocations' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Client</th>
                  <th className="text-left px-4 py-3 font-medium">Receipt</th>
                  <th className="text-left px-4 py-3 font-medium">Allocations</th>
                  <th className="text-right px-4 py-3 font-medium">Received</th>
                  <th className="text-right px-4 py-3 font-medium">Unapplied Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {clientPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono whitespace-nowrap">{formatShortDate(p.paymentDate || p.createdAt)}</td>
                    <td className="px-4 py-3 font-medium">{p.clientName || '—'}</td>
                    <td className="px-4 py-3 font-mono text-[var(--ink-muted)]">{p.receiptNumber || p.id}</td>
                    <td className="px-4 py-3 space-y-0.5">
                      {p.allocations.length === 0 ? (
                        <span className="text-[var(--ink-muted)]">Held entirely as client credit</span>
                      ) : (
                        p.allocations.map((a) => (
                          <div key={a.id} className="font-mono text-[11px]">
                            <button
                              type="button"
                              onClick={() => onOpenCase(a.caseId)}
                              className="text-[#351354] dark:text-[#C5A568] hover:underline cursor-pointer"
                            >
                              {a.caseRef}
                            </button>{' '}
                            ({a.category}) — {formatCurrency(a.amount, settings.currency)}
                          </div>
                        ))
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatCurrency(p.amount, settings.currency)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-[#351354] dark:text-[#C5A568]">
                      {formatCurrency(p.unappliedAmount, settings.currency)}
                    </td>
                  </tr>
                ))}
                {clientPayments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[var(--ink-muted)]">
                      No multi-case client payments recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : ledgerTab === 'outstanding' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[var(--ink-muted)] border-b border-[var(--line)]">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Case</th>
                  <th className="text-left px-4 py-3 font-medium">Service Group</th>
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
                    <td className="px-4 py-3">{c.serviceGroup || 'Trademark'}</td>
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
                  <th className="text-left px-4 py-3 font-medium">Service Group</th>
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
                    <td className="px-4 py-3 font-medium">{l.serviceGroup || 'Trademark'}</td>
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
                      No ledger entries recorded for this group yet.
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
